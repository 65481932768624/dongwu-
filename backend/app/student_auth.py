"""Local roster storage, import parsers, and student sessions."""

import csv
import hashlib
import hmac
import io
import json
import posixpath
import re
import secrets
import sqlite3
from contextlib import closing, contextmanager
from datetime import datetime, timedelta, timezone
from difflib import SequenceMatcher
from email import policy
from email.parser import BytesParser
from pathlib import Path
from unicodedata import normalize
from xml.etree import ElementTree as ET
from zipfile import BadZipFile, ZipFile

from pydantic import BaseModel, Field

from .schemas import CatalogMajorItem

MAX_UPLOAD_BYTES = 8 * 1024 * 1024
MAX_ROSTER_ROWS = 5000
PASSWORD_HINT = "未提供初始密码时使用 suda 加学号后 6 位。学号不足 6 位时使用完整学号。"
DEMO_STUDENTS = (
    ("2026000001", "模拟同学A", "cs_2025", "计算机科学与技术", "2026级计科1班"),
    ("2026000002", "模拟同学B", "chinese_2025", "汉语言文学", "2026级中文2班"),
    ("2026000003", "模拟同学C", "clinical_med_2025", "临床医学（五年制）", "2026级临医1班"),
)
HEADER_ALIASES = {
    "student_id": ("学号", "student_id", "studentid"),
    "name": ("姓名", "name"),
    "major": ("专业", "major", "major_name"),
    "class_name": ("班级", "class", "class_name"),
    "password": ("密码", "初始密码", "password"),
}
PUBLIC_FIELDS = "student_id, name, major_id, major_name, class_name, must_change_password"
STUDENT_ID = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}")
UNKNOWN_MAJOR = ("", "未匹配专业")


class RosterFormatError(ValueError):
    pass


class StudentLogin(BaseModel):
    student_id: str = Field(min_length=1, max_length=40)
    password: str = Field(min_length=1, max_length=256, repr=False)


class StudentPasswordChange(BaseModel):
    current_password: str = Field(min_length=1, max_length=256, repr=False)
    new_password: str = Field(min_length=6, max_length=256, repr=False)


def password_hash(password: str, salt: bytes) -> str:
    return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 120_000).hex()


def new_credentials(password: str) -> tuple[str, str]:
    salt = secrets.token_bytes(16)
    return password_hash(password, salt), salt.hex()


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def student_profile(row: sqlite3.Row) -> dict:
    return {**dict(row), "must_change_password": bool(row["must_change_password"])}


def major_key(name: str) -> str:
    return re.sub(r"\s+", "", normalize("NFKC", name)).casefold()


def without_parenthetical(name: str) -> str:
    return re.sub(r"(?:\([^()]*\))+$", "", name)


class RosterMajors:
    def __init__(self, majors: list[CatalogMajorItem]) -> None:
        self.exact = {major_key(row.major_name): (row.major_id, row.major_name) for row in majors}
        self.base = {}
        for label, major in self.exact.items():
            self.base.setdefault(without_parenthetical(label), []).append(major)

    def match(self, name: str) -> tuple[tuple[str, str], str]:
        label = major_key(name)
        if label in self.exact:
            return self.exact[label], ""
        base = without_parenthetical(label)
        if base in self.exact:
            return self.exact[base], ""
        if len(self.base.get(base, [])) == 1:
            return self.base[base][0], ""
        scores = sorted(
            ((SequenceMatcher(None, base, key).ratio(), key) for key in self.base), reverse=True,
        )
        if (scores and scores[0][0] >= 0.78 and (len(scores) == 1 or scores[0][0] - scores[1][0] >= 0.08)
                and len(self.base[scores[0][1]]) == 1):
            return self.base[scores[0][1]][0], "已按近似名称匹配专业，请核对。"
        return UNKNOWN_MAJOR, "未能唯一匹配专业，已导入，请核对专业名称。"


class StudentAuth:
    def __init__(self, path: Path) -> None:
        self.path = path

    @contextmanager
    def connection(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(self.path, timeout=30)) as conn:
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA foreign_keys = ON")
            if conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='students'").fetchone() is None:
                with conn:
                    conn.execute("BEGIN IMMEDIATE")
                    if conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='students'").fetchone() is None:
                        self.initialize(conn)
            with conn:
                yield conn

    @staticmethod
    def initialize(conn: sqlite3.Connection) -> None:
        conn.execute("""CREATE TABLE students (
            student_id TEXT PRIMARY KEY, name TEXT NOT NULL, major_id TEXT NOT NULL, major_name TEXT NOT NULL,
            class_name TEXT NOT NULL, password_hash TEXT NOT NULL, password_salt TEXT NOT NULL,
            must_change_password INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
        )""")
        conn.execute("""CREATE TABLE sessions (
            token_hash TEXT PRIMARY KEY, student_id TEXT NOT NULL REFERENCES students(student_id) ON DELETE CASCADE,
            expires_at TEXT NOT NULL
        )""")
        conn.execute("CREATE INDEX sessions_student_id ON sessions(student_id)")
        now = datetime.now(timezone.utc).isoformat()
        for profile in DEMO_STUDENTS:
            conn.execute("INSERT INTO students VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)",
                         (*profile, *new_credentials("suda2026"), now, now))

    def import_records(self, records: list, majors: list[CatalogMajorItem]) -> dict:
        matcher = RosterMajors(majors)
        prepared = {}
        warnings = []
        skipped = 0
        for index, row in enumerate(records, 1):
            fields = map_record(row)
            if not fields:
                skipped += 1
                warnings.append(f"第 {index} 条记录缺少必填字段或格式无效。")
                continue
            student_id, name, major, class_name, password = fields
            if student_id in prepared:
                skipped += 1
                warnings.append(f"第 {index} 条记录与本次导入中的学号重复，已跳过。")
                continue
            (major_id, major_name), warning = matcher.match(major)
            if warning:
                warnings.append(f"第 {index} 条记录{warning}")
            prepared[student_id] = (name, major_id, major_name, class_name, password)
        now = datetime.now(timezone.utc).isoformat()
        imported = updated = 0
        with self.connection() as conn:
            conn.execute("BEGIN IMMEDIATE")
            for student_id, (name, major_id, major_name, class_name, password) in prepared.items():
                exists = conn.execute("SELECT 1 FROM students WHERE student_id = ?", (student_id,)).fetchone()
                profile = (name, major_id, major_name, class_name)
                if not exists:
                    credentials = new_credentials(password or "suda" + student_id[-6:])
                    conn.execute("INSERT INTO students VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)",
                                 (student_id, *profile, *credentials, now, now))
                    imported += 1
                    continue
                conn.execute("""UPDATE students SET name=?, major_id=?, major_name=?, class_name=?, updated_at=?
                                WHERE student_id=?""", (*profile, now, student_id))
                if password:
                    self.set_credentials(conn, student_id, new_credentials(password), now, must_change=True)
                updated += 1
            total = conn.execute("SELECT COUNT(*) FROM students").fetchone()[0]
        return {"imported": imported, "updated": updated, "skipped": skipped, "total_roster": total,
                "warnings": warnings, "default_password_hint": PASSWORD_HINT}

    def login(self, student_id: str, password: str) -> dict | None:
        student_id = normalize("NFKC", student_id).strip()
        with self.connection() as conn:
            row = conn.execute(f"SELECT {PUBLIC_FIELDS}, password_hash, password_salt FROM students WHERE student_id = ?",
                               (student_id,)).fetchone()
            salt = bytes.fromhex(row["password_salt"]) if row else bytes(16)
            check = password_hash(password, salt)
            if row is None or not hmac.compare_digest(check, row["password_hash"]):
                return None
            token = secrets.token_urlsafe(32)
            now = datetime.now(timezone.utc)
            conn.execute("DELETE FROM sessions WHERE expires_at <= ?", (now.isoformat(),))
            # A concurrent password reset must invalidate the credentials checked above.
            insert = conn.execute("""INSERT INTO sessions
                SELECT ?, student_id, ? FROM students WHERE student_id=? AND password_hash=?""",
                (token_hash(token), (now + timedelta(days=7)).isoformat(), student_id, check))
            if not insert.rowcount:
                return None
            current = conn.execute(f"SELECT {PUBLIC_FIELDS} FROM students WHERE student_id = ?", (student_id,)).fetchone()
            return {"token": token, "student": student_profile(current)}

    @staticmethod
    def session_student(conn: sqlite3.Connection, token: str):
        return conn.execute(f"""SELECT {PUBLIC_FIELDS} FROM students
            WHERE student_id = (SELECT student_id FROM sessions WHERE token_hash=? AND expires_at>?)""",
            (token_hash(token), datetime.now(timezone.utc).isoformat())).fetchone()

    def me(self, token: str) -> dict | None:
        with self.connection() as conn:
            row = self.session_student(conn, token)
            return student_profile(row) if row else None

    def logout(self, token: str) -> None:
        with self.connection() as conn:
            conn.execute("DELETE FROM sessions WHERE token_hash = ?", (token_hash(token),))

    @staticmethod
    def set_credentials(conn, student_id, credentials, now, *, must_change=False, keep_token_hash=""):
        conn.execute("""UPDATE students SET password_hash=?, password_salt=?, must_change_password=?, updated_at=?
                        WHERE student_id=?""", (*credentials, int(must_change), now, student_id))
        conn.execute("DELETE FROM sessions WHERE student_id=? AND token_hash<>?", (student_id, keep_token_hash))

    def change_password(self, token: str, current: str, new: str) -> dict | None:
        with self.connection() as conn:
            conn.execute("BEGIN IMMEDIATE")
            row = self.session_student(conn, token)
            if row is None:
                return None
            student_id = row["student_id"]
            credentials = conn.execute("SELECT password_hash, password_salt FROM students WHERE student_id=?",
                                       (student_id,)).fetchone()
            if not hmac.compare_digest(password_hash(current, bytes.fromhex(credentials["password_salt"])),
                                       credentials["password_hash"]):
                return None
            self.set_credentials(conn, student_id, new_credentials(new), datetime.now(timezone.utc).isoformat(),
                                 keep_token_hash=token_hash(token))
            return {**student_profile(row), "must_change_password": False}

    def summary(self) -> dict:
        with self.connection() as conn:
            rows = conn.execute("""SELECT major_id, major_name, COUNT(*) AS count FROM students
                                   GROUP BY major_id, major_name ORDER BY count DESC, major_id""").fetchall()
            # Count classes without exposing their names, even for nonstandard imported labels.
            classes = conn.execute("SELECT COUNT(DISTINCT class_name) FROM students").fetchone()[0]
            return {"total_students": sum(row["count"] for row in rows), "by_major": [dict(row) for row in rows],
                    "by_class_count": classes}


def map_record(row: object) -> tuple[str, str, str, str, str] | None:
    if not isinstance(row, dict):
        return None
    values = {major_key(str(key)).replace("-", "_"): value for key, value in row.items()}
    fields = []
    for field, aliases in HEADER_ALIASES.items():
        value = next((values[alias] for alias in aliases if alias in values), "")
        if type(value) is int and field == "student_id":
            value = str(value)
        if value is None and field == "password":
            value = ""
        if (not isinstance(value, str) or len(value) > (256 if field == "password" else 120)
                or any(0xD800 <= ord(char) <= 0xDFFF for char in value)):
            return None
        if field != "password":
            value = value.strip()
            if not value or any(ord(char) < 32 for char in value):
                return None
        elif not value.strip():
            value = ""
        fields.append(value)
    fields[0] = normalize("NFKC", fields[0])
    if not STUDENT_ID.fullmatch(fields[0]):
        return None
    return tuple(fields)


def read_roster(content_type: str, body: bytes) -> list:
    try:
        if content_type.split(";", 1)[0].strip().lower() == "application/json":
            payload = json.loads(body.decode("utf-8-sig"))
        elif content_type.lower().startswith("multipart/form-data;"):
            message = BytesParser(policy=policy.default).parsebytes(
                b"Content-Type: " + content_type.encode("ascii") + b"\r\nMIME-Version: 1.0\r\n\r\n" + body)
            if message.defects or not message.is_multipart():
                raise RosterFormatError("无法识别上传文件。")
            files = [part for part in message.iter_parts() if part.get_filename()]
            if len(files) != 1:
                raise RosterFormatError("请上传一份名单文件。")
            file = files[0]
            raw = file.get_payload(decode=True)
            extension = Path(file.get_filename()).suffix.lower()
            if extension == ".xlsx":
                payload = tabular_records(xlsx_rows(raw))
            elif extension in {".csv", ".tsv"}:
                text = raw.decode("utf-8-sig")
                payload = tabular_records(csv.reader(io.StringIO(text), delimiter="\t" if extension == ".tsv" else ","))
            elif extension == ".json":
                payload = json.loads(raw.decode("utf-8-sig"))
            else:
                raise RosterFormatError("请上传 CSV、TSV、JSON 或 XLSX 文件。")
        else:
            raise RosterFormatError("请提交 JSON 或上传一份名单文件。")
    except RosterFormatError:
        raise
    except (ValueError, TypeError, csv.Error, ET.ParseError, BadZipFile, KeyError, RuntimeError):
        raise RosterFormatError("名单格式无效或文件已损坏。") from None
    if isinstance(payload, dict):
        if payload.get("default_password_rule", "suda_last6") != "suda_last6":
            raise RosterFormatError("初始密码规则须为 suda_last6。")
        payload = payload.get("records")
    if not isinstance(payload, list) or len(payload) > MAX_ROSTER_ROWS:
        raise RosterFormatError(f"名单须为记录数组，且每次最多导入 {MAX_ROSTER_ROWS} 条。")
    return payload


def tabular_records(rows) -> list:
    rows = iter(rows)
    headers = next((row for row in rows if any(row)), [])
    normalized = {major_key(str(value)).replace("-", "_") for value in headers}
    if any(not normalized.intersection(aliases) for field, aliases in HEADER_ALIASES.items() if field != "password"):
        raise RosterFormatError("名单表头须包含学号、姓名、专业、班级。")
    result = []
    for row in rows:
        if any(row):
            result.append(dict(zip(headers, row)))
            if len(result) > MAX_ROSTER_ROWS:
                raise RosterFormatError(f"每次最多导入 {MAX_ROSTER_ROWS} 条记录。")
    return result


def xlsx_rows(raw: bytes):
    ns = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
    rel_ns = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
    with ZipFile(io.BytesIO(raw)) as archive:
        remaining = MAX_UPLOAD_BYTES * 2

        def xml(name):
            nonlocal remaining
            if archive.getinfo(name).file_size > MAX_UPLOAD_BYTES:
                raise RosterFormatError("XLSX 工作表过大。")
            limit = min(MAX_UPLOAD_BYTES, remaining)
            if limit <= 0:
                raise RosterFormatError("XLSX 工作表过大。")
            with archive.open(name) as stream:
                content = stream.read(limit + 1)
            if len(content) > limit:
                raise RosterFormatError("XLSX 工作表过大。")
            remaining -= len(content)
            if re.search(rb"<!\s*(?:DOCTYPE|ENTITY)", content, re.I) or b"\0" in content:
                raise RosterFormatError("XLSX 含不支持的 XML。")
            return ET.fromstring(content)

        workbook = xml("xl/workbook.xml")
        first_sheet = workbook.find(f"{ns}sheets/{ns}sheet")
        if first_sheet is None:
            raise RosterFormatError("XLSX 中没有工作表。")
        relationship_id = first_sheet.get(f"{rel_ns}id")
        relationships = xml("xl/_rels/workbook.xml.rels")
        sheet = next((rel.get("Target") for rel in relationships if rel.get("Id") == relationship_id
                      and rel.get("Type", "").endswith("/worksheet") and rel.get("TargetMode") != "External"), None)
        if not sheet:
            raise RosterFormatError("无法读取 XLSX 工作表。")
        sheet = posixpath.normpath(sheet.lstrip("/") if sheet.startswith("/") else f"xl/{sheet}")
        if not sheet.startswith("xl/worksheets/"):
            raise RosterFormatError("XLSX 工作表路径无效。")

        def cell_text(element):
            return (element.findtext(f"{ns}t", "") or
                    "".join(run.findtext(f"{ns}t", "") for run in element.findall(f"{ns}r"))) if element is not None else ""

        shared = [cell_text(entry) for entry in xml("xl/sharedStrings.xml")] if "xl/sharedStrings.xml" in archive.namelist() else []
        for row in xml(sheet).findall(f"{ns}sheetData/{ns}row"):
            cells = {}
            for cell in row.findall(f"{ns}c"):
                address = re.fullmatch(r"([A-Z]{1,3})[1-9]\d*", cell.get("r", ""))
                if address is None:
                    continue
                col = 0
                for letter in address[1]:
                    col = col * 26 + ord(letter) - ord("A") + 1
                if col > 256:
                    continue
                content = cell.findtext(f"{ns}v", "")
                if cell.get("t") == "s":
                    if len(content) > 8 or not content.isdecimal() or int(content) >= len(shared):
                        raise RosterFormatError("XLSX 共享字符串无效。")
                    content = shared[int(content)]
                elif cell.get("t") == "inlineStr":
                    content = cell_text(cell.find(f"{ns}is"))
                if cell.find(f"{ns}f") is None:
                    cells[col] = content
            if cells:
                yield [cells.get(index, "") for index in range(1, max(cells) + 1)]


def template_csv() -> bytes:
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(("学号", "姓名", "专业", "班级"))
    writer.writerows((student_id, name, major, class_name) for student_id, name, _, major, class_name in DEMO_STUDENTS)
    return output.getvalue().encode("utf-8-sig")
