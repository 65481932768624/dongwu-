"""OpenAI-compatible SSE transport. Only operator settings select a destination."""
from __future__ import annotations

import asyncio
import json
import re
from urllib.parse import urlsplit

import httpx

from ..config import OFFICIAL_MODELS
from ..engines.agent_tools.v22_tool_schemas import V22_TOOL_NAMES
from .agent_prompts_v22 import system_prompt
from .model_client import valid_url


class StreamProtocolError(Exception):
    """Upstream ended without a usable native chat event."""


def _merge_calls(calls, fragments):
    if not isinstance(fragments, list):
        raise StreamProtocolError("Invalid calls")
    for part in fragments:
        if not isinstance(part, dict):
            raise StreamProtocolError("Invalid calls")
        index = part.get("index", 0)
        if type(index) is not int or not 0 <= index < 8 or part.get("type") not in (None, "function"):
            raise StreamProtocolError("Invalid call index or type")
        call = calls.setdefault(index, {"id": "", "type": "function", "function": {"name": "", "arguments": ""}})
        fragment = part.get("id")
        if fragment is not None:
            if not isinstance(fragment, str):
                raise StreamProtocolError("Invalid call ID")
            if fragment and not (fragment == call["id"] and (call["function"]["name"] or call["function"]["arguments"])):
                call["id"] += fragment
        if len(call["id"]) > 128:
            raise StreamProtocolError("Oversized call ID")
        fn = part.get("function")
        if fn is None:
            continue
        for key, limit in (("name", 128), ("arguments", 24000)):
            if fn.get(key) is None:
                continue
            call["function"][key] += fn[key]
            if len(call["function"][key]) > limit:
                raise StreamProtocolError("Oversized call")


def _confirmed_calls(calls):
    ids = set()
    for call in calls:
        fn = call["function"]
        if (not re.fullmatch(r"[A-Za-z0-9_.:-]{1,128}", call["id"]) or call["id"] in ids
                or fn["name"] not in V22_TOOL_NAMES):
            raise StreamProtocolError("Invalid tool name or ID")
        ids.add(call["id"])
        try:
            args = json.loads(fn["arguments"])
            if not isinstance(args, dict):
                raise ValueError
            json.dumps(args, allow_nan=False)
        except (ValueError, RecursionError):
            raise StreamProtocolError("Invalid tool arguments") from None


async def _sse_data(response):
    fields = []
    length = 0
    async for line in response.aiter_lines():
        length += len(line) + 1
        if length > 4_000_000:
            raise StreamProtocolError("Oversized stream")
        if not line and fields:
            value = "\n".join(fields).strip()
            fields.clear()
            if value:
                yield value
        elif line.startswith("data:") or line == "data":
            fields.append(line[5:].removeprefix(" "))
    # An event without a terminating empty line was never dispatched.


async def _decode(response, model):
    content, reasoning, calls = [], [], {}
    finish, done = None, False
    async for value in _sse_data(response):
        if value == "[DONE]":
            done = True
            break
        try:
            packet = json.loads(value)
            if packet.get("error"):
                raise StreamProtocolError("Upstream error")
            if packet.get("choices") == []:
                continue
            if finish is not None:
                raise StreamProtocolError("Data after finish")
            if re.fullmatch(r"[\w./:-]{1,120}", packet.get("model") or "", re.ASCII):
                model = packet["model"]
            choice = packet["choices"][0]
            finish = choice.get("finish_reason")
            if finish == "content_filter":
                raise StreamProtocolError("Filtered completion")
            delta = choice.get("delta") or {}
            if delta.get("tool_calls") is not None:
                _merge_calls(calls, delta["tool_calls"])
            for key, target in (("reasoning_content", reasoning), ("content", content)):
                chunk = delta.get(key)
                if chunk is not None and not isinstance(chunk, str):
                    raise StreamProtocolError("Invalid delta")
                if chunk:
                    target.append(chunk)
                    if key == "content":
                        yield {"type": "text_delta", "delta": chunk}
            if finish == "length":
                raise StreamProtocolError("Truncated completion")
            if finish not in (None, "stop", "tool_calls"):
                raise StreamProtocolError("Interrupted completion")
        except (ValueError, TypeError, AttributeError, KeyError, IndexError, RecursionError):
            raise StreamProtocolError("Malformed event") from None
    if not done and finish is None:
        raise StreamProtocolError("Unconfirmed EOF")
    text = "".join(content)
    if (not calls and not text.strip()) or (finish and (finish == "tool_calls") != bool(calls)):
        raise StreamProtocolError("Empty or inconsistent completion")
    ordered = [calls[i] for i in sorted(calls)]
    _confirmed_calls(ordered)
    message = {"type": "message_done", "content": text, "tool_calls": ordered,
               "finish_reason": finish, "model": model}
    if ordered and reasoning:
        message["reasoning_content"] = "".join(reasoning)
    yield message


def _fit_proxy_body(body):
    turns = body["messages"]
    last_user = max((i for i, m in enumerate(turns) if m["role"] == "user"), default=0)
    while True:
        over_count = len(turns) > 24
        over_bytes = len(json.dumps(body, ensure_ascii=False).encode()) > 128 * 1024
        if not over_count and not over_bytes:
            return
        if last_user:
            end = 1
            while end < last_user and turns[end]["role"] == "tool":
                end += 1
            del turns[:end]
            last_user -= end
            continue
        if over_bytes and not over_count:
            if body["student_context"].pop("long_term_memory", None):
                continue
            if body["artifacts"]:
                body["artifacts"].pop(0)
                continue
        next_batch = next((i for i, m in enumerate(turns) if i > 1 and m["role"] == "assistant"), None)
        if not next_batch:
            raise StreamProtocolError("Proxy request too large")
        del turns[1:next_batch]


class DeepSeekStreamClient:
    def __init__(self, settings, guardrail, *, transport=None):
        self.guardrail = guardrail
        self.mode = settings.agent_backend
        self.model = settings.agent_model
        self.base = settings.agent_base_url.rstrip("/")
        self._key = settings.agent_api_key
        if self.mode == "local_gguf" and not self.base:
            self.base = "http://127.0.0.1:11434/v1"
        if (self.mode not in ("cloud_api", "direct_api", "cloud_proxy", "local_gguf")
                or not valid_url(self.base, local_only=self.mode == "local_gguf")
                or (self.mode in ("cloud_api", "direct_api") and not self._key.get_secret_value()
                    and urlsplit(self.base).hostname not in ("127.0.0.1", "localhost", "::1"))):
            self.mode = "offline_hybrid"
        self.timeout = settings.agent_turn_timeout_s or 45.0
        self._transport = transport
        self._http = None

    async def aclose(self):
        if self._http is not None:
            await self._http.aclose()
            self._http = None

    async def stream_chat(self, messages, tools, *, student_context, artifacts, model_name=None):
        proxy = self.mode == "cloud_proxy"
        if self.mode == "offline_hybrid":
            raise ConnectionError("Offline")
        key = self._key.get_secret_value().strip()
        headers = {"Accept": "text/event-stream"}
        if key:
            headers["X-Soopath-Proxy-Key" if proxy else "Authorization"] = key if proxy else "Bearer " + key
        allowed = (*OFFICIAL_MODELS, self.model, "deepseek-chat", "deepseek-reasoner", "deepseek-flash")
        model = model_name if model_name in allowed else self.model
        turns, private, seen_user = [], {}, False
        review = student_context.get("review_only") is True
        if review:
            student_context = {"review_only": True}
        for msg in messages:
            if msg["role"] not in ("user", "assistant", "tool"):
                continue
            turn = {k: msg[k] for k in ("role", "content", "tool_calls", "tool_call_id") if k in msg}
            if msg["role"] == "user":
                seen_user = True
                private.clear()
            elif (seen_user and not proxy and not review and msg["role"] == "assistant"
                  and isinstance(msg.get("reasoning_content"), str) and msg["reasoning_content"]):
                private[len(turns)] = msg["reasoning_content"]
            turns.append(turn)
        has_tool_chain = bool(tools) or any(m.get("tool_calls") or m["role"] == "tool" for m in turns)
        if proxy and not review and has_tool_chain and model == "deepseek-reasoner":
            model = self.model if self.model != "deepseek-reasoner" else "deepseek-chat"
        body = {"stream": True, "model": model, "messages": turns}
        if review:
            if not proxy:
                body["max_tokens"] = 384
        elif tools:
            body["tools"] = tools
        if proxy:
            url = self.base.removesuffix("/v1") + "/v1/agent/chat"
            body.update(student_context=dict(student_context), artifacts=list(artifacts))
        else:
            url = self.base + "/chat/completions"
            turns.insert(0, {"role": "system", "content": system_prompt(student_context, artifacts)})
        body, _ = self.guardrail.filter_fields(body)
        if proxy:
            _fit_proxy_body(body)
        else:
            # The trusted same-turn field must be returned verbatim, never normalized.
            for index, reasoning in private.items():
                body["messages"][index + 1]["reasoning_content"] = reasoning
        if self._http is None:
            self._http = httpx.AsyncClient(trust_env=False, transport=self._transport)
        timeout = httpx.Timeout(self.timeout, connect=min(6.0, self.timeout))
        async with asyncio.timeout(self.timeout):
            async with self._http.stream("POST", url, headers=headers, json=body, timeout=timeout) as response:
                response.raise_for_status()
                async for event in _decode(response, body["model"]):
                    yield event
