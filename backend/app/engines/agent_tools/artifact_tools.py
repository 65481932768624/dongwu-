"""Versioned, turn-local canvas actions. No persistence and no mail transport."""
from __future__ import annotations

from datetime import datetime, timezone
from math import isfinite
import re

from ...core.agent_schemas import AgentArtifact
from ...core.catalog_schemas import AcademicEvaluateRequest
from ..academic_graph import evaluate_academic, plan_verification
from .gpa_eligibility import evaluate_gpa_and_eligibility
from .redline_guardrail import audit_redlines, public_lab_email

UNKNOWN_EMAIL = "未检索到公开信息（请以学院官网师资页为准）"


def _text(value, evidence, guardrail):
    if not isinstance(value, str):
        raise ValueError("Expected text")
    return audit_redlines(value, evidence, guardrail)[0]


def _strings(values, evidence, guardrail):
    if not isinstance(values, list):
        raise ValueError("Expected a list")
    return [_text(item, evidence, guardrail) for item in values]


def _artifact(kind, existing, title, summary, note, payload, sources, guardrail):
    items = existing.values() if isinstance(existing, dict) else existing
    versions = (a if isinstance(a, AgentArtifact) else AgentArtifact.model_validate(a) for a in items)
    prev = max((a for a in versions if a.kind == kind), key=lambda a: a.version, default=None)
    urls = [guardrail.filter_url(row.get("source_url", ""), audit=False)[0] for row in sources]
    return AgentArtifact(
        artifact_id=prev.artifact_id if prev else kind, kind=kind, title=title,
        version=prev.version + 1 if prev else 1, updated_at=datetime.now(timezone.utc).isoformat(),
        summary=summary, revision_note=_text(note, sources, guardrail), data=payload,
        evidence_ids=list(dict.fromkeys(row["eid"] for row in sources if row.get("eid"))),
        source_urls=list(dict.fromkeys(url for url in urls if url)),
    )


def _minutes(tasks, budget):
    weights = [t["minutes"] for t in tasks]
    active = [i for i, value in enumerate(weights) if value]
    if not active:
        active = list(range(len(tasks)))
        weights = [1] * len(tasks)
    last = active[-1]
    total = sum(weights)
    if tasks[last]["minutes"] and weights[last] + budget - total >= 0:
        tasks[last]["minutes"] += budget - total
        return
    # Overdraw or an entirely empty allocation. Integer division leaves a
    # deterministic remainder for the final active task.
    left = budget
    for i in active[:-1]:
        tasks[i]["minutes"] = weights[i] * budget // total
        left -= tasks[i]["minutes"]
    tasks[last]["minutes"] = left


def execute_upsert_weekly_plan(args, existing_artifacts, evidence, major_name, guardrail) -> AgentArtifact:
    hours = args.get("weekly_hours")
    if type(hours) not in (int, float) or not 0 < hours <= 168:
        raise ValueError("Invalid weekly hours")
    budget = round(hours * 60)
    if not budget or abs(hours * 60 - budget) > 1e-7:
        raise ValueError("Weekly hours must represent whole minutes")
    raw = args.get("tasks")
    if not isinstance(raw, list) or not 1 <= len(raw) <= 64:
        raise ValueError("Missing tasks")
    tasks = []
    valid_ids = {row["eid"] for row in evidence if row.get("eid")}
    for row in raw:
        if not isinstance(row, dict) or not row.get("title"):
            raise ValueError("Missing task title")
        minutes = row.get("minutes", 0)
        if type(minutes) not in (int, float) or not isfinite(minutes):
            raise ValueError("Invalid minutes")
        task = {k: _text(row.get(k, ""), evidence, guardrail)
                for k in ("title", "category", "day_hint", "deliverable")}
        task["minutes"] = max(0, round(minutes))
        eid = str(row.get("evidence_id", "")).strip("[]")
        if eid in valid_ids:
            task["evidence_id"] = eid
        tasks.append(task)
    _minutes(tasks, budget)
    title = _text(args.get("title") or f"{major_name}周计划", evidence, guardrail)
    focus = _text(args.get("focus_summary", ""), evidence, guardrail)
    lines = [f"# {title}", f"每周 {budget} 分钟", focus, ""]
    for task in tasks:
        label = " · ".join(x for x in (task["day_hint"], task["category"], task["title"]) if x)
        cite = f" [{task['evidence_id']}]" if "evidence_id" in task else ""
        lines.append(f"- [ ] {label}（{task['minutes']} 分钟） {task['deliverable']}{cite}".rstrip())
    payload = {"weekly_hours": hours, "total_minutes": budget, "focus_summary": focus,
               "tasks": tasks, "markdown": "\n".join(lines)}
    return _artifact("weekly_plan", existing_artifacts, title, focus or f"每周 {budget} 分钟",
                     args.get("revision_note", ""), payload, evidence, guardrail)


def _find_lab(args, evidence, data):
    lab_id, advisor = args.get("lab_id"), args.get("advisor_name")
    if not lab_id and not advisor:
        return {}
    rows = [row for row in evidence if row.get("entity_type") == "lab"]
    catalog = {lab.lab_id: lab for lab in data.labs}
    # Prefer a stable ID. For a name-only lookup, avoid choosing arbitrarily
    # between homonyms and preserve any matching turn-local citation.
    match = next((r for r in rows if lab_id and lab_id == (r.get("lab_id") or r.get("entity_id"))), {})
    if not match and lab_id not in catalog and advisor:
        candidates = [r for r in rows if r.get("advisor_name") == advisor]
        if not candidates:
            candidates = [lab.model_dump() for lab in data.labs if lab.advisor_name == advisor]
        if len(candidates) > 1:
            candidates = [r for r in candidates if r.get("lab_name") == args.get("lab_name")]
        if len(candidates) == 1:
            match = candidates[0]
            lab_id = match.get("lab_id") or match.get("entity_id")
    if lab_id in catalog:
        return {**match, **catalog[lab_id].model_dump()}
    return match


def execute_draft_outreach_email(args, existing_artifacts, evidence, data, major_name, grade, guardrail) -> AgentArtifact:
    lab = _find_lab(args, evidence, data)
    sources = [lab] if lab else []
    subject = _text(args.get("subject", ""), sources, guardrail)
    body = _text(args.get("body", ""), sources, guardrail)
    if not subject.strip() or not body.strip():
        raise ValueError("Missing draft")
    payload = {
        "lab_id": lab.get("lab_id") or lab.get("entity_id", ""),
        "lab_name": lab.get("lab_name") or lab.get("title") or _text(args.get("lab_name", ""), [], guardrail),
        "advisor_name": lab.get("advisor_name") or _text(args.get("advisor_name", ""), [], guardrail),
        "recipient_email": public_lab_email(lab) or UNKNOWN_EMAIL,
        "subject": subject, "body": body,
        "prep_checklist": _strings(args.get("prep_checklist", []), sources, guardrail),
        "requires_confirmation": True, "auto_send": False,
    }
    return _artifact("outreach_email", existing_artifacts, subject, "套磁信草稿，发送前请核对收件人及附件。",
                     args.get("revision_note", ""), payload, sources, guardrail)


def execute_build_academic_checklist(args, existing_artifacts, data, major_id, grade,
                                     completed_course_ids, guardrail) -> AgentArtifact:
    plan = data.majors.get(args.get("major_id") or major_id)
    target_id = args.get("target_transfer_major_id")
    target = data.majors.get(target_id)
    if not plan or (target_id and not target):
        raise ValueError("Unknown major")
    semester = args.get("current_semester") or min(grade * 2 - 1, plan.duration_years * 2)
    done = set(completed_course_ids)
    completed = [c.course_id for c in plan.courses if c.course_id in done]
    result = evaluate_academic(AcademicEvaluateRequest(
        major_id=plan.major_id, completed_course_ids=completed,
        target_transfer_major_id=target_id, current_semester=semester,
    ), plan, target)
    has_prereqs, verified = plan_verification(plan)
    payload = result.model_dump(include={
        "major_id", "major_name", "college", "current_semester", "completed_credits",
        "total_credits_required", "completion_pct", "module_gaps", "has_detailed_dag", "transfer_diff",
    })
    names = {c.course_id: c.name for c in plan.courses}
    pending, blocked = [], []
    for node in result.course_nodes:
        if node.status == "completed":
            continue
        row = node.model_dump(include={"course_id", "name", "credits", "recommended_semester",
                                      "status", "missing_prereqs"})
        if node.is_core:
            pending.append(row)
        if node.missing_prereqs:
            blocked.append({**row, "missing_prereq_names": [names.get(p, p) for p in node.missing_prereqs]})
    remaining = round(max(0, result.total_credits_required - result.completed_credits), 2)
    payload.update(
        completed_course_ids=completed, remaining_credits=remaining, needs_course_input=not completed,
        target_transfer_major_id=target_id,
        pending_core_courses=pending, blocked_courses=blocked, has_prerequisites=has_prereqs,
        plan_verified=verified, confidence_status=plan.confidence_status,
        advisor_notes=_text(args.get("advisor_notes", ""), [], guardrail),
        priority_actions=_strings(args.get("priority_actions", []), [], guardrail),
    )
    summary = (f"按已勾选课程计算，已修 {result.completed_credits:g} / {result.total_credits_required:g} 学分，"
               f"尚缺 {remaining:g} 学分。")
    if not completed:
        summary += "请先补充已修课程。"
    if not verified:
        summary += "请核对入学年份的正式培养方案和先修要求。"
    sources = [{"source_url": item.source_url} for item in (plan, target) if item]
    return _artifact("academic_checklist", existing_artifacts, f"{plan.major_name}学分核对单",
                     summary, args.get("revision_note", ""), payload, sources, guardrail)


def execute_evaluate_gpa_and_eligibility(args, existing_artifacts, evidence, major_name, grade,
                                         duration_years, guardrail) -> AgentArtifact:
    evaluation = evaluate_gpa_and_eligibility(args, grade, duration_years)
    notes = _text(args.get("advisor_notes", ""), evidence, guardrail)
    actions = _strings(args.get("priority_actions", []), evidence, guardrail)
    payload = {
        **evaluation,
        "major_name": major_name,
        "advisor_notes": notes,
        "priority_actions": actions,
    }
    proj = evaluation["gpa_projection"]
    if proj.get("has_projection"):
        if proj.get("achievable") and proj.get("required_future_score") is not None:
            summary = (f"目标 GPA {proj['target_gpa']:.2f}（{proj['difficulty']}）：剩余 {proj['remaining_gpa_credits']:g} 学分"
                       f"需均绩 {proj['required_future_gpa']:.2f}（约 {proj['required_future_score']:g} 分）。")
        else:
            summary = (f"目标 GPA {proj['target_gpa']:.2f}（{proj['difficulty']}）：剩余学分满绩最高可达 "
                       f"{proj['max_possible_gpa']:.2f}。")
    else:
        matched = sum(1 for t in evaluation["tracks"] if t["status"] == "高度匹配")
        summary = f"已完成 {len(evaluation['tracks'])} 项升学与奖助资格诊断（高度匹配 {matched} 项），补充绩点学分可同步反推均分。"
    title = f"{major_name} GPA 与资格诊断" if major_name else "苏大 GPA 冲刺与四轨资格诊断"
    return _artifact("gpa_diagnostic", existing_artifacts, title, summary,
                     args.get("revision_note", ""), payload, evidence, guardrail)


def execute_build_decision_matrix(args, existing_artifacts, evidence, guardrail) -> AgentArtifact:
    """Weight 1–5 ratings on a 100 point scale. Ties preserve submission order."""
    def text(value):
        if not isinstance(value, str):
            raise ValueError("Expected matrix text")
        value, audit = audit_redlines(value, evidence, guardrail)
        if audit.status == "warning" or re.search(
                r"(?:\d+\s*[%％]|百分之[一二三四五六七八九十百]+|保证|一定).{0,6}(?:录取|保研|推免|上岸)", value):
            return "以学院当年正式通知为准"
        value = value.strip()
        if not value:
            raise ValueError("Empty matrix field")
        return value

    def rating(value):
        if type(value) is not int or not 1 <= value <= 5:
            raise ValueError("Invalid rating")
        return value

    raw, choices = args.get("criteria"), args.get("options")
    if not (isinstance(raw, list) and 2 <= len(raw) <= 6 and isinstance(choices, list)
            and 2 <= len(choices) <= 4 and all(isinstance(c, dict) for c in raw + choices)):
        raise ValueError("Invalid matrix size")
    criteria = [{"key": text(c["key"]), "label": text(c["label"]), "weight": rating(c["weight"])} for c in raw]
    weights = {c["key"]: c["weight"] for c in criteria}
    if len(weights) != len(raw) or any(not re.fullmatch(r"[a-zA-Z_][a-zA-Z0-9_]{0,63}", k)
                                      or re.search(r"\d{8}", k) or k in ("__proto__", "prototype", "constructor") for k in weights):
        raise ValueError("Invalid or duplicate criterion")
    total = sum(weights.values())
    valid = {e["eid"] for i, e in enumerate(evidence, 1) if e.get("eid") == f"E{i}"}
    options, cited = [], set()
    for row in choices:
        scores, ids = row["scores"], row["evidence_ids"]
        if not isinstance(scores, dict) or scores.keys() != weights.keys() or not isinstance(ids, list):
            raise ValueError("Missing score or evidence list")
        points = sum(weight * rating(scores[k]) for k, weight in weights.items())
        option = {k: text(row[k]) for k in ("name", "tagline", "fit_for")}
        for k in ("pros", "cons", "risks"):
            if not isinstance(row[k], list):
                raise ValueError("Invalid matrix list")
            option[k] = [text(v) for v in row[k]]
        refs = list(dict.fromkeys(
            norm for e in ids if isinstance(e, str)
            and (norm := e.strip().strip("[]").upper()) in valid
        ))
        cited.update(refs)
        option.update(scores=dict(scores), evidence_ids=refs, weighted_score=round(points * 20 / total, 2))
        options.append(option)
    if len({o["name"] for o in options}) != len(options):
        raise ValueError("Duplicate option")
    options.sort(key=lambda o: -o["weighted_score"])
    for rank, option in enumerate(options, 1):
        option["rank"] = rank
    summary = text(args["recommendation_summary"])
    data = dict(decision_question=text(args["decision_question"]), criteria=criteria, options=options,
                recommendation_summary=summary, requires_confirmation=True)
    return _artifact("decision_matrix", existing_artifacts, text(args["title"]), summary,
                     text(args["revision_note"]) if args.get("revision_note") else "", data,
                     [e for e in evidence if e.get("eid") in cited], guardrail)
