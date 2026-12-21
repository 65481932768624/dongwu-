"""Privacy checks for student-facing source catalogs and exported records."""
from pathlib import Path
from unicodedata import normalize

from .llm.guardrail import (
    DATE_OR_YEAR_RANGE, EMAIL, LABELED_STUDENT_ID, PHONE, SALARY_REDACTION,
    SEPARATED_STUDENT_ID, STUDENT_ID, Guardrail, is_public_campus_email,
)

STRUCTURAL_FIELDS = frozenset({
    "source_url", "official_url", "homepage_url", "collected_at",
    "comp_id", "event_id", "choice_id", "debate_id", "archetype_id", "outlet_id",
})


def is_student_catalog(path: Path) -> bool:
    return (path.parent.name == "pathways"
            or (path.parent.name, path.name) in {
                ("competitions", "core_competitions.json"), ("interactive", "v6_experiences.json"),
            })


def catalog_privacy_issues(value):
    """Report field paths and categories without including sensitive values."""
    guardrail = Guardrail()

    def scan(item, location):
        if isinstance(item, dict):
            for key, child in item.items():
                if key not in STRUCTURAL_FIELDS:
                    child_location = f"{location}.{key}"
                    label = key.replace("_", " ")
                    if key != "salary_policy" and SALARY_REDACTION in guardrail.filter_text(label, audit=False, free_text=False)[0]:
                        yield child_location, "SALARY", "发现禁用薪资字段"
                    yield from scan(child, child_location)
        elif isinstance(item, list):
            for index, child in enumerate(item):
                yield from scan(child, f"{location}[{index}]")
        elif isinstance(item, str) or type(item) is int:
            text = normalize("NFKC", str(item))
            if SALARY_REDACTION in text or "[已脱敏" in text:
                yield location, "PRIVACY", "发现已脱敏占位内容"
            if any(not is_public_campus_email(address) for address in EMAIL.findall(text)):
                yield location, "PRIVACY", "发现疑似私人邮箱"
            if PHONE.search(text):
                yield location, "PRIVACY", "发现疑似个人手机号"
            elif (LABELED_STUDENT_ID.search(text) or STUDENT_ID.search(text)
                  or any(not DATE_OR_YEAR_RANGE.fullmatch(match[0]) and 8 <= sum(c.isdecimal() for c in match[0]) <= 12
                         for match in SEPARATED_STUDENT_ID.finditer(text))):
                yield location, "PRIVACY", "发现疑似个人学号"
            clean, _ = guardrail.filter_text(text, audit=False, free_text=False)
            if clean != text and SALARY_REDACTION in clean:
                yield location, "SALARY", "发现禁用薪资表述"

    return list(scan(value, "$"))
