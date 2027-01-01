"""Bounded pre-retrieval and read-only review for a single ReAct turn."""
from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
from contextlib import aclosing
from dataclasses import dataclass
import json
import re
from time import perf_counter

from ..core.agent_schemas import SemanticStatus
from ..engines.agent_tools.redline_guardrail import audit_redlines

CRITIC_TIMEOUT = 6.0
INCOMPLETE = "自动语义复核未完成，以下已完成确定性规则核验。"
_SKILL_QUERY = {
    "baoyan_checkup": "推免 首修 发展素质", "lab_outreach": "课题组", "transfer_eval": "转专业 补修",
    "credit_audit": "重修 缓考 学业警示", "competition_gantt": "竞赛",
    "research_onboarding": "图书馆 AIGC 学术诚信", "public_sector": "选调 党团",
    "decision_compare": "升学 推免 考研",
}
_PIN = {"lab": "search_labs_hybrid", "policy": "lookup_policy_clauses",
        "competition": "search_competitions_hybrid"}
_RISK = re.compile(r"保研|推免|转专业|退学|学业警示|选调|资格|决策|权衡|录取|奖学金|毕业|学位|挂科|考研|留学|对比|比较|GPA", re.I)


_SCOUT_POOL = ThreadPoolExecutor(max_workers=8, thread_name_prefix="scout")
_SCOUT_ERRORS = (KeyError, ValueError, OSError)


@dataclass(frozen=True)
class ScoutJob:
    index: int
    name: str
    args: dict
    exact_id: str | None = None
    pin: tuple[str, str] | None = None


def build_scout_jobs(dispatcher, deep) -> tuple[ScoutJob, ...]:
    req = dispatcher.request
    jobs = []
    for ref in req.pinned_entities:
        kind, key = ref.entity_type, ref.entity_id
        if kind == "major" and key in dispatcher.data.majors:
            jobs.append(ScoutJob(len(jobs), "query_major_plan", {"major_id": key}, pin=(kind, key)))
        elif kind in _PIN:
            jobs.append(ScoutJob(len(jobs), _PIN[kind], {"query": key}, key, (kind, key)))
    if deep:
        query = (_SKILL_QUERY.get(req.active_skill_id, "") + " " + req.message).strip()[:300]
        calls = [("lookup_policy_clauses", {"query": query, "top_k": 2})]
        if req.major_id in dispatcher.data.majors:
            calls.append(("query_major_plan", {"major_id": req.major_id, "current_semester": req.grade * 2 - 1}))
        for pattern, tool in (("实验室|课题组|导师|科研|套磁", "search_labs_hybrid"),
                              ("竞赛|比赛|大赛", "search_competitions_hybrid"),
                              ("考研|研招|研究生", "search_grad_programs"),
                              ("实习|就业|岗位", "search_outlets_hybrid")):
            if re.search(pattern, query):
                calls.append((tool, {"query": query, "top_k": 2}))
        for name, args in calls:
            jobs.append(ScoutJob(len(jobs), name, args))
    return tuple(jobs)


def _lookup(dispatcher, job):
    try:
        return dispatcher.lookup_bundle(job.name, job.args, exact_id=job.exact_id)
    except _SCOUT_ERRORS:
        return None


def _merge(dispatcher, jobs, bundles):
    titles = {("artifact", a.artifact_id): a.title for a in dispatcher.artifacts.values()}
    dispatcher.scout_failed = False
    for job in jobs:
        bundle = bundles.get(job.index)
        if bundle is None:
            dispatcher.scout_failed = True
            continue
        try:
            dispatcher.commit_bundle(bundle, job.args)
        except _SCOUT_ERRORS:
            dispatcher.scout_failed = True
            continue
        if job.pin:
            for row in dispatcher.evidence:
                if (row["entity_type"], row["entity_id"]) == job.pin:
                    titles[job.pin] = row["title"]
                    break
    pins = [dict(entity_type=p.entity_type, entity_id=p.entity_id, title=titles[key])
            for p in dispatcher.request.pinned_entities if (key := (p.entity_type, p.entity_id)) in titles]
    return {"pinned_entities": pins, "scout_evidence": [
        {k: e[k] for k in ("eid", "entity_type", "entity_id", "title", "snippet", "match_level")}
        for e in dispatcher.evidence[:16]]}


def scout(dispatcher, deep) -> dict:
    jobs = build_scout_jobs(dispatcher, deep)
    return _merge(dispatcher, jobs, {job.index: _lookup(dispatcher, job) for job in jobs})


async def async_scout(dispatcher, deep, *, deadline=None) -> dict:
    end = perf_counter() + 3.0
    if deadline is not None:
        end = min(end, deadline)
    jobs = build_scout_jobs(dispatcher, deep)
    if not jobs or end <= perf_counter():
        return _merge(dispatcher, jobs, {})
    loop = asyncio.get_running_loop()
    slots = asyncio.Semaphore(4)

    async def read(job):
        async with slots:
            if perf_counter() < end:
                return await loop.run_in_executor(_SCOUT_POOL, _lookup, dispatcher, job)

    tasks = {asyncio.create_task(read(job)): job.index for job in jobs}
    try:
        done, _ = await asyncio.wait(tasks, timeout=max(0, end - perf_counter()))
        bundles = {tasks[task]: task.result() for task in done}
    finally:
        # Threads already running may outlive this turn. Only this coroutine commits.
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
    return _merge(dispatcher, jobs, bundles)


def deterministic_checks(artifacts, reply, audit):
    checks, notes = ["个人信息、商业报酬与引用核验", "政策承诺与学术诚信"], []
    if audit.notices:
        notes.extend(n.message for n in audit.notices)
    if re.search(r"论文|毕设|AIGC|代写|生成式人工智能", reply, re.I):
        notes.append("不得用 AI 代写或伪造数据，按学院当年规定披露使用情况并核对原始引用。")
    for artifact in artifacts:
        d = artifact.data
        try:
            if artifact.kind == "weekly_plan":
                checks.append("周计划分钟守恒")
                minutes = [t["minutes"] for t in d["tasks"]]
                if (not minutes or any(type(n) is not int or n < 0 for n in minutes)
                        or sum(minutes) != d["total_minutes"] or not 0 < d["weekly_hours"] <= 168
                        or abs(d["weekly_hours"] * 60 - sum(minutes)) > 1e-7):
                    notes.append("周计划时长与任务合计不一致，请重新分配。")
            elif artifact.kind == "gpa_diagnostic":
                checks.append("GPA 数学边界")
                p = d["gpa_projection"]
                if type(p["has_projection"]) is not bool:
                    raise ValueError("Invalid projection")
                if p["has_projection"] and (not all(type(p[k]) in (float, int) and 0 <= p[k] <= 4
                                                     for k in ("current_gpa", "target_gpa", "max_possible_gpa"))
                        or (p["achievable"] and (not 0 <= p["required_future_gpa"] <= 4 or p["target_gpa"] > p["max_possible_gpa"]))
                        or (p["required_future_score"] is not None and not 60 <= p["required_future_score"] <= 100)):
                    notes.append("绩点目标与可达上限冲突，请核对首修成绩和剩余学分。")
            elif artifact.kind == "academic_checklist":
                checks.append("先修阻塞一致性")
                done = set(d["completed_course_ids"])
                blocked = {c["course_id"]: set(c["missing_prereqs"]) for c in d["blocked_courses"]}
                if (any(k in done or not missing or missing & done for k, missing in blocked.items())
                        or any(c["course_id"] in done or set(c["missing_prereqs"]) != blocked.get(c["course_id"], set())
                               for c in d["pending_core_courses"])):
                    notes.append("先修阻塞与已修清单冲突，选课前请向教务老师核实。")
            elif artifact.kind == "decision_matrix":
                checks.append("决策矩阵权重与证据核验")
                criteria = d.get("criteria") or []
                options = d.get("options") or []
                keys = {c["key"] for c in criteria if isinstance(c, dict) and "key" in c}
                if (not 2 <= len(criteria) <= 6 or not 2 <= len(options) <= 4
                        or any(not isinstance(o.get("scores"), dict) or set(o["scores"]) != keys for o in options)):
                    notes.append("决策矩阵维度或评分不完整，请重新生成后再权衡。")
        except (KeyError, TypeError, ValueError):
            notes.append("画布数据不完整，无法核验，请重新生成。")
    return checks, notes


async def _semantic_review(client, req, reply, dispatcher):
    brief = {"question": req.message[:300], "draft": reply[:900],
             "sources": [[r["eid"], r["snippet"][:120]] for r in dispatcher.evidence[:6]],
             "canvases": [a.summary[:120] for a in dispatcher.artifacts.values()]}
    content = "只审校下列草稿，逐行列出两至三条简短风险提示，不补造事实或数字，不调用工具。\n" + json.dumps(brief, ensure_ascii=False)
    source = client.stream_chat([{"role": "user", "content": content}], [], student_context={"review_only": True},
                                artifacts=[], model_name=req.model_name)
    async with aclosing(source):
        async for part in source:
            if part["type"] == "message_done" and not part.get("tool_calls"):
                text, audit = audit_redlines(part.get("content", "")[:600], dispatcher.evidence, dispatcher.guardrail)
                if text.strip() and not audit.notices:
                    return [s.strip() for s in text.splitlines() if s.strip()][:3]
    raise ValueError("No safe review")


async def critic_review(client, dispatcher, reply, audit, deadline, *, allow_semantic):
    start = perf_counter()
    req = dispatcher.request
    checks, notes = deterministic_checks(dispatcher.artifacts.values(), req.message + "\n" + reply, audit)
    high = (_RISK.search(req.message) or req.active_skill_id in {"baoyan_checkup", "decision_compare", "transfer_eval", "public_sector"}
            or {"decision_matrix", "gpa_diagnostic"}.intersection(dispatcher.artifacts) or len(dispatcher.artifacts) > 1)
    status = "caution" if notes else "passed"
    semantic: SemanticStatus = "not_required"
    if high:
        budget = min(CRITIC_TIMEOUT, deadline - perf_counter())
        if not allow_semantic or not dispatcher.evidence or budget <= 0:
            semantic = "unavailable" if not allow_semantic or not dispatcher.evidence else "timeout"
            notes.insert(0, INCOMPLETE)
            status = "caution" if len(notes) > 1 else "skipped"
        else:
            try:
                async with asyncio.timeout(budget):
                    notes.extend(await _semantic_review(client, req, reply, dispatcher))
                semantic = "completed"
                status = "caution"
            except Exception as exc:  # Best effort, no retry. CancelledError propagates.
                semantic = "timeout" if isinstance(exc, TimeoutError) else "failed"
                notes.insert(0, INCOMPLETE)
                status = "caution" if len(notes) > 1 else "skipped"
    else:
        notes.append("本轮仅执行确定性规则核验。")
    return dict(status=status, semantic_status=semantic, deterministic_checks=checks, notes=notes,
                latency_ms=round((perf_counter()-start)*1000))
