"""Domain record parsers converting raw JSON rows into validated Pydantic schemas."""
import re
from datetime import date

from ..career_sources import recruitment_source_links
from ..core.credits import module_credit_totals
from ..schemas import (
    CatalogMajorItem,
    CompetitionItem,
    CourseItem,
    CrossMajorRole,
    DirectionItem,
    FreshGradRequirements,
    InterviewQuestionItem,
    InterviewRoundItem,
    LabItem,
    MajorPlan,
    ModuleRequirement,
    OutletItem,
    PaperItem,
    RoadmapStage,
    TransferRules,
)
from .provenance import (
    LAB_SKILL_FIELDS,
    UNKNOWN,
    as_list,
    items,
    provenance,
    strings,
    transfer_rules,
    validated,
    with_aliases,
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
        course = with_aliases(
            entry, course_id=("id", "code"), name=("course_name", "title"),
            recommended_semester=("semester",),
            prerequisites=("prerequisite_ids", "prerequisite"),
        )
        course.setdefault("name", course.get("course_id"))
        course["prerequisites"] = strings(course.get("prerequisites"))
        course["skills_gained"] = strings(course.get("skills_gained"))
        parsed = validated(CourseItem, course)
        if parsed and parsed.course_id:
            courses[parsed.course_id] = parsed
    names = {course.name: course_id for course_id, course in courses.items()}
    for course in courses.values():
        course.prerequisites = list(dict.fromkeys(
            names.get(key, key) if key not in courses else key
            for key in course.prerequisites
        ))
    for module, credits in zip(modules, module_credit_totals(modules, courses.values())):
        module.listed_credits = credits
    fields.update(
        provenance(raw, today, parent), modules=modules, courses=list(courses.values()),
        transfer_rules=transfer_rules(fields.get("transfer_rules"), fields),
    )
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
        roles = [
            dict(description, role=name) if isinstance(description, dict)
            else {"role": name, "responsibilities": description}
            for name, description in roles.items()
        ]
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
    for key in (
        "related_majors", "jd_core_requirements", "must_have_skills", "bonus_skills",
        "recommended_projects", "recommended_certs_or_tools", "typical_employers",
        "daily_workflow", "resume_star_examples", "career_ladder", "reality_check_pitfalls", "portfolio_checklist",
    ):
        fields[key] = strings(fields.get(key))
    matrix = fields.get("hard_skills_matrix")
    fields["hard_skills_matrix"] = {key: strings(value) for key, value in matrix.items()} if isinstance(matrix, dict) else {}
    roadmap = fields.get("learning_roadmap")
    if isinstance(roadmap, dict):
        roadmap = [
            dict(value, stage=stage) if isinstance(value, dict) else {"stage": stage, "topics": value}
            for stage, value in roadmap.items()
        ]
    fields["learning_roadmap"] = [
        stage for entry in items(roadmap)
        if (stage := validated(RoadmapStage, {
            **entry, "topics": strings(entry.get("topics")),
            "deliverables": strings(entry.get("deliverables")),
        }))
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
            CourseItem(
                course_id=f"{row.major_id}-stage-{year}-{index + 1}", name=name, credits=0,
                recommended_semester=year * 2 - 1, module="阶段核心课",
            )
            for year, stage in enumerate(("大一", "大二", "大三", "大四", "大五"), 1)
            for index, name in enumerate(row.core_courses_by_stage.get(stage, []))
        ]
    modules = [
        ModuleRequirement(module_id=f"catalog_mod_{index + 1}", module_name=name, required_credits=credits)
        for index, (name, credits) in enumerate(row.module_credits.items())
    ]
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
