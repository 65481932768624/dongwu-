"""Bounded OpenAI-compatible transport. Model destinations are operator settings only."""
import asyncio
import json
import re
from urllib.parse import urlsplit
import httpx

from ..core.guardrail import Guardrail
from .agent_prompts import PLANNER, PLANNER_JSON_SCHEMA, SYNTHESIZER, SYNTHESIS_SCHEMA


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
        self.guardrail = Guardrail()
        self.queue = asyncio.Semaphore(1)

    async def _post(self, url, body, key):
        if not valid_url(url, local_only=self.mode == "local_gguf"):
            raise ValueError("Invalid model destination")
        headers = {"Authorization": "Bearer " + key} if key else {}
        async with httpx.AsyncClient(timeout=4, trust_env=False) as client:
            res = await client.post(url, headers=headers, json=body)
            res.raise_for_status()
            return res.json()

    async def complete(self, stage, payload):
        if self.mode == "offline_hybrid":
            return {}
        payload, _ = self.guardrail.filter_fields(payload)
        prompt, schema = (PLANNER, PLANNER_JSON_SCHEMA) if stage == "plan" else (SYNTHESIZER, SYNTHESIS_SCHEMA)
        key = self.settings.agent_api_key.get_secret_value()

        async def request():
            async with self.queue:
                if self.mode == "cloud_proxy":
                    root = self.url.removesuffix("/v1")
                    return await self._post(root + "/v1/agent/" + stage, payload, key)
                fmt = {"type": "json_object"}
                if self.mode == "local_gguf":
                    fmt = {"type": "json_schema", "json_schema": {"name": stage, "strict": True, "schema": schema}}
                body = {"model": self.guardrail.filter_text(self.settings.agent_model)[0], "response_format": fmt, "temperature": .15,
                        "messages": [{"role": "system", "content": prompt},
                                     {"role": "user", "content": json.dumps(payload, ensure_ascii=False)}],
                        "max_tokens": 500 if stage == "plan" else 1200}
                value = await self._post(self.url + "/chat/completions", body, key)
                return parse_json(value["choices"][0]["message"]["content"])
        try:
            return await asyncio.wait_for(request(), timeout=4.5)
        except (httpx.HTTPError, httpx.InvalidURL, ValueError, KeyError, TypeError, IndexError, TimeoutError):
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
