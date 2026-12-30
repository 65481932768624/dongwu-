"""Thin facade & orchestrator for deterministic, versioned Action-Proposals (L2_ENGINES)."""
from __future__ import annotations

from datetime import datetime

from .actions.outreach_calendar import (
    EXACT_ISO_DATE,
    INVALID_CALENDAR_TEXT,
    INVALID_UID_CHAR,
    SHANGHAI_TZ,
    build_competition_ics_proposal,
    build_ics_content,
    build_outreach_email_proposal,
    competition_to_calendar_event,
)
from .actions.plan_academic import (
    CREDIT_INTENT_RE,
    PLAN_INTENT_RE,
    build_credit_checklist_proposal,
    build_weekly_plan_proposal,
    rebalance_plan_minutes,
)
from .actions.shortcuts import (
    ALLOWED_POLICY_TABS,
    ALLOWED_SHORTCUT_VIEWS,
    POLICY_VIEW_BY_TAB,
    build_compare_add_proposal,
    build_tool_shortcut_proposal,
    validate_compare_add,
    validate_tool_shortcut,
)


def build_action_proposals(
    req,
    memory,
    bundle,
    data,
    *,
    requested_count: int | None = None,
    now: datetime | None = None,
) -> list:
    """Build deterministic, catalog-grounded ActionProposals for the current agent turn."""
    catalog_version = data.majors_catalog.version or "6.0"
    proposals: list = []
    evidence = list(bundle.evidence) if bundle else []
    items = list(bundle.items) if bundle else []
    major = data.majors.get(memory.major_id)
    major_name = major.major_name if major else "本科"
    grade = memory.grade or 1
    completed_ids = list(getattr(req, "completed_course_ids", ()) or ())
    course_name_map = {c.course_id: c.name for c in (major.courses if major else ())}
    completed_names = [course_name_map[cid] for cid in completed_ids if cid in course_name_map]

    # Loop 1: Labs -> Compare Tray + Outreach Email Draft
    lab_pairs = [(e, row) for e, row in zip(evidence, items) if e.entity_type == "lab"]
    valid_lab_ids = validate_compare_add([row["lab_id"] for _, row in lab_pairs], data)
    if valid_lab_ids:
        compare_prop = build_compare_add_proposal(lab_pairs, valid_lab_ids, data, catalog_version)
        if compare_prop:
            proposals.append(compare_prop)
        top_lab_pair = next(
            (p for p in lab_pairs if p[0].match_level == "exact" and p[1]["lab_id"] in valid_lab_ids),
            lab_pairs[0],
        )
        email_prop = build_outreach_email_proposal(
            top_lab_pair[1]["lab_id"],
            top_lab_pair[0].eid,
            major_name,
            grade,
            memory.known_skills,
            completed_names,
            data,
            catalog_version,
        )
        if email_prop:
            proposals.append(email_prop)

    # Loop 2a: Curriculum -> Credit & Prereq Gap Checklist
    has_major_ev = any(e.entity_type == "major" for e in evidence)
    wants_credits = bool(
        has_major_ev
        or completed_ids
        or CREDIT_INTENT_RE.search(req.message)
        or (getattr(req, "guide_mode", False) and major)
    )
    if major and wants_credits:
        target_transfer = None
        for e, row in zip(evidence, items):
            if e.entity_type == "major" and row.get("transfer_target"):
                target_row = next((m for m in data.majors.values() if m.major_name == row["transfer_target"]), None)
                if target_row:
                    target_transfer = target_row.major_id
                    break
        credit_prop = build_credit_checklist_proposal(
            major.major_id,
            grade,
            completed_ids,
            data,
            catalog_version,
            target_transfer_major_id=target_transfer,
            evidence_ids=[e.eid for e in evidence if e.entity_type in ("major", "policy", "calendar")][:4],
        )
        if credit_prop:
            proposals.append(credit_prop)

    # Loop 2b: Weekly Plan (integer-minute budget conservation)
    wants_plan = bool(
        requested_count
        or memory.weekly_hours_num is not None
        or PLAN_INTENT_RE.search(req.message)
        or (getattr(req, "guide_mode", False) and evidence)
    )
    if wants_plan and (evidence or major):
        proposals.append(build_weekly_plan_proposal(
            memory,
            bundle,
            data,
            catalog_version,
            requested_count=requested_count,
        ))

    # Loop 3a: Competition & Calendar .ics Export
    comp_pairs = [(e, row) for e, row in zip(evidence, items) if e.entity_type == "competition"]
    cal_pairs = [(e, row) for e, row in zip(evidence, items) if e.entity_type == "calendar"]
    ics_prop = build_competition_ics_proposal(comp_pairs, cal_pairs, catalog_version, now=now)
    if ics_prop:
        proposals.append(ics_prop)

    # Loop 3b: Strict Whitelist In-App Tool Shortcuts
    shortcut_prop = build_tool_shortcut_proposal(
        evidence, items, lab_pairs, valid_lab_ids, major, wants_credits, data, catalog_version
    )
    if shortcut_prop:
        proposals.append(shortcut_prop)

    return proposals[:6]


__all__ = [
    "SHANGHAI_TZ",
    "INVALID_CALENDAR_TEXT",
    "INVALID_UID_CHAR",
    "EXACT_ISO_DATE",
    "ALLOWED_SHORTCUT_VIEWS",
    "ALLOWED_POLICY_TABS",
    "POLICY_VIEW_BY_TAB",
    "CREDIT_INTENT_RE",
    "PLAN_INTENT_RE",
    "rebalance_plan_minutes",
    "build_ics_content",
    "competition_to_calendar_event",
    "validate_tool_shortcut",
    "validate_compare_add",
    "build_outreach_email_proposal",
    "build_credit_checklist_proposal",
    "build_weekly_plan_proposal",
    "build_action_proposals",
]
