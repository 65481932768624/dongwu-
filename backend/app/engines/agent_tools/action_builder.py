"""Deterministic, versioned Action-Proposal builder & validators for Artifact-First closed loops."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import re
from typing import Any
from urllib.parse import quote, urlsplit

from ...core.agent_schemas import ActionProposal
from ...core.catalog_schemas import AcademicEvaluateRequest, EmailDraftRequest
from ...core.guardrail import Guardrail
from ...data.repository import DataSnapshot
from ..academic_graph import evaluate_academic
from ..catalog_query import generate_lab_email_draft
from ..text_matching import GRADE_LABELS

SHANGHAI_TZ = timezone(timedelta(hours=8))
INVALID_CALENDAR_TEXT = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
INVALID_UID_CHAR = re.compile(r"[\x00-\x1f\x7f]")
EXACT_ISO_DATE = re.compile(r"\b(20\d{2})-(\d{2})-(\d{2})\b")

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

CREDIT_INTENT_RE = re.compile(r"培养方案|学分|先修|选课|必修|专业课|补修|转专业|毕业要求|挂科|绩点|gpa", re.I)
PLAN_INTENT_RE = re.compile(r"计划|安排|每周|时间分配|任务|怎么学|路线|步骤|规划|推进")


def rebalance_plan_minutes(
    tasks: list[dict[str, Any]],
    total_minutes: int | None,
    edited_index: int | None = None,
    new_minutes: int | None = None,
) -> list[dict[str, Any]]:
    """Deterministically allocate or rebalance integer minutes across tasks so sum === total_minutes."""
    if not tasks:
        return []
    cloned = [dict(t) for t in tasks]
    if total_minutes is None or not isinstance(total_minutes, int) or isinstance(total_minutes, bool) or total_minutes <= 0:
        for item in cloned:
            item["minutes"] = None
        return cloned

    n = len(cloned)
    if edited_index is not None and new_minutes is not None and 0 <= edited_index < n:
        clamped = max(0, min(total_minutes, int(round(new_minutes))))
        cloned[edited_index]["minutes"] = clamped
        if n == 1:
            cloned[0]["minutes"] = total_minutes
            return cloned
        remaining = total_minutes - clamped
        others = [i for i in range(n) if i != edited_index]
        raw_weights = [
            float(cloned[i]["minutes"]) if isinstance(cloned[i].get("minutes"), (int, float)) and cloned[i]["minutes"] > 0 else 0.0
            for i in others
        ]
        if sum(raw_weights) <= 0:
            raw_weights = [float(cloned[i].get("weight", 1) or 1) for i in others]
        allocated = _allocate_integer_budget(remaining, raw_weights)
        for idx, mins in zip(others, allocated):
            cloned[idx]["minutes"] = mins
        return cloned

    weights = [float(item.get("weight", 1) or 1) for item in cloned]
    allocated = _allocate_integer_budget(total_minutes, weights)
    for item, mins in zip(cloned, allocated):
        item["minutes"] = mins
    return cloned


def _allocate_integer_budget(total: int, weights: list[float]) -> list[int]:
    if not weights:
        return []
    if total <= 0:
        return [0] * len(weights)
    clean = [w if w > 0 else 1.0 for w in weights]
    total_w = sum(clean)
    raw = [total * (w / total_w) for w in clean]
    floors = [int(v) for v in raw]
    leftover = total - sum(floors)
    order = sorted(range(len(raw)), key=lambda i: (-(raw[i] - floors[i]), i))
    for i in order[:leftover]:
        floors[i] += 1
    return floors


def _ics_escape(value: str) -> str:
    return (
        value.replace("\\", "\\\\")
        .replace("\r\n", "\\n")
        .replace("\r", "\\n")
        .replace("\n", "\\n")
        .replace(";", "\\;")
        .replace(",", "\\,")
    )


def _fold_ics_line(line: str) -> str:
    out: list[str] = []
    size = 0
    for ch in line:
        ch_len = len(ch.encode("utf-8"))
        if size + ch_len > 75:
            out.append("\r\n ")
            size = 1
        out.append(ch)
        size += ch_len
    return "".join(out)


def _safe_http_url(url: str) -> str:
    if not isinstance(url, str) or not url.strip():
        return ""
    value = url.strip()
    if not value.lower().startswith(("http://", "https://")):
        return ""
    parsed = urlsplit(value)
    if not parsed.hostname or parsed.username or parsed.password:
        return ""
    return value


def _occurrence_for(event: dict[str, Any], now_utc: datetime) -> tuple[int, str, datetime] | None:
    month = event.get("month")
    if type(month) is not int or not (1 <= month <= 12):
        return None
    shanghai_today = now_utc.astimezone(SHANGHAI_TZ)
    occ_str = event.get("occurrence_date")
    if occ_str:
        try:
            dt = datetime.strptime(str(occ_str), "%Y-%m-%d").replace(tzinfo=timezone.utc)
        except ValueError:
            return None
        if dt.strftime("%Y-%m-%d") != str(occ_str) or dt.month != month:
            return None
        return dt.year, dt.strftime("%Y%m%d"), dt
    target_year = shanghai_today.year + (1 if month < shanghai_today.month else 0)
    dt = datetime(target_year, month, 1, tzinfo=timezone.utc)
    return dt.year, dt.strftime("%Y%m%d"), dt


def build_ics_content(events: list[dict[str, Any]], now: datetime | None = None) -> str | None:
    """RFC 5545 compliant .ics generator matching frontend/src/lib/core/calendarIcs.ts."""
    if not events:
        return None
    now_utc = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    stamp = now_utc.strftime("%Y%m%dT%H%M%SZ")
    guard = Guardrail()
    seen_uids: set[str] = set()
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//SooPath Advisor//Campus Calendar 8.0//ZH",
        "CALSCALE:GREGORIAN",
    ]
    for event in events:
        event_id = str(event.get("event_id", ""))
        if not event_id.strip() or INVALID_UID_CHAR.search(event_id):
            return None
        occ = _occurrence_for(event, now_utc)
        if occ is None:
            return None
        year, date_ymd, occ_dt = occ
        uid = f"{quote(event_id, safe='')}-{year}@soopath.local"
        if uid in seen_uids:
            return None
        seen_uids.add(uid)
        title = str(event.get("title", ""))
        period_label = str(event.get("period_label", ""))
        action_summary = str(event.get("action_summary", ""))
        checklist = [str(item) for item in (event.get("checklist_items") or ())]
        details = [period_label, action_summary, *checklist]
        if any(not v.strip() or INVALID_CALENDAR_TEXT.search(v) for v in (title, *details)):
            return None
        date_note = (
            "请以当年正式通知确认日期。"
            if event.get("occurrence_date")
            else "筹备提醒按该月 1 日生成。具体日期请核对当年正式通知。"
        )
        source_url = _safe_http_url(str(event.get("source_url", "")))
        desc_parts = [guard.filter_text(v, audit=False, preserve_scholarship=True)[0] for v in (*details, date_note)]
        clean_title = guard.filter_text(title, audit=False, preserve_scholarship=True)[0]
        lines.extend([
            "BEGIN:VEVENT",
            f"UID:{uid}",
            f"DTSTAMP:{stamp}",
            f"DTSTART;VALUE=DATE:{date_ymd}",
            f"SUMMARY:{_ics_escape(clean_title)}",
            f"DESCRIPTION:{_ics_escape(chr(10).join(desc_parts))}",
            "STATUS:TENTATIVE",
            "TRANSP:TRANSPARENT",
        ])
        if source_url:
            lines.append(f"URL:{source_url}")
        lead_days = event.get("prep_lead_days")
        if type(lead_days) is int and lead_days > 0:
            alarm_dt = occ_dt - timedelta(days=lead_days) + timedelta(hours=1)
            if alarm_dt > now_utc:
                alarm_title = guard.filter_text(f"提前筹备 · {title}", audit=False, preserve_scholarship=True)[0]
                lines.extend([
                    "BEGIN:VALARM",
                    f"TRIGGER;VALUE=DATE-TIME:{alarm_dt.strftime('%Y%m%dT%H%M%SZ')}",
                    "ACTION:DISPLAY",
                    f"DESCRIPTION:{_ics_escape(alarm_title)}",
                    "END:VALARM",
                ])
        lines.append("END:VEVENT")
    lines.append("END:VCALENDAR")
    return "\r\n".join(_fold_ics_line(line) for line in lines) + "\r\n"


def competition_to_calendar_event(comp: dict[str, Any], now: datetime | None = None) -> dict[str, Any]:
    now_utc = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    shanghai_today = now_utc.astimezone(SHANGHAI_TZ)
    timeline = comp.get("timeline_months") or {}
    reg_months = [m for m in (timeline.get("reg") or timeline.get("prep") or timeline.get("prelim") or []) if isinstance(m, int) and 1 <= m <= 12]
    month = reg_months[0] if reg_months else 3
    window = str(comp.get("registration_window") or comp.get("typical_schedule") or f"{month}月筹备")
    exact_match = EXACT_ISO_DATE.search(window)
    occurrence_date = None
    if exact_match:
        cand_date = exact_match.group(0)
        cand_month = int(exact_match.group(2))
        if 1 <= cand_month <= 12:
            occurrence_date = cand_date
            month = cand_month
    target_year = int(occurrence_date[:4]) if occurrence_date else (shanghai_today.year + (1 if month < shanghai_today.month else 0))
    source_url = str(comp.get("official_url") or comp.get("source_url") or "")
    is_exact = bool(occurrence_date)
    summary_prefix = "报名截止提醒" if is_exact else f"{target_year}年{month}月筹备提醒（仅有月份，以当年正式通知为准）"
    checklist = [
        f"竞赛等级：{comp.get('tier', 'T1')}" + ("（全国84项白名单）" if comp.get("in_84_whitelist") else ""),
        f"参考来源：{source_url or '请核对竞赛官网及苏大教务处/学院通知'}",
        "以当年正式通知为准确认报名截止日期与校内选拔节点。",
    ]
    event: dict[str, Any] = {
        "event_id": f"comp_{comp['comp_id']}_{month}",
        "month": month,
        "period_label": f"{target_year}年 · {window}",
        "category": "竞赛大创",
        "title": f"{comp['name']}（{'截止日' if is_exact else '筹备提醒'}）",
        "action_summary": f"{summary_prefix} · {comp.get('suda_prep_tips') or comp.get('prep_strategy') or '提前组队并核对往届赛题。'}"[:200],
        "target_grades": comp.get("suitable_grades") or ["全体本科生"],
        "urgency": "重点提前筹备",
        "prep_lead_days": 14,
        "source_url": source_url,
        "collected_at": str(comp.get("collected_at") or "2026-12-26"),
        "confidence_status": str(comp.get("confidence_status") or "待核实"),
        "checklist_items": checklist,
        "event_kind": "deadline" if is_exact else "prep_reminder",
        "reference_year": target_year,
    }
    if occurrence_date:
        event["occurrence_date"] = occurrence_date
    return event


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


def build_outreach_email_proposal(
    lab_id: str,
    evidence_id: str,
    major_name: str,
    grade: int,
    known_skills: list[str],
    completed_courses: list[str],
    data: DataSnapshot,
    catalog_version: str,
) -> ActionProposal | None:
    lab = next((item for item in data.labs if item.lab_id == lab_id), None)
    if not lab:
        return None
    g = grade if isinstance(grade, int) and 1 <= grade <= 5 else 1
    guard = Guardrail()
    clean_major = guard.filter_text(major_name or "本科", audit=False)[0]
    clean_skills = [guard.filter_text(s, audit=False)[0] for s in known_skills[:6] if isinstance(s, str) and s.strip()]
    clean_courses = [guard.filter_text(c, audit=False)[0] for c in completed_courses[:6] if isinstance(c, str) and c.strip()]
    draft = generate_lab_email_draft(
        EmailDraftRequest(
            lab_id=lab.lab_id,
            student_major=clean_major,
            student_grade=g,
            student_skills=clean_skills,
            completed_courses=clean_courses,
        ),
        lab,
    )
    salutation = f"{lab.advisor_name}老师" if lab.advisor_name != "未检索到公开信息" else "课题组老师"
    return ActionProposal(
        proposal_id=f"act_email_{lab.lab_id}",
        kind="outreach_email",
        title=f"生成套磁信草稿 · {lab.advisor_name}老师课题组",
        summary=f"基于目录原文研究方向与公开联系渠道生成脱敏自荐草稿，默认称谓「{salutation}」，仅预览确认不自动发送。",
        entity_ids=[lab.lab_id],
        evidence_ids=[evidence_id] if evidence_id else [],
        catalog_version=catalog_version,
        parameters={
            "lab_id": lab.lab_id,
            "student_major": clean_major,
            "student_grade": g,
            "student_skills": clean_skills,
            "completed_courses": clean_courses,
            "auto_send": False,
        },
        preview={
            "lab_id": lab.lab_id,
            "lab_name": lab.lab_name,
            "advisor_name": lab.advisor_name,
            "salutation": salutation,
            "public_email": draft.public_email,
            "research_directions": list(lab.research_directions[:3]),
            "subject": draft.subject,
            "body": draft.body,
            "checklist": draft.checklist,
            "confidence_status": lab.confidence_status,
            "source_url": lab.source_url,
            "collected_at": lab.collected_at,
        },
        requires_confirmation=True,
    )


def build_credit_checklist_proposal(
    major_id: str,
    grade: int,
    completed_course_ids: list[str],
    data: DataSnapshot,
    catalog_version: str,
    *,
    target_transfer_major_id: str | None = None,
    evidence_ids: list[str] = (),
) -> ActionProposal | None:
    plan = data.majors.get(major_id)
    if not plan:
        return None
    g = grade if isinstance(grade, int) and 1 <= grade <= 5 else 1
    current_semester = min(max(1, g * 2 - 1), max(1, plan.duration_years * 2))
    course_by_id = {c.course_id: c for c in plan.courses}
    valid_done = [cid for cid in dict.fromkeys(completed_course_ids) if cid in course_by_id]
    needs_course_input = len(valid_done) == 0

    target_plan = data.majors.get(target_transfer_major_id) if target_transfer_major_id else None
    evaluation = evaluate_academic(
        AcademicEvaluateRequest(
            major_id=plan.major_id,
            current_semester=current_semester,
            completed_course_ids=valid_done,
            target_transfer_major_id=target_plan.major_id if target_plan else None,
        ),
        plan,
        target_plan,
    )

    remaining_credits = round(max(0.0, evaluation.total_credits_required - evaluation.completed_credits), 2)
    pending_courses = [
        {
            "course_id": node.course_id,
            "name": node.name,
            "credits": node.credits,
            "recommended_semester": node.recommended_semester,
            "module": node.module,
            "is_core": node.is_core,
            "prerequisites": list(node.prerequisites),
            "checked": node.status == "completed",
        }
        for node in evaluation.course_nodes
        if node.recommended_semester <= current_semester + 1 or node.is_core
    ][:18]
    unlocked_courses = [
        {
            "course_id": node.course_id,
            "name": node.name,
            "credits": node.credits,
            "recommended_semester": node.recommended_semester,
            "module": node.module,
        }
        for node in evaluation.unlocked_next_courses[:10]
    ]
    blocked_courses = [
        {
            "course_id": node.course_id,
            "name": node.name,
            "credits": node.credits,
            "recommended_semester": node.recommended_semester,
            "missing_prereqs": list(node.missing_prereqs),
            "missing_prereq_names": [
                course_by_id[pid].name if pid in course_by_id else pid for pid in node.missing_prereqs
            ],
        }
        for node in evaluation.course_nodes
        if node.status == "locked_by_prereq"
    ][:12]

    has_prereqs = any(bool(c.prerequisites) for c in plan.courses)
    notice = (
        "年级与专业不足以证明已完成修读。请先勾选已修课程，系统将确定性核算已修学分、缺口学分与先修解锁课程。"
        if needs_course_input
        else f"已按你勾选的 {len(valid_done)} 门课程确定性核算：已修 {evaluation.completed_credits:g} / {evaluation.total_credits_required:g} 学分，尚缺 {remaining_credits:g} 学分。"
    )
    if not plan.has_detailed_dag or not has_prereqs:
        notice += "（当前为目录参考培养方案，状态：待核对，请核对本入学年份正式培养方案。）"

    preview: dict[str, Any] = {
        "major_id": plan.major_id,
        "major_name": plan.major_name,
        "college": plan.college,
        "current_semester": current_semester,
        "needs_course_input": needs_course_input,
        "completed_course_ids": valid_done,
        "total_credits_required": evaluation.total_credits_required,
        "completed_credits": evaluation.completed_credits,
        "remaining_credits": remaining_credits,
        "completion_pct": evaluation.completion_pct,
        "has_detailed_dag": plan.has_detailed_dag,
        "has_prerequisites": has_prereqs,
        "plan_verified": bool(plan.has_detailed_dag and has_prereqs and bool(plan.courses) and bool(plan.modules) and plan.confidence_status != "未检索到" and not plan.stale_warning),
        "module_gaps": [g_item.model_dump() for g_item in evaluation.module_gaps],
        "pending_check_courses": pending_courses,
        "unlocked_courses": unlocked_courses,
        "blocked_courses": blocked_courses,
        "notice": notice,
        "source_url": plan.source_url,
        "collected_at": plan.collected_at,
    }
    if evaluation.transfer_diff:
        preview["transfer_diff"] = evaluation.transfer_diff.model_dump()

    return ActionProposal(
        proposal_id=f"act_credits_{plan.major_id}",
        kind="credit_checklist",
        title=f"培养方案学分与先修缺口核对表 · {plan.major_name}",
        summary=notice[:280],
        entity_ids=[plan.major_id, *([target_plan.major_id] if target_plan else [])],
        evidence_ids=list(evidence_ids)[:6],
        catalog_version=catalog_version,
        parameters={
            "major_id": plan.major_id,
            "current_semester": current_semester,
            "completed_course_ids": valid_done,
            "target_transfer_major_id": target_plan.major_id if target_plan else None,
        },
        preview=preview,
        requires_confirmation=True,
    )


def build_weekly_plan_proposal(
    memory,
    bundle,
    data: DataSnapshot,
    catalog_version: str,
    *,
    requested_count: int | None = None,
) -> ActionProposal:
    weekly_hours = memory.weekly_hours_num
    total_minutes = weekly_hours * 60 if isinstance(weekly_hours, int) and 1 <= weekly_hours <= 84 else None
    major = data.majors.get(memory.major_id)
    grade = memory.grade or 1
    grade_label = GRADE_LABELS[min(max(1, grade), 5) - 1]
    task_count = requested_count if isinstance(requested_count, int) and 1 <= requested_count <= 5 else 3

    seed_tasks: list[dict[str, Any]] = []
    evidence = list(bundle.evidence) if bundle else []
    for idx, e in enumerate(evidence[:task_count]):
        if e.entity_type == "lab":
            seed_tasks.append({
                "task_id": f"wk_{idx + 1}",
                "title": f"精读「{e.title}」代表方向资料并复现基础实验",
                "category": "科研进组",
                "deliverable": "1 份复现笔记或入门问题清单",
                "evidence_id": e.eid,
                "weight": 4 if idx == 0 else 3,
            })
        elif e.entity_type == "competition":
            seed_tasks.append({
                "task_id": f"wk_{idx + 1}",
                "title": f"梳理「{e.title}」往届赛题与分工清单",
                "category": "竞赛冲刺",
                "deliverable": "赛题拆解与队友招募表",
                "evidence_id": e.eid,
                "weight": 3,
            })
        elif e.entity_type in ("outlet", "company"):
            seed_tasks.append({
                "task_id": f"wk_{idx + 1}",
                "title": f"对照「{e.title}」核心技能完成最小作品模块",
                "category": "就业实战",
                "deliverable": "1 个可演示代码/作品提交",
                "evidence_id": e.eid,
                "weight": 3,
            })
        elif e.entity_type == "grad":
            seed_tasks.append({
                "task_id": f"wk_{idx + 1}",
                "title": f"核对「{e.title}」初试科目并完成一轮章节整理",
                "category": "课程与绩点",
                "deliverable": "科目对照表与首章错题本",
                "evidence_id": e.eid,
                "weight": 3,
            })
        else:
            seed_tasks.append({
                "task_id": f"wk_{idx + 1}",
                "title": f"核对「{e.title}」关键要求并落实本周动作",
                "category": "课程与绩点",
                "deliverable": "1 份核对清单",
                "evidence_id": e.eid,
                "weight": 2,
            })

    fallback_templates = [
        ("核对本学期专业核心课与先修依赖，稳住平时作业与绩点", "课程与绩点", "本周核心课错题复盘", 3),
        ("围绕目标方向完成一个最小可验证练习并沉淀记录", "科研进组", "1 份可展示的小练习", 3),
        ("周末复盘本周投入与产出，动态调整下周优先级", "课程与绩点", "1 页周复盘记录", 2),
        ("对照目标岗位或课题组缺口技能补齐前置基础", "就业实战", "技能缺口打卡表", 2),
        ("核对校历与学院通知节点，避免错过报名或选课截止", "奖学金与综测", "红线日程确认", 2),
    ]
    while len(seed_tasks) < task_count:
        t_title, t_cat, t_deliv, t_w = fallback_templates[len(seed_tasks) % len(fallback_templates)]
        seed_tasks.append({
            "task_id": f"wk_{len(seed_tasks) + 1}",
            "title": t_title,
            "category": t_cat,
            "deliverable": t_deliv,
            "evidence_id": evidence[0].eid if evidence else "",
            "weight": t_w,
        })

    allocated = rebalance_plan_minutes(seed_tasks[:task_count], total_minutes)
    for item in allocated:
        item.pop("weight", None)

    summary = (
        f"按每周 {weekly_hours} 小时（严格合计 {total_minutes} 分钟）确定性拆解 {len(allocated)} 项任务，调整单项自动重算守恒。"
        if total_minutes is not None
        else f"已生成 {len(allocated)} 项本周任务草案（未提供每周时长预算，时长留空待你设定后自动核算）。"
    )
    return ActionProposal(
        proposal_id=f"act_plan_{memory.major_id or 'general'}_{total_minutes or 'open'}",
        kind="weekly_plan",
        title=f"每周学习与行动计划 · {major.major_name if major else '苏大本科'} {grade_label}",
        summary=summary,
        entity_ids=[e.entity_id for e in evidence[:4]] or ([major.major_id] if major else []),
        evidence_ids=[e.eid for e in evidence[:4]],
        catalog_version=catalog_version,
        parameters={
            "major_id": memory.major_id,
            "grade": grade,
            "weekly_hours": weekly_hours,
            "total_minutes": total_minutes,
            "overwrite_existing_requires_confirm": True,
        },
        preview={
            "weekly_hours": weekly_hours,
            "total_minutes": total_minutes,
            "allocated_minutes": sum(t["minutes"] for t in allocated) if total_minutes is not None else None,
            "budget_unassigned": total_minutes is None,
            "tasks": allocated,
        },
        requires_confirmation=True,
    )


def build_action_proposals(
    req,
    memory,
    bundle,
    data: DataSnapshot,
    *,
    requested_count: int | None = None,
    now: datetime | None = None,
) -> list[ActionProposal]:
    """Build deterministic, catalog-grounded ActionProposals for the current agent turn."""
    catalog_version = data.majors_catalog.version or "6.0"
    proposals: list[ActionProposal] = []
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
        proposals.append(ActionProposal(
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
        ))
        # Pick top exact lab, otherwise top verified lab
        top_lab_pair = next((p for p in lab_pairs if p[0].match_level == "exact" and p[1]["lab_id"] in valid_lab_ids), lab_pairs[0])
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
    if comp_pairs or cal_pairs:
        ics_events: list[dict[str, Any]] = []
        ics_eids: list[str] = []
        ics_entity_ids: list[str] = []
        for e, row in cal_pairs[:4]:
            ics_events.append(row)
            ics_eids.append(e.eid)
            ics_entity_ids.append(e.entity_id)
        for e, row in comp_pairs[:4]:
            ics_events.append(competition_to_calendar_event(row, now=now))
            ics_eids.append(e.eid)
            ics_entity_ids.append(e.entity_id)
        ics_text = build_ics_content(ics_events, now=now)
        if ics_text:
            has_approx = any(not ev.get("occurrence_date") for ev in ics_events)
            proposals.append(ActionProposal(
                proposal_id=f"act_ics_{ics_entity_ids[0]}",
                kind="competition_ics",
                title="导出竞赛与学业日程提醒 (.ics)",
                summary=(
                    f"已生成 {len(ics_events)} 条 RFC 5545 日程提醒（含仅有月份的筹备提醒，具体日期以当年正式通知为准）。"
                    if has_approx
                    else f"已生成 {len(ics_events)} 条精确截止日程 (.ics)，请以当年正式通知核对。"
                ),
                entity_ids=ics_entity_ids,
                evidence_ids=ics_eids,
                catalog_version=catalog_version,
                parameters={"filename": "东吴学途_竞赛与日程提醒.ics", "event_count": len(ics_events)},
                preview={
                    "events": [
                        {
                            "event_id": ev["event_id"],
                            "title": ev["title"],
                            "month": ev["month"],
                            "occurrence_date": ev.get("occurrence_date"),
                            "event_kind": ev.get("event_kind") or ("deadline" if ev.get("occurrence_date") else "prep_reminder"),
                            "period_label": ev.get("period_label", ""),
                            "source_url": ev.get("source_url", ""),
                        }
                        for ev in ics_events
                    ],
                    "ics_content": ics_text,
                    "filename": "东吴学途_竞赛与日程提醒.ics",
                    "date_accuracy_note": "精确日期标为截止事件，仅有月份的事项按该月 1 日生成筹备提醒；均请以当年正式通知为准。",
                },
                requires_confirmation=True,
            ))

    # Loop 3b: Strict Whitelist In-App Tool Shortcuts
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
            tab = str(row.get("policy_tab") or "")
            pview = str(row.get("policy_view") or POLICY_VIEW_BY_TAB.get(tab, ""))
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

    if shortcuts:
        proposals.append(ActionProposal(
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
        ))

    return proposals[:6]
