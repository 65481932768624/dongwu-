"""Health check, feedback corrections, and counselor overview dashboard endpoints."""
from collections import Counter
from datetime import datetime, timezone
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request, status

from ..config import OFFICIAL_MODELS
from ..core.credits import completion_pct
from ..data.provenance import normalized_college
from ..engines.counselor_insights import (
    build_governance_spec,
    compute_campus_research_gaps,
    compute_prerequisite_bottlenecks,
)
from ..engines.planner import generate_plan
from ..engines.text_matching import GOAL_LABELS
from ..schemas import (
    CorrectionRequest,
    CorrectionResponse,
    CounselorOverviewResponse,
    PlannerGenerateRequest,
)
from .deps import Data

router = APIRouter()


@router.get("/health")
def health(request: Request):
    return {"status": "ok", "llm_mode": request.app.state.settings.llm_mode, "models": OFFICIAL_MODELS}


@router.post("/feedback/correction", response_model=CorrectionResponse)
def correction(payload: CorrectionRequest, request: Request, data: Data):
    guardrail = request.app.state.guardrail
    clean, passed = guardrail.filter_fields(
        payload.model_dump(exclude={"suggested_source_url"}),
        major_names={row.major_name for row in data.majors_catalog.majors},
    )
    clean["target_id"] = clean["target_id"][:150]
    clean["issue_description"] = clean["issue_description"][:1500]
    clean["suggested_source_url"], url_passed = guardrail.filter_url(payload.suggested_source_url)
    ticket = uuid4().hex
    try:
        request.app.state.correction_log.append(ticket, clean)
    except OSError:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="纠错记录暂时无法保存，请稍后重试。") from None
    return CorrectionResponse(
        ticket_id=ticket, message="已记录纠错反馈，感谢提供核查线索。", guardrail_passed=passed and url_passed,
    )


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
            payload = PlannerGenerateRequest(
                major_id=major.major_id, grade=grade, goals=goals, weekly_available_hours=available,
            )
            plan = generate_plan(payload, data)
            workload[
                "overload" if plan.overload_warning
                else "watch" if plan.weekly_planned_hours >= 0.8 * min(available, 18)
                else "healthy"
            ] += 1
        distribution.append({
            "major": major.major_name, "college": major_college, "count": len(progress),
            "avg_progress_pct": round(sum(progress) / len(progress), 1),
        })
    students = len(distribution) * len(profiles)

    def pct(n, total):
        return round(n / total * 100, 1) if total else 0.0

    return CounselorOverviewResponse(
        generated_at=datetime.now(timezone.utc).isoformat(),
        anonymization_note="学业进度、目标及负荷使用各专业的模拟场景。数据新鲜度与护栏计数来自当前资料及服务进程。",
        total_simulated_students=students, major_distribution=distribution,
        top_student_concerns=[
            {"topic": topic, "share_pct": pct(n, students), "trend": "模拟场景"}
            for topic, n in concerns.most_common()
        ],
        workload_alert_stats={f"{level}_pct": pct(workload[level], students) for level in ("healthy", "watch", "overload")},
        data_freshness_summary=data.freshness, guardrail_audit_summary=request.app.state.guardrail.summary(),
        selected_college=selected_college, colleges=colleges, stale_review_items=data.stale_review_items,
        prerequisite_bottlenecks=compute_prerequisite_bottlenecks(data, selected, simulated_per_major=len(profiles)),
        campus_research_gaps=compute_campus_research_gaps(data, selected, selected_college),
        governance_spec=build_governance_spec(),
    )
