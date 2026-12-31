"""One stateless turn (S0->S5 bounded state machine). Caller owns memory, catalog owns facts."""
import asyncio
import logging
import re
from threading import Lock
from time import monotonic, perf_counter

from ..core.agent_schemas import AgentTurnRequest, AgentTurnResponse, GroundingAudit, ToolTraceStep
from ..data.rag_store import BGE
from ..engines.agent_tools.actions.plan_academic import remaining_weekly_plan
from ..engines.agent_tools.grounding_critic import CatalogEntityIndex, GroundingCritic
from ..engines.agent_tools.registry import ToolRegistry, add_row
from ..engines.rag.hybrid_index import HybridIndex
from .model_client import ModelClient, parse_json
from .turn_orchestration import (
    HARD_FILTERS,
    REFUSAL,
    RESULTS,
    action_plan,
    audit_and_finalize_turn,
    balanced,
    build_clarify_artifacts,
    build_turn_context,
    cited_sources,
    finalize_interview_synthesis,
    interview_evidence,
    parse_and_reconcile_plan,
    parse_synthesis_output,
    prepare_interview_synthesis,
    prompt_evidence,
    requested_quantities,
    response_fields,
    runtime_status_payload,
    sanitize_turn_request,
    summarize_bundle,
    valid_vector,
)


class AgentRuntime:
    def __init__(self, settings, store, guardrail):
        self.client, self.guardrail = ModelClient(settings), guardrail
        self.index = HybridIndex(store)
        self.registry = None
        self.lock = Lock()
        self.critic = GroundingCritic(CatalogEntityIndex.from_store(store), guardrail)

    def status(self):
        return runtime_status_payload(self.client, self.index)

    def tools_for(self, data):
        with self.lock:
            if self.registry is None or self.registry.data is not data:
                self.registry = ToolRegistry(data, self.index)
                self.critic = GroundingCritic(CatalogEntityIndex.from_snapshot(data), self.guardrail)
            return self.registry, self.critic

    async def synthesize_interview(self, request, result, data):
        if not result.completed or self.client.mode == "offline_hybrid":
            return result
        try:
            deadline = monotonic() + self.client.turn_timeout_s
            registry, critic = await asyncio.to_thread(self.tools_for, data)
            bundle, profile, payload = prepare_interview_synthesis(request, result, self.client.mode, self.guardrail)
            if not bundle.hit_count or critic.verify_claim(result.intake.extra_notes, registry):
                return result
            raw = await self.client.complete("interview_synthesize", payload, deadline=deadline)
            return finalize_interview_synthesis(
                raw, result, bundle, profile, payload["message"], data, critic, self.client.synth_model
            )
        except (ValueError, TimeoutError):
            return result
        except Exception:
            logging.getLogger(__name__).warning("Interview synthesis failed, keeping deterministic report")
            return result

    async def turn(self, request: AgentTurnRequest, data):
        deadline = monotonic() + self.client.turn_timeout_s
        trace = []

        def step(stage, summary, **extras):
            trace.append(ToolTraceStep(step_index=len(trace) + 1, stage=stage, summary=summary, **extras))

        # S0. Sanitize history and every slot as well as the current message.
        req, clean, passed, salary, relation, refs, memory = sanitize_turn_request(request, self.guardrail, data)
        step("guardrail_in", "已检查问题与会话记忆" if passed else "已隐藏敏感信息", status="ok" if passed else "repaired")
        mode, model = "offline_hybrid", "offline_hybrid"

        def finish(action, reply, **fields):
            audit = fields.pop("grounding_audit", GroundingAudit())
            audit.guardrail_passed &= passed
            if salary and reply != REFUSAL:
                reply = "我不能提供商业报酬信息。\n\n" + reply
            return AgentTurnResponse(
                action_taken=action, reply=reply, updated_memory=memory, tool_trace=trace,
                model_used=model, backend_mode=mode, grounding_audit=audit,
                guardrail_passed=audit.guardrail_passed, **fields,
            )

        if not req.message or re.search("私人电话|泄露|个人手机号|同学的学号|家庭住址", req.message):
            return finish("refuse", REFUSAL)
        registry, critic = await asyncio.to_thread(self.tools_for, data)
        verdict = critic.verify_claim(req.message, registry)
        if verdict:
            return finish(*verdict)

        if not req.selected_candidate_id and (replan := remaining_weekly_plan(req.message, memory, data)):
            step("planner", "按清单剩余分钟重排")
            return finish("call_tools", action_plan(replan.preview), action_proposals=[replan])

        routed, requested, major_guide, payload, selected = build_turn_context(req, clean, memory, relation, refs, data)

        def outbound(body):
            nonlocal passed
            filtered, ok = self.guardrail.filter_fields(body)
            passed &= ok
            return filtered

        # S1. A failed or empty plan never consumes a second planning request.
        start = perf_counter()
        use_embed = self.index.store.vector_mode == BGE and not self.index.encoder

        async def plan_with_reason():
            raw_plan = await self.client.complete("plan", outbound(payload), deadline=deadline)
            return raw_plan, self.client.last_error_reason

        (raw, reason), vector = await asyncio.gather(
            plan_with_reason(),
            self.client.embedding(req.message) if use_embed else asyncio.sleep(0, result=None),
        )
        raw = parse_json(raw)
        plan, used_fallback, dropped, proposed_candidates = parse_and_reconcile_plan(
            raw, req, routed, requested, memory, relation, refs, data, registry, self.guardrail, selected
        )
        if not selected and not used_fallback:
            mode, model = self.client.mode, self.client.settings.agent_model
        step(
            "planner",
            ("按已选目录条目检索" if selected else "按意图和槽位选路" if used_fallback else "已校验工具参数")
            + (f" ({reason})" if reason else "")
            + (f"，忽略 {dropped} 项无效或排除的调用" if dropped else ""),
            status="fallback" if used_fallback else "repaired" if dropped or any(
                c.get("repaired") for c in plan.get("calls", [])
            ) else "ok",
            latency_ms=round((perf_counter() - start) * 1000),
        )
        if plan["action"] == "refuse":
            return finish("refuse", REFUSAL)
        if plan["action"] == "direct_answer":
            return finish("direct_answer", "可以告诉我你的专业、目标和最纠结的选择，我会帮你核对校内依据。")
        if plan["action"] == "clarify":
            memory.asked_slots.append(plan["cards"][0].target_slot)
            memory.clarify_rounds_used += 1
            reply_text, dyn_chips, clarify_proposals = build_clarify_artifacts(
                req, memory, major_guide, proposed_candidates, data, self.guardrail
            )
            return finish(
                "clarify", reply_text, follow_up_cards=plan["cards"],
                dynamic_chips=dyn_chips, action_proposals=clarify_proposals,
            )

        # S2. Parallel independent searches, stable evidence order after joining.
        vector = None if selected else raw.get("query_embedding", vector)
        vector = vector if valid_vector(vector) else None

        async def execute(call):
            try:
                if "exact_id" in call:
                    return await asyncio.to_thread(registry.execute, call["name"], call["arguments"],
                                                   exact_id=call["exact_id"])
                return await asyncio.to_thread(registry.execute, call["name"], call["arguments"], vector)
            except ValueError:
                return None

        results = await asyncio.gather(*(execute(c) for c in plan["calls"]))
        bundle = balanced(results)
        direction_id = selected.entity_id if selected and selected.kind == "direction" else (
            refs[0]["entity_id"] if refs and refs[0]["entity_type"] == "direction" else None
        )
        if direction_id:
            row = next((d for d in data.directions.directions if d.direction_id == direction_id), None)
            if row:
                add_row(bundle, "direction", row.model_dump())
        memory.last_shown_entities = [
            dict(eid=e.eid, entity_id=e.entity_id, entity_type=e.entity_type, title=e.title)
            for e in bundle.evidence[:8]
        ]
        for result, call in zip(results, plan["calls"]):
            if result is None:
                step("tool_exec", "已跳过无效检索条件", tool_name=call["name"], status="skipped")
                continue
            first_count = sum(1 for e in result.evidence if e.retrieval_hop == 1)
            step(
                "tool_exec", "已查阅目录" if result.hit_count else "没有匹配条目", tool_name=result.tool_name,
                status="repaired" if call.get("repaired") else "ok",
                hit_count=first_count, latency_ms=max(0, result.latency_ms - result.hop2_latency_ms),
                arguments_preview={
                    k: v for k, v in {**call["arguments"], "entity_id": call.get("exact_id")}.items()
                    if k in ("query", "top_k", "month", "uses_408", "tier", "campus", "city", "entity_id") and v
                },
            )
            if result.hop2_queries:
                step(
                    "hop2_expand",
                    f"精确命中不足，已按邻近概念补搜 {result.hop2_added} 条" if result.hop2_added else "已尝试邻近概念扩展补搜",
                    tool_name=result.tool_name,
                    hit_count=result.hop2_added,
                    latency_ms=result.hop2_latency_ms,
                    arguments_preview={
                        "expanded_queries": result.hop2_queries,
                        "matches": [
                            f"{e.matched_field} · {e.matched_excerpt[:38]}"
                            for e in result.evidence if e.retrieval_hop == 2
                        ],
                    },
                )
        step("hybrid_rerank", "按关键词、概念和结构化条件融合排序", hit_count=bundle.hit_count)

        # S3. No unaudited generated strings may enter cards, sources or memory.
        quantities = requested_quantities(routed, requested)
        base, cards = summarize_bundle(bundle, memory, quantities)
        reply = base
        start = perf_counter()
        generated = False
        synth_error = ""
        count, hours = payload["requested_task_count"], memory.weekly_hours_num
        synth_available = reason != "connect_error" or self.client.synth_url != self.client.url
        if self.client.mode != "offline_hybrid" and synth_available and bundle.hit_count:
            instruction = "请用自然的中文直接回答当前问题，每项建议说明具体理由，附上 [E1] 格式的证据编号。不要在正文中重复结构化字段。"
            if count:
                instruction = f"逐行列出{count}个具体任务，用阿拉伯数字依次编号，每项说明用时、产出和证据编号。不做方案比较。"
                if hours:
                    instruction += f"开头写明每周{hours}小时，各任务用时之和必须等于{hours}小时。"
            body = {**payload, "evidence": prompt_evidence(bundle), "instruction": instruction}
            output = await self.client.complete("synthesize", outbound(body), deadline=deadline)
            try:
                reply, cards = parse_synthesis_output(output, bundle, requested, quantities)
                mode, model = self.client.mode, self.client.synth_model
                generated = True
            except ValueError:
                synth_error = self.client.last_error_reason or "invalid_json"
                mode = model = "offline_hybrid"
        step(
            "synthesizer",
            "根据本轮证据整理建议" + (f" ({synth_error})" if synth_error else ""),
            status="ok" if generated else "fallback",
            latency_ms=round((perf_counter() - start) * 1000),
        )

        # S4 & S5. Grounding audit, optional refinement and catalog-verified action artifacts.
        (
            reply, cards, audit, fell_back, budget_repaired,
            follow_up, dyn_chips, action_proposals,
        ) = audit_and_finalize_turn(
            reply, cards, bundle, req, memory, data, critic, quantities,
            generated, count, hours, major_guide, proposed_candidates, self.guardrail,
        )
        if fell_back:
            mode = model = "offline_hybrid"
        step(
            "critic", "已反查本轮证据", latency_ms=round(audit.critic_latency_ms),
            status="ok" if audit.status == "passed" else "fallback" if audit.status == "fallback_evidence" else "repaired",
        )
        if budget_repaired:
            trace[-1].status = "repaired"
            trace[-1].summary = "已按任务数量和每周时间调整行动计划"

        return finish(
            "call_tools", reply, decision_tradeoffs=cards, grounding_audit=audit,
            follow_up_cards=follow_up,
            dynamic_chips=dyn_chips,
            action_proposals=action_proposals,
            top_three_actions=[c.upside for c in cards[:3]],
            understood_signals=list(dict.fromkeys([*memory.active_interests, *memory.active_query_terms])),
            excluded_notes=memory.excluded_preferences,
            **response_fields(bundle),
        )


__all__ = [
    "RESULTS", "REFUSAL", "HARD_FILTERS",
    "cited_sources", "response_fields", "valid_vector",
    "action_plan", "balanced", "interview_evidence", "prompt_evidence",
    "AgentRuntime",
]
