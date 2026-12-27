"""Majors catalog, training plans, and academic DAG evaluation endpoints."""
from fastapi import APIRouter

from ..engines.academic_graph import evaluate_academic
from ..engines.text_matching import contains, key
from ..schemas import (
    AcademicEvaluateRequest,
    AcademicEvaluateResponse,
    AllMajorsCatalogResponse,
    MajorPlan,
    MajorSummary,
)
from .deps import Data, require_major

router = APIRouter()


@router.get("/majors", response_model=list[MajorSummary])
def list_majors(data: Data):
    return [
        MajorSummary.model_validate({**major.model_dump(), "course_count": len(major.courses)})
        for major in data.majors.values()
    ]


@router.get("/majors/{major_id}/plan", response_model=MajorPlan)
def major_plan(major_id: str, data: Data):
    return require_major(major_id, data)


@router.get("/majors/catalog", response_model=AllMajorsCatalogResponse)
def majors_catalog(
    data: Data,
    college: str = "",
    discipline_category: str = "",
    has_detailed_dag: bool | None = None,
    q: str = "",
):
    catalog = data.majors_catalog
    filtered = [
        row for row in catalog.majors
        if (not college or key(college) == key(row.college))
        and (not discipline_category or key(discipline_category) == key(row.discipline_category))
        and (has_detailed_dag is None or row.has_detailed_dag == has_detailed_dag)
        and contains(q, row.major_name, row.major_id, row.major_code, row.college, row.discipline_category)
    ]
    return catalog.model_copy(update={"majors": filtered, "total": len(filtered)})


@router.post("/academic/evaluate", response_model=AcademicEvaluateResponse)
def academic_evaluate(payload: AcademicEvaluateRequest, data: Data):
    major = require_major(payload.major_id, data)
    target = require_major(payload.target_transfer_major_id, data) if payload.target_transfer_major_id else None
    return evaluate_academic(payload, major, target)
