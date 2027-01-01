"""Privacy checks for student-facing source catalogs and exported records."""
from pathlib import Path
from unicodedata import normalize

from .core.guardrail import (
    ACADEMIC_AID, COMMERCIAL_CONTEXT, DATE_OR_YEAR_RANGE, EMAIL, EXPLICIT_PAY, LABELED_STUDENT_ID,
    NAME_REDACTION, OFFICIAL_SUDA_LANDLINE, PHONE, SALARY_REDACTION,
    SEPARATED_STUDENT_ID, STUDENT_ID, Guardrail, normalized_text, verified_lab_email,
)

STRUCTURAL_FIELDS = frozenset({
    "source_url", "official_url", "homepage_url", "official_careers_url", "collected_at", "url",
    "comp_id", "event_id", "choice_id", "debate_id", "archetype_id", "outlet_id",
})
URL_FIELDS = STRUCTURAL_FIELDS & {"source_url", "official_url", "homepage_url", "official_careers_url", "url"}
SUDA_COLLEGES = frozenset({"文学院"})  # Short university labels that also match the surname rule.
SUDA_DISCIPLINES = frozenset("交叉学科 医学 历史学 哲学 工学 教育学 文学 法学 理学 管理学 经济学 艺术学 农学".split())
YRD_CITIES = frozenset("宁波 南京 苏州 上海 杭州 无锡 常州".split())
YRD_SHORT_NAMES = {
    "yrd_sz_goldmantis": ("苏州金螳螂建筑装饰股份有限公司", "金螳螂"),
    "yrd_sh_mihoyo": ("上海米哈游网络科技股份有限公司", "米哈游"),
    "yrd_hz_dxy": ("丁香园（观澜网络（杭州）有限公司）", "丁香园"),
}
CATALOG_MAJOR_FIELDS = {
    "yrd_internship_companies.json": {"suited_majors"},
    "discipline_career_playbooks.json": {"covered_major_examples"},
    "suda_graduate_programs.json": {"related_undergrad_majors", "research_directions", "discipline_name"},
}
AID_ROW_FIELDS = {
    "kpi_cards": {"value", "note"},
    "eligibility_conditions_matrix": {"quantitative_threshold"},
    "sub_policies_encyclopedia": {"key_numbers_or_quota"},
    "policy_highlights": {"title", "key_point"},
    "stacking_matrix": {"rule"},
    "deep_faq": {"a"},
}
AID_LABEL_FIELDS = {"label", "condition_name", "sub_policy_title", "title", "name", "policy_name", "q",
                    "item_a", "item_b", "condition", "exact_requirement"}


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


def catalog_labels(catalog, path, field, row):
    if catalog == "yrd_internship_companies.json" and path[:1] == ("companies",) and len(path) == 3:
        if field == "city":
            return YRD_CITIES
        if field == "short_name":
            name, short_name = YRD_SHORT_NAMES.get(row.get("company_id"), ("", ""))
            if name and row.get("company_name") == name:
                return (short_name,)
    if catalog == "suda_graduate_programs.json":
        if path[:1] == ("colleges",) or (
            path[:1] in {("programs",), ("doctoral_disciplines_overview",)} and field == "college"
        ):
            return SUDA_COLLEGES
        if path[:1] in {("programs",), ("doctoral_disciplines_overview",)} and field in {
            "discipline_category", "discipline_name",
        }:
            return SUDA_DISCIPLINES
    if catalog == "discipline_career_playbooks.json" and path[:1] == ("playbooks",) and field == "covered_colleges":
        return SUDA_COLLEGES
    return ()


def statutory_cell(catalog, path, field, row):
    if catalog == "suda_graduate_programs.json":
        return (field == "tuition_note" and len(path) == 3 and path[0] == "programs"
                or path in {("overview", "academic_tuition_standard"), ("overview", "professional_tuition_note")})
    if catalog == "policy_decoder_guides.json":
        if len(path) < 4 or path[:1] != ("guides",) or path[1] not in {
            "grassroots", "military_service", "financial_aid", "scholarships", "opc_startup",
        }:
            return False
    elif catalog not in {"financial_aid_suda.json", "scholarships_suda.json",
                         "military_service_suda.json", "entrepreneurship_suda.json"}:
        return False

    if "comparison_table" in path and isinstance(row, list):
        return bool(row and isinstance(row[0], str) and ACADEMIC_AID.search(row[0])
                    and not COMMERCIAL_CONTEXT.search(row[0]))
    labels = " ".join(value for key, value in row.items() if key in AID_LABEL_FIELDS and isinstance(value, str))
    if COMMERCIAL_CONTEXT.search(labels) or EXPLICIT_PAY.search(labels):
        return False
    if field in {"amount_reference", "standard_reference"} or any(
        group in path and field in fields for group, fields in AID_ROW_FIELDS.items()
    ):
        if ACADEMIC_AID.search(labels):
            return True
    # These dedicated statutory sections also contain cells without repeated program labels.
    if catalog == "financial_aid_suda.json" and len(path) >= 3 and path[:1] == ("detailed_summary",):
        return (path[1] in {"hardship_recognition", "national_grants", "national_encouragement_link",
                            "student_loans", "military_and_grassroots_waiver", "stacking_matrix"}
                and field in {"key_point", "title", "eligibility", "rule"})
    if catalog == "scholarships_suda.json":
        return (path[:1] == ("items",) and field in {"amount_reference", "stacking_rules"}
                or path[:2] == ("detailed_summary", "national_standard_update_2024_2026") and field == "items")
    return False


def catalog_privacy_issues(value, *, major_names=None, preserve_scholarship=False, verified_labs=False, scan_names=None,
                           catalog_name=""):
    """Report field paths and categories without including sensitive values."""
    guardrail = Guardrail()
    if scan_names is None:
        scan_names = major_names is not None

    def scan(item, location, field=None, path=(), row=None):
        if isinstance(item, dict):
            for key, child in item.items():
                if key == "public_email" and verified_labs and verified_lab_email(item, child):
                    continue
                if key in URL_FIELDS and isinstance(child, str):
                    if child.startswith(("http://", "https://")) and not guardrail.filter_url(child, audit=False)[1]:
                        yield f"{location}.{key}", "PRIVACY", "来源链接包含非公开信息"
                    continue
                if key not in STRUCTURAL_FIELDS:
                    child_location = f"{location}.{key}"
                    label = key.replace("_", " ")
                    if key != "salary_policy" and SALARY_REDACTION in guardrail.filter_text(label, audit=False, free_text=False)[0]:
                        yield child_location, "SALARY", "发现禁用薪资字段"
                    yield from scan(child, child_location, key, (*path, key), item)
        elif isinstance(item, list):
            for index, child in enumerate(item):
                yield from scan(child, f"{location}[{index}]", field, (*path, index),
                                item if "comparison_table" in path else row)
        elif isinstance(item, str) or type(item) is int:
            text = normalized_text(str(item))
            if SALARY_REDACTION in text or "[已脱敏" in text:
                yield location, "PRIVACY", "发现已脱敏占位内容"
            if EMAIL.search(text):
                yield location, "PRIVACY", "发现疑似私人邮箱"
            if PHONE.search(text):
                yield location, "PRIVACY", "发现疑似个人手机号"
            else:
                text_wo_landline = OFFICIAL_SUDA_LANDLINE.sub(" ", text)
                if (LABELED_STUDENT_ID.search(text_wo_landline) or STUDENT_ID.search(text_wo_landline)
                        or any(not DATE_OR_YEAR_RANGE.fullmatch(match[0]) and 8 <= sum(c.isdecimal() for c in match[0]) <= 12
                               for match in SEPARATED_STUDENT_ID.finditer(text_wo_landline))):
                    yield location, "PRIVACY", "发现疑似个人学号"
            exact_labels = catalog_labels(catalog_name, path, field, row or {})
            if field in CATALOG_MAJOR_FIELDS.get(catalog_name, ()):
                exact_labels = set(exact_labels).union(major_names or ())
            clean, _ = guardrail.filter_text(
                text, audit=False, free_text=scan_names,
                major_names=(major_names or ()) if field not in {"college", "covered_colleges", "discipline_category"} else (),
                academic_field=field, structured_names=exact_labels,
                preserve_scholarship=preserve_scholarship,
                statutory_cell=preserve_scholarship and statutory_cell(catalog_name, path, field, row or {}),
            )
            if clean != text and SALARY_REDACTION in clean:
                yield location, "SALARY", "发现禁用薪资表述"
            if clean != text and NAME_REDACTION in clean:
                yield location, "PRIVACY", "发现疑似个人姓名"

    return list(scan(value, "$"))
