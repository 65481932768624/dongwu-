import json
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from threading import Lock
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, status

from ..config import OFFICIAL_MODELS
from ..data_loader import DataSnapshot, normalized_college
from ..engines.academic_graph import completion_pct, evaluate_academic
from ..engines.advisor import conduct_interview
from ..engines.planner import UnknownPlanTarget, adjust_plan, generate_plan
from ..engines.recommender import (
    GOAL_LABELS, contains, key, filter_competitions, filter_labs, filter_outlets, generate_lab_email_draft, list_directions,
    match_direction_resources, match_outlet_resources, recommend_pathways,
)
from ..schemas import (
    AcademicEvaluateRequest, AcademicEvaluateResponse, AdvisorChatRequest, AdvisorChatResponse, CompetitionItem,
    AdvisorInterviewRequest, AdvisorInterviewResponse, AllMajorsCatalogResponse,
    CorrectionRequest, CorrectionResponse, CounselorOverviewResponse, DirectionDetailResponse, DirectionsCatalogResponse,
    EmailDraftRequest, EmailDraftResponse,
    LabItem, LabMatchRequest, MajorPlan, MajorSummary, OutletItem, OutletResourcesResponse,
    PathwayRecommendRequest, PathwayRecommendResponse,
    PlannerAdjustRequest, PlannerGenerateRequest, PlannerResponse, PoliciesBundle, TaskItem, WhitelistCatalogMeta,
)

router = APIRouter(prefix="/api/v1")


class CorrectionLog:
    def __init__(self, path: Path) -> None:
        self.path = path
        self._lock = Lock()

    def append(self, ticket: str, payload: dict) -> None:
        entry = {"ticket_id": ticket, "recorded_at": datetime.now(timezone.utc).isoformat(), **payload}
        line = json.dumps(entry, ensure_ascii=False) + "\n"
        with self._lock, self.path.open("a", encoding="utf-8") as stream:
            stream.write(line)


def get_data(request: Request) -> DataSnapshot:
    return request.app.state.loader.reload(force=False)


Data = Annotated[DataSnapshot, Depends(get_data)]


def require_major(major_id: str, data: DataSnapshot) -> MajorPlan:
    major = data.majors.get(major_id)
    if not major:
        raise HTTPException(status_code=404, detail="未找到对应专业的培养方案。")
    return major


@router.get("/health")
def health(request: Request):
    return {"status": "ok", "llm_mode": request.app.state.settings.llm_mode, "models": OFFICIAL_MODELS}


@router.get("/majors", response_model=list[MajorSummary])
def list_majors(data: Data):
    return [MajorSummary.model_validate({**major.model_dump(), "course_count": len(major.courses)})
            for major in data.majors.values()]


@router.get("/majors/{major_id}/plan", response_model=MajorPlan)
def major_plan(major_id: str, data: Data):
    return require_major(major_id, data)


@router.get("/majors/catalog", response_model=AllMajorsCatalogResponse)
def majors_catalog(data: Data, college: str = "", discipline_category: str = "", has_detailed_dag: bool | None = None,
                   q: str = ""):
    catalog = data.majors_catalog
    filtered = [row for row in catalog.majors
                if (not college or key(college) == key(row.college))
                and (not discipline_category or key(discipline_category) == key(row.discipline_category))
                and (has_detailed_dag is None or row.has_detailed_dag == has_detailed_dag)
                and contains(q, row.major_name, row.major_id, row.major_code, row.college, row.discipline_category)]
    return catalog.model_copy(update={"majors": filtered, "total": len(filtered)})


@router.post("/academic/evaluate", response_model=AcademicEvaluateResponse)
def academic_evaluate(payload: AcademicEvaluateRequest, data: Data):
    major = require_major(payload.major_id, data)
    target = require_major(payload.target_transfer_major_id, data) if payload.target_transfer_major_id else None
    return evaluate_academic(payload, major, target)


@router.get("/labs", response_model=list[LabItem])
def list_labs(data: Data, college: str = "", major_id: str = "", skill: str = "", q: str = "",
              mode: Literal["all", "skill_match", "undecided_major_infer"] = "all",
              known_skills: str = "", completed_skills: str = "", interests: str = "", campus: str = ""):
    return filter_labs(data, college, major_id, skill, q, campus=campus, mode=mode,
                       known_skills=split_query_list(known_skills), completed_skills=split_query_list(completed_skills),
                       interests=split_query_list(interests))


def split_query_list(value: str) -> list[str]:
    return [item.strip() for item in value.replace("，", ",").split(",") if item.strip()]


@router.post("/labs/match", response_model=list[LabItem])
def match_labs(payload: LabMatchRequest, request: Request, data: Data):
    fields, _ = request.app.state.guardrail.filter_fields(payload.model_dump(exclude={"mode"}))
    return filter_labs(data, mode=payload.mode, **fields)


@router.get("/nlu/taxonomy")
def nlu_taxonomy(data: Data):
    return data.intent_taxonomy


@router.post("/labs/email-draft", response_model=EmailDraftResponse)
def lab_email(payload: EmailDraftRequest, request: Request, data: Data):
    lab = next((item for item in data.labs if item.lab_id == payload.lab_id), None)
    if lab is None:
        raise HTTPException(status_code=404, detail="未找到对应课题组。")
    guardrail = request.app.state.guardrail

    clean, passed = guardrail.filter_fields(payload.model_dump(exclude={"lab_id"}))
    draft = generate_lab_email_draft(payload.model_copy(update=clean), lab)
    text, draft_passed = guardrail.filter_fields(draft.model_dump(include={"subject", "body", "checklist"}))
    return draft.model_copy(update={**text, "guardrail_passed": passed and draft_passed})


@router.get("/outlets", response_model=list[OutletItem])
def list_outlets(data: Data, major_id: str = "", category: str = "", q: str = "", industry_sector: str = "", skill: str = "",
                 degree_preference: str = "", cross_major_difficulty: str = "", suzhou_ecosystem_fit: str = ""):
    return filter_outlets(data, major_id, category, q, industry_sector, skill,
                          degree_preference, cross_major_difficulty, suzhou_ecosystem_fit)


@router.get("/outlets/{outlet_id}/resources", response_model=OutletResourcesResponse)
def outlet_resources(outlet_id: str, data: Data):
    outlet = next((row for row in data.outlets if row.outlet_id == outlet_id), None)
    if outlet is None:
        raise HTTPException(status_code=404, detail="未找到该岗位")
    return match_outlet_resources(outlet, data)


@router.get("/competitions", response_model=list[CompetitionItem])
def list_competitions(data: Data, tier: str = "", major_id: str = "", q: str = "", hard_tech_track: str = ""):
    return filter_competitions(data, tier, major_id, q, hard_tech_track)


@router.get("/competitions/whitelist-84", response_model=WhitelistCatalogMeta)
def whitelist(data: Data):
    return data.whitelist


@router.get("/policies", response_model=PoliciesBundle)
def policies(data: Data):
    return data.policies


@router.get("/experiences")
def experiences(data: Data):
    return data.experiences


@router.get("/directions", response_model=DirectionsCatalogResponse)
def directions(data: Data, domain_group: str = "", q: str = ""):
    return list_directions(data, domain_group, q)


@router.get("/directions/{direction_id}", response_model=DirectionDetailResponse)
def direction_detail(direction_id: str, data: Data):
    direction = next((row for row in data.directions.directions if row.direction_id == direction_id), None)
    if direction is None:
        raise HTTPException(status_code=404, detail="未找到对应学习方向。")
    return match_direction_resources(direction, data)


@router.post("/pathways/recommend", response_model=PathwayRecommendResponse)
def pathways(payload: PathwayRecommendRequest, data: Data):
    require_major(payload.major_id, data)
    return recommend_pathways(payload, data)


@router.post("/planner/generate", response_model=PlannerResponse)
async def planner_generate(payload: PlannerGenerateRequest, request: Request, data: Data):
    require_major(payload.major_id, data)
    guardrail = request.app.state.guardrail
    clean, passed = guardrail.filter_fields(payload.model_dump(include={"custom_note", "current_skills"}))
    try:
        plan = generate_plan(payload.model_copy(update=clean), data)
    except UnknownPlanTarget as error:
        raise HTTPException(status_code=404, detail=str(error)) from None
    context = f"{plan.summary}。学生每周可用 {payload.weekly_available_hours:g} 小时。{clean['custom_note']}"
    return await request.app.state.provider.enhance_plan(plan, context, payload.model_name, input_passed=passed)


@router.post("/planner/adjust", response_model=PlannerResponse)
async def planner_adjust(payload: PlannerAdjustRequest, request: Request):
    guardrail = request.app.state.guardrail
    clean, passed = guardrail.filter_fields(payload.model_dump(exclude={"model_name", "plan_id"}))
    clean["current_tasks"] = [TaskItem.model_validate(task) for task in clean["current_tasks"]]
    plan = adjust_plan(payload.model_copy(update=clean))
    return await request.app.state.provider.enhance_plan(plan, clean["instruction"], payload.model_name, input_passed=passed)


@router.post("/advisor/chat", response_model=AdvisorChatResponse)
async def advisor_chat(payload: AdvisorChatRequest, request: Request, data: Data):
    return await request.app.state.provider.chat(payload, data)


@router.post("/advisor/interview", response_model=AdvisorInterviewResponse)
def advisor_interview(payload: AdvisorInterviewRequest, request: Request, data: Data):
    return conduct_interview(payload, data, request.app.state.guardrail)


@router.post("/feedback/correction", response_model=CorrectionResponse)
def correction(payload: CorrectionRequest, request: Request, data: Data):
    guardrail = request.app.state.guardrail
    clean, passed = guardrail.filter_fields(payload.model_dump(exclude={"suggested_source_url"}),
                                            major_names={row.major_name for row in data.majors_catalog.majors})
    clean["target_id"] = clean["target_id"][:150]
    clean["issue_description"] = clean["issue_description"][:1500]
    clean["suggested_source_url"], url_passed = guardrail.filter_url(payload.suggested_source_url)
    ticket = uuid4().hex
    try:
        request.app.state.correction_log.append(ticket, clean)
    except OSError:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="纠错记录暂时无法保存，请稍后重试。") from None
    return CorrectionResponse(ticket_id=ticket, message="已记录纠错反馈，感谢提供核查线索。", guardrail_passed=passed and url_passed)


@router.get("/counselor/overview", response_model=CounselorOverviewResponse)
def counselor_overview(request: Request, data: Data, college: str = ""):
    colleges = [row["college"] for row in data.experiences.get("college_directory_and_campuses", []) if row.get("college")]
    colleges = colleges or data.majors_catalog.colleges
    selected = normalized_college(college)
    selected_college = next((name for name in colleges if normalized_college(name) == selected), "")
    catalog_colleges = {row.major_id: row.college for row in data.majors_catalog.majors}
    distribution = []
    concerns: Counter[str] = Counter()
    workload: Counter[str] = Counter()
    profiles = (
        (1, ["research_lab", "major_transfer"], 15), (2, ["scholarship", "research_lab"], 12),
        (3, ["postgrad_recommend", "direct_employment", "research_lab", "entrepreneurship"], 15),
        (4, ["postgrad_exam", "civil_service", "direct_employment"], 18),
    )
    for major in data.majors.values():
        major_college = catalog_colleges.get(major.major_id, major.college)
        if selected and normalized_college(major_college) != selected:
            continue
        progress = []
        for grade, goals, available in profiles:
            credits = sum(course.credits for course in major.courses if course.recommended_semester < grade * 2 - 1)
            progress.append(completion_pct(credits, major.total_credits_required))
            concerns.update(GOAL_LABELS[goal] for goal in goals)
            payload = PlannerGenerateRequest(major_id=major.major_id, grade=grade, goals=goals,
                                             weekly_available_hours=available)
            plan = generate_plan(payload, data)
            workload["overload" if plan.overload_warning else
                     "watch" if plan.weekly_planned_hours >= 0.8 * min(available, 18) else "healthy"] += 1
        distribution.append({"major": major.major_name, "college": major_college, "count": len(progress),
                             "avg_progress_pct": round(sum(progress) / len(progress), 1)})
    students = len(distribution) * len(profiles)

    def pct(n, total):
        return round(n / total * 100, 1) if total else 0.0

    return CounselorOverviewResponse(
        generated_at=datetime.now(timezone.utc).isoformat(),
        anonymization_note="学业进度、目标及负荷使用各专业的模拟场景。数据新鲜度与护栏计数来自当前资料及服务进程。",
        total_simulated_students=students, major_distribution=distribution,
        top_student_concerns=[{"topic": topic, "share_pct": pct(n, students), "trend": "模拟场景"}
                              for topic, n in concerns.most_common()],
        workload_alert_stats={f"{level}_pct": pct(workload[level], students) for level in ("healthy", "watch", "overload")},
        data_freshness_summary=data.freshness, guardrail_audit_summary=request.app.state.guardrail.summary(),
        selected_college=selected_college, colleges=colleges, stale_review_items=data.stale_review_items,
    )
