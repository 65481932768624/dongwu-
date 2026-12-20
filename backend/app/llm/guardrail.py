import re
from collections import Counter
from threading import Lock
from unicodedata import normalize
from urllib.parse import parse_qsl, unquote, urlsplit, urlunsplit

PAY_MODIFIER = r"(?:约莫|大约|大概|大致|约为|约|将近|接近|左右|上下|[:=\s])"
MONEY_START = r"[¥$￥\d零一二两三四五六七八九十百千万]"

COMMERCIAL_SALARY = re.compile(
    r"薪[\s资酬水金俸级]{0,3}(?:资|酬|水|金|俸|级)|(?:月|年|日|周|时|起|底|基本|税前|税后|实习|总)薪"
    r"|工\s*资|薪金|薪俸|劳务报酬|劳动报酬|工资待遇|总包|年包|年终奖"
    rf"|(?:月|年|日)(?:收入|入账|入(?={PAY_MODIFIER}*{MONEY_START}))"
    rf"|每小时{PAY_MODIFIER}*{MONEY_START}"
    rf"|(?:到手|税前|税后)(?={PAY_MODIFIER}*{MONEY_START})|\d+\s*薪"
    r"|\b(?:salar(?:y|ies)|wages?|payroll|pay\s*(?:grade|band|range|rate|scale|package)|base\s*pay|"
    r"compensation|remuneration|take[- ]home pay|stipends?|earnings|paid\s+per)\b",
    re.IGNORECASE,
)
SALARY_TERMS = re.compile(
    COMMERCIAL_SALARY.pattern
    + r"|(?<![\w.])\d+(?:\.\d+)?\s*k\s*[-~～–—]\s*\d+(?:\.\d+)?\s*k\b"
    + rf"|\d+(?:\.\d+)?{PAY_MODIFIER}*(?:k|w|千|万|元|人民币){PAY_MODIFIER}*(?:[/／每]月|[/／每]年|[/／每]小时|monthly|annually)",
    re.IGNORECASE,
)
PHONE_SEPARATOR = r"[ \t().\-‐‑–\u200b\u200c\u200d]*"
PHONE = re.compile(
    rf"(?<![A-Za-z0-9])(?:(?:\+86|0086){PHONE_SEPARATOR})?1{PHONE_SEPARATOR}[3-9]"
    rf"(?:{PHONE_SEPARATOR}[0-9]){{9}}(?![A-Za-z0-9])"
)
LABELED_STUDENT_ID = re.compile(r"(学号(?:是|为)?\s*[:=]?\s*)([0-9](?:[ \t\-‐‑–]*[0-9]){7,11})(?![ \t\-‐‑–]*[0-9])")
STUDENT_ID = re.compile(r"(?<![A-Za-z0-9])[0-9]{8,12}(?![A-Za-z0-9])")
CONTACT_NAME = re.compile(
    r"(联系人\s*[:=]?\s*|(?:联系|本人|学生|同学)(?:\s*[:=]\s*|[ \t]+)|"
    r"(?:^|(?<=[,，。;；\r\n]))[ \t]*本人(?=[\u3400-\u9fff]{2,4}(?![\u3400-\u9fff])))"
    r"[\u3400-\u9fff]{2,4}"
)
EMAIL = re.compile(
    r"[A-Za-z0-9_+%-]+(?:\.[A-Za-z0-9_+%-]+)*@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,63}(?![A-Za-z0-9-])"
)
NAME = re.compile(
    r"((?:我叫|姓名(?:是|为|(?=\s*[:=])|(?=[\u3400-\u9fff])))[ \t]*[:=]?[ \t]*[「『“\"']?)"
    r"((?!(?:和|及|与|填写|一栏|字段|信息|加密|脱敏))"
    r"[\u3400-\u9fff](?:(?!(?:同学|老师|来自|今年|目前|现在|想|请|可以|希望|正在|是|在|的|学号|手机|邮箱|邮件))"
    r"[\u3400-\u9fff·]){1,7}|[A-Za-z][A-Za-z'-]*(?:[ \t]+[A-Z][A-Za-z'-]*)*)"
)
INTRO_NAME = re.compile(
    r"(我是[ \t]*[「『“\"']?)"
    r"((?!(?:大[一二三四五]|新生|学生|本科|硕士|博士|研一|研二|零基础|小白|新手|文科|理科|工科|商科|金融|中文|计科|苏大|转专业|在读|普通|应届|跨考|迷茫|准备|想要|打算|外院|传媒|材料))"
    r"[\u3400-\u9fff]{2,4}?)(?=大[一二三四五1-5]|同学|老师|来自|今年|目前|现在|学号|手机|邮箱|[（(，,。！？!?；;、\s」』”\"']|$)"
)
MAJOR_SUFFIX = re.compile(r"(?:学|工程|技术|科学|管理|设计|教育|医学|艺术|专业)$")
PRIVATE_URL_KEY = re.compile(r"email|mail|phone|mobile|tel|student.?id|name|token|secret|password|session|credential|auth|学号|姓名|邮箱|手机", re.I)
CLAUSE = re.compile(r"(?:\d,\d|[^,，。！？!?；;\r\n])+|[。！？!?\r\n]")
AMOUNT = re.compile(
    r"(?:[¥$]\s*\d[\d,.]*|\d[\d,.]*\s*(?:[kw](?![a-z])|[千万元块]|人民币|rmb\b|usd\b)"
    r"|[零一二两三四五六七八九十百千万]+\s*[元块万](?!别|不要|不能|不可))",
    re.IGNORECASE,
)
PAY_CONTEXT = re.compile(r"按月|每月|实习|转正|试用期|待遇|报酬|岗位|每小时|薪|招聘|offer|开价|给到|月给|校招给", re.I)
BARE_AMOUNT = r"\d[\d,.]{2,}(?![\d,.])(?!\s*(?:学分|学时|小时|分钟|个?月|年|周|天|人|项|次|门|名|份|字))"
BARE_PAY = re.compile(
    rf"(?:{PAY_CONTEXT.pattern})(?:期间|工资|待遇|发放|给到?|开到|可达|是|为|{PAY_MODIFIER})*{BARE_AMOUNT}", re.I
)
LEADING_AMOUNT = re.compile(rf"{PAY_MODIFIER}*(?:{AMOUNT.pattern}|{BARE_AMOUNT})", re.IGNORECASE)
ACADEMIC_AID = re.compile(
    r"奖学金|助学金|助学贷款|困难补助|学费减免|学费补偿|贷款代偿|资助标准|分档标准|贴息|国家教育资助|勤工助学|退役士兵.*资助"
)
COMMERCIAL_CONTEXT = re.compile(r"薪|工\s*资|总包|年包|实习|转正|试用期|岗位|每小时|招聘|offer|开价|给到|月给|校招给", re.I)
ACADEMIC_FIELDS = {
    "amount_reference", "scholarships", "financial_aid", "amount_or_standard", "loan_limit",
    "scholarships_meta", "national_standard_update_2024_2026", "work_study",
}
SALARY_REDACTION = "[相关内容已隐藏]"
PHONE_REDACTION = "[已脱敏手机号]"
STUDENT_ID_REDACTION = "[已脱敏学号]"
EMAIL_REDACTION = "[已脱敏邮箱]"
NAME_REDACTION = "[已脱敏姓名]"


class Guardrail:
    def __init__(self) -> None:
        self._counts: Counter[str] = Counter()
        self._lock = Lock()

    def filter_text(self, text: str, *, audit: bool = True, free_text: bool = True,
                    major_names=(), preserve_scholarship: bool = False) -> tuple[str, bool]:
        normalized = normalize("NFKC", text)
        filtered = normalized
        student_ids = emails = names = 0
        if free_text:
            filtered, emails = EMAIL.subn(EMAIL_REDACTION, filtered)
            filtered, student_ids = LABELED_STUDENT_ID.subn(r"\g<1>" + STUDENT_ID_REDACTION, filtered)
        filtered, phones = PHONE.subn(PHONE_REDACTION, filtered)
        if free_text:
            filtered, unlabeled_ids = STUDENT_ID.subn(STUDENT_ID_REDACTION, filtered)
            student_ids += unlabeled_ids
            filtered, names = NAME.subn(r"\g<1>" + NAME_REDACTION, filtered)
            filtered, contact_names = CONTACT_NAME.subn(r"\g<1>" + NAME_REDACTION, filtered)
            names += contact_names
            intro_names = 0

            def redact_intro(match):
                nonlocal intro_names
                if MAJOR_SUFFIX.search(match[2]) or match[2] in major_names:
                    return match[0]
                intro_names += 1
                return match[1] + NAME_REDACTION

            filtered = INTRO_NAME.sub(redact_intro, filtered)
            names += intro_names

        salaries = 0
        previous_pay_context = False
        aid_context = preserve_scholarship

        def redact_salary(match: re.Match[str]) -> str:
            nonlocal salaries, previous_pay_context, aid_context
            part = match[0]
            if part in "。！？!?\r\n":
                previous_pay_context = False
                aid_context = preserve_scholarship
                return part
            detached_pay = previous_pay_context and bool(LEADING_AMOUNT.match(part.lstrip()))
            if COMMERCIAL_SALARY.search(part) or COMMERCIAL_CONTEXT.search(part) or detached_pay:
                aid_context = False
            elif ACADEMIC_AID.search(part):
                aid_context = True
            if aid_context:
                previous_pay_context = False
                return part
            pay_context = bool(PAY_CONTEXT.search(part))
            salary_term = bool(SALARY_TERMS.search(part))
            amount = bool(AMOUNT.search(part))
            bare_pay = bool(BARE_PAY.search(part))
            previous_pay_context = (pay_context or salary_term) and not (amount or bare_pay)
            if salary_term or (pay_context and amount) or bare_pay or detached_pay:
                salaries += 1
                return SALARY_REDACTION
            return part

        filtered = CLAUSE.sub(redact_salary, filtered)
        if not (phones or student_ids or emails or names or salaries):
            return text, True
        if audit:
            with self._lock:
                self._counts.update(phone_blocked=phones, student_id_blocked=student_ids, email_blocked=emails,
                                    name_blocked=names, salary_blocked=salaries)
        return filtered, False

    def filter_fields(self, value, *, major_names=()):
        """Clean a validated request or response tree and report whether any value changed."""
        if isinstance(value, str):
            return self.filter_text(value, major_names=major_names)
        if isinstance(value, list):
            entries = [self.filter_fields(item, major_names=major_names) for item in value]
            return [item for item, _ in entries], all(passed for _, passed in entries)
        if isinstance(value, dict):
            entries = {key: self.filter_fields(item, major_names=major_names) for key, item in value.items()}
            return {key: item for key, (item, _) in entries.items()}, all(passed for _, passed in entries.values())
        return value, True

    def filter_url(self, value: str, *, audit: bool = True) -> tuple[str, bool]:
        if not value:
            return "", True
        try:
            url = urlsplit(value)
            if url.scheme not in ("http", "https") or not url.hostname:
                return "", False
            if url.username is not None or url.password is not None:
                return "", False
        except ValueError:
            return "", False
        def decoded(value):
            while (next_value := unquote(value)) != value:
                value = next_value
            return value

        if not self.filter_text(decoded(url.netloc + url.path), audit=audit)[1]:
            return "", False
        query_passed = all(
            not PRIVATE_URL_KEY.search(decoded(key)) and self.filter_text(f"{decoded(key)}={decoded(item)}", audit=audit)[1]
            for key, item in parse_qsl(url.query, keep_blank_values=True)
        ) and self.filter_text(decoded(url.query), audit=audit)[1]
        fragment = decoded(url.fragment)
        fragment_passed = not PRIVATE_URL_KEY.search(fragment) and self.filter_text(fragment, audit=audit)[1]
        if query_passed and fragment_passed:
            return value, True
        return urlunsplit(url._replace(query=url.query if query_passed else "", fragment=url.fragment if fragment_passed else "")), False

    def clean_data(self, value, *, preserve_scholarship: bool = False, free_text: bool = False):
        """Sanitize source data while preserving catalog IDs, scholarship tiers, and public contact fields."""
        if isinstance(value, str):
            return self.filter_text(value, audit=False, free_text=free_text,
                                    preserve_scholarship=preserve_scholarship)[0]
        if type(value) is int and PHONE.fullmatch(str(value)):
            return PHONE_REDACTION
        if isinstance(value, list):
            return [self.clean_data(item, preserve_scholarship=preserve_scholarship, free_text=free_text) for item in value]
        if isinstance(value, dict):
            return {
                self.clean_data(key, free_text=free_text): self.filter_url(item, audit=False)[0]
                if isinstance(item, str) and item.lower().startswith(("http://", "https://")) else self.clean_data(
                    item,
                    preserve_scholarship=preserve_scholarship or not free_text and key in ACADEMIC_FIELDS,
                    free_text=free_text,
                )
                for key, item in value.items()
                if not SALARY_TERMS.search(normalize("NFKC", key.replace("_", " ")))
                and not (free_text and re.search(r"待遇|报酬|(?:^|_)pay(?:_|$)", key, re.I))
            }
        return value

    def flag_ungrounded_output(self) -> None:
        with self._lock:
            self._counts["hallucination_flagged"] += 1

    def summary(self) -> dict[str, int | str]:
        with self._lock:
            return {
                "salary_blocked": self._counts["salary_blocked"],
                "phone_blocked": self._counts["phone_blocked"],
                "student_id_blocked": self._counts["student_id_blocked"],
                "email_blocked": self._counts["email_blocked"],
                "name_blocked": self._counts["name_blocked"],
                "hallucination_flagged": self._counts["hallucination_flagged"],
                "status": "护栏运行中",
            }
