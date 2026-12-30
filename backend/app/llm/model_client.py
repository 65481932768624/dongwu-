"""Bounded OpenAI-compatible transport. Model destinations are operator settings only."""
import asyncio
from contextvars import ContextVar
import json
import logging
from time import monotonic
import re
from urllib.parse import urlsplit
from weakref import WeakKeyDictionary
import httpx

from ..core.guardrail import Guardrail
from .agent_prompts import INTERVIEW_SYNTHESIZER, PLANNER, PLANNER_JSON_SCHEMA, SYNTHESIZER, SYNTHESIS_SCHEMA


def parse_json(raw):
    if isinstance(raw, dict):
        return raw
    if not isinstance(raw, str) or len(raw) > 24000:
        return {}
    raw = re.sub(r"<think>.*?</think>", "", raw, flags=re.S).strip()
    try:
        value = json.JSONDecoder().raw_decode(raw[raw.index("{"):])[0]
    except (ValueError, RecursionError):
        try:
            from json_repair import repair_json
            value = repair_json(raw, return_objects=True)
        except (ImportError, ValueError, TypeError, RecursionError, IndexError):
            return {}
    return value if isinstance(value, dict) else {}


def valid_url(url, *, local_only=False):
    try:
        if not isinstance(url, str) or re.search(r"[\s\\?#\x00-\x1f\x7f]", url):
            return False
        u = urlsplit(url)
        # Both parsers must agree on the authority, including IPv6 and port syntax.
        if not u.hostname or u.port == 0 or u.netloc.endswith(":") or "@" in u.netloc:
            return False
        local = u.hostname in ("localhost", "127.0.0.1", "::1")
        if not re.fullmatch(r"(?:\[::1\]|[a-z0-9.-]+)(?::[0-9]{1,5})?", u.netloc, re.I):
            return False
        return (httpx.URL(url).host == u.hostname and (local or not local_only)
                and (u.scheme == "https" or local and u.scheme == "http"))
    except (httpx.InvalidURL, ValueError, TypeError):
        return False


def origin(url):
    parsed = urlsplit(url)
    return parsed.scheme, parsed.hostname, parsed.port or (443 if parsed.scheme == "https" else 80)


class ModelClient:
    def __init__(self, settings):
        self.settings = settings
        self.mode = settings.agent_backend
        self.url = settings.agent_base_url.rstrip("/")
        if self.mode == "local_gguf" and not self.url:
            self.url = "http://127.0.0.1:11434/v1"
        if (self.mode not in ("local_gguf", "cloud_api", "cloud_proxy", "direct_api")
                or not valid_url(self.url, local_only=self.mode == "local_gguf")):
            self.mode = "offline_hybrid"
        self.synth_url = settings.agent_synth_base_url.rstrip("/") or self.url
        self.synth_model = settings.agent_synth_model or settings.agent_model
        self.planner_lora_id = settings.agent_planner_lora_id
        self.lora_split_enabled = (self.mode == "local_gguf" and self.planner_lora_id >= 0
                                   and not settings.agent_synth_base_url)
        self._scale = None
        self._reset_required = False
        cpu = settings.agent_timeout_profile.lower() == "cpu"
        self.plan_timeout_s = settings.agent_plan_timeout_s or (35.0 if cpu else 10.0)
        self.synth_timeout_s = settings.agent_synth_timeout_s or (75.0 if cpu else 20.0)
        self.turn_timeout_s = settings.agent_turn_timeout_s or (120.0 if cpu else 35.0)
        if self.mode == "cloud_proxy":
            self.plan_timeout_s = min(6.0, self.plan_timeout_s)
            self.synth_timeout_s = min(8.0, self.synth_timeout_s)
            self.turn_timeout_s = min(12.0, self.turn_timeout_s)
        elif self.mode in ("cloud_api", "direct_api"):
            self.plan_timeout_s = min(10.0, self.plan_timeout_s)
            self.synth_timeout_s = min(12.0, self.synth_timeout_s)
            self.turn_timeout_s = min(20.0, self.turn_timeout_s)
        # Concurrent turns must never pick up another request's failure or stage limit.
        self._reason = ContextVar("agent_error", default="")
        self._timeout = ContextVar("stage_timeout", default=1.5)
        self._clients = WeakKeyDictionary()
        self.guardrail = Guardrail()
        self.queue = asyncio.Semaphore(1)

    @property
    def last_error_reason(self):
        return self._reason.get()

    @last_error_reason.setter
    def last_error_reason(self, reason):
        self._reason.set(reason)

    def _http_client(self, *, ipv4=False):
        # Keep sockets on their owning loop, including the optional IPv4 pool.
        pools = self._clients.setdefault(asyncio.get_running_loop(), {})
        client = pools.get(ipv4)
        if client is None or client.is_closed:
            transport = httpx.AsyncHTTPTransport(local_address="0.0.0.0", trust_env=False) if ipv4 else None
            client = pools[ipv4] = httpx.AsyncClient(transport=transport, trust_env=False)
        return client

    async def aclose(self):
        pools = self._clients.pop(asyncio.get_running_loop(), {})
        for client in pools.values():
            await client.aclose()

    async def _post(self, url, body, key, *, proxy=False):
        if not valid_url(url, local_only=self.mode == "local_gguf"):
            raise ValueError("Invalid model destination")
        headers = {"Authorization": "Bearer " + key} if key else {}
        if proxy and self.mode == "cloud_proxy" and key:
            headers["X-Soopath-Proxy-Key"] = key
        local = self.mode == "local_gguf"
        budget = self._timeout.get()
        deadline = monotonic() + budget
        timeout = httpx.Timeout(budget, connect=2.0 if local else min(6.0, budget))
        try:
            res = await self._http_client().post(url, headers=headers, json=body, timeout=timeout)
        except (httpx.ConnectError, httpx.ConnectTimeout):
            # Only retry connection setup. Replaying a read timeout could bill twice.
            remaining = deadline - monotonic()
            if local or remaining <= 0:
                raise
            timeout = httpx.Timeout(remaining, connect=min(6.0, remaining))
            res = await self._http_client(ipv4=True).post(url, headers=headers, json=body, timeout=timeout)
        res.raise_for_status()
        return res.json() if res.content else None

    async def _set_adapter(self, scale, key):
        if not self.lora_split_enabled:
            if scale == 0 and self._reset_required:
                raise httpx.HTTPError("Planner adapter could not be reset")
            return
        if self._scale == scale:
            return
        # A timeout (including cancellation) can occur after the server applied the change.
        was_dirty = self._reset_required
        self._reset_required = was_dirty or scale != 0
        self._scale = None
        try:
            await self._post(self.url.removesuffix("/v1") + "/lora-adapters",
                             [{"id": self.planner_lora_id, "scale": scale}], key)
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code not in (404, 405, 501):
                raise
            self.lora_split_enabled = False
            self._reset_required = was_dirty
            logging.getLogger(__name__).warning("Adapter switching unsupported")
            if scale == 0 and was_dirty:
                raise
            return
        self._scale = scale
        self._reset_required = scale != 0

    async def complete(self, stage, payload, *, deadline=None):
        self.last_error_reason = ""
        if self.mode == "offline_hybrid":
            return {}
        plan = stage == "plan"
        url = self.url if plan else self.synth_url
        if not valid_url(url, local_only=self.mode == "local_gguf"):
            self.last_error_reason = "connect_error"
            return {}
        model = self.settings.agent_model if plan else self.synth_model
        key = self.settings.agent_api_key.get_secret_value()
        if not plan:
            key = self.settings.agent_synth_api_key.get_secret_value() or (
                key if origin(url) == origin(self.url) else "")
        payload, _ = self.guardrail.filter_fields(payload)
        prompt = PLANNER if plan else INTERVIEW_SYNTHESIZER if stage == "interview_synthesize" else SYNTHESIZER
        schema = PLANNER_JSON_SCHEMA if plan else SYNTHESIS_SCHEMA
        if stage == "interview_synthesize":
            schema = {"type": "object", "properties": {"reply": {"type": "string"}}, "required": ["reply"]}
        timeout = self.plan_timeout_s if plan else self.synth_timeout_s
        deadline = deadline if deadline is not None else monotonic() + self.turn_timeout_s
        try:
            async with asyncio.timeout(deadline - monotonic()):
                await self.queue.acquire()
        except TimeoutError:
            self.last_error_reason = "queue_timeout"
            return {}

        timeout = min(timeout, deadline - monotonic())
        token = self._timeout.set(timeout)
        try:
            if timeout <= 0:
                raise TimeoutError
            async with asyncio.timeout(timeout):
                if self.mode == "cloud_proxy":
                    # The proxy exposes a single synthesis route.
                    path = "plan" if plan else "synthesize"
                    value = await self._post(url.removesuffix("/v1") + "/v1/agent/" + path, payload, key, proxy=True)
                else:
                    await self._set_adapter(1.0 if plan else 0.0, self.settings.agent_api_key.get_secret_value())
                    fmt = {"type": "json_object"}
                    if self.mode == "local_gguf":
                        fmt = {"type": "json_schema", "json_schema": {"name": stage, "strict": True, "schema": schema}}
                    body = {"model": self.guardrail.filter_text(model)[0], "response_format": fmt, "temperature": .15,
                            "messages": [{"role": "system", "content": prompt},
                                         {"role": "user", "content": json.dumps(payload, ensure_ascii=False, separators=(",", ":"))}],
                            "max_tokens": 500 if plan else 1200}
                    value = await self._post(url + "/chat/completions", body, key)
                    if value:
                        value = value["choices"][0]["message"]["content"]
                result = parse_json(value)
                if not result:
                    self.last_error_reason = "invalid_json" if value else "empty"
                return result
        except (TimeoutError, httpx.TimeoutException):
            self.last_error_reason = "timeout"
        except (httpx.ConnectError, httpx.InvalidURL):
            self.last_error_reason = "connect_error"
        except httpx.HTTPError:
            self.last_error_reason = "http_error"
        except (ValueError, KeyError, TypeError, IndexError):
            self.last_error_reason = "invalid_json"
        finally:
            self._timeout.reset(token)
            self.queue.release()
        return {}

    async def embedding(self, text):
        s = self.settings
        if self.mode == "offline_hybrid" or not valid_url(s.agent_embed_base_url, local_only=self.mode == "local_gguf"):
            return None
        try:
            body, _ = self.guardrail.filter_fields({"model": s.agent_embed_model, "input": text})
            response = await asyncio.wait_for(self._post(s.agent_embed_base_url.rstrip("/") + "/embeddings",
                body, s.agent_embed_api_key.get_secret_value()), timeout=1.5)
            return response["data"][0]["embedding"]
        except (httpx.HTTPError, httpx.InvalidURL, ValueError, KeyError, TypeError, IndexError, TimeoutError):
            return None
