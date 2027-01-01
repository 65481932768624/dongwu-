"""Bounded native Tool Calling with an isolated canvas and evidence pool per turn."""
from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from contextlib import aclosing
from time import perf_counter

import httpx

from ..core.agent_schemas import AgentStreamEvent, AgentStreamRequest
from ..engines.agent_tools.crisis_guardrail import CRISIS_REPLY, SUPPORT_REPLY, detect_crisis_level
from ..engines.agent_tools.v22_tool_dispatcher import V22ToolDispatcher
from ..engines.agent_tools.v22_tool_schemas import V22_ARTIFACT_TOOLS, V22_OPENAI_TOOLS, V22_READ_TOOLS
from .agent_prompts_v22 import canvas_context, student_context
from .deepseek_stream_client import DeepSeekStreamClient, StreamProtocolError
from .multi_agent_orchestrator import async_scout, critic_review
from .react_helpers import (
    OMITTED_CLARIFICATION, SentenceBuffer, answer_details, build_assistant_exchange, canvas_state, final_audit,
    make_event, parse_batch, plan_step, prepare_failure_events, prepare_request, safe_text_delta, should_refuse,
)
from .turn_orchestration import REFUSAL

MAX_TOOL_ROUNDS = 3
_UPSTREAM_ERRORS = (httpx.HTTPError, TimeoutError, OSError, StreamProtocolError)


class ReactAgentRuntime:
    def __init__(self, settings, store, guardrail, agent_runtime=None, *, client=None):
        self.guardrail = guardrail
        self.client = client or DeepSeekStreamClient(settings, guardrail)
        self._legacy = agent_runtime
        self._store = store
        self._budget = getattr(settings, "agent_turn_timeout_s", 0) or 45.0

    async def aclose(self):
        await self.client.aclose()

    def _registry(self, dispatcher):
        dispatcher.ensure_registry(self._store, self._legacy)

    def _execute(self, dispatcher, name, args):
        if name in V22_READ_TOOLS:
            self._registry(dispatcher)
        return dispatcher.execute(name, args)

    def _offline(self, dispatcher):
        self._registry(dispatcher)
        return dispatcher.offline()

    async def stream_turn(self, request: AgentStreamRequest, data) -> AsyncIterator[AgentStreamEvent]:
        v25 = request.stream_protocol == "v25"
        seq = 0
        async with aclosing(self._run(request, data)) as stream:
            async for event in stream:
                if v25:
                    seq += 1
                    event.seq = seq
                elif event.type == "plan_step":
                    continue
                elif event.type == "critic_review":
                    event.payload.pop("semantic_status", None)
                yield event

    async def _run(self, request, data):
        yield make_event("status", stage="S0", message="正在整理问题和已有画布")
        level = detect_crisis_level(request.message)
        if level == "L3":
            yield make_event("text_delta", delta=CRISIS_REPLY)
            yield make_event("done", reply=CRISIS_REPLY, backend_mode="offline_hybrid", model_used="",
                         tool_steps=[], evidence=[], artifacts=[], cited_sources=[], suggested_followups=[],
                         waiting_for_input=False, crisis_level=level)
            return
        yield plan_step("plan_context", "running")
        aliases = {lab.advisor_name for lab in data.labs}
        try:
            req, messages = prepare_request(request, self.guardrail, aliases)
            dispatcher = V22ToolDispatcher(req, data, self.guardrail)
            student = student_context(req, data, self.guardrail, memory=request.long_term_memory)
        except ValueError:
            for event in prepare_failure_events(level, request.stream_protocol == "v25"):
                yield event
            return
        yield plan_step("plan_context", "completed")
        mode, model = self.client.mode, ""
        steps = []
        reply = ""
        generated = {}
        refused = should_refuse(request.message, req.message)
        deep = req.collaboration_mode == "deep_multi_agent" and not refused
        deadline = perf_counter() + self._budget
        partial = canvas_started = False
        if not refused and (deep or req.pinned_entities):
            yield plan_step("scout_retrieve", "running")
            await asyncio.to_thread(self._registry, dispatcher)
            student.update(await async_scout(dispatcher, deep, deadline=deadline))
            yield plan_step("scout_retrieve", "failed" if dispatcher.scout_failed else "completed")
        else:
            yield plan_step("scout_retrieve", "skipped")
        use_model = not refused and mode != "offline_hybrid"
        yield plan_step("strategist_reason", "running" if use_model else "skipped")
        if deep:
            yield make_event("agent_handoff", role="scout", label="校本侦察员", state="completed",
                         summary=f"已查到 {len(dispatcher.evidence)} 条校本证据。")
            yield make_event("agent_handoff", role="strategist", label="学业参谋长", state="started",
                         summary="结合证据与可用时间拟定方案。")
        if level == "L2":
            student["support_context"] = SUPPORT_REPLY + "只建议低负担的补救动作，暂停冲刺计划。"
            yield make_event("text_delta", delta=SUPPORT_REPLY + "\n\n")
        prior_text, streamed = [], False
        if refused:
            reply = REFUSAL
            yield make_event("text_delta", delta=reply)
        elif use_model:
            # The fourth completion has no tools and can only summarize.
            for index in range(MAX_TOOL_ROUNDS + 1):
                tools = V22_OPENAI_TOOLS if index < MAX_TOOL_ROUNDS else []
                yield make_event("status", stage=f"S{min(index+1, 3)}", round=index+1,
                             message="正在分析" if tools else "正在汇总查证结果")
                buffer = SentenceBuffer()
                final = None
                try:
                    source = self.client.stream_chat(
                        messages, tools, student_context=student, artifacts=canvas_context(dispatcher.artifacts.values()),
                        model_name=req.model_name,
                    )
                    async with asyncio.timeout(max(0, deadline - perf_counter()) if deep else None), aclosing(source):
                        async for chunk in source:
                            if chunk["type"] == "message_done":
                                final = chunk
                                continue
                            if chunk["type"] != "text_delta":
                                continue
                            for sentence in buffer.push(chunk["delta"]):
                                if safe := safe_text_delta(sentence, dispatcher):
                                    streamed = True
                                    yield make_event("text_delta", delta=safe)
                    if final is None:
                        raise StreamProtocolError("Interrupted stream")
                except _UPSTREAM_ERRORS as exc:
                    if isinstance(exc, StreamProtocolError) and str(exc) == "Filtered completion":
                        buffer.drop_pending()
                    if not buffer.raw.strip() and not steps and not prior_text and not streamed:
                        mode = "offline_hybrid"
                        break
                    partial = True
                    reply = "".join(prior_text) + buffer.raw
                    if (pending := buffer.flush()) and (safe := safe_text_delta(pending, dispatcher)):
                        streamed = True
                        yield make_event("text_delta", delta=safe)
                    yield make_event("error", message="回答中途连接中断，已保留收到的内容。", partial=True)
                    break

                model = self.guardrail.filter_text(final.get("model") or model)[0]
                calls = final.get("tool_calls") or []
                if not calls or not tools:
                    reply = final.get("content") or buffer.raw
                    if not reply.strip():
                        reply = "本轮尚未生成正文，请根据已有查证结果或画布继续提问。"
                        yield make_event("error", message=reply, partial=False)
                    tail = buffer.flush() + reply[len(buffer.raw):] if reply.startswith(buffer.raw) else reply
                    if tail:
                        yield make_event("text_delta", delta=safe_text_delta(tail, dispatcher))
                    break

                if req.stream_protocol == "v25" and buffer.raw:
                    prior_text.append(buffer.raw)
                    if (pending := buffer.flush()) and (safe := safe_text_delta(pending, dispatcher)):
                        streamed = True
                        yield make_event("text_delta", delta=safe)
                elif emitted := buffer.emitted():
                    prior_text.append(emitted)
                ordered_calls = parse_batch(calls, index, self.guardrail, aliases)
                for _ in range(len(calls) - len(ordered_calls)):
                    yield make_event("error", message="未执行未知工具或格式错误的调用。")
                executed = []
                for call_id, name, args, arguments in ordered_calls:
                    if name in V22_ARTIFACT_TOOLS and not canvas_started:
                        canvas_started = True
                        yield plan_step("deliver_canvas", "running")
                    step = {"tool_call_id": call_id, "tool_name": name, "step_index": len(steps)+1}
                    if name == "request_student_clarification":
                        # The filtered card is the only public copy of model-supplied questions.
                        arguments = OMITTED_CLARIFICATION
                    yield make_event("tool_call", **step, arguments={} if name in (
                        "request_student_clarification", "build_decision_matrix") else args)
                    start = perf_counter()
                    try:
                        if level == "L2" and name == "upsert_weekly_plan":
                            result, artifact = {"error": "请暂停排期，先提供低负担支持。"}, None
                        else:
                            result, artifact = await asyncio.to_thread(self._execute, dispatcher, name, args)
                    except (KeyError, ValueError, TypeError, OverflowError):
                        result, artifact = {"error": "参数无效，请核对专业、筛选条件或产物内容后重试。"}, None
                    step.update(latency_ms=round((perf_counter()-start)*1000, 2),
                                hit_count=result.get("hit_count", int(artifact is not None)),
                                status="error" if "error" in result else "ok")
                    steps.append(step)
                    yield make_event("tool_result", **step, result=result)
                    if name == "request_student_clarification" and "error" not in result:
                        if deep:
                            yield make_event("agent_handoff", role="strategist", label="学业参谋长", state="completed",
                                         summary="已识别关键缺失条件，等待你补充后继续。")
                        yield plan_step("strategist_reason", "completed")
                        yield plan_step("deliver_canvas", canvas_state(canvas_started, generated))
                        yield plan_step("critic_audit", "skipped")
                        card_payload = {k: result[k] for k in ("clarification_id", "round", "max_rounds", "title", "reason", "questions")}
                        yield make_event("clarification_request", **card_payload)
                        yield make_event("done", reply=SUPPORT_REPLY if level == "L2" else "", backend_mode=mode,
                                     model_used=model, tool_steps=steps, cited_sources=[], evidence=dispatcher.evidence,
                                     artifacts=[a.model_dump() for a in dispatcher.artifacts.values()],
                                     status="waiting_for_input", waiting_for_input=True, suggested_followups=[])
                        return
                    if artifact:
                        generated[artifact.kind] = artifact
                        yield make_event("artifact_upsert", artifact=artifact.model_dump())
                    executed.append((call_id, name, arguments, result))
                messages.extend(build_assistant_exchange(final, executed))
        if use_model:
            failed = partial or mode == "offline_hybrid"
            yield plan_step("strategist_reason", "failed" if failed else "completed")
        if mode == "offline_hybrid" and not reply:
            model = "offline_hybrid"
            yield make_event("status", stage="offline", message="正在查询本地校内目录")
            reply = await asyncio.to_thread(self._offline, dispatcher)
            yield make_event("text_delta", delta=safe_text_delta(reply, dispatcher))

        if level == "L2":
            reply = SUPPORT_REPLY + "\n\n" + reply
        yield plan_step("deliver_canvas", canvas_state(canvas_started, generated))
        yield plan_step("critic_audit", "running")
        corrected, audit = final_audit(reply, dispatcher, prior_text)
        audit_state = "completed"
        if audit.notices or corrected != reply:
            yield make_event("guardrail_notice", notices=audit.model_dump()["notices"],
                         **({"corrected_reply": corrected} if corrected != reply else {}))
        if deep:
            yield make_event("agent_handoff", role="strategist", label="学业参谋长", state="completed",
                         summary=f"已完成正文回复与 {len(generated)} 项画布更新。")
            yield make_event("agent_handoff", role="critic", label="审校与可行性官", state="started",
                         summary="检查可行性和合规风险。")
            review = await critic_review(self.client, dispatcher, corrected, audit, deadline,
                                         allow_semantic=not partial and mode != "offline_hybrid")
            if review["semantic_status"] in ("timeout", "failed"):
                audit_state = "failed"
            yield make_event("critic_review", **review)
            critic_state = "skipped" if review["status"] == "skipped" else "completed"
            yield make_event("agent_handoff", role="critic", label="审校与可行性官", state=critic_state,
                         summary="已完成规则核验（语义复核未完成）。" if critic_state == "skipped"
                         else f"核验完成（{len(review['deterministic_checks'])} 项规则）。")
        yield plan_step("critic_audit", audit_state)
        details = answer_details(dispatcher, steps, generated, corrected, level)
        if request.stream_protocol == "v25":
            details.update(crisis_level=level, partial=partial)
        yield make_event("done", reply=corrected, backend_mode=mode, model_used=model, **details,
                         evidence=dispatcher.evidence, artifacts=[a.model_dump() for a in dispatcher.artifacts.values()],
                         tool_steps=steps, redline_audit=audit.model_dump(), waiting_for_input=False)
