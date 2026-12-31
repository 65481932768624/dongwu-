"""Strict whitelist in-app tool shortcuts and idempotent lab compare_add proposals."""
from __future__ import annotations

import re
from typing import Any

from ....core.agent_schemas import ActionProposal
from ....data.repository import DataSnapshot

ALLOWED_SHORTCUT_VIEWS = frozenset({
    "courses", "labs", "competitions", "directions", "outlets",
    "companies", "career_playbooks", "grad_paths", "public_party",
    "awards_academies", "gpa", "planner", "calendar",
})
ALLOWED_POLICY_TABS = frozenset({
    "postgrad_recommendation", "domestic_kaoyan", "study_abroad", "public_exams",
    "xuandiao", "grassroots", "military_service", "party_youth_league",
    "student_work_and_volunteer_strategy", "financial_aid", "scholarships",
    "entrepreneurship", "all_advancement", "opc_startup", "curriculum_credit_rules",
    "graduate_programs", "policy_decoders", "campus_calendar",
})
POLICY_VIEW_BY_TAB = {
    "postgrad_recommendation": "grad_paths",
    "domestic_kaoyan": "grad_paths",
    "study_abroad": "grad_paths",
    "graduate_programs": "grad_paths",
    "all_advancement": "grad_paths",
    "public_exams": "public_party",
    "xuandiao": "public_party",
    "grassroots": "public_party",
    "military_service": "public_party",
    "party_youth_league": "public_party",
    "student_work_and_volunteer_strategy": "public_party",
    "financial_aid": "awards_academies",
    "scholarships": "awards_academies",
    "entrepreneurship": "awards_academies",
    "opc_startup": "awards_academies",
    "curriculum_credit_rules": "courses",
    "campus_calendar": "calendar",
}


def validate_tool_shortcut(
    view: str,
    entity_id: str,
    data: DataSnapshot,
    *,
    label: str = "",
    section_id: str = "",
) -> dict[str, str] | None:
    """Strictly validate in-app tool shortcut against view allowlist & real catalog IDs (zero arbitrary URLs)."""
    if not isinstance(view, str) or view not in ALLOWED_SHORTCUT_VIEWS:
        return None
    if not isinstance(entity_id, str) or len(entity_id) > 120:
        return None
    if re.search(r"://|\.\.|[<>\s\x00-\x1f\x7f]|javascript:", entity_id, re.I):
        return None
    eid = entity_id.strip()
    valid = False
    if view == "labs":
        valid = any(lab.lab_id == eid for lab in data.labs)
    elif view == "courses":
        valid = eid in data.majors or eid == "credits"
    elif view == "competitions":
        valid = any(c.comp_id == eid for c in data.competitions) or eid == "gantt"
    elif view == "directions":
        valid = any(d.direction_id == eid for d in data.directions.directions)
    elif view == "outlets":
        valid = any(o.outlet_id == eid for o in data.outlets)
    elif view == "companies":
        valid = any(c.company_id == eid for c in data.yrd_companies)
    elif view == "career_playbooks":
        valid = any(p.get("playbook_id") == eid for p in data.career_playbooks.get("playbooks", []))
    elif view in ("grad_paths", "public_party", "awards_academies"):
        valid = eid in ALLOWED_POLICY_TABS
    elif view == "gpa":
        valid = eid in ("", "gpa_studio") or eid in data.majors
    elif view == "planner":
        valid = eid in ("", "weekly_planner") or eid in data.majors
    elif view == "calendar":
        valid = eid in ("", "campus_calendar") or any(
            e.get("event_id") == eid for e in data.policies.campus_calendar.get("events", [])
        )
    if not valid:
        return None
    out = {"view": view, "entity_id": eid, "label": (label or f"前往 {view}").strip()[:80]}
    if section_id and re.fullmatch(r"[A-Za-z0-9_-]{1,64}", section_id):
        out["section_id"] = section_id
    return out


def validate_compare_add(lab_ids: list[str], data: DataSnapshot) -> list[str]:
    """Keep only verified catalog lab_ids (drop any fabricated or unknown IDs)."""
    known = {lab.lab_id for lab in data.labs}
    seen: set[str] = set()
    valid: list[str] = []
    for lid in lab_ids:
        if isinstance(lid, str) and lid in known and lid not in seen:
            seen.add(lid)
            valid.append(lid)
    return valid


def build_compare_add_proposal(
    lab_pairs: list[tuple[Any, dict[str, Any]]],
    valid_lab_ids: list[str],
    data: DataSnapshot,
    catalog_version: str,
) -> ActionProposal | None:
    if not valid_lab_ids:
        return None
    lab_lookup = {lab.lab_id: lab for lab in data.labs}
    compare_items = []
    compare_eids = []
    for e, row in lab_pairs:
        lid = row["lab_id"]
        if lid not in valid_lab_ids or any(x["id"] == lid for x in compare_items):
            continue
        lab = lab_lookup[lid]
        compare_items.append({
            "id": lab.lab_id,
            "label": lab.lab_name,
            "advisor_name": lab.advisor_name,
            "college": lab.college,
            "campus": lab.campus,
            "match_level": e.match_level,
            "research_directions": list(lab.research_directions[:3]),
        })
        compare_eids.append(e.eid)
        if len(compare_items) >= 3:
            break
    if not compare_items:
        return None
    return ActionProposal(
        proposal_id=f"act_compare_{compare_items[0]['id']}",
        kind="compare_add",
        title="加入课题组对比托盘",
        summary=f"可将本轮已核验的 {len(compare_items)} 个课题组幂等加入对比托盘（已存在不误取消，满 2 项时提示替换）。",
        entity_ids=[x["id"] for x in compare_items],
        evidence_ids=compare_eids,
        catalog_version=catalog_version,
        parameters={
            "item_type": "lab",
            "items": compare_items,
            "idempotent": True,
            "max_compare_items": 2,
            "on_full": "prompt_replace",
        },
        preview={"items": compare_items},
        requires_confirmation=False,
    )


def build_tool_shortcut_proposal(
    evidence: list[Any],
    items: list[dict[str, Any]],
    lab_pairs: list[tuple[Any, dict[str, Any]]],
    valid_lab_ids: list[str],
    major: Any,
    wants_credits: bool,
    data: DataSnapshot,
    catalog_version: str,
) -> ActionProposal | None:
    shortcuts: list[dict[str, str]] = []
    shortcut_eids: list[str] = []
    shortcut_entities: list[str] = []

    def add_shortcut(view: str, entity_id: str, label: str, eid: str = "", section_id: str = ""):
        validated = validate_tool_shortcut(view, entity_id, data, label=label, section_id=section_id)
        if not validated:
            return
        if any(s["view"] == validated["view"] and s["entity_id"] == validated["entity_id"] for s in shortcuts):
            return
        shortcuts.append(validated)
        if validated["entity_id"]:
            shortcut_entities.append(validated["entity_id"])
        if eid and eid not in shortcut_eids:
            shortcut_eids.append(eid)

    if valid_lab_ids:
        add_shortcut("labs", valid_lab_ids[0], f"查看课题组详情 · {lab_pairs[0][0].title[:18]}", lab_pairs[0][0].eid)
    if major and wants_credits:
        add_shortcut("courses", major.major_id, f"打开培养方案 · {major.major_name}")
        add_shortcut("gpa", major.major_id, "打开 GPA 与学分测算工作室")
    for e, row in zip(evidence, items):
        if e.entity_type == "competition":
            add_shortcut("competitions", e.entity_id, f"查看竞赛详情 · {e.title[:16]}", e.eid)
        elif e.entity_type == "policy":
            tab = str(row.get("policy_target_tab") or row.get("policy_tab") or "")
            pview = str(row.get("policy_view") or POLICY_VIEW_BY_TAB.get(tab, ""))
            if pview == "courses":
                tab = "credits"
            if pview and tab:
                add_shortcut(pview, tab, f"直达政策专题 · {e.title[:16]}", e.eid, str(row.get("policy_section_id") or ""))
        elif e.entity_type == "direction":
            add_shortcut("directions", e.entity_id, f"查看方向百科 · {e.title[:16]}", e.eid)
        elif e.entity_type == "outlet":
            add_shortcut("outlets", e.entity_id, f"查看岗位画像 · {e.title[:16]}", e.eid)
        elif e.entity_type == "company":
            add_shortcut("companies", e.entity_id, f"查看企业详情 · {e.title[:16]}", e.eid)
        if len(shortcuts) >= 4:
            break

    if not shortcuts:
        return None
    return ActionProposal(
        proposal_id=f"act_shortcut_{shortcuts[0]['view']}_{shortcuts[0]['entity_id'] or 'hub'}",
        kind="tool_shortcut",
        title="站内工具直达",
        summary=f"已核验 {len(shortcuts)} 个站内白名单跳转入口（仅允许安全视图枚举与目录实体 ID）。",
        entity_ids=shortcut_entities[:8],
        evidence_ids=shortcut_eids[:6],
        catalog_version=catalog_version,
        parameters={"shortcuts": shortcuts},
        preview={"shortcuts": shortcuts},
        requires_confirmation=False,
    )
