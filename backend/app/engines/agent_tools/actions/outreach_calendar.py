"""Verified lab outreach email drafts and RFC 5545 competition/calendar .ics proposals."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
import re
from typing import Any
from urllib.parse import quote, urlsplit, urlunsplit

from ....core.agent_schemas import ActionProposal
from ....core.catalog_schemas import EmailDraftRequest
from ....core.guardrail import Guardrail
from ....data.repository import DataSnapshot
from ...catalog_query import generate_lab_email_draft

SHANGHAI_TZ = timezone(timedelta(hours=8))
INVALID_CALENDAR_TEXT = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
INVALID_UID_CHAR = re.compile(r"[\x00-\x1f\x7f]")
EXACT_ISO_DATE = re.compile(r"(?<!\d)(20\d{2})-(\d{2})-(\d{2})(?!\d)")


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
    if not isinstance(url, str) or INVALID_UID_CHAR.search(url):
        return ""
    value, _ = Guardrail().filter_url(url.strip(), audit=False)
    if not value:
        return ""
    try:
        parts = urlsplit(value)
        host = (parts.hostname or "").encode("idna").decode("ascii")
        if not host or re.search(r"[\s\\]", host):
            return ""
        if ":" in host:
            host = f"[{host}]"
        if parts.port is not None and parts.port != {"http": 80, "https": 443}.get(parts.scheme):
            host += f":{parts.port}"
        return urlunsplit((parts.scheme, host, quote(parts.path or "/", safe="/%:@&=+$,;!~*'()-"),
                           quote(parts.query, safe="/%?:@&=+$,;!~*()-"), quote(parts.fragment, safe="/%?:@&=+$,;!~*'()-")))
    except (ValueError, UnicodeError):
        return ""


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
    else:
        dt = datetime(shanghai_today.year, month, 1, tzinfo=timezone.utc)
    if dt.date() < shanghai_today.date():
        year = shanghai_today.year + int((month, dt.day) < (shanghai_today.month, shanghai_today.day))
        try:
            dt = dt.replace(year=year)
        except ValueError:  # No fabricated February 29 in a non-leap year.
            return None
    return dt.year, dt.strftime("%Y%m%d"), dt


def _reminder_event(event, now_utc):
    occurrence = _occurrence_for(event, now_utc)
    if not occurrence:
        return event
    year, _, dt = occurrence
    title = str(event.get("title", ""))
    original = event.get("occurrence_date")
    rolled = (dt.date().isoformat() != original if original else year > now_utc.astimezone(SHANGHAI_TZ).year)
    if rolled and not title.endswith("（下年度参考）"):
        title += "（下年度参考）"
    if rolled and original:
        event = {**event, "period_label": f"{dt.date().isoformat()}（参考原日期 {original}）"}
    return {**event, "title": title, "source_url": _safe_http_url(event.get("source_url", "")),
            **({"occurrence_date": dt.date().isoformat()} if original else {})}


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
        event = _reminder_event(event, now_utc)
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
        source_url = event["source_url"]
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


def competition_to_calendar_event(comp: dict[str, Any], now: datetime | None = None) -> dict[str, Any] | None:
    now = now or datetime.now(timezone.utc)
    today = now.astimezone(SHANGHAI_TZ)
    timeline = comp.get("timeline_months") or {}
    months = [m for phase in ("reg", "prep", "prelim", "final") for m in (timeline.get(phase) or [])
              if type(m) is int and 1 <= m <= 12]
    window = str(comp.get("registration_window") or comp.get("typical_schedule") or "")
    dates = [m.group() for m in EXACT_ISO_DATE.finditer(window)]
    occurrence_date = dates[-1] if dates else None
    if occurrence_date:
        try:
            parsed = [datetime.strptime(d, "%Y-%m-%d") for d in dates]
        except ValueError:
            return None
        if parsed[-1] < parsed[0]:
            return None
        month, target_year = parsed[-1].month, parsed[-1].year
        if len(dates) == 1 and re.search(r"启动|开始|开放|起报|日起|start", window, re.I):
            kind, label = "registration_start", "报名启动"
        elif len(dates) > 1 or re.search(r"截止|截至|结束|deadline", window, re.I):
            kind, label = "deadline", "参考截止"
        else:
            kind, label = "reference", "报名参考日"
    else:
        match = re.search(r"(?<!\d)(0?[1-9]|1[0-2])\s*月", window)
        if not months and not match:
            return None
        month = months[0] if months else int(match[1])
        window = window or f"{month}月筹备"
        target_year = today.year + int((month, 1) < (today.month, today.day))
        kind, label = "prep_reminder", "筹备提醒"
    source_url = _safe_http_url(comp.get("official_url") or comp.get("source_url") or "")
    summary_prefix = label if occurrence_date else f"{target_year}年{month}月筹备提醒（仅有月份，以当年正式通知为准）"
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
        "title": f"{comp['name']}（{label}）",
        "action_summary": f"{summary_prefix} · {comp.get('suda_prep_tips') or comp.get('prep_strategy') or '提前组队并核对往届赛题。'}"[:200],
        "target_grades": comp.get("suitable_grades") or ["全体本科生"],
        "urgency": "重点提前筹备",
        "prep_lead_days": 14,
        "source_url": source_url,
        "collected_at": str(comp.get("collected_at") or "2026-12-26"),
        "confidence_status": str(comp.get("confidence_status") or "待核实"),
        "checklist_items": checklist,
        "event_kind": kind,
        "reference_year": target_year,
    }
    if occurrence_date:
        event["occurrence_date"] = occurrence_date
    return event if occurrence_date else _reminder_event(event, now)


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


def build_competition_ics_proposal(
    comp_pairs: list[tuple[Any, dict[str, Any]]],
    cal_pairs: list[tuple[Any, dict[str, Any]]],
    catalog_version: str,
    *,
    now: datetime | None = None,
) -> ActionProposal | None:
    if not comp_pairs and not cal_pairs:
        return None
    now = now or datetime.now(timezone.utc)
    ics_events: list[dict[str, Any]] = []
    ics_eids: list[str] = []
    ics_entity_ids: list[str] = []
    for e, row in cal_pairs[:4]:
        ics_events.append(_reminder_event(row, now))
        ics_eids.append(e.eid)
        ics_entity_ids.append(e.entity_id)
    for e, row in comp_pairs[:4]:
        event = competition_to_calendar_event(row, now=now)
        if not event:
            continue
        ics_events.append(_reminder_event(event, now))
        ics_eids.append(e.eid)
        ics_entity_ids.append(e.entity_id)
    ics_text = build_ics_content(ics_events, now=now)
    if not ics_text:
        return None
    has_approx = any(not ev.get("occurrence_date") for ev in ics_events)
    return ActionProposal(
        proposal_id=f"act_ics_{ics_entity_ids[0]}",
        kind="competition_ics",
        title="导出竞赛与学业日程提醒 (.ics)",
        summary=(
            f"已生成 {len(ics_events)} 条 RFC 5545 日程提醒（含仅有月份的筹备提醒，具体日期以当年正式通知为准）。"
            if has_approx
            else f"已生成 {len(ics_events)} 条参考日程 (.ics)，请以当年正式通知核对。"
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
                    "event_kind": ev.get("event_kind") or ("reference" if ev.get("occurrence_date") else "prep_reminder"),
                    "period_label": ev.get("period_label", ""),
                    "source_url": ev.get("source_url", ""),
                }
                for ev in ics_events
            ],
            "ics_content": ics_text,
            "filename": "东吴学途_竞赛与日程提醒.ics",
            "date_accuracy_note": "报名启动与参考截止分别标注，仅有月份时按每月 1 日提醒。下年度日期仅供筹备，请核对当年正式通知。",
        },
        requires_confirmation=True,
    )
