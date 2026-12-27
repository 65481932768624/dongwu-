"""Shared router dependencies, rate limiting, and audit log helpers."""
import hmac
import ipaddress
import json
from datetime import datetime, timezone
from pathlib import Path
from threading import Lock
from time import monotonic
from typing import Annotated
from urllib.parse import urlsplit

from fastapi import Depends, HTTPException, Request

from ..data.repository import DataSnapshot
from ..schemas import MajorPlan

PROXY_HEADERS = ("x-forwarded-for", "forwarded", "x-real-ip", "x-forwarded-host")
AUTH_RATE_WINDOW_SECONDS = 60.0
AUTH_RATE_LIMIT = 30
_AUTH_LOCK = Lock()
_AUTH_ATTEMPTS: dict[str, list[float]] = {}


class CorrectionLog:
    def __init__(self, path: Path) -> None:
        self.path = path
        self._lock = Lock()

    def append(self, ticket: str, payload: dict) -> None:
        entry = {"ticket_id": ticket, "recorded_at": datetime.now(timezone.utc).isoformat(), **payload}
        line = json.dumps(entry, ensure_ascii=False) + "\n"
        with self._lock, self.path.open("a", encoding="utf-8") as stream:
            stream.write(line)


def get_data(request: Request) -> DataSnapshot:
    return request.app.state.loader.reload(force=False)


Data = Annotated[DataSnapshot, Depends(get_data)]


def bearer_token(request: Request) -> str:
    scheme, _, token = request.headers.get("Authorization", "").partition(" ")
    return token.strip() if scheme.lower() == "bearer" and 0 < len(token) <= 256 else ""


def check_auth_rate_limit(request: Request, bucket: str) -> None:
    now = monotonic()
    client = request.client.host if request.client else "unknown"
    rate_key = f"{bucket}:{client}"
    with _AUTH_LOCK:
        recent = [ts for ts in _AUTH_ATTEMPTS.get(rate_key, ()) if now - ts < AUTH_RATE_WINDOW_SECONDS]
        if len(recent) >= AUTH_RATE_LIMIT:
            raise HTTPException(status_code=429, detail="请求过于频繁，请稍后再试。")
        recent.append(now)
        _AUTH_ATTEMPTS[rate_key] = recent


def roster_import_allowed(request: Request) -> bool:
    configured_token = request.app.state.settings.student_import_token.get_secret_value()
    if configured_token:
        return hmac.compare_digest(configured_token.encode("utf-8"), bearer_token(request).encode("utf-8"))
    try:
        local_hosts = {"localhost", "127.0.0.1", "::1"}
        if any(header in request.headers for header in PROXY_HEADERS):
            return False
        if (request.client is None or not ipaddress.ip_address(request.client.host).is_loopback
                or request.url.hostname not in local_hosts):
            return False
        origin = request.headers.get("Origin")
        return request.headers.get("Sec-Fetch-Site") != "cross-site" and (
            origin is None or urlsplit(origin).hostname in local_hosts
        )
    except ValueError:
        return False


def require_major(major_id: str, data: DataSnapshot) -> MajorPlan:
    major = data.majors.get(major_id)
    if not major:
        raise HTTPException(status_code=404, detail="未找到对应专业的培养方案。")
    return major


def split_query_list(value: str) -> list[str]:
    return [item.strip() for item in value.replace("，", ",").split(",") if item.strip()]
