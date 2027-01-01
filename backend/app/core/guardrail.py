"""Layer 0 — Privacy redaction, zero-salary compliance, and URL safety guardrails."""
import re
from collections import Counter
from threading import Lock
from unicodedata import normalize
from urllib.parse import parse_qsl, unquote, urlsplit, urlunsplit

INVISIBLE = re.compile(r"[\u200b-\u200f\u2060\ufeff]")


def normalized_text(text: str) -> str:
    return normalize("NFKC", INVISIBLE.sub("", text))

PAY_MODIFIER = r"(?:约莫|大约|大概|大致|约为|约|将近|接近|左右|上下|[:=\s])"
MONEY_START = r"[¥$￥\d零一二两三四五六七八九十百千万]"

DAY_OR_HOUR = r"(?:天|日|小时|钟头|时|h(?:ou)?rs?\b|hours?\b|days?\b)"
RATE_AMOUNT = r"(?:[¥$]\s*)?(?:\d[\d,.]*|[零一二两三四五六七八九十百千万]+)"
DAILY_HOURLY_PAY = (
    rf"(?<![a-z0-9]){RATE_AMOUNT}\s*(?:人民币|元|块钱?|[kw千万元])?\s*[/／]\s*(?:{DAY_OR_HOUR}|月|months?\b)"
    rf"|(?:日给|时给|日结|月结|每天|每日|每小时|按天给|按小时给|月给)\s*(?:给|发)?{PAY_MODIFIER}*{RATE_AMOUNT}"
    rf"\s*(?:元|块钱?|人民币|[kw千万元](?![a-z])|(?=$|[，。！？；,!?;）)]))"
    rf"|{RATE_AMOUNT}\s*(?:元|块钱?|人民币)\s*(?:一|每)\s*(?:{DAY_OR_HOUR}|个?月)"
    r"|\b(?:day|daily|hourly|monthly)[ -]+(?:pay[ -]+)?rate\b"
)
# Currency amounts without a unit may follow an explicit pay verb.
DAY_PAY_VERB = rf"(?:日给|时给|日结|月结|按天给|按小时给|每天给|每小时给|每日给)\s*{PAY_MODIFIER}*{RATE_AMOUNT}"

COMMERCIAL_SALARY = re.compile(
    r"薪[\s资酬水金俸级]{0,3}(?:资|酬|水|金|俸|级)|(?:月|年|日|周|时|起|底|基本|税前|税后|实习|总)薪"
    r"|授薪|带薪|工\s*资|薪金|薪俸|劳务报酬|劳动报酬|工资待遇|总包|年包|年终奖"
    rf"|(?:月|年|日)(?:收入|入账|入(?={PAY_MODIFIER}*{MONEY_START}))"
    rf"|(?:每个?|一)?(?:月|年)\s*(?:能|可以|可)?\s*(?:拿到?|赚到?|收|挣到?){PAY_MODIFIER}*"
    rf"{RATE_AMOUNT}\s*(?:[kw](?![a-z])|[千万元块]|人民币)"
    rf"|{DAILY_HOURLY_PAY}|{DAY_PAY_VERB}"
    rf"|(?:到手|税前|税后)(?={PAY_MODIFIER}*{MONEY_START})|\d+\s*薪"
    r"|\b(?:salar(?:y|ies)|wages?|payroll|pay\s*(?:grade|band|range|rate|scale|package)|base\s*pay|"
    r"compensation|remuneration|take[- ]home pay|stipends?|earnings|paid\s+per)\b",
    re.IGNORECASE,
)
SALARY_BAND = r"(?<![a-z0-9.])\d+(?:\.\d+)?\s*k\s*[-~～–—]\s*\d+(?:\.\d+)?\s*k(?![a-z0-9])"
COMMERCIAL_RATE_SHORTHAND = (
    rf"(?<![a-z0-9.])\d+(?:\.\d+)?{PAY_MODIFIER}*(?:k|w)(?![a-z]){PAY_MODIFIER}*(?:[/／每]\s*(?:月|年|小时)|monthly|annually)"
    rf"|(?:每月|每年|按月|按年){PAY_MODIFIER}*\d+(?:\.\d+)?\s*(?:k|w)(?![a-z])"
    rf"|(?<![a-z0-9.])\d+(?:\.\d+)?\s*万\s*(?:[/／每]\s*(?:月|年)|annually|monthly)"
)
EXPLICIT_PAY = re.compile(f"{COMMERCIAL_SALARY.pattern}|{SALARY_BAND}|{COMMERCIAL_RATE_SHORTHAND}", re.IGNORECASE)
SALARY_TERMS = re.compile(
    EXPLICIT_PAY.pattern
    + rf"|\d+(?:\.\d+)?{PAY_MODIFIER}*(?:k|w|千|万|元|人民币){PAY_MODIFIER}*(?:[/／每]月|[/／每]年|[/／每]小时|monthly|annually)",
    re.IGNORECASE,
)
PHONE_SEPARATOR = r"[ \t().\-‐‑–\u200b\u200c\u200d]*"
PHONE = re.compile(
    rf"(?<![A-Za-z0-9])(?:tel(?:ephone)?|mobile|phone)?(?:(?:\+86|0086){PHONE_SEPARATOR})?1{PHONE_SEPARATOR}[3-9]"
    rf"(?:{PHONE_SEPARATOR}[0-9]){{9}}(?![A-Za-z0-9])", re.I
)
LABELED_STUDENT_ID = re.compile(r"(学号(?:是|为)?\s*[:=]?\s*)([A-Za-z]{0,4}[0-9](?:[ \t\-‐‑–]*[0-9]){7,11})(?![ \t\-‐‑–]*[0-9])")
STUDENT_ID = re.compile(r"(?<![A-Za-z0-9])[0-9]{8,12}(?![A-Za-z0-9])")
SEPARATED_STUDENT_ID = re.compile(
    r"(?<![A-Za-z0-9-])\d{4}(?:(?P<separator>[-\s])\d{2,4}(?:(?P=separator)\d{2,4}){1,3}|[-\s]\d{4,8})(?![A-Za-z0-9-])"
)
DATE_OR_YEAR_RANGE = re.compile(r"\d{4}-\d{2}-\d{2}|\d{4}[-\s](?:19|20)\d{2}")
OFFICIAL_SUDA_LANDLINE = re.compile(
    r"(?<![A-Za-z0-9-])0512-(?:65880000|65880110|65880902|67165400|65880249|69395877|65886120)(?![A-Za-z0-9-])"
)
GENERIC_CLASSMATE = r"各位|所有|全体|本科|大[一二三四]|新生|本校|在校|参军|迷茫|优秀|困难|退役|转专业"
GENERIC_CLASSMATE_SUFFIX = re.compile(rf"(?:{GENERIC_CLASSMATE})$")
# The surname pattern can start inside a longer academic qualifier.
ACADEMIC_CLASSMATE_SUFFIX = re.compile(
    r"(?:理工或经管|高分子|工程管理|冶金与力学|文商背景|英语强背景|文商跨转|非视觉方向|公共卫生)$"
)
CLASSMATE_INSTRUCTION = re.compile(r"同学\s*[:=]\s*(?:聚焦|掌握|在虚拟机)")
COMMON_SURNAME = r"欧阳|司马|上官|诸葛|[赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜谢邹苏潘葛范彭鲁韦马苗方俞任袁柳唐罗薛贺倪汤滕殷傅余顾孟黄萧尹姚邵汪毛戴宋庞熊纪舒屈项祝董梁杜阮蓝闵席季麻强贾路江童颜郭梅盛林刁钟徐邱高夏蔡田胡霍万卢莫经房解丁邓洪包左石崔龚程邢裴陆翁荀于惠甄曲封储靳段富巫乌焦巴弓牧山车侯宁甘文温庄阎谭廖易龙曾谌覃赖肖叶白米岳关康仇涂艾单翟牟冉欧]"
STANDALONE_NAME = re.compile(rf"(?:{COMMON_SURNAME})[\u3400-\u9fff]{{1,2}}")
ACADEMIC_LABELS = frozenset("保研 考研 考公 留学 转专业 学术 科研 校招 辅修 法学 商法 民法 刑法 周末 周报 周计划 张量 方程 马原 杨枝塘 夏令营 单细胞 单科线 吴中 东吴 苏大 中文 英语 日语 数学 苏州 周易 张量法 金融".split())
ADVISOR_NAME = re.compile(
    rf"(^|[,。;、!?\n][ \t]*)((?:{COMMON_SURNAME})[\u3400-\u9fff]{{1,2}})"
    r"(?=[ \t]*(?:[,。;、!?\n]|学号|手机|电话|邮箱|\[已脱敏|1[3-9]\d{9}|$))"
)
ADVISOR_TERMS = frozenset("高数 高数挂 高考 高绩点 吴江 宁波 常州 苏州人 苏大人 宿舍 全国 金融 金工 李群 米哈游 周六 周日 周三 周一 周二 周四 周五 周末忙".split())
CLASSMATE_NAME = re.compile(
    rf"(?:{GENERIC_CLASSMATE})(?=同学)"
    rf"|((?:{COMMON_SURNAME})"
    r"(?:(?!同学)[\u3400-\u9fff]){1,3})(?=同学)"
)
CONTACT_NAME = re.compile(
    r"((?<!培养)联系人\s*[:=]?\s*|(?:联系|本人|学生|同学)(?:\s*[:=]\s*|[ \t]+)|"
    r"(?:^|(?<=[,，。;；\r\n]))[ \t]*本人(?=[\u3400-\u9fff]{2,4}(?![\u3400-\u9fff])))"
    r"[\u3400-\u9fff]{2,4}"
)
EMAIL = re.compile(
    r"[A-Za-z0-9_+%-]+(?:\.[A-Za-z0-9_+%-]+)*@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,63}(?![A-Za-z0-9-])"
)
NAME = re.compile(
    r"((?:我叫|姓名(?:是|为|(?=\s*[:=])|(?=[\u3400-\u9fff])))[ \t]*[:=]?[ \t]*[「『“\"']?)"
    r"((?!(?:和|及|与|填写|一栏|字段|信息|金额|加密|脱敏|住院号))"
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
CLAUSE = re.compile(r"(?:\d,\d|[^,，。！？!?；;\r\n])+|[。！？!?；;\r\n]")
POLICY_JOIN = re.compile(
    r"(?:和|以及|另外)\s*(?=(?:请问|想问|苏大|苏州大学|国家|励志|学校|校内|学院|的)*"
    r"(?:内部|关系|推免|保研|保送|政策|奖学金|助学金|国奖|资助|校赛|竞赛))")
AMOUNT = re.compile(
    r"(?:[¥$]\s*\d[\d,.]*|\d[\d,.]*\s*(?:[kw](?![a-z])|[千万元块]|人民币|rmb\b|usd\b)"
    r"|[零一二两三四五六七八九十百千万]+\s*[元块万](?!别|不要|不能|不可))",
    re.IGNORECASE,
)
PAY_CONTEXT = re.compile(r"按月|每月|实习|转正|试用期|待遇|报酬|岗位|每小时|薪|工\s*资|总包|年包|招聘|offer|开价|给到|月给|校招给", re.I)
BARE_AMOUNT = r"\d[\d,.]{2,}(?![\d,.])(?!\s*(?:学分|学时|小时|分钟|个?月|年|周|天|人|项|次|门|名|份|字))"
BARE_PAY = re.compile(
    rf"(?:{PAY_CONTEXT.pattern})(?:期间|工资|待遇|发放|给到?|开到|可达|是|为|{PAY_MODIFIER})*{BARE_AMOUNT}", re.I
)
LEADING_AMOUNT = re.compile(rf"{PAY_MODIFIER}*(?:{AMOUNT.pattern}|{BARE_AMOUNT})", re.IGNORECASE)
LEGACY_ACADEMIC_AID = re.compile(
    r"退役金|学费补偿|学费代偿|贷款代偿|补偿代偿|国奖|国励|国助|生源地贷款|校园地贷款|助学贷款|"
    r"家庭优待金|入伍奖励金|奖学金|助学金|困难补助|学费减免|资助标准|国家教育资助|勤工助学"
)
ACADEMIC_AID = re.compile(
    LEGACY_ACADEMIC_AID.pattern
    + r"|学费|一次性(?:开业|创业)补贴|场地租金补贴|创业带动就业补贴|(?:创业)?(?:社会保险|社保)补贴"
      r"|富民创业担保贷款|创业失败社保兜底|算力(?:券|补贴)|高质量数据集"
)
COMMERCIAL_CONTEXT = re.compile(r"薪|工\s*资|总包|年包|实习|转正|试用期|岗位|待遇|报酬|每小时|招聘|offer|开价|给到|月给|校招给|另外.*[/／每]月", re.I)
PERIODIC_PAY = re.compile(
    r"(?:\d[\d,.]*\s*(?:[kw千万元块]|人民币)+|[零一二两三四五六七八九十百千万]+[元块万])"
    r"\s*(?:[/／每]\s*(?:月|年|小时)|monthly|annually)", re.I
)
STATUTORY_CONTINUATION = re.compile(
    r"\s*(?:全日制在校)?退役士兵(?:学生)?(?:全部享受|享受|同步提高至|统一为)3700元(?:/生)?/年"
    r"|\s*(?:高校在)?2500[—–-]5000元(?:范围)?内分2[—–-]3档(?:评定)?"
)
OFFICIAL_STANDALONE_AMOUNT = re.compile(r"\s*(?:20,?000|3,?700|4,?500|8,?000|10,?000[—–-]18,?000)元/年")
STATUTORY_ANNUAL_AMOUNT = re.compile(r"\d[\d,.]*(?:\s*[/—–-]\s*\d[\d,.]*)*\s*元\s*[/／]\s*(?:生\s*[/／]\s*)?年")
STRUCTURED_MAJOR_FIELDS = frozenset({
    "related_majors", "suitable_majors", "major_name", "campus_foundations", "recommended_majors",
    "suited_majors", "covered_major_examples", "related_undergrad_majors", "covered_colleges",
    "college", "discipline_category",
})

ACADEMIC_FIELDS = {
    "amount_reference", "scholarships", "financial_aid", "amount_or_standard", "loan_limit",
    "scholarships_meta", "national_standard_update_2024_2026", "work_study",
    "military_service", "policy_decoders", "plain_meaning", "gatekeeper",
}
OFFICIAL_AID_FILES = {
    "financial_aid_suda.json", "scholarships_suda.json", "military_service_suda.json", "policy_decoder_guides.json",
    "suda_graduate_programs.json", "entrepreneurship_suda.json",
}
SALARY_REDACTION = "[相关内容已隐藏]"
PHONE_REDACTION = "[已脱敏手机号]"
STUDENT_ID_REDACTION = "[已脱敏学号]"
EMAIL_REDACTION = "[已脱敏邮箱]"
NAME_REDACTION = "[已脱敏姓名]"


def is_public_campus_email(address: str) -> bool:
    return address.rsplit("@", 1)[-1].lower() == "suda.edu.cn"


def verified_lab_email(lab, address) -> bool:
    source = lab.get("source_url")
    return (bool(lab.get("lab_id")) and lab.get("confidence_status") == "已核实"
            and isinstance(source, str) and source.startswith(("https://", "http://"))
            and Guardrail().filter_url(source, audit=False)[1]
            and isinstance(address, str) and bool(EMAIL.fullmatch(address))
            and is_public_campus_email(address))


class Guardrail:
    def __init__(self) -> None:
        self._counts: Counter[str] = Counter()
        self._lock = Lock()

    def filter_text(self, text: str, *, audit: bool = True, free_text: bool = True,
                    major_names=(), preserve_scholarship: bool = False, academic_field=None,
                    structured_names=(), statutory_cell: bool = False, advisor_aliases=()) -> tuple[str, bool]:
        normalized = normalized_text(text)
        filtered = normalized
        student_ids = emails = names = 0
        if free_text:
            filtered, student_ids = re.subn(r"(?<!\d)\d{17}[\dxX](?!\d)", "[已脱敏证件号]", filtered)
        if free_text:
            label = filtered.strip().strip("「」『』“”\\\"'").strip()
            if (STANDALONE_NAME.fullmatch(label) and label not in ACADEMIC_LABELS
                    and label not in advisor_aliases and not (advisor_aliases and label in ADVISOR_TERMS)
                    and not (filtered.strip() == label and label in structured_names)
                    and not (academic_field in STRUCTURED_MAJOR_FIELDS and filtered.strip() == label and label in major_names)):
                filtered = NAME_REDACTION
                names += 1
        filtered, emails = EMAIL.subn(EMAIL_REDACTION, filtered)
        if free_text:
            filtered, labeled_ids = LABELED_STUDENT_ID.subn(r"\g<1>" + STUDENT_ID_REDACTION, filtered)
            student_ids += labeled_ids
        filtered, phones = PHONE.subn(PHONE_REDACTION, filtered)
        if free_text:
            landline_spans = [m.span() for m in OFFICIAL_SUDA_LANDLINE.finditer(filtered)]

            def in_landline(start: int, end: int) -> bool:
                return any(s <= start and end <= e for s, e in landline_spans)

            def redact_separated_id(match):
                nonlocal student_ids
                if in_landline(match.start(), match.end()):
                    return match[0]
                candidate = match[0]
                if DATE_OR_YEAR_RANGE.fullmatch(candidate) or not 8 <= sum(c.isdecimal() for c in candidate) <= 12:
                    return candidate
                student_ids += 1
                return STUDENT_ID_REDACTION

            filtered = SEPARATED_STUDENT_ID.sub(redact_separated_id, filtered)
            landline_spans = [m.span() for m in OFFICIAL_SUDA_LANDLINE.finditer(filtered)]

            def redact_unlabeled_id(match):
                nonlocal student_ids
                if in_landline(match.start(), match.end()):
                    return match[0]
                student_ids += 1
                return STUDENT_ID_REDACTION

            filtered = STUDENT_ID.sub(redact_unlabeled_id, filtered)
            filtered, labeled_names = NAME.subn(r"\g<1>" + NAME_REDACTION, filtered)
            names += labeled_names

            def redact_contact(match):
                nonlocal names
                qualifier = filtered[max(0, match.start() - 3):match.start()]
                if qualifier.endswith(("跨专业", "跨转", "系统的")) and CLASSMATE_INSTRUCTION.match(match[0]):
                    return match[0]
                names += 1
                return match[1] + NAME_REDACTION

            filtered = CONTACT_NAME.sub(redact_contact, filtered)
            intro_names = 0

            def redact_intro(match):
                nonlocal intro_names
                if MAJOR_SUFFIX.search(match[2]) or match[2] in advisor_aliases:
                    return match[0]
                intro_names += 1
                return match[1] + NAME_REDACTION

            filtered = INTRO_NAME.sub(redact_intro, filtered)
            names += intro_names

            def redact_classmate(match):
                nonlocal names
                if (match.lastindex is None or re.search(r"[的们位名届级]", match[1])
                        or GENERIC_CLASSMATE_SUFFIX.search(match[1])
                        or ACADEMIC_CLASSMATE_SUFFIX.search(filtered[max(0, match.end() - 8):match.end()])):
                    return match[0]
                names += 1
                return NAME_REDACTION

            filtered = CLASSMATE_NAME.sub(redact_classmate, filtered)
            if advisor_aliases:
                def redact_advisor_name(match):
                    nonlocal names
                    word = match[2]
                    if word in ACADEMIC_LABELS or word in ADVISOR_TERMS or word in advisor_aliases or word in major_names:
                        return match[0]
                    names += 1
                    return match[1] + NAME_REDACTION

                filtered = ADVISOR_NAME.sub(redact_advisor_name, filtered)

        salaries = 0
        previous_pay_context = False

        def redact_pay_clause(part: str, first: bool) -> str:
            nonlocal salaries, previous_pay_context
            if part in "。！？!?\r\n":
                previous_pay_context = False
                return part
            # Semicolons and whitespace alone do not settle an outstanding pay amount.
            if part in "；;" or not part.strip():
                return part
            detached_pay = previous_pay_context and bool(LEADING_AMOUNT.match(part.lstrip()))
            commercial = EXPLICIT_PAY.search(part) or COMMERCIAL_CONTEXT.search(part) or detached_pay
            # Structured aid fields may open with the canonical amount without repeating the label.
            official_amount = preserve_scholarship and (
                (first and OFFICIAL_STANDALONE_AMOUNT.fullmatch(part))
                or (statutory_cell and STATUTORY_ANNUAL_AMOUNT.search(part))
            )
            aid_label = (ACADEMIC_AID if preserve_scholarship else LEGACY_ACADEMIC_AID).search(part)
            if not commercial and (aid_label or STATUTORY_CONTINUATION.fullmatch(part) or official_amount):
                previous_pay_context = False
                return part
            pay_context = bool(PAY_CONTEXT.search(part))
            salary_term = bool(SALARY_TERMS.search(part))
            amount = bool(AMOUNT.search(part))
            bare_pay = bool(BARE_PAY.search(part))
            previous_pay_context = (pay_context or salary_term) and not (amount or bare_pay)
            if salary_term or PERIODIC_PAY.search(part) or (pay_context and amount) or bare_pay or detached_pay:
                salaries += 1
                return SALARY_REDACTION
            return part

        def redact_salary(match: re.Match[str]) -> str:
            part = match[0]
            # Split only a pay clause, leaving other policy conjunctions intact.
            if join := POLICY_JOIN.search(part):
                prefix = part[:join.start()]
                if EXPLICIT_PAY.search(prefix) or PAY_CONTEXT.search(prefix) or (
                        previous_pay_context and LEADING_AMOUNT.match(prefix.lstrip())):
                    return redact_pay_clause(prefix, match.start() == 0) + ";" + redact_pay_clause(part[join.end():], False)
            return redact_pay_clause(part, match.start() == 0)

        filtered = CLAUSE.sub(redact_salary, filtered)
        if not (phones or student_ids or emails or names or salaries):
            return INVISIBLE.sub("", text), True
        if audit:
            with self._lock:
                self._counts.update(phone_blocked=phones, student_id_blocked=student_ids, email_blocked=emails,
                                    name_blocked=names, salary_blocked=salaries)
        return filtered, False

    def filter_fields(self, value, *, major_names=(), advisor_aliases=(), _field=None):
        """Clean a validated request or response tree and report whether any value changed."""
        if _field == "weekly_hours_num" and value is not None:
            return (value, True) if type(value) is int and 1 <= value <= 84 else (None, False)
        if isinstance(value, str):
            return self.filter_text(value, major_names=major_names, advisor_aliases=advisor_aliases, academic_field=_field)
        if isinstance(value, list):
            entries = [self.filter_fields(item, major_names=major_names, advisor_aliases=advisor_aliases, _field=_field) for item in value]
            return [item for item, _ in entries], all(passed for _, passed in entries)
        if isinstance(value, dict):
            entries = {key: self.filter_fields(item, major_names=major_names, advisor_aliases=advisor_aliases, _field=key) for key, item in value.items()}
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

        def decoded(val):
            while (next_value := unquote(val)) != val:
                val = next_value
            return val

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

    def clean_data(self, value, *, preserve_scholarship: bool = False, free_text: bool = False,
                   verified_labs: bool = False, major_names=(), _field=None):
        """Sanitize catalog values using the context of the immediate field."""
        if isinstance(value, str) or (type(value) is int and (free_text or PHONE.fullmatch(str(value)))):
            clean, passed = self.filter_text(str(value), audit=False, free_text=free_text,
                                             preserve_scholarship=preserve_scholarship,
                                             major_names=major_names, academic_field=_field)
            return value if passed else clean
        if isinstance(value, list):
            return [self.clean_data(item, preserve_scholarship=preserve_scholarship, free_text=free_text,
                                    verified_labs=verified_labs, major_names=major_names, _field=_field) for item in value]
        if isinstance(value, dict):
            return {
                key: self.filter_url(item, audit=False)[0]
                if isinstance(item, str) and item.lower().startswith(("http://", "https://"))
                else item if key == "public_email" and verified_labs and verified_lab_email(value, item)
                else self.clean_data(item,
                    preserve_scholarship=preserve_scholarship or key in ACADEMIC_FIELDS,
                    free_text=free_text, verified_labs=verified_labs, major_names=major_names, _field=key)
                for key, item in value.items()
                if not SALARY_TERMS.search(normalize("NFKC", key.replace("_", " ")))
                and not (free_text and re.search(r"(?:^|_)pay(?:_|$)", key, re.I))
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
