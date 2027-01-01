"""OpenAI-compatible SSE transport. Only operator settings select a destination."""
from __future__ import annotations

import asyncio
import json
import re
from urllib.parse import urlsplit

import httpx

from ..config import OFFICIAL_MODELS
from .agent_prompts_v22 import system_prompt
from .model_client import valid_url


class StreamProtocolError(Exception):
    """Upstream ended without a usable native chat event."""


def _merge_calls(calls, fragments):
    for part in fragments:
        index = part.get("index", 0)
        if type(index) is not int or not 0 <= index < 8:
            raise StreamProtocolError("Invalid call index")
        call = calls.setdefault(index, {"id": "", "type": "function", "function": {"name": "", "arguments": ""}})
        if part.get("id"):
            call["id"] = part["id"]
        fn = part.get("function") or {}
        for key in ("name", "arguments"):
            call["function"][key] += fn.get(key) or ""
            if len(call["function"][key]) > 24000:
                raise StreamProtocolError("Oversized call")


async def _decode(response, model):
    content, calls, finish = [], {}, None
    length = 0
    async for line in response.aiter_lines():
        length += len(line)
        if length > 4_000_000:
            raise StreamProtocolError("Oversized stream")
        if not line.startswith("data:"):
            continue
        value = line[5:].strip()
        if value == "[DONE]":
            break
        if not value:
            continue
        try:
            packet = json.loads(value)
            if packet.get("error"):
                raise StreamProtocolError("Upstream error")
            if not packet.get("choices"):
                continue
            if re.fullmatch(r"[\w./:-]{1,120}", packet.get("model") or "", re.ASCII):
                model = packet["model"]
            choice = packet["choices"][0]
            delta = choice.get("delta") or {}
            finish = choice.get("finish_reason") or finish
            _merge_calls(calls, delta.get("tool_calls") or [])
            chunk = delta.get("content")
            if isinstance(chunk, str) and chunk:
                content.append(chunk)
                yield {"type": "text_delta", "delta": chunk}
        except (ValueError, TypeError, AttributeError, KeyError, RecursionError) as exc:
            raise StreamProtocolError("Malformed event") from exc
    if not finish and not content and not calls:
        raise StreamProtocolError("Empty response")
    yield {"type": "message_done", "content": "".join(content),
           "tool_calls": [calls[i] for i in sorted(calls)], "finish_reason": finish, "model": model}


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
        turns = [m for m in messages if m["role"] in ("user", "assistant", "tool")]
        body = {"stream": True, "model": model, "messages": turns}
        if student_context.get("review_only") is True:
            if not proxy:
                body["max_tokens"] = 384
        elif tools:
            body["tools"] = tools
        if proxy:
            url = self.base.removesuffix("/v1") + "/v1/agent/chat"
            body.update(student_context=student_context, artifacts=artifacts)
            # Drop old history first. If a batch exceeds the proxy envelope,
            # evict whole past tool exchanges, never orphaning a tool message.
            last_user = max((i for i, m in enumerate(turns) if m["role"] == "user"), default=0)
            while len(turns) > 24 or len(json.dumps(body, ensure_ascii=False).encode()) > 128 * 1024:
                if last_user:
                    turns.pop(0)
                    last_user -= 1
                    continue
                next_batch = next((i for i, m in enumerate(turns) if i > 1 and m["role"] == "assistant"), None)
                if not next_batch:
                    break
                del turns[1:next_batch]
        else:
            url = self.base + "/chat/completions"
            turns.insert(0, {"role": "system", "content": system_prompt(student_context, artifacts)})
        body, _ = self.guardrail.filter_fields(body)
        if self._http is None:
            self._http = httpx.AsyncClient(trust_env=False, transport=self._transport)
        timeout = httpx.Timeout(self.timeout, connect=min(6.0, self.timeout))
        async with asyncio.timeout(self.timeout):
            async with self._http.stream("POST", url, headers=headers, json=body, timeout=timeout) as response:
                response.raise_for_status()
                async for event in _decode(response, body["model"]):
                    yield event
