import re
from collections import Counter
from threading import Lock
from unicodedata import normalize

SALARY_TERMS = re.compile(
    r"薪[\s资酬水金俸级]{0,3}(?:资|酬|水|金|俸|级)|(?:月|年|日|周|时|起|底|基本|税前|税后|实习|总)薪"
    r"|工\s*资|薪金|薪俸|劳务报酬|劳动报酬|工资待遇|总包|年包|年终奖"
    r"|(?:月|年|日)(?:收入|入账|入(?=\s*[¥$￥\d零一二两三四五六七八九十百千万]))"
    r"|每小时\s*[¥$￥\d零一二两三四五六七八九十百千万]+\s*(?:元|块|k|w)?"
    r"|(?:到手|税前|税后)(?=\s*[¥$￥\d零一二两三四五六七八九十百千万])|\d+\s*薪"
    r"|\b(?:salar(?:y|ies)|wages?|payroll|pay\s*(?:grade|band|range|rate|scale|package)|base\s*pay|"
    r"compensation|remuneration|take[- ]home pay|stipends?|earnings|paid\s+per)\b"
    r"|\d+(?:\.\d+)?\s*(?:k|w|千|万|元|人民币)\s*(?:[/／每]月|[/／每]年|[/／每]小时|monthly|annually)",
    re.IGNORECASE,
)
PHONE_SEPARATOR = r"[ \t().\-‐‑–\u200b\u200c\u200d]*"
PHONE = re.compile(
    rf"(?<![A-Za-z0-9])(?:(?:\+86|0086){PHONE_SEPARATOR})?1{PHONE_SEPARATOR}[3-9]"
    rf"(?:{PHONE_SEPARATOR}[0-9]){{9}}(?![A-Za-z0-9])"
)
LABELED_STUDENT_ID = re.compile(r"(学号(?:是|为)?\s*[:=]?\s*)([0-9](?:[ \t\-‐‑–]*[0-9]){9,11})(?![0-9])")
STUDENT_ID = re.compile(r"(?<![A-Za-z0-9])[0-9]{10,12}(?![A-Za-z0-9])")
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
    r"((?!(?:大一|大二|大三|大四|新生|学生|本科|硕士|博士|研一|研二|零基础|小白|新手|文科|理科|工科|商科|法学|金融|数学|中文|计科|人工|智能|苏大|转专业|在读|普通|应届|跨考|迷茫|准备|想要|打算|外院|传媒|物理|化学|材料|医学|药学|艺术|建筑))"
    r"[\u3400-\u9fff]{2,3})(?=[，,。！？!?\s」』”\"']|$)"
)
CLAUSE = re.compile(r"(?:\d,\d|[^,，。！？!?；;\r\n])+")
AMOUNT = re.compile(
    r"(?:[¥$]\s*\d[\d,.]*|\d[\d,.]*\s*(?:[kw](?![a-z])|[千万元块]|人民币|rmb\b|usd\b)"
    r"|[零一二两三四五六七八九十百千万]+\s*[元块万])",
    re.IGNORECASE,
)
PAY_CONTEXT = re.compile(r"按月|每月|实习|转正|试用期|待遇")
BARE_AMOUNT = r"\d[\d,.]{2,}(?![\d,.])(?!\s*(?:学分|学时|小时|分钟|个?月|年|周|天|人|项|次|门|名|份|字))"
BARE_PAY = re.compile(
    rf"(?:{PAY_CONTEXT.pattern})(?:期间|工资|待遇|发放|给到?|开到|大约|约|可达|是|为|[:=\s])*{BARE_AMOUNT}"
)
LEADING_AMOUNT = re.compile(rf"(?:{AMOUNT.pattern}|{BARE_AMOUNT})", re.IGNORECASE)
ACADEMIC_AMOUNT = re.compile(
    r"(?:奖学金|助学金)(?:标准|金额|额度|为|是|[:：\s])*$"
)
SALARY_REDACTION = "[相关内容已隐藏]"
PHONE_REDACTION = "[已脱敏手机号]"
STUDENT_ID_REDACTION = "[已脱敏学号]"
EMAIL_REDACTION = "[已脱敏邮箱]"
NAME_REDACTION = "[已脱敏姓名]"


class Guardrail:
    def __init__(self) -> None:
        self._counts: Counter[str] = Counter()
        self._lock = Lock()

    def filter_text(self, text: str, *, audit: bool = True, free_text: bool = True) -> tuple[str, bool]:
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
            filtered, intro_names = INTRO_NAME.subn(r"\g<1>" + NAME_REDACTION, filtered)
            names += intro_names

        salaries = 0
        previous_pay_context = False

        def redact_salary(match: re.Match[str]) -> str:
            nonlocal salaries, previous_pay_context
            part = match[0]
            if re.search(r"奖学金|助学金", part) and not re.search(r"薪|工资|实习|转正|试用期|岗位|年包|总包|每小时", part):
                previous_pay_context = False
                return part
            pay_context = bool(PAY_CONTEXT.search(part))
            salary_term = bool(SALARY_TERMS.search(part))
            amount = any(not ACADEMIC_AMOUNT.search(part[:item.start()]) for item in AMOUNT.finditer(part))
            bare_pay = bool(BARE_PAY.search(part))
            detached_pay = previous_pay_context and bool(LEADING_AMOUNT.match(part.lstrip()))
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

    def filter_fields(self, value):
        """Clean a validated request or response tree and report whether any value changed."""
        if isinstance(value, str):
            return self.filter_text(value)
        if isinstance(value, list):
            entries = [self.filter_fields(item) for item in value]
            return [item for item, _ in entries], all(passed for _, passed in entries)
        if isinstance(value, dict):
            entries = {key: self.filter_fields(item) for key, item in value.items()}
            return {key: item for key, (item, _) in entries.items()}, all(passed for _, passed in entries.values())
        return value, True

    def clean_data(self, value, *, preserve_scholarship: bool = False):
        """Sanitize source data while preserving catalog IDs, scholarship tiers, and public contact fields."""
        if isinstance(value, str):
            if preserve_scholarship:
                return PHONE.sub(PHONE_REDACTION, value)
            return self.filter_text(value, audit=False, free_text=False)[0]
        if type(value) is int and PHONE.fullmatch(str(value)):
            return PHONE_REDACTION
        if isinstance(value, list):
            return [self.clean_data(item, preserve_scholarship=preserve_scholarship) for item in value]
        if isinstance(value, dict):
            return {
                self.clean_data(key): self.clean_data(
                    item,
                    preserve_scholarship=preserve_scholarship or key in ("amount_reference", "scholarships"),
                )
                for key, item in value.items()
                if not SALARY_TERMS.search(normalize("NFKC", key.replace("_", " ")))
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
