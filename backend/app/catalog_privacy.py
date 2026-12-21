"""Privacy checks for student-facing source catalogs and exported records."""
from pathlib import Path
from unicodedata import normalize

from .llm.guardrail import (
    DATE_OR_YEAR_RANGE, EMAIL, LABELED_STUDENT_ID, NAME_REDACTION, PHONE, SALARY_REDACTION,
    SEPARATED_STUDENT_ID, STUDENT_ID, Guardrail, verified_lab_email,
)

STRUCTURAL_FIELDS = frozenset({
    "source_url", "official_url", "homepage_url", "collected_at", "url",
    "comp_id", "event_id", "choice_id", "debate_id", "archetype_id", "outlet_id",
})


def is_student_catalog(path: Path) -> bool:
    return (path.parent.name in {"pathways", "policies"}
            or (path.parent.name, path.name) in {
                ("competitions", "core_competitions.json"), ("interactive", "v6_experiences.json"),
            })


def catalog_academic_names(catalog) -> frozenset[str]:
    # 经济法 is also a valid course/discipline label used by the outlet catalog.
    names = {"经济法"}
    majors = catalog.get("majors") if isinstance(catalog, dict) else None
    if not isinstance(majors, list):
        return frozenset(names)
    for row in majors:
        if not isinstance(row, dict):
            continue
        labels = [row.get("major_name")]
        if isinstance(row.get("semester_course_plan"), list):
            labels.extend(course.get("name") for course in row["semester_course_plan"] if isinstance(course, dict))
        names.update(normalize("NFKC", name).strip() for name in labels if isinstance(name, str) and name.strip())
    return frozenset(names)


def catalog_privacy_issues(value, *, major_names=None, preserve_scholarship=False, verified_labs=False, scan_names=None):
    """Report field paths and categories without including sensitive values."""
    guardrail = Guardrail()
    if scan_names is None:
        scan_names = major_names is not None

    def scan(item, location, field=None):
        if isinstance(item, dict):
            for key, child in item.items():
                if key == "public_email" and verified_labs and verified_lab_email(item, child):
                    continue
                if key in {"source_url", "official_url", "homepage_url", "url"} and isinstance(child, str):
                    if child.startswith(("http://", "https://")) and not guardrail.filter_url(child, audit=False)[1]:
                        yield f"{location}.{key}", "PRIVACY", "来源链接包含非公开信息"
                    continue
                if key not in STRUCTURAL_FIELDS:
                    child_location = f"{location}.{key}"
                    label = key.replace("_", " ")
                    if key != "salary_policy" and SALARY_REDACTION in guardrail.filter_text(label, audit=False, free_text=False)[0]:
                        yield child_location, "SALARY", "发现禁用薪资字段"
                    yield from scan(child, child_location, key)
        elif isinstance(item, list):
            for index, child in enumerate(item):
                yield from scan(child, f"{location}[{index}]", field)
        elif isinstance(item, str) or type(item) is int:
            text = normalize("NFKC", str(item))
            if SALARY_REDACTION in text or "[已脱敏" in text:
                yield location, "PRIVACY", "发现已脱敏占位内容"
            if EMAIL.search(text):
                yield location, "PRIVACY", "发现疑似私人邮箱"
            if PHONE.search(text):
                yield location, "PRIVACY", "发现疑似个人手机号"
            elif (LABELED_STUDENT_ID.search(text) or STUDENT_ID.search(text)
                  or any(not DATE_OR_YEAR_RANGE.fullmatch(match[0]) and 8 <= sum(c.isdecimal() for c in match[0]) <= 12
                         for match in SEPARATED_STUDENT_ID.finditer(text))):
                yield location, "PRIVACY", "发现疑似个人学号"
            clean, _ = guardrail.filter_text(
                text, audit=False, free_text=scan_names,
                major_names=major_names or (), academic_field=field,
                preserve_scholarship=preserve_scholarship,
            )
            if clean != text and SALARY_REDACTION in clean:
                yield location, "SALARY", "发现禁用薪资表述"
            if clean != text and NAME_REDACTION in clean:
                yield location, "PRIVACY", "发现疑似个人姓名"

    return list(scan(value, "$"))
