import json
import logging
import re
from collections import Counter
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from threading import Lock
from typing import Any
from unicodedata import normalize
from urllib.parse import urlsplit

from pydantic import ValidationError

from .engines.academic_graph import module_credit_totals
from .experience_validation import complete_experiences
from .career_sources import recruitment_source_links
from .catalog_privacy import catalog_academic_names, catalog_privacy_issues, is_student_catalog
from .llm.guardrail import OFFICIAL_AID_FILES, Guardrail
from .schemas import (
    AllMajorsCatalogResponse, CareerPlaybooksResponse, CatalogMajorItem, CompetitionItem, CourseItem, CrossMajorRole,
    DirectionItem, DirectionsCatalogResponse, FreshGradRequirements, InterviewQuestionItem, InterviewRoundItem,
    GraduateProgramsResponse, LabItem, MajorPlan, ModuleRequirement,
    OutletItem, PaperItem, PoliciesBundle, RoadmapStage, TransferEquivalence, TransferRules,
    WhitelistCatalogMeta, WhitelistSummaryItem, YrdCompanyItem,
)

logger = logging.getLogger(__name__)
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
    "general_education_electives": ("mandatory_category_requirements", "cross_disciplinary_restrictions",
                                    "online_and_offline_course_notes", "pitfall_avoidance_guide"),
    "freshman_seminar": ("teaching_features", "assessment_and_exam_rules", "research_mentor_strategy"),
    "innovation_and_practice": ("concentrated_practice_components",),
    "graduation_and_credit_system": ("semester_credit_load_rules", "retake_and_conflict_waiver",
                                     "major_transfer_and_minor_recognition"),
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


def is_http_url(value: str) -> bool:
    try:
        url = urlsplit(value)
        return url.scheme in ("https", "http") and bool(url.hostname)
    except ValueError:
        return False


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


def load_major(raw: dict, fallback_id: str, today: date, parent) -> MajorPlan | None:
    fields = with_aliases(raw, major_id=("id",), major_name=("name", "title"))
    fields.setdefault("major_id", fallback_id)
    fields.setdefault("major_name", fields["major_id"])
    fields.setdefault("college", UNKNOWN)
    modules = []
    for entry in items(fields.get("modules")):
        module = validated(ModuleRequirement, with_aliases(entry, module_name=("name", "module")))
        if module:
            modules.append(module)
    courses = {}
    for entry in items(fields.get("courses")):
        course = with_aliases(entry, course_id=("id", "code"), name=("course_name", "title"),
                              recommended_semester=("semester",),
                              prerequisites=("prerequisite_ids", "prerequisite"))
        course.setdefault("name", course.get("course_id"))
        course["prerequisites"] = strings(course.get("prerequisites"))
        course["skills_gained"] = strings(course.get("skills_gained"))
        parsed = validated(CourseItem, course)
        if parsed and parsed.course_id:
            courses[parsed.course_id] = parsed
    names = {course.name: course_id for course_id, course in courses.items()}
    for course in courses.values():
        course.prerequisites = list(dict.fromkeys(names.get(key, key) if key not in courses else key
                                                  for key in course.prerequisites))
    for module, credits in zip(modules, module_credit_totals(modules, courses.values())):
        module.listed_credits = credits
    fields.update(provenance(raw, today, parent), modules=modules, courses=list(courses.values()),
                  transfer_rules=transfer_rules(fields.get("transfer_rules"), fields))
    return validated(MajorPlan, fields)


def load_lab(fields: dict) -> LabItem | None:
    fields = with_aliases(fields, lab_id=("id",), lab_name=("name", "title"), advisor_name=("advisor", "mentor"))
    fields.setdefault("lab_name", fields.get("lab_id"))
    fields.setdefault("college", UNKNOWN)
    fields.setdefault("advisor_name", UNKNOWN)
    for key in ("related_majors", "research_directions", "achievements"):
        fields[key] = strings(fields.get(key))
    skills = fields.get("required_skills")
    if isinstance(skills, dict):
        skills = with_aliases(skills, core_tech=("core", "required", "must_have"), nice_to_have=("bonus", "optional"))
        fields["required_skills"] = {
            **{name: strings(skills.get(name)) for name in LAB_SKILL_FIELDS},
            "freshman_prep_advice": "；".join(strings(skills.get("freshman_prep_advice"))),
        }
    else:
        fields["required_skills"] = {"core_tech": strings(skills)}
    email = fields.get("public_email", "")
    sourced = fields["source_url"].startswith(("https://", "http://"))
    if (fields["confidence_status"] != "已核实" or not sourced or not isinstance(email, str)
            or not re.fullmatch(r"[^\s<>@]+@suda\.edu\.cn", email, re.IGNORECASE)):
        fields["public_email"] = UNKNOWN
    fields["representative_papers"] = [
        paper for entry in items(fields.get("representative_papers"))
        if (paper := validated(PaperItem, with_aliases(entry, title=("name",))))
        and (paper.url.startswith(("https://", "http://")) or (sourced and fields["confidence_status"] == "已核实"))
    ]
    return validated(LabItem, fields)


def load_competition(fields: dict) -> CompetitionItem | None:
    fields = with_aliases(fields, comp_id=("id", "competition_id"), name=("title",))
    for key in ("related_majors", "suitable_grades", "required_skills", "aliases", "cross_major_team_blueprint"):
        fields[key] = strings(fields.get(key))
    fields["suitable_majors"] = list(dict.fromkeys([*strings(fields.get("suitable_majors")), *fields["related_majors"]]))
    fields.setdefault("in_cahe_whitelist", fields.get("in_84_whitelist", CompetitionItem.model_fields["in_84_whitelist"].default))
    fields["schedule"] = fields.get("schedule") or fields.get("typical_schedule", "")
    fields["prep_strategy"] = fields.get("prep_strategy") or fields.get("suda_prep_tips", "")
    if isinstance(fields.get("tier"), str):
        fields["tier"] = fields["tier"].strip().upper()
    roles = fields.get("cross_major_roles")
    if isinstance(roles, dict):
        roles = [dict(description, role=name) if isinstance(description, dict)
                 else {"role": name, "responsibilities": description} for name, description in roles.items()]
    fields["cross_major_roles"] = [
        role for entry in items(roles)
        if (role := validated(CrossMajorRole, {**entry, "recommended_majors": strings(entry.get("recommended_majors"))}))
    ]
    return validated(CompetitionItem, fields)


def load_direction(fields: dict) -> DirectionItem | None:
    learning = fields.get("what_to_learn") or {}
    if isinstance(learning, dict):
        fields["what_to_learn"] = {
            **learning,
            "extracurricular_core": learning.get("extracurricular_core") or learning.get("extracurricular_skills", []),
            "advanced_topics": learning.get("advanced_topics") or learning.get("recommended_resources", []),
        }
    return validated(DirectionItem, fields)


def load_outlet(fields: dict) -> OutletItem | None:
    fields = with_aliases(fields, outlet_id=("id",), title=("name",))
    for key in ("related_majors", "jd_core_requirements", "must_have_skills", "bonus_skills",
                "recommended_projects", "recommended_certs_or_tools", "typical_employers",
                "daily_workflow", "resume_star_examples", "career_ladder", "reality_check_pitfalls", "portfolio_checklist"):
        fields[key] = strings(fields.get(key))
    matrix = fields.get("hard_skills_matrix")
    fields["hard_skills_matrix"] = {key: strings(value) for key, value in matrix.items()} if isinstance(matrix, dict) else {}
    roadmap = fields.get("learning_roadmap")
    if isinstance(roadmap, dict):
        roadmap = [dict(value, stage=stage) if isinstance(value, dict) else {"stage": stage, "topics": value}
                   for stage, value in roadmap.items()]
    fields["learning_roadmap"] = [
        stage for entry in items(roadmap)
        if (stage := validated(RoadmapStage, {**entry, "topics": strings(entry.get("topics")),
                                             "deliverables": strings(entry.get("deliverables"))}))
    ]
    rounds = []
    for entry in items(fields.get("interview_rounds")):
        questions = [
            question for raw in items(entry.get("sample_questions"))
            if (question := validated(InterviewQuestionItem, with_aliases(raw))) and question.q.strip()
        ]
        round_item = validated(InterviewRoundItem, {**with_aliases(entry), "sample_questions": questions})
        if round_item and round_item.round.strip():
            rounds.append(round_item)
    fields["interview_rounds"] = rounds
    fresh_grad = fields.get("fresh_grad_requirements")
    fields["fresh_grad_requirements"] = None
    if isinstance(fresh_grad, dict):
        normalized = {}
        for key, field in FreshGradRequirements.model_fields.items():
            if key == "recruitment_source_links":
                continue
            value = fresh_grad.get(key)
            if field.annotation is str:
                normalized[key] = value.strip() if isinstance(value, str) else ""
            else:
                normalized[key] = [item.strip() for item in as_list(value) if isinstance(item, str) and item.strip()]
        normalized["recruitment_source_links"] = recruitment_source_links(normalized["recruitment_sources"])
        fields["fresh_grad_requirements"] = validated(FreshGradRequirements, normalized)
    return validated(OutletItem, fields)


def catalog_plan(row: CatalogMajorItem, credit_rules: dict) -> MajorPlan:
    courses = [
        course for entry in row.semester_course_plan
        if (course := validated(CourseItem, with_aliases(entry, recommended_semester=("semester",))))
    ]
    if not row.semester_course_plan:
        courses = [
            CourseItem(course_id=f"{row.major_id}-stage-{year}-{index + 1}", name=name, credits=0,
                       recommended_semester=year * 2 - 1, module="阶段核心课")
            for year, stage in enumerate(("大一", "大二", "大三", "大四", "大五"), 1)
            for index, name in enumerate(row.core_courses_by_stage.get(stage, []))
        ]
    modules = [ModuleRequirement(module_id=f"catalog_mod_{index + 1}", module_name=name, required_credits=credits)
               for index, (name, credits) in enumerate(row.module_credits.items())]
    for module, credits in zip(modules, module_credit_totals(modules, courses)):
        module.listed_credits = credits
    return MajorPlan(
        **row.model_dump(exclude={"has_detailed_dag", "credits_note"}), has_detailed_dag=False,
        total_credits_required=row.total_credits_reference,
        credits_note=row.credits_note or "学分和课程以教务系统执行方案为准。",
        curriculum_requirements=credit_rules,
        modules=modules,
        courses=courses, transfer_rules=TransferRules(tips=strings(row.transfer_notes)),
    )


@dataclass(frozen=True)
class DataSnapshot:
    majors: dict[str, MajorPlan]
    labs: list[LabItem]
    competitions: list[CompetitionItem]
    outlets: list[OutletItem]
    whitelist: WhitelistCatalogMeta
    policies: PoliciesBundle
    freshness: dict[str, int]
    directions: DirectionsCatalogResponse
    majors_catalog: AllMajorsCatalogResponse = field(default_factory=AllMajorsCatalogResponse)
    intent_taxonomy: dict[str, Any] = field(default_factory=dict)
    experiences: dict[str, Any] = field(default_factory=dict)
    stale_review_items: list[dict[str, Any]] = field(default_factory=list)
    yrd_companies: list[YrdCompanyItem] = field(default_factory=list)
    career_playbooks: dict[str, Any] = field(default_factory=dict)


class DataLoader:
    def __init__(self, data_dir: Path) -> None:
        self.data_dir = Path(data_dir)
        self._lock = Lock()
        self._guardrail = Guardrail()
        self._signature = None
        self._snapshot = None
        self._outlet_counts: dict[Path, int] = {}

    def _read(self, path: Path, *, strict: bool = True, major_names=None):
        raw = json.loads(path.read_text(encoding="utf-8-sig"))
        if not isinstance(raw, (dict, list)):
            raise ValueError("Expected a JSON object or array")
        if path.name == "v6_experiences.json" and not complete_experiences(raw):
            raise ValueError("Incomplete v7.0 experiences")
        if is_student_catalog(path):
            is_pathway = path.parent.name == "pathways"
            if path.parent.name in {"pathways", "policies"} and major_names is None:
                catalog_path = self.data_dir / "majors" / MAJOR_CATALOG
                catalog = json.loads(catalog_path.read_text(encoding="utf-8-sig")) if catalog_path.is_file() else {}
                major_names = catalog_academic_names(catalog)
            if issues := catalog_privacy_issues(
                raw, major_names=major_names or (),
                preserve_scholarship=path.name in OFFICIAL_AID_FILES,
                scan_names=path.parent.name in {"pathways", "policies"},
                catalog_name=path.name,
            ):
                if not strict and (is_pathway or path.parent.name == "policies"):
                    # Preserve live availability for legacy outlet imports after removing the private prose.
                    return self._guardrail.clean_data(raw, free_text=True, major_names=major_names or (),
                                                      preserve_scholarship=path.name in OFFICIAL_AID_FILES)
                location, category, _ = issues[0]
                raise ValueError(f"{path.name}: {category} at {location}")
            return raw
        verified_labs = (path.parent.name, path.name) == ("labs", "labs_suda.json")
        if verified_labs:
            # Lab rows may inherit published provenance from the collection.
            rows = raw.get("labs") if isinstance(raw, dict) else raw
            if isinstance(rows, list):
                normalized = [{**row, **provenance(row, date.today(), raw)} if isinstance(row, dict) else row for row in rows]
                raw = {**raw, "labs": normalized} if isinstance(raw, dict) else normalized
        return self._guardrail.clean_data(raw, preserve_scholarship=path.name in OFFICIAL_AID_FILES,
                                          verified_labs=verified_labs)

    def reload(self, *, force: bool = True, strict: bool = False) -> DataSnapshot:
        with self._lock:
            today = date.today()
            failed = False
            try:
                major_paths = sorted(path for path in (self.data_dir / "majors").iterdir() if path.suffix == ".json")
            except FileNotFoundError:
                major_paths = []
            except OSError:
                logger.warning("Unable to list the majors data directory")
                major_paths = []
                failed = True
            catalog_paths = [self.data_dir / filename for filename in CATALOG_PATHS]
            major_catalog_path = self.data_dir / "majors" / MAJOR_CATALOG
            deep_paths = [self.data_dir / filename for filename in DEEP_OUTLET_MINIMUMS]
            paths = major_paths + catalog_paths + deep_paths
            signatures = {}
            for path in paths:
                try:
                    stat = path.stat()
                    signatures[path] = (stat.st_mtime_ns, stat.st_size)
                except FileNotFoundError:
                    if path in major_paths:
                        failed = True
                        logger.warning("Data file %s disappeared during reload", path.name)
                except OSError:
                    logger.warning("Unable to stat data file %s", path.name)
                    failed = True
            experiences_path = self.data_dir / "interactive/v6_experiences.json"
            if experiences_path not in signatures:
                if strict and (major_catalog_path in signatures or self._snapshot and self._snapshot.experiences):
                    raise ValueError("Missing v7.0 experiences source")
                if self._snapshot and self._snapshot.experiences:
                    return self._snapshot
            signature = (today, signatures)
            if failed and strict:
                raise ValueError("Unable to inspect the complete source snapshot")
            if self._snapshot is not None and (failed or (not strict and not force and signature == self._signature)):
                return self._snapshot
            loaded = {}
            major_names = catalog_academic_names({})
            for path in signatures:
                try:
                    loaded[path] = self._read(path, strict=strict, major_names=major_names)
                    if path == major_catalog_path and isinstance(loaded[path], dict):
                        major_names = catalog_academic_names(loaded[path])
                except (OSError, ValueError) as exc:
                    if strict:
                        raise ValueError(f"Invalid source data in {path.name}") from exc
                    logger.warning("Unable to read or parse data file %s", path.name)
                    if self._snapshot is not None:
                        return self._snapshot
                    failed = True
            majors = {}
            for path in major_paths:
                if path == major_catalog_path:
                    continue
                raw = loaded.get(path)
                rows = items(raw, "majors", "plans")
                if isinstance(raw, dict) and not any(key in raw for key in ("items", "majors", "plans")):
                    rows = [raw]
                for row in rows:
                    plan = load_major(row, path.stem, today, raw)
                    if plan:
                        majors[plan.major_id] = plan
            (labs_raw, comps_raw, catalog_raw, outlets_raw, advancement, scholarships, entrepreneurship,
             directions_raw, all_advancement, party_youth_league, study_abroad, credit_rules,
             financial_aid, campus_calendar, taxonomy, military_service, policy_decoders, experiences_raw,
             graduate_raw, companies_raw, playbooks_raw) = (
                loaded.get(path) for path in catalog_paths
            )

            def load_rows(raw, key, convert):
                return [item for row in items(raw, key)
                        if (item := convert({**row, **provenance(row, today, raw)}))]

            graduate = validated(GraduateProgramsResponse, graduate_raw) if graduate_raw is not None else None
            playbooks = validated(CareerPlaybooksResponse, playbooks_raw) if playbooks_raw is not None else None
            companies = load_rows(companies_raw, "companies", lambda row: validated(YrdCompanyItem, row))
            if (graduate_raw is not None and not graduate or playbooks_raw is not None and not playbooks
                    or companies_raw is not None and (
                        not isinstance(companies_raw, dict) or not isinstance(companies_raw.get("companies"), list)
                        or len(companies) != len(companies_raw["companies"]))):
                if strict:
                    raise ValueError("Invalid structure in a v9.0 catalog")
                if self._snapshot is not None:
                    return self._snapshot
                failed = True
            for bundle, collection in ((graduate, "programs"), (playbooks, "playbooks")):
                if bundle:
                    bundle.stale_warning = provenance(bundle.model_dump(), today)["stale_warning"]
                    for row in getattr(bundle, collection):
                        row.stale_warning = provenance(row.model_dump(), today)["stale_warning"]
            if graduate:
                graduate.total = len(graduate.programs)
                graduate.colleges = list(dict.fromkeys(row.college for row in graduate.programs))

            experiences = experiences_raw if isinstance(experiences_raw, dict) else {}
            directory = items(experiences.get("college_directory_and_campuses"))
            campuses = {normalized_college(row["college"]): row for row in directory if row.get("college")}
            labs = load_rows(labs_raw, "labs", load_lab)
            for lab in labs:
                if entry := campuses.get(normalized_college(lab.college)):
                    lab.campus = entry.get("primary_campus", "")
                    lab.secondary_campuses = strings(entry.get("secondary_campuses"))
            competitions = load_rows(comps_raw, "competitions", load_competition)
            outlet_shards = {path: load_rows(loaded[path], "outlets", load_outlet) for path in deep_paths if path in loaded}
            outlet_counts = {path: len({row.outlet_id for row in rows}) for path, rows in outlet_shards.items()}
            invalid_outlets = False
            for path, count in outlet_counts.items():
                raw = loaded[path]
                rows = raw if isinstance(raw, list) else raw.get("outlets")
                if (not isinstance(rows, list) or len(rows) != len(outlet_shards[path])
                        or isinstance(raw, dict) and raw.get("total", len(rows)) != len(rows)):
                    invalid_outlets = True
            outlet_rows = [row for rows in outlet_shards.values() for row in rows] if outlet_shards else load_rows(outlets_raw, "outlets", load_outlet)
            outlets = list({row.outlet_id: row for row in outlet_rows}.values())
            major_root = loaded.get(major_catalog_path, {})
            major_rows = load_rows(major_root, "majors", lambda row: validated(CatalogMajorItem, row))
            catalog_fields = dict(major_root) if isinstance(major_root, dict) else {}
            catalog = validated(AllMajorsCatalogResponse, {**catalog_fields, "majors": major_rows, "total": len(major_rows)})
            minimums = DEEP_OUTLET_MINIMUMS if str(catalog_fields.get("version", "")).startswith("5.") else LEGACY_OUTLET_MINIMUMS
            invalid_catalog = (
                major_catalog_path in loaded and (
                    catalog is None or not isinstance(catalog_fields.get("majors"), list)
                    or len(major_rows) != len(catalog_fields["majors"])
                    or len({row.major_id for row in major_rows}) != len(major_rows)
                    or catalog_fields.get("total", len(major_rows)) != len(major_rows)
                    or any(row.has_detailed_dag and row.major_id not in majors for row in major_rows)
                    or any(outlet_counts.get(self.data_dir / name, 0) < minimum
                           for name, minimum in minimums.items())
                    or any(not (row.industry_sector and row.jd_core_requirements and row.typical_employers
                                and all(row.hard_skills_matrix.get(key) for key in
                                        ("must_have", "tools_and_frameworks", "bonus_skills", "campus_foundations")))
                           for row in outlets)
                )
                or any(outlet_counts.get(path, 0) < count for path, count in self._outlet_counts.items())
                or invalid_outlets
                or (credit_rules is not None or major_catalog_path in loaded) and not complete_credit_rules(credit_rules)
            )
            if invalid_catalog:
                logger.warning("Invalid structure in major catalog, outlet catalog, or credit rules")
                if self._snapshot is not None:
                    return self._snapshot
                failed = True
            catalog = catalog or AllMajorsCatalogResponse()
            if not catalog.majors and major_catalog_path not in loaded:
                rows = [CatalogMajorItem.model_validate({**plan.model_dump(),
                        "total_credits_reference": plan.total_credits_required}) for plan in majors.values()]
                catalog = AllMajorsCatalogResponse(majors=rows, total=len(rows),
                                                    colleges=list(dict.fromkeys(row.college for row in rows)))
            for row in catalog.majors:
                plan = majors.get(row.major_id)
                if plan:
                    fields = row.model_dump(include={
                        "core_courses_by_stage", "postgrad_exam_focus", "recommended_career_keywords",
                    })
                    for name in ("major_core_skills", "curriculum_highlights"):
                        if not getattr(plan, name):
                            fields[name] = getattr(row, name)
                    majors[row.major_id] = plan.model_copy(update=fields)
                else:
                    majors[row.major_id] = catalog_plan(row, catalog.university_wide_credit_rules_summary)
            majors_catalog = catalog
            direction_rows = load_rows(directions_raw, "directions", load_direction)
            direction_root = directions_raw if isinstance(directions_raw, dict) else {}
            directions = DirectionsCatalogResponse(
                version=str(direction_root.get("version", "3.0")), collected_at=str(direction_root.get("collected_at", "")),
                total=len(direction_rows), domain_groups=strings(direction_root.get("domain_groups")), directions=direction_rows,
            )
            freshness = Counter(verified_count=0, pending_count=0, stale_count=0)
            review_items = []

            def count(fields: dict, collection: str, record_id: str, title: str) -> None:
                freshness["verified_count" if fields["confidence_status"] == "已核实" else "pending_count"] += 1
                freshness["stale_count"] += fields["stale_warning"]
                try:
                    age = (today - date.fromisoformat(fields["collected_at"])).days
                except ValueError:
                    age = None
                reasons = []
                if fields["stale_warning"]:
                    reasons.append("stale")
                elif age is not None and age >= FRESHNESS_DAYS - REVIEW_LEAD_DAYS:
                    reasons.append("due_soon")
                if fields["confidence_status"] == "待核实":
                    reasons.append("pending_verification")
                if reasons:
                    review_items.append({**fields, "collection": collection, "record_id": record_id,
                                         "title": title, "age_days": age, "reasons": reasons})

            for collection, entries, id_field, title_field in (
                ("majors", majors.values(), "major_id", "major_name"),
                ("labs", labs, "lab_id", "lab_name"),
                ("competitions", competitions, "comp_id", "name"),
                ("outlets", outlets, "outlet_id", "title"),
                ("directions", direction_rows, "direction_id", "name"),
                ("graduate_programs", graduate.programs if graduate else [], "program_id", "program_name"),
                ("yrd_companies", companies, "company_id", "company_name"),
                ("career_playbooks", playbooks.playbooks if playbooks else [], "playbook_id", "title"),
            ):
                for entry in entries:
                    count(entry.model_dump(include=set(PROVENANCE)), collection,
                          getattr(entry, id_field), getattr(entry, title_field))
            if experiences:
                count(provenance(experiences, today), "experiences", "v6_experiences", "东吴学途互动体验")
            for row in directory:
                name = row.get("college", "")
                count(provenance({**row, "source_url": row.get("official_site_url")}, today, experiences),
                      "experiences", name, name)
            catalog = catalog_raw if isinstance(catalog_raw, dict) else {}
            catalog_entries = []
            for index, row in enumerate(items(catalog_raw, "competitions", "catalog"), 1):
                fields = with_aliases(row, index=("no", "rank"), name=("title",),
                                      suitable_disciplines=("applicable_disciplines",))
                fields.setdefault("index", index)
                fields["suitable_disciplines"] = strings(fields.get("suitable_disciplines"))
                item = validated(WhitelistSummaryItem, fields)
                if item:
                    catalog_entries.append(item)
                    count(provenance(row, today, catalog), "whitelist", str(item.index), item.name)
            catalog_source = dict(catalog)
            sources = {row["source_url"] for row in items(catalog_raw, "competitions", "catalog")
                       if isinstance(row.get("source_url"), str)}
            if len(sources) == 1:
                catalog_source.setdefault("source_url", next(iter(sources)))
            catalog_fields = provenance(catalog_source, today)
            whitelist = WhitelistCatalogMeta(
                **catalog_fields, edition=str(catalog.get("edition") or catalog.get("catalog_name")
                                              or WhitelistCatalogMeta.model_fields["edition"].default),
                total_count=len(catalog_entries), items=catalog_entries,
            )

            def policy_tree(value, parent=None, *, path=""):
                if isinstance(value, list):
                    return [policy_tree(row, parent, path=f"{path}[{index}]") for index, row in enumerate(value)]
                if not isinstance(value, dict):
                    return value
                children = {key: f"{path}.{key}" for key in value}
                if value and all(isinstance(child, (dict, list)) for child in value.values()):
                    return {key: policy_tree(child, parent, path=children[key]) for key, child in value.items()}
                row = with_aliases(value, source_url=("official_url", "url", "platform_url"))
                fields = provenance(row, today, parent)
                if any(key in row for key in PROVENANCE[:3]):
                    title = next((row[key] for key in ("title", "name", "module_title", "section_title")
                                  if isinstance(row.get(key), str)), path)
                    count(fields, "policies", path, title)
                return {**{key: policy_tree(child, fields, path=children[key]) for key, child in value.items()}, **fields}

            def policy_group(raw, key):
                if isinstance(raw, list):
                    return {"items": policy_tree(items(raw, key, "policies"), path=key)}
                if key == "financial_aid" and isinstance(raw, dict):
                    summary = raw.get("detailed_summary")
                    if isinstance(summary, dict) and isinstance(summary.get("stacking_matrix"), list):
                        # Give the new table the same section shape and deep link as the aid modules.
                        matrix = {"module_title": "奖助项目兼得规则", "stacking_matrix": summary["stacking_matrix"]}
                        raw = {**raw, "detailed_summary": {**summary, "stacking_matrix": matrix}}
                return policy_tree(raw, path=key) if isinstance(raw, dict) else {}

            if isinstance(all_advancement, dict) and "sections" in all_advancement and not isinstance(all_advancement["sections"], dict):
                logger.warning("Invalid structure in all_advancement_policies_suda.json: sections must be a dict")
                failed = True
                if self._snapshot is not None:
                    return self._snapshot
                all_advancement = {}
            groups = {"advancement": advancement, "entrepreneurship": entrepreneurship, "all_advancement": all_advancement,
                      "party_youth_league": party_youth_league, "study_abroad": study_abroad,
                      "curriculum_credit_rules": credit_rules, "financial_aid": financial_aid,
                      "campus_calendar": campus_calendar, "military_service": military_service,
                      "policy_decoders": policy_decoders}
            scholarships_root = scholarships if isinstance(scholarships, dict) else {}
            policies = PoliciesBundle(
                **{key: policy_group(raw, key) for key, raw in groups.items()},
                scholarships=policy_tree(items(scholarships, "scholarships", "policies"), scholarships, path="scholarships"),
                scholarships_note=str(scholarships_root.get("note", "")),
                graduate_programs=graduate.model_dump() if graduate else {},
                scholarships_meta=policy_tree({name: scholarships_root[name]
                                               for name in ("policy_highlights", "detailed_summary", "note")
                                               if name in scholarships_root}, scholarships_root,
                                              path="scholarships_meta") if scholarships_root else {},
                metadata={key: provenance(with_aliases(raw, source_url=("official_url", "url")) if isinstance(raw, dict)
                                          else {}, today)
                          for key, raw in {**groups, "scholarships": scholarships,
                                           "graduate_programs": graduate_raw if graduate else None}.items() if raw},
            )
            snapshot = DataSnapshot(majors, labs, competitions, outlets, whitelist, policies, dict(freshness), directions,
                                    majors_catalog, taxonomy if isinstance(taxonomy, dict) else {}, experiences,
                                    sorted(review_items, key=lambda row: (
                                        "stale" not in row["reasons"], "due_soon" not in row["reasons"],
                                        -(row["age_days"] or 0), row["collection"], row["record_id"],
                                    )), yrd_companies=companies,
                                    career_playbooks=playbooks.model_dump(exclude={"matched_playbook"}) if playbooks else {})
            if self._snapshot is not None and major_catalog_path in self._signature[1]:
                previous = self._snapshot
                if (any(path not in loaded for path in {major_catalog_path, *catalog_paths, *deep_paths} & self._signature[1].keys())
                        or any(len(current) < len(old) for current, old in (
                            (majors_catalog.majors, previous.majors_catalog.majors), (labs, previous.labs),
                            (competitions, previous.competitions), (direction_rows, previous.directions.directions),
                            (whitelist.items, previous.whitelist.items), (policies.scholarships, previous.policies.scholarships),
                            (policies.graduate_programs.get("programs", []), previous.policies.graduate_programs.get("programs", [])),
                            (companies, previous.yrd_companies),
                            (snapshot.career_playbooks.get("playbooks", []), previous.career_playbooks.get("playbooks", [])),
                        )) or any(not getattr(policies, field) for field in previous.policies.metadata)
                        or previous.intent_taxonomy and not snapshot.intent_taxonomy
                        or previous.experiences.keys() - snapshot.experiences.keys()):
                    logger.warning("Incomplete catalog reload; retaining previous snapshot")
                    return previous
            if not failed:
                self._snapshot, self._signature = snapshot, signature
                self._outlet_counts = outlet_counts
            elif strict:
                raise ValueError("Source data could not be loaded as a complete snapshot")
            return snapshot
