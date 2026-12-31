"""ID-Only deterministic dynamic major guide engine (zero fabrication, 143 majors × all grades)."""
from __future__ import annotations

from typing import Any

from ...core.agent_schemas import (
    ControlledCandidate,
    DynamicGuideChip,
    MajorCurriculumSummary,
    MajorGuideResponse,
)
from ...core.guardrail import Guardrail
from ...data.provenance import normalized_college
from ...data.repository import DataSnapshot
from ..academic_graph import plan_verification
from ..text_matching import GRADE_LABELS, is_general_course
from .interview_options import major_ranked_directions
from .policy_index import policy_index

GRADE_POLICY_TABS: dict[int, tuple[str, ...]] = {
    1: ("all_advancement", "curriculum_credit_rules", "scholarships"),
    2: ("scholarships", "entrepreneurship", "postgrad_recommendation"),
    3: ("postgrad_recommendation", "domestic_kaoyan", "study_abroad"),
    4: ("domestic_kaoyan", "public_exams", "postgrad_recommendation"),
    5: ("domestic_kaoyan", "postgrad_recommendation", "public_exams"),
}

STARTER_KIND_ORDER: dict[int, tuple[str, ...]] = {
    1: ("course", "direction", "lab", "policy"),
    2: ("lab", "competition", "course", "direction"),
    3: ("policy", "lab", "direction", "course"),
    4: ("course", "policy", "direction", "lab"),
    5: ("course", "policy", "direction", "lab"),
}


def _clamp_grade(grade: int | None) -> int:
    if isinstance(grade, int) and 1 <= grade <= 5:
        return grade
    return 1


def _stage_courses(plan, grade: int) -> list:
    semesters = {grade * 2 - 1, grade * 2}
    in_stage = [c for c in plan.courses if c.recommended_semester in semesters]
    if len(in_stage) < 2:
        max_sem = max((c.recommended_semester for c in plan.courses), default=1)
        upper_floor = max(1, min(grade * 2 - 1, max_sem - 1))
        extra = [c for c in plan.courses if c.recommended_semester >= upper_floor and c not in in_stage]
        in_stage = [*in_stage, *extra]
    if not in_stage:
        in_stage = list(plan.courses)
    in_stage.sort(key=lambda c: (
        not c.is_core,
        is_general_course(c.module),
        abs(c.recommended_semester - (grade * 2 - 1)),
        c.recommended_semester,
        c.course_id,
    ))
    return in_stage


def _extract_official_tracks(catalog_row, plan) -> list[str]:
    tracks: list[str] = []
    for item in catalog_row.curriculum_highlights or plan.curriculum_highlights or ():
        clean = item.strip()
        if clean and clean not in tracks:
            tracks.append(clean[:60])
    if not tracks:
        for mod in plan.modules:
            if mod.module_name and "专业" in mod.module_name and mod.module_name not in tracks:
                tracks.append(mod.module_name[:60])
    return tracks[:4]


def _direction_resource_ids(direction, data: DataSnapshot) -> tuple[set[str], set[str]]:
    lab_keys = [k.lower() for k in (*direction.related_lab_keywords, *direction.recommended_skills[:4]) if k]
    comp_keys = [k.lower() for k in (*direction.related_comp_keywords, *direction.recommended_skills[:4]) if k]
    lab_ids = {
        lab.lab_id for lab in data.labs
        if any(k in (lab.lab_name + " " + " ".join(lab.research_directions)).lower() for k in lab_keys)
    } if lab_keys else set()
    comp_ids = {
        comp.comp_id for comp in data.competitions
        if any(k in (comp.name + " " + " ".join(comp.required_skills)).lower() for k in comp_keys)
    } if comp_keys else set()
    return lab_ids, comp_ids


def resolve_catalog_candidate(candidate_id: str, guide: MajorGuideResponse, data: DataSnapshot):
    """Resolve an explicit navigation ID independently of the ranked chip limit."""
    for candidate in guide.controlled_candidates:
        if candidate.candidate_id == candidate_id:
            return candidate, guide
    for prefix, kind, rows, key, title in (
        ("cand_lab_", "lab", data.labs, "lab_id", "lab_name"),
        ("cand_comp_", "competition", data.competitions, "comp_id", "name"),
        ("cand_dir_", "direction", data.directions.directions, "direction_id", "name"),
    ):
        if candidate_id.startswith(prefix):
            entity_id = candidate_id[len(prefix):]
            row = next((r for r in rows if getattr(r, key) == entity_id), None)
            if row:
                return ControlledCandidate(candidate_id=candidate_id, kind=kind, entity_id=entity_id,
                                           label=getattr(row, title)[:96]), guide
    if candidate_id.startswith("cand_course_"):
        course_id = candidate_id.removeprefix("cand_course_")
        for plan in data.majors.values():
            course = next((c for c in plan.courses if c.course_id == course_id), None)
            if course:
                if plan.major_id != guide.major_id:
                    guide = get_major_guide(plan.major_id, guide.grade, data)
                return ControlledCandidate(candidate_id=candidate_id, kind="course", entity_id=course_id,
                                           label=course.name[:96], semester=course.recommended_semester,
                                           scope="official_major_track"), guide
    return None, guide


def get_major_guide(major_id: str, grade: int | None, data: DataSnapshot) -> MajorGuideResponse:
    g = _clamp_grade(grade)
    grade_label = GRADE_LABELS[g - 1]
    catalog_version = data.majors_catalog.version or "6.0"
    catalog_row = next((m for m in data.majors_catalog.majors if m.major_id == major_id), None)
    plan = data.majors.get(major_id)

    if not catalog_row or not plan:
        indexed_policies = policy_index(data.policies)
        fallback_candidates: list[ControlledCandidate] = []
        for idx, row in enumerate(indexed_policies):
            if row.get("policy_tab") in GRADE_POLICY_TABS[g]:
                eid = f"policy_{idx}"
                fallback_candidates.append(ControlledCandidate(
                    candidate_id=f"cand_policy_{eid}",
                    kind="policy",
                    scope="official_major_track",
                    scope_label="校内正式学业与升学政策",
                    label=str(row["title"])[:96],
                    subtitle=str(row.get("summary", ""))[:180],
                    entity_id=eid,
                    prompt_text=f"请按公开政策原文帮我核对「{row['title']}」的申请条件和关键时间节点。",
                    source_url=str(row.get("source_url", "")),
                    collected_at=str(row.get("collected_at", "")),
                ))
                if len(fallback_candidates) >= 2:
                    break
        for d in data.directions.directions[:2]:
            fallback_candidates.append(ControlledCandidate(
                candidate_id=f"cand_dir_{d.direction_id}",
                kind="direction",
                scope="research_interest",
                scope_label="研究兴趣/技能方向",
                label=d.name[:96],
                subtitle=(d.tagline or d.domain_group)[:180],
                entity_id=d.direction_id,
                prompt_text=f"想了解「{d.name}」方向的入门路线、苏大课题组和推荐竞赛。",
                source_url=d.source_url,
                collected_at=d.collected_at,
            ))
        starters = [
            DynamicGuideChip(
                chip_id=f"starter_unknown_g{g}_{i}",
                label=c.label[:40],
                prompt_text=c.prompt_text,
                kind=c.kind,
                reason=f"{c.scope_label} · {c.subtitle[:50]}",
                candidate_id=c.candidate_id,
                entity_id=c.entity_id,
                source_url=c.source_url,
                collected_at=c.collected_at,
            )
            for i, c in enumerate(fallback_candidates[:3], 1)
        ]
        return MajorGuideResponse(
            major_id=major_id or "",
            major_name="未检索到该专业",
            college="",
            grade=g,
            duration_years=4,
            catalog_version=catalog_version,
            collected_at=data.majors_catalog.collected_at,
            source_url="",
            plan_verified=False,
            missing_plan_notice="未检索到该专业目录记录（状态：待核对），请先在培养方案目录中选择对应专业与入学年份版本。",
            curriculum_summary=MajorCurriculumSummary(current_semester=g * 2 - 1),
            starter_chips=starters,
            controlled_candidates=fallback_candidates,
        )

    has_prereqs, plan_verified = plan_verification(plan)
    if plan_verified:
        missing_notice = ""
    elif plan.stale_warning:
        missing_notice = "当前培养方案采集时间较早（状态：待核对），请前往培养方案目录核对本入学年份执行版本与教务处最新通知。"
    elif plan.has_detailed_dag and has_prereqs and plan.confidence_status == "待核实":
        missing_notice = "含先修图谱，来源待核实（状态：待核对）。请在培养方案目录核对本入学年份教务处正式版本。"
    elif not plan.has_detailed_dag and not has_prereqs:
        missing_notice = "当前专业暂缺精细化培养方案与先修依赖链路（状态：待核对），参考课程与学分请前往培养方案目录核对本入学年份执行版本。"
    elif not plan.has_detailed_dag:
        missing_notice = "当前专业为目录参考版培养方案（状态：待核对），具体模块学分与先修要求请前往培养方案目录核对本入学年份执行版本。"
    else:
        missing_notice = "当前培养方案部分信息待核实（状态：待核对），请前往培养方案目录核对教务处正式版本。"

    stage_courses = _stage_courses(plan, g)
    current_semester = min(max(1, g * 2 - 1), max(1, plan.duration_years * 2))
    summary = MajorCurriculumSummary(
        total_credits_required=plan.total_credits_required,
        course_count=len(plan.courses),
        has_detailed_dag=plan.has_detailed_dag,
        has_prerequisites=has_prereqs,
        confidence_status=plan.confidence_status,
        stale_warning=plan.stale_warning,
        current_semester=current_semester,
        stage_core_courses=[
            {
                "course_id": c.course_id,
                "name": c.name,
                "credits": c.credits,
                "recommended_semester": c.recommended_semester,
                "module": c.module,
                "prerequisites": list(c.prerequisites),
            }
            for c in stage_courses[:5]
        ],
        major_core_skills=list(plan.major_core_skills or catalog_row.major_core_skills)[:8],
        official_tracks=_extract_official_tracks(catalog_row, plan),
    )

    candidates: list[ControlledCandidate] = []
    # 1. Official curriculum / stage courses
    for c in stage_courses[:4]:
        candidates.append(ControlledCandidate(
            candidate_id=f"cand_course_{c.course_id}",
            kind="course",
            scope="official_major_track",
            scope_label="学校正式专业方向/培养方案",
            label=c.name[:96],
            subtitle=f"第{c.recommended_semester}学期 · {c.credits:g}学分 · {c.module}"[:180],
            entity_id=c.course_id,
            prompt_text=f"我是{grade_label}{catalog_row.major_name}学生，请核对「{c.name}」的先修依赖与本学期培养方案学分缺口。",
            source_url=plan.source_url,
            collected_at=plan.collected_at,
            semester=c.recommended_semester,
            credits=c.credits,
        ))

    # 2. Research interest / skill directions (clearly separated from official major tracks)
    ranked_dirs = major_ranked_directions(data, catalog_row)
    top_dir_labs: set[str] = set()
    top_dir_comps: set[str] = set()
    for idx, d in enumerate(ranked_dirs[:4]):
        if idx < 2:
            dl, dc = _direction_resource_ids(d, data)
            top_dir_labs |= dl
            top_dir_comps |= dc
        candidates.append(ControlledCandidate(
            candidate_id=f"cand_dir_{d.direction_id}",
            kind="direction",
            scope="research_interest",
            scope_label="研究兴趣/技能方向",
            label=d.name[:96],
            subtitle=(d.tagline or d.domain_group)[:180],
            entity_id=d.direction_id,
            prompt_text=f"我是{grade_label}{catalog_row.major_name}学生，想探索「{d.name}」方向，我该先补哪些基础并匹配哪些苏大课题组和竞赛？",
            source_url=d.source_url,
            collected_at=d.collected_at,
        ))

    # 3. Verified research labs
    major_college_norm = normalized_college(catalog_row.college)
    lab_pool = []
    for lab in data.labs:
        major_hit = 1 if catalog_row.major_name in lab.related_majors else 0
        college_hit = 1 if normalized_college(lab.college) == major_college_norm else 0
        dir_hit = 1 if lab.lab_id in top_dir_labs else 0
        if major_hit or college_hit or dir_hit:
            verified_rank = 0 if lab.confidence_status == "已核实" else 1
            lab_pool.append(((verified_rank, -major_hit, -college_hit, -dir_hit, lab.lab_id), lab))
    if not lab_pool:
        for lab in data.labs:
            if lab.open_to_cross_majors:
                verified_rank = 0 if lab.confidence_status == "已核实" else 1
                lab_pool.append(((verified_rank, 0, 0, 0, lab.lab_id), lab))
    lab_pool.sort(key=lambda item: item[0])
    seen_advisors: set[str] = set()
    picked_labs = []
    for _, lab in lab_pool:
        if lab.advisor_name in seen_advisors and len(lab_pool) > 3:
            continue
        seen_advisors.add(lab.advisor_name)
        picked_labs.append(lab)
        if len(picked_labs) >= 3:
            break
    for lab in picked_labs:
        dirs_text = "、".join(lab.research_directions[:2])
        loc = lab.campus or lab.college
        candidates.append(ControlledCandidate(
            candidate_id=f"cand_lab_{lab.lab_id}",
            kind="lab",
            scope="research_interest",
            scope_label="校内已核验课题组",
            label=lab.lab_name[:96],
            subtitle=f"{lab.advisor_name} · {loc} · {dirs_text}"[:180],
            entity_id=lab.lab_id,
            prompt_text=f"请介绍{lab.advisor_name}老师的「{lab.lab_name}」研究方向、本科生入门准备和联系建议。",
            source_url=lab.source_url,
            collected_at=lab.collected_at,
            campus=lab.campus,
            advisor_name=lab.advisor_name,
        ))

    # 4. T0 / 84-whitelist competitions
    tier_order = {"T0": 0, "T1": 1, "T2": 2, "T3": 3}
    comp_pool = []
    for comp in data.competitions:
        all_majors = (*comp.related_majors, *comp.suitable_majors)
        major_hit = 1 if (catalog_row.major_name in all_majors or catalog_row.major_id in all_majors) else 0
        dir_hit = 1 if comp.comp_id in top_dir_comps else 0
        if major_hit or dir_hit:
            comp_pool.append((
                (-major_hit, -dir_hit, tier_order.get(comp.tier, 4), 0 if comp.in_84_whitelist else 1, comp.comp_id),
                comp,
            ))
    if not comp_pool:
        for comp in data.competitions:
            if comp.tier == "T0" or comp.in_84_whitelist:
                comp_pool.append(((0, 0, tier_order.get(comp.tier, 4), 0 if comp.in_84_whitelist else 1, comp.comp_id), comp))
    comp_pool.sort(key=lambda item: item[0])
    for _, comp in comp_pool[:3]:
        wl = " · 84白名单" if comp.in_84_whitelist else ""
        window = comp.registration_window or comp.hard_tech_track
        candidates.append(ControlledCandidate(
            candidate_id=f"cand_comp_{comp.comp_id}",
            kind="competition",
            scope="research_interest",
            scope_label="学科竞赛与白名单",
            label=comp.name[:96],
            subtitle=f"{comp.tier}{wl} · {window}"[:180],
            entity_id=comp.comp_id,
            prompt_text=f"我是{grade_label}{catalog_row.major_name}学生，想参加「{comp.name}」，报名时间、组队分工和备赛日程怎么安排？",
            source_url=comp.source_url,
            collected_at=comp.collected_at,
        ))

    # 5. Grade-tailored formal campus policies
    indexed_policies = policy_index(data.policies)
    picked_tabs: set[str] = set()
    for tab in GRADE_POLICY_TABS[g]:
        for idx, row in enumerate(indexed_policies):
            if row.get("policy_tab") == tab and tab not in picked_tabs:
                picked_tabs.add(tab)
                eid = f"policy_{idx}"
                candidates.append(ControlledCandidate(
                    candidate_id=f"cand_policy_{eid}",
                    kind="policy",
                    scope="official_major_track",
                    scope_label="校内正式学业与升学政策",
                    label=str(row["title"])[:96],
                    subtitle=str(row.get("summary", ""))[:180],
                    entity_id=eid,
                    prompt_text=f"我是{grade_label}{catalog_row.major_name}学生，请按公开政策原文帮我核对「{row['title']}」的申请条件和关键时间节点。",
                    source_url=str(row.get("source_url", "")),
                    collected_at=str(row.get("collected_at", "")),
                ))
                break
        if len(picked_tabs) >= 2:
            break

    # Build 3–4 starter chips strictly backed by controlled_candidates
    by_kind: dict[str, list[ControlledCandidate]] = {}
    for c in candidates:
        by_kind.setdefault(c.kind, []).append(c)

    starter_chips: list[DynamicGuideChip] = []
    used_cids: set[str] = set()
    for kind in STARTER_KIND_ORDER[g]:
        bucket = [c for c in by_kind.get(kind, ()) if c.candidate_id not in used_cids]
        if not bucket:
            continue
        c = bucket[0]
        used_cids.add(c.candidate_id)
        starter_chips.append(DynamicGuideChip(
            chip_id=f"starter_{major_id}_g{g}_{len(starter_chips) + 1}",
            label=_starter_label(c, catalog_row.major_name, grade_label),
            prompt_text=c.prompt_text,
            kind=c.kind,
            reason=f"{c.scope_label} · {c.subtitle[:60]}",
            candidate_id=c.candidate_id,
            entity_id=c.entity_id,
            source_url=c.source_url,
            collected_at=c.collected_at,
        ))
        if len(starter_chips) >= 4:
            break

    return MajorGuideResponse(
        major_id=catalog_row.major_id,
        major_name=catalog_row.major_name,
        college=catalog_row.college,
        grade=g,
        duration_years=plan.duration_years,
        catalog_version=catalog_version,
        collected_at=plan.collected_at or data.majors_catalog.collected_at,
        source_url=plan.source_url,
        plan_verified=plan_verified,
        missing_plan_notice=missing_notice,
        curriculum_summary=summary,
        starter_chips=starter_chips,
        controlled_candidates=candidates,
    )


def _starter_label(c: ControlledCandidate, major_name: str, grade_label: str) -> str:
    if c.kind == "course":
        return f"核对{grade_label}核心课：{c.label[:18]}"
    if c.kind == "direction":
        return f"探索方向：{c.label[:18]}"
    if c.kind == "lab":
        who = f"{c.advisor_name}老师" if c.advisor_name else c.label[:14]
        return f"了解{who}课题组"
    if c.kind == "competition":
        return f"备赛：{c.label[:18]}"
    return f"政策核对：{c.label[:18]}"


def resolve_dynamic_chips(
    guide: MajorGuideResponse,
    proposed: list[dict[str, Any]] | None = None,
    valid_eids: set[str] | frozenset[str] = frozenset(),
    excluded_terms: list[str] | tuple[str, ...] = (),
    *,
    guardrail: Guardrail | None = None,
    max_chips: int = 4,
    evidence_entities: dict[str, str] | None = None,
) -> tuple[list[DynamicGuideChip], int]:
    """ID-Only chip resolver: drop any fabricated candidate_id, hydrate all catalog facts locally, backfill deterministically."""
    pool = {c.candidate_id: c for c in guide.controlled_candidates}
    excluded_low = [t.strip().lower() for t in excluded_terms if isinstance(t, str) and t.strip()]
    entities = evidence_entities or {}

    def is_excluded(c: ControlledCandidate) -> bool:
        hay = (c.label + " " + c.subtitle + " " + c.prompt_text).lower()
        return any(term in hay for term in excluded_low)

    chips: list[DynamicGuideChip] = []
    seen: set[str] = set()
    dropped_invalid = 0

    for item in proposed or ():
        if not isinstance(item, dict):
            dropped_invalid += 1
            continue
        cid = item.get("candidate_id")
        if not isinstance(cid, str) or cid not in pool:
            dropped_invalid += 1
            continue
        if cid in seen:
            continue
        cand = pool[cid]
        if is_excluded(cand):
            continue
        seen.add(cid)
        raw_eids = item.get("evidence_ids")
        eids = [
            e for e in (raw_eids if isinstance(raw_eids, list) else ())
            if isinstance(e, str) and e in valid_eids and entities.get(e) == cand.entity_id
        ][:6]
        reason = f"{cand.scope_label} · {cand.subtitle[:60]}"
        chips.append(DynamicGuideChip(
            chip_id=f"dyn_{guide.major_id or 'gen'}_{len(chips) + 1}",
            label=cand.label[:48],
            prompt_text=cand.prompt_text or f"请详细介绍「{cand.label}」",
            kind=cand.kind,
            reason=reason[:180],
            candidate_id=cand.candidate_id,
            entity_id=cand.entity_id,
            evidence_ids=eids,
            source_url=cand.source_url,
            collected_at=cand.collected_at,
        ))
        if len(chips) >= max_chips:
            break

    # Deterministic local backfill so invalid/missing model IDs never leave the student stranded.
    if len(chips) < max_chips:
        for starter in guide.starter_chips:
            if len(chips) >= max_chips:
                break
            cid = starter.candidate_id
            if cid and cid in seen:
                continue
            cand = pool.get(cid) if cid else None
            if cand and is_excluded(cand):
                continue
            if cid:
                seen.add(cid)
            chips.append(starter)

    if len(chips) < min(3, len(guide.controlled_candidates)):
        for cand in guide.controlled_candidates:
            if len(chips) >= min(max_chips, 3):
                break
            if cand.candidate_id in seen or is_excluded(cand):
                continue
            seen.add(cand.candidate_id)
            chips.append(DynamicGuideChip(
                chip_id=f"dyn_{guide.major_id or 'gen'}_{len(chips) + 1}",
                label=cand.label[:48],
                prompt_text=cand.prompt_text,
                kind=cand.kind,
                reason=f"{cand.scope_label} · {cand.subtitle[:60]}",
                candidate_id=cand.candidate_id,
                entity_id=cand.entity_id,
                source_url=cand.source_url,
                collected_at=cand.collected_at,
            ))

    return chips[:max_chips], dropped_invalid
