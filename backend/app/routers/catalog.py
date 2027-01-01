"""Catalog endpoints: labs, outlets, competitions, policies, directions, companies, graduate programs."""
from typing import Literal

from fastapi import APIRouter, HTTPException, Request

from ..engines.catalog_query import (
    filter_competitions,
    filter_graduate_programs,
    filter_labs,
    filter_outlets,
    filter_yrd_companies,
    generate_lab_email_draft,
    list_directions,
    match_direction_resources,
    match_outlet_resources,
)
from ..schemas import (
    AIRiskLevel,
    CareerPlaybooksResponse,
    CompetitionItem,
    DirectionDetailResponse,
    DirectionsCatalogResponse,
    EmailDraftRequest,
    EmailDraftResponse,
    GraduateProgramsResponse,
    LabItem,
    LabMatchRequest,
    OutletItem,
    OutletResourcesResponse,
    PoliciesBundle,
    WhitelistCatalogMeta,
    YrdCompanyItem,
)
from .deps import Data, split_query_list

router = APIRouter()


@router.get("/labs", response_model=list[LabItem])
def list_labs(
    data: Data,
    college: str = "",
    major_id: str = "",
    skill: str = "",
    q: str = "",
    mode: Literal["all", "skill_match", "undecided_major_infer"] = "all",
    known_skills: str = "",
    completed_skills: str = "",
    interests: str = "",
    campus: str = "",
):
    return filter_labs(
        data, college, major_id, skill, q, campus=campus, mode=mode,
        known_skills=split_query_list(known_skills),
        completed_skills=split_query_list(completed_skills),
        interests=split_query_list(interests),
    )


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
def list_outlets(
    data: Data,
    major_id: str = "",
    category: str = "",
    q: str = "",
    industry_sector: str = "",
    skill: str = "",
    degree_preference: str = "",
    cross_major_difficulty: str = "",
    suzhou_ecosystem_fit: str = "",
    ai_risk: AIRiskLevel | None = None,
    prioritize_major_id: str | None = None,
    strict_major: bool | None = None,
):
    strict_id = (major_id or prioritize_major_id or "") if strict_major else (major_id if strict_major is None else "")
    return filter_outlets(
        data, strict_id, category, q, industry_sector, skill,
        degree_preference, cross_major_difficulty, suzhou_ecosystem_fit,
        ai_risk=ai_risk or "",
        prioritize_major_id=prioritize_major_id or (major_id if strict_major is False else ""),
    )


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
    # Keep the original twelve metadata keys stable for clients enumerating tabs.
    metadata = data.policies.metadata.copy()
    extra = data.policies.extended_metadata.copy()
    for key in ("transfer_minor_honors", "academic_rules_and_portals", "certs_and_academic_integrity",
                "baoyan_rules_and_campus_support"):
        if key in metadata:
            extra[key] = metadata.pop(key)
    return data.policies.model_copy(update={"metadata": metadata, "extended_metadata": extra})


@router.get("/graduate-programs", response_model=GraduateProgramsResponse)
def graduate_programs(
    data: Data,
    college: str = "",
    degree_type: str = "",
    study_mode: str = "",
    discipline_category: str = "",
    uses_408: bool | None = None,
    math_level: str = "",
    major_id: str = "",
    strict_major: bool = False,
    q: str = "",
):
    programs = filter_graduate_programs(
        data, college=college, degree_type=degree_type, study_mode=study_mode,
        discipline_category=discipline_category, uses_408=uses_408, math_level=math_level,
        major_id=major_id, strict_major=strict_major, q=q,
    )
    return {**data.policies.graduate_programs, "programs": programs, "total": len(programs)}


@router.get("/companies", response_model=list[YrdCompanyItem])
def companies(
    data: Data,
    city: str = "",
    industry_sector: str = "",
    company_type: str = "",
    discipline_cluster: str = "",
    major_id: str = "",
    strict_major: bool = False,
    q: str = "",
):
    return filter_yrd_companies(
        data, city=city, industry_sector=industry_sector, company_type=company_type,
        discipline_cluster=discipline_cluster, major_id=major_id, strict_major=strict_major, q=q,
    )


@router.get("/career-playbooks", response_model=CareerPlaybooksResponse)
def career_playbooks(data: Data, major_id: str = ""):
    catalog = data.career_playbooks
    playbook_id = catalog.get("major_to_playbook_map", {}).get(major_id)
    matched = next((row for row in catalog.get("playbooks", []) if row["playbook_id"] == playbook_id), None)
    return {**catalog, "matched_playbook": matched}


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
