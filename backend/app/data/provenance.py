"""Provenance metadata, structural normalization, and transfer-rule parsing helpers."""
import logging
import re
from datetime import date
from unicodedata import normalize
from urllib.parse import urlsplit

from pydantic import ValidationError

from ..schemas import TransferEquivalence, TransferRules

logger = logging.getLogger(__name__.rsplit(".data.", 1)[0] + ".data_loader")
UNKNOWN = "未检索到公开信息"
PROVENANCE = ("source_url", "collected_at", "confidence_status", "stale_warning")
FRESHNESS_DAYS = 90
REVIEW_LEAD_DAYS = 15
CATALOG_PATHS = (
    "labs/labs_suda.json", "competitions/core_competitions.json",
    "competitions/whitelist_catalog_84.json", "pathways/outlets.json",
    "policies/advancement_policies.json", "policies/scholarships_suda.json",
    "policies/entrepreneurship_suda.json",
    "directions/directions_catalog.json", "policies/all_advancement_policies_suda.json",
    "policies/party_youth_league_suda.json", "policies/study_abroad_suda.json",
    "policies/curriculum_credit_rules_suda.json",
    "policies/financial_aid_suda.json", "policies/campus_calendar_suda.json",
    "nlu/intent_taxonomy.json",
    "policies/military_service_suda.json", "policies/policy_decoder_guides.json",
    "interactive/v6_experiences.json",
    "policies/suda_graduate_programs.json", "pathways/yrd_internship_companies.json",
    "pathways/discipline_career_playbooks.json",
    "policies/transfer_minor_honors_suda.json",
    "policies/academic_rules_and_portals_suda.json",
    "policies/certs_and_academic_integrity_suda.json",
    "policies/baoyan_rules_and_campus_support_suda.json",
)
MAJOR_CATALOG = "suda_all_majors_catalog.json"
LEGACY_OUTLET_MINIMUMS = {
    "pathways/outlets_stem_med.json": 65,
    "pathways/outlets_biz_law_arts.json": 55,
}
DEEP_OUTLET_MINIMUMS = {
    **LEGACY_OUTLET_MINIMUMS,
    "pathways/outlets_edu_lang_social_arts.json": 65,
    "pathways/outlets_eng_med_specialized.json": 60,
}
LAB_SKILL_FIELDS = ("core_tech", "programming_and_tools", "math_and_theory", "research_and_soft_skills", "nice_to_have")
CREDIT_RULE_SECTIONS = {
    "general_education_required": (),
    "general_education_electives": (
        "mandatory_category_requirements", "cross_disciplinary_restrictions",
        "online_and_offline_course_notes", "pitfall_avoidance_guide",
    ),
    "freshman_seminar": ("teaching_features", "assessment_and_exam_rules", "research_mentor_strategy"),
    "innovation_and_practice": ("concentrated_practice_components",),
    "graduation_and_credit_system": (
        "semester_credit_load_rules", "retake_and_conflict_waiver",
        "major_transfer_and_minor_recognition",
    ),
}


def complete_credit_rules(rules) -> bool:
    return isinstance(rules, dict) and all(
        isinstance(section := rules.get(key), dict)
        and all(isinstance(section.get(field), list) and section[field] for field in fields)
        for key, fields in CREDIT_RULE_SECTIONS.items()
    ) and all(isinstance(row, dict) for row in rules["general_education_electives"]["mandatory_category_requirements"])


def as_list(value):
    if isinstance(value, list):
        return value
    if value is None or value == "":
        return []
    return [value]


def strings(value) -> list[str]:
    if isinstance(value, dict):
        return [entry for group in value.values() for entry in strings(group)]
    return [str(item).strip() for item in as_list(value) if isinstance(item, (str, int, float)) and str(item).strip()]


def with_aliases(raw: dict, **aliases) -> dict:
    result = {key: value for key, value in raw.items() if value is not None}
    for field, names in aliases.items():
        if field not in result:
            for name in names:
                if raw.get(name) is not None:
                    result[field] = raw[name]
                    break
    return result


def items(raw, *keys) -> list[dict]:
    if isinstance(raw, dict):
        raw = next((raw[key] for key in (*keys, "items") if isinstance(raw.get(key), list)), [])
    return [entry for entry in as_list(raw) if isinstance(entry, dict)]


def normalized_college(value: str) -> str:
    return re.sub(r"\s+|\([^)]*\)", "", normalize("NFKC", value)).casefold()


def is_http_url(value: str) -> bool:
    try:
        url = urlsplit(value)
        return url.scheme in ("https", "http") and bool(url.hostname)
    except ValueError:
        return False


def provenance(raw, today: date, parent=None) -> dict:
    root = parent if isinstance(parent, dict) else {}
    fields = {key: raw.get(key) or root.get(key) for key in PROVENANCE[:3]}
    fields["source_url"] = next(
        (value for record in (raw, root) for key in ("source_url", "official_url")
         if isinstance(value := record.get(key), str) and is_http_url(value)), UNKNOWN
    )
    fields["collected_at"] = str(fields["collected_at"] or "")
    confidence = fields["confidence_status"]
    fields["confidence_status"] = confidence if confidence in ("已核实", "待核实", "未检索到") else "待核实"
    try:
        fields["stale_warning"] = (today - date.fromisoformat(fields["collected_at"])).days > FRESHNESS_DAYS
    except ValueError:
        fields["stale_warning"] = False
    return fields


def validated(model, raw):
    try:
        return model.model_validate(raw)
    except ValidationError:
        logger.warning("Skipping invalid data record for %s", model.__name__)
        return None


def transfer_rules(raw, major: dict) -> TransferRules | None:
    raw = raw if isinstance(raw, dict) else {}
    equivalents = next((raw[key] for key in (
        "common_equivalences", "transfer_equivalences", "equivalences", "common_credit_substitutions"
    ) if raw.get(key)), major.get("transfer_equivalences", []))
    if not raw and not equivalents:
        return None
    if isinstance(equivalents, dict):
        equivalents = [{"source_course_name": key, "target_course_name": value} for key, value in equivalents.items()]
    notes = strings(raw.get("tips"))
    for key in ("out_quota_rule", "special_circumstances", "risk_notice", "competition_or_portfolio_bonus"):
        notes.extend(strings(raw.get(key)))
    rules = []
    for entry in as_list(equivalents):
        if isinstance(entry, str):
            notes.append(entry)
            parts = re.split(r"\s*(?:⇄|⇔|→|->)\s*", entry, maxsplit=1)
            if len(parts) == 2:
                rules.append(TransferEquivalence(source_course_name=parts[0], target_course_name=parts[1], note=entry))
        elif isinstance(entry, dict):
            fields = with_aliases(
                entry, source_course_name=("source_name", "source_course", "from_course", "from"),
                target_course_name=("target_name", "target_course", "to_course", "to"),
                source_course_id=("source_id", "from_id"), target_course_id=("target_id", "to_id"),
                credit_ratio=("ratio",),
            )
            fields.setdefault("source_course_name", fields.get("source_course_id", ""))
            fields.setdefault("target_course_name", fields.get("target_course_id", ""))
            match = validated(TransferEquivalence, fields)
            if match and match.source_course_name and match.target_course_name:
                rules.append(match)
    return TransferRules(
        gpa_requirement=str(raw.get("gpa_requirement") or raw.get("base_gpa_requirement") or UNKNOWN),
        assessment_method=str(raw.get("assessment_method") or UNKNOWN), common_equivalences=rules, tips=notes,
    )
