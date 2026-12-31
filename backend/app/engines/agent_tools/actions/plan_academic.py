"""Weekly plan integer-minute conservation and academic credit/prerequisite gap proposals."""
from __future__ import annotations

import re
from typing import Any

from ....core.agent_schemas import ActionProposal
from ....core.catalog_schemas import AcademicEvaluateRequest
from ....data.repository import DataSnapshot
from ...academic_graph import evaluate_academic, plan_verification
from ...text_matching import GRADE_LABELS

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

    has_prereqs, plan_verified = plan_verification(plan)
    notice = (
        "年级与专业不足以证明已完成修读。请先勾选已修课程，系统将确定性核算已修学分、缺口学分与先修解锁课程。"
        if needs_course_input
        else f"已按你勾选的 {len(valid_done)} 门课程确定性核算：已修 {evaluation.completed_credits:g} / {evaluation.total_credits_required:g} 学分，尚缺 {remaining_credits:g} 学分。"
    )
    if plan.stale_warning:
        notice += "（采集时间较早，请核对最新正式版本。）"
    elif plan.has_detailed_dag and has_prereqs and plan.confidence_status == "待核实":
        notice += "（含先修图谱，来源待核实，请核对本入学年份正式培养方案。）"
    elif not plan.has_detailed_dag or not has_prereqs:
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
        "confidence_status": plan.confidence_status,
        "stale_warning": plan.stale_warning,
        "plan_verified": plan_verified,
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


def remaining_weekly_plan(message: str, memory, data: DataSnapshot):
    """Recognize only the checklist follow-up, after the normal input guardrail."""
    header, *rows = message.strip().splitlines()
    match = re.fullmatch(r"本周(?:剩余 (\d{1,4}) 分钟|预算待定)[，,]请只重排以下 ([1-5]) 个未完成任务[，,]保留任务名称并按优先级分配时间。", header)
    if not match or len(rows) != int(match[2]):
        return None
    minutes = int(match[1]) if match[1] else None
    if minutes is not None and not 1 <= minutes <= 84 * 60:
        return None
    titles = []
    for i, row in enumerate(rows, 1):
        if not row.startswith(f"{i}. ") or not 1 <= len(row[3:].strip()) <= 200:
            return None
        titles.append(row[3:].strip())
    return build_weekly_plan_proposal(memory, None, data, data.majors_catalog.version or "6.0",
                                      remaining=(minutes, titles))


def build_weekly_plan_proposal(
    memory,
    bundle,
    data: DataSnapshot,
    catalog_version: str,
    *,
    requested_count: int | None = None,
    remaining: tuple[int | None, list[str]] | None = None,
) -> ActionProposal:
    weekly_hours = memory.weekly_hours_num
    total_minutes = weekly_hours * 60 if isinstance(weekly_hours, int) and 1 <= weekly_hours <= 84 else None
    major = data.majors.get(memory.major_id)
    grade = memory.grade or 1
    grade_label = GRADE_LABELS[min(max(1, grade), 5) - 1]
    task_count = requested_count if isinstance(requested_count, int) and 1 <= requested_count <= 5 else 3

    seed_tasks: list[dict[str, Any]] = []
    if remaining:
        total_minutes, titles = remaining
        weekly_hours = None  # A one-off remainder must not change the student's normal weekly budget.
        task_count = len(titles)
        seed_tasks = [
            dict(task_id=f"wk_{i + 1}", title=title, category="清单重排", deliverable="记录本次进展与下一步",
                 evidence_id="", weight=task_count - i)
            for i, title in enumerate(titles)
        ]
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
    if remaining and total_minutes is not None:
        summary = f"按清单顺序优先安排 {task_count} 项未完成任务，共 {total_minutes} 分钟。"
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
