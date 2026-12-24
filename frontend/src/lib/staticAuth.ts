import type { CatalogMajorItem, RosterSummaryResponse, StudentAccount, StudentImportResult } from "@/types/api";
import { majorKey, searchKey } from "./matching";
import { staticDemoApi } from "./staticDemo";
import { passwordHash, randomHex, sameHash } from "./staticPassword";
import { parseRoster, rosterFields } from "./staticRoster";
import { demoPassword, demoStudents } from "./studentDemoAccounts";

const rosterKey = "soopath-demo-roster-v9";
const sessionKey = "soopath-demo-student-session-v9";
const passwordHint = "未提供初始密码时使用 suda 加学号后 6 位。学号不足 6 位时使用完整学号。";
const week = 7 * 24 * 60 * 60 * 1000;
type Credentials = { salt: string; hash: string };
type StoredStudent = StudentAccount & Credentials;
type Session = { studentId: string; salt: string; expires: number };
let initializing: Promise<StoredStudent[]> | undefined;

function readRoster(): StoredStudent[] | undefined {
  const raw = localStorage.getItem(rosterKey);
  if (!raw) return;
  try {
    const rows: unknown = JSON.parse(raw);
    if (!Array.isArray(rows) || !rows.every((row) => row && typeof row.student_id === "string" &&
      /^[0-9a-f]{32}$/.test(row.salt) && /^[0-9a-f]{64}$/.test(row.hash))) throw new Error();
    return rows;
  } catch { throw new Error("本机学生名单无法读取，请检查浏览器存储。"); }
}

function writeRoster(rows: StoredStudent[]) {
  try { localStorage.setItem(rosterKey, JSON.stringify(rows)); }
  catch { throw new Error("本机存储不可用或空间不足，无法保存学生名单。"); }
}

function withRosterLock<T>(update: () => T): Promise<T> {
  return navigator.locks ? navigator.locks.request(rosterKey, () => update()) : Promise.resolve().then(update);
}

async function credentials(password: string): Promise<Credentials> {
  const salt = randomHex(16);
  return { salt, hash: await passwordHash(password, salt) };
}

function seedRoster() {
  return initializing ??= Promise.all(demoStudents.map(async (row) => ({
    ...row, must_change_password: false, ...await credentials(demoPassword),
  }))).then((seed) => withRosterLock(() => {
    const existing = readRoster();
    if (existing) return existing;
    writeRoster(seed);
    return seed;
  })).finally(() => { initializing = undefined; });
}

function getRoster() {
  return readRoster() ?? seedRoster();
}

function session(): Session | null {
  try {
    const stored: Session | null = JSON.parse(sessionStorage.getItem(sessionKey) ?? "null");
    if (stored && stored.expires > Date.now()) return stored;
    sessionStorage.removeItem(sessionKey);
  } catch { /* A broken or unavailable session is logged out. */ }
  return null;
}

function findSession(rows: StoredStudent[], current: Session | null) {
  return current ? rows.find((row) => row.student_id === current.studentId && row.salt === current.salt) : undefined;
}

function publicAccount(row: StoredStudent): StudentAccount {
  return { student_id: row.student_id, name: row.name, major_id: row.major_id, major_name: row.major_name,
    class_name: row.class_name, must_change_password: row.must_change_password };
}

// Same ratio as the backend for short major labels: recursively score longest matching spans.
function similarity(left: string, right: string) {
  function count(text: string, label: string): number {
    let longest = 0, textStart = 0, labelStart = 0;
    let previous = new Uint16Array(label.length + 1);
    let current = new Uint16Array(label.length + 1);
    for (let i = 1; i <= text.length; i++) {
      for (let j = 1; j <= label.length; j++) {
        current[j] = text[i - 1] === label[j - 1] ? previous[j - 1] + 1 : 0;
        if (current[j] > longest) {
          longest = current[j];
          textStart = i - longest;
          labelStart = j - longest;
        }
      }
      [previous, current] = [current, previous];
    }
    return longest ? count(text.slice(0, textStart), label.slice(0, labelStart)) + longest +
      count(text.slice(textStart + longest), label.slice(labelStart + longest)) : 0;
  }
  return 2 * count(left, right) / (left.length + right.length || 1);
}

function matchMajors(majors: CatalogMajorItem[]) {
  const exact = new Map(majors.map((row) => [searchKey(row.major_name), row]));
  const bases = new Map<string, CatalogMajorItem[]>();
  for (const row of Array.from(exact.values())) {
    const key = majorKey(row.major_name);
    bases.set(key, [...bases.get(key) ?? [], row]);
  }
  return (name: string) => {
    const base = majorKey(name);
    const match = exact.get(searchKey(name)) ?? exact.get(base) ??
      (bases.get(base)?.length === 1 ? bases.get(base)?.[0] : undefined);
    if (match) return { major_id: match.major_id, major_name: match.major_name, warning: "" };
    const ranking = Array.from(bases, ([label, rows]) => ({ rows, score: similarity(base, label) }))
      .sort((a, b) => b.score - a.score);
    const [first, second] = ranking;
    if (first && first.score >= 0.78 && (!second || first.score - second.score >= 0.08) && first.rows.length === 1) {
      const { major_id, major_name } = first.rows[0];
      return { major_id, major_name, warning: "已按近似名称匹配专业，请核对。" };
    }
    return { major_id: "", major_name: "未匹配专业", warning: "未能唯一匹配专业，已导入，请核对专业名称。" };
  };
}

export const staticAuth = {
  async login(studentId: string, password: string): Promise<StudentAccount> {
    const id = studentId.normalize("NFKC").trim();
    const wrong = "学号或密码错误。";
    if (!id || id.length > 40 || !password || Array.from(password).length > 256) throw new Error(wrong);
    const row = (await getRoster()).find((student) => student.student_id === id);
    const hash = await passwordHash(password, row?.salt ?? "0".repeat(32));
    if (!row || !sameHash(hash, row.hash)) throw new Error(wrong);
    const latest = readRoster()?.find((student) => student.student_id === id && student.salt === row.salt);
    if (!latest) throw new Error(wrong);
    sessionStorage.setItem(sessionKey, JSON.stringify({ studentId: id, salt: row.salt, expires: Date.now() + week }));
    return publicAccount(latest);
  },

  async me(): Promise<StudentAccount | null> {
    const current = session();
    const row = current ? findSession(readRoster() ?? [], current) : undefined;
    if (!row && current) sessionStorage.removeItem(sessionKey);
    return row ? publicAccount(row) : null;
  },

  async logout() {
    sessionStorage.removeItem(sessionKey);
  },

  async changePassword(current: string, next: string): Promise<StudentAccount> {
    if (Array.from(next).length < 6 || Array.from(next).length > 256) throw new Error("新密码须为 6–256 个字符。");
    const active = session();
    const row = findSession(readRoster() ?? [], active);
    const invalid = "会话已失效或当前密码错误。";
    if (!active || !row || !sameHash(await passwordHash(current, row.salt), row.hash)) throw new Error(invalid);
    const nextCredentials = await credentials(next);
    return withRosterLock(() => {
      const latest = readRoster() ?? [];
      const account = findSession(latest, active);
      if (!account || session()?.salt !== active.salt) throw new Error(invalid);
      const updated = { ...account, ...nextCredentials, must_change_password: false };
      writeRoster(latest.map((student) => student === account ? updated : student));
      sessionStorage.setItem(sessionKey, JSON.stringify({ ...active, salt: updated.salt }));
      return publicAccount(updated);
    });
  },

  async importRoster(file: File): Promise<StudentImportResult> {
    const records = await parseRoster(file);
    const { majors } = await staticDemoApi.getMajorsCatalog();
    const existing = new Map((await getRoster()).map((row) => [row.student_id, row]));
    const match = matchMajors(majors);
    const seen = new Set<string>();
    const warnings: string[] = [];
    let skipped = 0;
    const prepared: { reset: boolean; student: StoredStudent }[] = [];
    for (let index = 0; index < records.length; index++) {
      const record = records[index];
      const fields = rosterFields(record);
      if (!fields || seen.has(fields[0])) {
        skipped++;
        warnings.push("第 " + (index + 1) + " 条记录" + (fields ? "与本次导入中的学号重复，已跳过。" : "缺少必填字段或格式无效。"));
        continue;
      }
      const [student_id, name, major, class_name, password] = fields;
      seen.add(student_id);
      const { major_id, major_name, warning } = match(major);
      if (warning) warnings.push("第 " + (index + 1) + " 条记录" + warning);
      const prior = existing.get(student_id);
      const auth = !prior || password
        ? await credentials(password || "suda" + student_id.slice(-6))
        : { salt: prior.salt, hash: prior.hash };
      prepared.push({ reset: Boolean(password), student: {
        student_id, name, class_name, major_id, major_name, must_change_password: true,
        ...auth,
      } });
    }
    return withRosterLock(() => {
      const latest = new Map((readRoster() ?? []).map((row) => [row.student_id, row]));
      let imported = 0, updated = 0;
      for (const { student, reset } of prepared) {
        const previous = latest.get(student.student_id);
        if (previous) updated++;
        else imported++;
        latest.set(student.student_id, previous && !reset ? { ...student, salt: previous.salt,
          hash: previous.hash, must_change_password: previous.must_change_password } : student);
      }
      writeRoster(Array.from(latest.values()));
      return { imported, updated, skipped, total_roster: latest.size, warnings, default_password_hint: passwordHint };
    });
  },

  async rosterSummary(): Promise<RosterSummaryResponse> {
    const rows = await getRoster();
    const grouped = new Map<string, RosterSummaryResponse["by_major"][number]>();
    for (const { major_id, major_name } of rows) {
      const group = grouped.get(major_id) ?? { major_id, major_name, count: 0 };
      group.count++;
      grouped.set(major_id, group);
    }
    return { total_students: rows.length,
      by_major: Array.from(grouped.values()).sort((a, b) => b.count - a.count || (a.major_id < b.major_id ? -1 : 1)),
      by_class_count: new Set(rows.map((row) => row.class_name)).size };
  },

  downloadTemplateCsv() {
    const rows = demoStudents.map(({ student_id, name, major_name, class_name }) => [student_id, name, major_name, class_name].join(","));
    return new Blob(["\ufeff学号,姓名,专业,班级\r\n" + rows.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
  },
};
