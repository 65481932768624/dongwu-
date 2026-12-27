"""One stateless turn. The caller owns session memory, the catalog owns facts."""
import asyncio
from dataclasses import asdict
import math
import re
from threading import Lock
from time import perf_counter

from ..core.agent_schemas import AgentTurnRequest, AgentTurnResponse, GroundingAudit, ToolTraceStep
from ..core.guardrail import SALARY_REDACTION
from ..data.rag_store import BGE, DIM
from ..engines.agent_tools.fallback_router import OPTIONS, can_ask, tool_allowed, card, fallback_tool_plan, merge_memory, route_message, summarize
from ..engines.agent_tools.grounding_critic import CatalogEntityIndex, GroundingCritic
from ..engines.agent_tools.registry import EvidenceBundle, TOOLS, ToolRegistry
from ..engines.rag.hybrid_index import HybridIndex
from .agent_prompts import PlannerPlan, Synthesis
from .model_client import ModelClient, parse_json

RESULTS = {"lab": "recommended_labs", "outlet": "recommended_outlets", "competition": "recommended_competitions",
           "grad": "matched_graduate_programs", "company": "matched_companies", "direction": "recommended_directions"}
REFUSAL = "我可以帮你核对公开的培养方案、科研方向和申请条件。请略去个人联系方式和商业报酬，告诉我想了解的岗位或专业。"


def response_fields(bundle):
    fields = {"cited_sources": [], "policy_cards": []}
    for e, r in zip(bundle.evidence, bundle.items):
        fields["cited_sources"].append(dict(title=e.title, url=e.source_url, status=e.confidence_status,
                                           collected_at=e.collected_at))
        if e.entity_type in RESULTS:
            fields.setdefault(RESULTS[e.entity_type], []).append(r)
        elif e.entity_type == "playbook":
            fields["matched_playbook"] = r
        elif e.entity_type == "policy":
            fields["policy_cards"].append({k: r[k] for k in (
                "title", "summary", "policy_tab", "policy_view", "policy_target_tab", "policy_section_id",
                "source_url", "confidence_status", "collected_at", "official_policy_text") if r.get(k)})
    return fields


def valid_vector(value):
    return (isinstance(value, list) and len(value) == DIM and
            all(type(v) in (float, int) and -1000 < v < 1000 and math.isfinite(v) for v in value))


class AgentRuntime:
    def __init__(self, settings, store, guardrail):
        self.client, self.guardrail = ModelClient(settings), guardrail
        self.index = HybridIndex(store)
        self.registry = None
        self.lock = Lock()
        self.critic = GroundingCritic(CatalogEntityIndex.from_store(store), guardrail)

    def status(self):
        return {"backend_mode": self.client.mode, "model_used": self.client.settings.agent_model
                if self.client.mode != "offline_hybrid" else "offline_hybrid",
                "vector_mode": self.index.store.vector_mode, "document_count": len(self.index.store.docs),
                "tools": list(TOOLS)}

    def tools_for(self, data):
        with self.lock:
            if self.registry is None or self.registry.data is not data:
                self.registry = ToolRegistry(data, self.index)
                self.critic = GroundingCritic(CatalogEntityIndex.from_snapshot(data), self.guardrail)
            return self.registry, self.critic

    async def turn(self, request: AgentTurnRequest, data):
        trace = []
        def step(stage, summary, **extras):
            trace.append(ToolTraceStep(step_index=len(trace)+1, stage=stage, summary=summary, **extras))

        # S0. Sanitize history and every slot as well as the current message.
        clean, passed = self.guardrail.filter_fields(request.model_dump())
        clean["message"] = clean["message"][:1200].strip() or "请补充问题"
        if clean["selected_option_id"] not in {o[0] for _, _, choices in OPTIONS.values() for o in choices}:
            clean["selected_option_id"] = None
        model_name = (clean["model_name"] or "")[:120]
        clean["model_name"] = model_name if re.fullmatch(r"[A-Za-z0-9_./:-]+", model_name) else None
        clean["profile_context"] = clean["profile_context"][:6000]
        for row in clean["history"]:
            row["content"] = row["content"][:6000]
        for key, limit in (("weekly_hours", 40), ("academic_pace", 60)):
            clean["session_memory"][key] = clean["session_memory"][key][:limit]
        req = AgentTurnRequest.model_validate(clean)
        memory = merge_memory(req, data)
        step("guardrail_in", "已检查问题与会话记忆" if passed else "已隐藏敏感信息", status="ok" if passed else "repaired")
        mode, model = "offline_hybrid", "offline_hybrid"

        def finish(action, reply, **fields):
            audit = fields.pop("grounding_audit", GroundingAudit())
            audit.guardrail_passed &= passed
            return AgentTurnResponse(action_taken=action, reply=reply, updated_memory=memory, tool_trace=trace,
                                     model_used=model, backend_mode=mode, grounding_audit=audit,
                                     guardrail_passed=audit.guardrail_passed, **fields)

        if SALARY_REDACTION in req.message or re.search("私人电话|泄露|个人手机号|同学的学号|家庭住址", req.message):
            return finish("refuse", REFUSAL)
        registry, critic = await asyncio.to_thread(self.tools_for, data)
        payload = dict(message=req.message, memory=memory.model_dump(), history=clean["history"][-6:],
                       profile_context=req.profile_context)
        def outbound(body):
            nonlocal passed
            filtered, ok = self.guardrail.filter_fields(body)
            passed &= ok
            return filtered

        # S1. A failed or empty plan never consumes a second planning request.
        start = perf_counter()
        use_embed = self.index.store.vector_mode == BGE and not self.index.encoder
        raw, vector = await asyncio.gather(self.client.complete("plan", outbound(payload)),
            self.client.embedding(req.message) if use_embed else asyncio.sleep(0, result=None))
        raw = parse_json(raw)
        plan, dropped = None, 0
        try:
            parsed = PlannerPlan.model_validate(raw.get("plan", raw))
            calls = []
            for call in parsed.calls:
                if call.name not in TOOLS or not tool_allowed(call.name, memory):
                    dropped += 1
                    continue
                args, clean_args = self.guardrail.filter_fields(call.arguments)
                fields = TOOLS[call.name][1].model_fields
                if "query" in fields and not args:
                    args["query"] = req.message
                if "major_id" not in args and memory.major_id and ("query" in args or not args or call.name == "query_major_plan"):
                    args["major_id"] = memory.major_id
                try:
                    validated = registry.arguments(call.name, args).model_dump()
                except (ValueError, TypeError):
                    dropped += 1
                    continue
                calls.append(dict(name=call.name, arguments=validated,
                                  repaired=not clean_args or any(validated.get(k) != v for k, v in args.items())))
            if parsed.action == "call_tools" and calls:
                plan = dict(action="call_tools", calls=calls)
            elif parsed.action == "clarify" and can_ask(memory, parsed.target_slot):
                plan = dict(action="clarify", cards=[card(parsed.target_slot)])
            elif parsed.action in ("refuse", "direct_answer"):
                plan = dict(action=parsed.action)
        except (ValueError, TypeError, AttributeError, OverflowError):
            pass
        if plan and plan["action"] == "clarify" and (req.force_skip_clarify or memory.clarify_rounds_used >= 2):
            plan = None
        if plan:
            mode, model = self.client.mode, self.client.settings.agent_model
        else:
            plan = fallback_tool_plan(route_message(req), memory, data, skip=req.force_skip_clarify, selected=req.selected_option_id)
        step("planner", ("按意图和槽位选路" if mode == "offline_hybrid" else "已校验工具参数") +
             (f"，忽略 {dropped} 项无效或排除的调用" if dropped else ""),
             status="fallback" if mode == "offline_hybrid" else "repaired" if dropped or any(
                 c.get("repaired") for c in plan.get("calls", [])) else "ok", latency_ms=round((perf_counter()-start)*1000))
        if plan["action"] == "refuse":
            return finish("refuse", REFUSAL)
        if plan["action"] == "direct_answer":
            return finish("direct_answer", "可以告诉我你的专业、目标和最纠结的选择，我会帮你核对校内依据。")
        if plan["action"] == "clarify":
            memory.asked_slots.append(plan["cards"][0].target_slot)
            memory.clarify_rounds_used += 1
            return finish("clarify", plan["cards"][0].reason, follow_up_cards=plan["cards"])

        # S2. Parallel independent searches, stable evidence order after joining.
        vector = raw.get("query_embedding", vector)
        vector = vector if valid_vector(vector) else None
        async def execute(call):
            try:
                return await asyncio.to_thread(registry.execute, call["name"], call["arguments"], vector)
            except ValueError:
                # Fallback calls may inherit invalid filters from an older session.
                return None

        results = await asyncio.gather(*(execute(c) for c in plan["calls"]))
        bundle = EvidenceBundle()
        for result, call in zip(results, plan["calls"]):
            if result is None:
                step("tool_exec", "已跳过无效检索条件", tool_name=call["name"], status="skipped")
                continue
            bundle.extend(result)
            step("tool_exec", "已查阅目录" if result.hit_count else "没有匹配条目", tool_name=result.tool_name,
                 status="repaired" if call.get("repaired") else "ok",
                 hit_count=result.hit_count, latency_ms=result.latency_ms,
                 arguments_preview={k: v for k, v in call["arguments"].items() if k in ("top_k", "month", "uses_408", "tier")})
        step("hybrid_rerank", "按关键词、概念和结构化条件融合排序", hit_count=bundle.hit_count)

        # S3. No unaudited generated strings may enter cards, sources or memory.
        base, cards = summarize(bundle, memory)
        reply = base
        start = perf_counter()
        generated = False
        if mode != "offline_hybrid" and bundle.hit_count:
            output = await self.client.complete("synthesize", outbound({**payload, "evidence": [asdict(e) for e in bundle.evidence]}))
            try:
                draft = Synthesis.model_validate(parse_json(output))
                reply, generated = draft.reply, True
                if draft.decision_tradeoffs:
                    cards = draft.decision_tradeoffs
            except ValueError:
                mode = model = "offline_hybrid"
        step("synthesizer", "根据本轮证据整理建议", status="ok" if generated else "fallback",
             latency_ms=round((perf_counter()-start)*1000))
        # S4. One audit over all displayed prose, including evidence IDs on model cards.
        fields = ("option_title", "fit_for", "upside", "risk_warning")
        parts = [reply, *(getattr(c, k) for c in cards for k in fields)]
        badges = "".join(f"[{eid}]" if re.fullmatch(r"E\d+", eid) else "[E0]" for c in cards for eid in c.evidence_ids)
        joined = "\x1e".join(p.replace("\x1e", "") for p in [*parts, badges])
        cleaned, audit = critic.check(joined, bundle.whitelist_delta, req.message)
        values = cleaned.split("\x1e")
        if audit.status == "fallback_evidence" or len(values) != len(parts)+1:
            reply, cards = summarize(bundle, memory)
            audit.status = "fallback_evidence"
        else:
            reply = values[0]
            cards = [c.model_copy(update={**dict(zip(fields, values[1+i*4:5+i*4])),
                     "evidence_ids": [e for e in c.evidence_ids if e in bundle.whitelist_delta.eids]})
                     for i, c in enumerate(cards)]
        step("critic", "已反查本轮证据", latency_ms=round(audit.critic_latency_ms),
             status="ok" if audit.status == "passed" else "fallback" if audit.status == "fallback_evidence" else "repaired")
        # S5. Optional refinement is never a mandatory third clarification.
        next_slot = next((k for k in ("weekly_hours", "academic_pace") if can_ask(memory, k)), "")
        follow_up = []
        if next_slot and not req.force_skip_clarify and memory.clarify_rounds_used < 2:
            memory.asked_slots.append(next_slot)
            follow_up = [card(next_slot)]
        return finish("call_tools", reply, decision_tradeoffs=cards, grounding_audit=audit,
                      follow_up_cards=follow_up,
                      top_three_actions=[c.upside for c in cards[:3]], understood_signals=memory.interests,
                      excluded_notes=memory.excluded_preferences, **response_fields(bundle))
