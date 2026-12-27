"""Pathway recommendation and dynamic weekly planner endpoints."""
from fastapi import APIRouter, HTTPException, Request

from ..engines.catalog_query import recommend_pathways
from ..engines.planner import UnknownPlanTarget, adjust_plan, generate_plan
from ..schemas import (
    PathwayRecommendRequest,
    PathwayRecommendResponse,
    PlannerAdjustRequest,
    PlannerGenerateRequest,
    PlannerResponse,
    TaskItem,
)
from .deps import Data, require_major

router = APIRouter()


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
