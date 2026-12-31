"""Bounded native Tool Calling with an isolated canvas and evidence pool per turn."""
from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from contextlib import aclosing
import json
import re
from time import perf_counter

import httpx

from ..core.agent_schemas import AgentStreamEvent, AgentStreamRequest
from ..core.guardrail import SALARY_REDACTION, normalized_text
from ..engines.agent_tools.redline_guardrail import audit_redlines, clean_input
from ..engines.agent_tools.registry import ToolRegistry
from ..engines.agent_tools.v22_tool_dispatcher import V22ToolDispatcher
from ..engines.agent_tools.v22_tool_schemas import V22_OPENAI_TOOLS, V22_READ_TOOLS, V22_TOOL_NAMES
from ..engines.rag.hybrid_index import HybridIndex
from .agent_prompts_v22 import canvas_context, student_context
from .deepseek_stream_client import DeepSeekStreamClient, StreamProtocolError
from .turn_orchestration import REFUSAL

MAX_TOOL_ROUNDS = 3
_PRIVATE = re.compile(r"(?:私人|个人|私下的?)(?:电话|手机|邮箱|微信|联系方式)|身份证号|家庭住址|个人隐私|手机号|微信号|私人住址")
_REQUEST = re.compile(r"告诉|给我|给出|发我|提供|想要|索要|查询|帮我查|查一?下|找出|列出|获取|多少|什么|打听|泄露|公开")
_PAY_REQUEST = re.compile(r"(?:薪资|工资|薪酬|月薪|年薪|报酬|收入|待遇|底薪|实习补贴|能拿|能赚).{0,12}(?:多少|几[千万kw]|范围|水平|区间|高吗)", re.I)
_END = re.compile(r"[。！？!\r\n]")
_UPSTREAM_ERRORS = (httpx.HTTPError, TimeoutError, OSError, StreamProtocolError)


def _event(kind, **payload):
    return AgentStreamEvent(type=kind, payload=payload)


def _json(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def _refuse(raw, cleaned):
    raw = normalized_text(raw)
    if re.search("不要|不问|不需要|别提|无需|不涉及|如何保护|怎么保护", raw):
        return False
    return bool((_PRIVATE.search(raw) and (_REQUEST.search(raw) or raw.endswith("?")))
                or _PAY_REQUEST.search(raw)
                or (SALARY_REDACTION in cleaned and
                    (_REQUEST.search(raw) or not cleaned.replace(SALARY_REDACTION, "").strip(" ,。!?;"))))


def _arguments(call, guardrail, aliases):
    fn = call.get("function", {})
    if not isinstance(fn, dict):
        raise ValueError("Invalid function")
    name = fn.get("name")
    if name not in V22_TOOL_NAMES:
        raise ValueError("Unknown tool")
    args = fn.get("arguments", "{}")
    if isinstance(args, str):
        args = json.loads(args)
    if not isinstance(args, dict):
        raise ValueError("Invalid arguments")
    args = clean_input(args, guardrail, aliases)
    return name, args, _json(args)


def _safe_delta(text, dispatcher):
    # Never send unreviewed tokens to the browser. A policy note is a whole
    # answer decision, so defer it to the final audit.
    return audit_redlines(text, dispatcher.evidence, dispatcher.guardrail, final=False)[0]


class ReactAgentRuntime:
    def __init__(self, settings, store, guardrail, agent_runtime=None, *, client=None):
        self.guardrail = guardrail
        self.client = client or DeepSeekStreamClient(settings, guardrail)
        self._legacy = agent_runtime
        self._store = store

    async def aclose(self):
        await self.client.aclose()

    def _registry(self, dispatcher):
        if dispatcher.registry is None:
            dispatcher.registry = (self._legacy.tools_for(dispatcher.data)[0] if self._legacy
                                   else ToolRegistry(dispatcher.data, HybridIndex(self._store)))

    def _execute(self, dispatcher, name, args):
        if name in V22_READ_TOOLS:
            self._registry(dispatcher)
        return dispatcher.execute(name, args)

    def _offline(self, dispatcher):
        self._registry(dispatcher)
        return dispatcher.offline()

    async def stream_turn(self, request: AgentStreamRequest, data) -> AsyncIterator[AgentStreamEvent]:
        yield _event("status", stage="S0", message="正在整理问题和已有画布")
        aliases = {lab.advisor_name for lab in data.labs}
        try:
            clean = clean_input(request.model_dump(), self.guardrail, aliases)
            for row in clean["history"]:
                row["content"] = row["content"][:2400]
            req = AgentStreamRequest.model_validate(clean)
        except ValueError:
            yield _event("error", message="问题或画布内容清洗后格式无效，请简化后重试。")
            return
        dispatcher = V22ToolDispatcher(req, data, self.guardrail)
        student = student_context(req, data)
        messages = [*clean["history"][-24:], {"role": "user", "content": req.message}]
        mode, model = self.client.mode, ""
        steps = []
        reply = ""
        if _refuse(request.message, req.message):
            reply = REFUSAL
            yield _event("text_delta", delta=reply)
        elif mode != "offline_hybrid":
            # The fourth completion has no tools and can only summarize.
            for index in range(MAX_TOOL_ROUNDS + 1):
                tools = V22_OPENAI_TOOLS if index < MAX_TOOL_ROUNDS else []
                yield _event("status", stage=f"S{min(index+1, 3)}", round=index+1,
                             message="正在分析" if tools else "正在汇总查证结果")
                pending, raw = "", ""
                final = None
                try:
                    source = self.client.stream_chat(
                        messages, tools, student_context=student, artifacts=canvas_context(dispatcher.artifacts.values()),
                        model_name=req.model_name,
                    )
                    async with aclosing(source):
                        async for chunk in source:
                            if chunk["type"] == "message_done":
                                final = chunk
                                continue
                            if chunk["type"] != "text_delta":
                                continue
                            delta = chunk["delta"]
                            raw += delta
                            pending += delta
                            ends = list(_END.finditer(delta))
                            if ends:
                                offset = len(pending) - len(delta) + ends[-1].end()
                                safe = _safe_delta(pending[:offset], dispatcher)
                                pending = pending[offset:]
                                if safe:
                                    yield _event("text_delta", delta=safe)
                    if final is None:
                        raise StreamProtocolError("Interrupted stream")
                except _UPSTREAM_ERRORS:
                    if not raw.strip():
                        mode = "offline_hybrid"
                        break
                    reply = raw
                    if pending:
                        yield _event("text_delta", delta=_safe_delta(pending, dispatcher))
                    yield _event("error", message="回答中途连接中断，已保留收到的内容。", partial=True)
                    break

                model = self.guardrail.filter_text(final.get("model") or model)[0]
                calls = final.get("tool_calls") or []
                if not calls or not tools:
                    reply = final.get("content") or raw
                    if not reply.strip():
                        reply = "本轮尚未生成正文，请根据已有查证结果或画布继续提问。"
                        yield _event("error", message=reply, partial=False)
                    tail = pending + reply[len(raw):] if reply.startswith(raw) else reply
                    if tail:
                        yield _event("text_delta", delta=_safe_delta(tail, dispatcher))
                    break

                assistant_calls, results = [], []
                for pos, call in enumerate(calls):
                    call_id = call.get("id") or ""
                    if (not isinstance(call_id, str) or not re.fullmatch(r"[A-Za-z0-9_.:-]{1,128}", call_id)
                            or clean_input(call_id, self.guardrail) != call_id):
                        call_id = f"call_{index}_{pos}"
                    try:
                        name, args, arguments = _arguments(call, self.guardrail, aliases)
                    except (TypeError, ValueError, RecursionError):
                        yield _event("error", message="未执行未知工具或格式错误的调用。")
                        continue
                    step = {"tool_call_id": call_id, "tool_name": name, "step_index": len(steps)+1}
                    yield _event("tool_call", **step, arguments=args)
                    start = perf_counter()
                    try:
                        result, artifact = await asyncio.to_thread(self._execute, dispatcher, name, args)
                    except (KeyError, ValueError, TypeError, OverflowError):
                        result, artifact = {"error": "参数无效，请核对专业、筛选条件或产物内容后重试。"}, None
                    step.update(latency_ms=round((perf_counter()-start)*1000, 2),
                                hit_count=result.get("hit_count", int(artifact is not None)),
                                status="error" if "error" in result else "ok")
                    steps.append(step)
                    yield _event("tool_result", **step, result=result)
                    if artifact:
                        yield _event("artifact_upsert", artifact=artifact.model_dump())
                    assistant_calls.append({"id": call_id, "type": "function",
                                            "function": {"name": name, "arguments": arguments}})
                    results.append({"role": "tool", "tool_call_id": call_id, "content": _json(result)})
                if assistant_calls:
                    messages.append({"role": "assistant", "content": "", "tool_calls": assistant_calls})
                    messages.extend(results)
                else:
                    messages.append({"role": "assistant", "content": "上次调用格式无效，请核对可用工具。"})
        if mode == "offline_hybrid" and not reply:
            model = "offline_hybrid"
            yield _event("status", stage="offline", message="正在查询本地校内目录")
            reply = await asyncio.to_thread(self._offline, dispatcher)
            yield _event("text_delta", delta=_safe_delta(reply, dispatcher))

        corrected, audit = audit_redlines(reply, dispatcher.evidence, self.guardrail)
        if audit.notices or corrected != reply:
            yield _event("guardrail_notice", notices=audit.model_dump()["notices"],
                         **({"corrected_reply": corrected} if corrected != reply else {}))
        sources = [{"eid": item["eid"], "title": item["title"], "url": item["source_url"],
                    "status": item["confidence_status"], "collected_at": item["collected_at"]}
                   for item in dispatcher.evidence if f"[{item['eid']}]" in corrected]
        yield _event("done", reply=corrected, backend_mode=mode, model_used=model, cited_sources=sources,
                     evidence=dispatcher.evidence, artifacts=[a.model_dump() for a in dispatcher.artifacts.values()],
                     tool_steps=steps, redline_audit=audit.model_dump(),
                     suggested_followups=["帮我安排下周的学习任务", "需要哪些先修知识？"])
