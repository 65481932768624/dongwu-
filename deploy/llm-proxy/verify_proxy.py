"""Verify a SooPath proxy without sending credentials or printing upstream content."""
import argparse
import json
import math
import re
import sys
import unicodedata
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

ORIGIN = "https://65481932768624.github.io"
PLAN = "/v1/agent/plan"
SYNTH = "/v1/agent/synthesize"
PROBE = {"message": "想查科研课题组。Tel１３８００００１２３４，年收３１万。我叫张三，13800\u206301234，"
                    "foo@\u2063example.org，学号2025\u20631234，入职绩效补贴5000元。国家助学金如何申请？",
         "history": [], "profile_context": "", "memory": {"api_key": "fake-user-key"}}
TOOLS = ("query_major_plan", "check_gpa_and_calendar", "lookup_policy_clauses", "search_labs_hybrid",
         "search_outlets_hybrid", "search_companies_hybrid", "search_competitions_hybrid", "search_grad_programs")
SLOTS = ("goals", "weekly_hours", "academic_pace")
CARD_LIMITS = {"option_title": 80, "fit_for": 180, "upside": 220, "risk_warning": 220}
CREDENTIAL = re.compile(r"api[ _-]?key|secret|authorization|bearer|password|credential|access_token|"
                        r"sk-[a-z0-9_-]{6,}|://|@", re.I)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def check(condition, reason):
    if not condition:
        raise ValueError(reason)


def check_plan(plan):
    check(isinstance(plan, dict) and plan.get("action") in
          ("call_tools", "direct_answer", "refuse", "clarify"), "无效 plan.action")
    calls = plan.get("calls", [])
    check(isinstance(calls, list) and len(calls) <= 3 and bool(calls) == (plan["action"] == "call_tools")
          and all(isinstance(c, dict) and c.get("name") in TOOLS and isinstance(c.get("arguments"), dict)
                  for c in calls), "无效 plan.calls")
    if plan["action"] == "clarify" or "target_slot" in plan:
        check(plan.get("target_slot") in SLOTS, "无效 plan.target_slot")


def valid_card(card):
    return (isinstance(card, dict) and all(isinstance(card.get(k), str) and card[k].strip()
            and len(card[k]) <= size for k, size in CARD_LIMITS.items())
            and isinstance(card.get("evidence_ids"), list) and len(card["evidence_ids"]) <= 6
            and all(isinstance(i, str) and re.fullmatch(r"E[1-9][0-9]*", i) for i in card["evidence_ids"]))


class Verifier:
    def __init__(self, url, origin):
        self.root = url.rstrip("/")
        self.origin = origin
        local = urlsplit(url).hostname in ("127.0.0.1", "localhost", "::1")
        self.http = build_opener(NoRedirect(), *([ProxyHandler({})] if local else []))

    def request(self, path, payload=None, *, method="POST", origin=None):
        headers = {"Origin": origin or self.origin}
        data = None
        if payload is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(payload, ensure_ascii=False).encode()
        if method == "OPTIONS":
            headers.update({"Access-Control-Request-Method": "POST",
                            "Access-Control-Request-Headers": "Content-Type"})
        req = Request(self.root + path, data, headers, method=method)
        try:
            response = self.http.open(req, timeout=13)
        except HTTPError as error:
            response = error
        with response:
            raw = response.read(262145)
            check(len(raw) <= 262144, "响应超过 256 KiB")
            if response.status == 204:
                check(not raw, "204 不应含正文")
                body = {}
            else:
                try:
                    body = json.loads(raw)
                except (ValueError, UnicodeError):
                    raise ValueError(f"HTTP {response.status}，未收到合法 JSON") from None
                check(isinstance(body, dict), "响应应为 JSON 对象")
            return response.status, response.headers, body

    def health(self):
        status, _, body = self.request("/health", method="GET")
        check(status == 200, f"HTTP {status}")
        counts = {f"daily_{unit}_{kind}" for unit in ("requests", "tokens") for kind in ("used", "limit")}
        check(set(body) == counts | {"ok", "service", "default_model", "embedding_enabled"}
              and not CREDENTIAL.search(json.dumps(body)), "健康响应含未知字段、URL 或疑似凭据")
        check(body["ok"] is True and body["service"] == "soopath-agent-proxy"
              and type(body["embedding_enabled"]) is bool
              and isinstance(body["default_model"], str) and body["default_model"].strip()
              and all(type(body[k]) is int and body[k] >= 0 for k in counts), "健康状态或计数错误")
        return f"HTTP 200，今日已用 {body['daily_requests_used']}/{body['daily_requests_limit']} 次"

    def forbidden(self):
        status, headers, body = self.request(PLAN, PROBE, origin="https://evil.example")
        check(status == 403 and "Access-Control-Allow-Origin" not in headers and body.get("error"),
              f"HTTP {status}，预期 403 JSON 且无允许来源头")
        return "HTTP 403"

    def cors(self):
        status, headers, _ = self.request(PLAN, method="OPTIONS")
        def allowed(field):
            return {item.strip().lower() for item in headers.get("Access-Control-Allow-" + field, "").split(",")}
        check(status == 204 and headers.get("Access-Control-Allow-Origin") == self.origin
              and "post" in allowed("Methods") and "content-type" in allowed("Headers"),
              f"HTTP {status}，预检状态或 CORS 头不符")
        return "HTTP 204"

    def agent(self, path, payload):
        status, headers, body = self.request(path, payload)
        check(status == 200 and headers.get("Access-Control-Allow-Origin") == self.origin,
              f"HTTP {status} 或缺少正确的 CORS 头")
        text = unicodedata.normalize("NFKC", json.dumps(body, ensure_ascii=False))
        check(not re.search(r"1380000?1234|31万|张三|foo@|20251234|5000元|fake-user-key|api[_-]?key", text, re.I)
              and not any(unicodedata.category(c) == "Cf" for c in text), "响应泄露测试数据")
        return headers, body

    def plan(self):
        headers, body = self.agent(PLAN, PROBE)
        check_plan(body.get("plan"))
        check(headers.get("X-SooPath-Redacted") == "phone,salary", "未确认转发前的手机号和薪资脱敏")
        if "query_embedding" in body:
            vector = body["query_embedding"]
            check(isinstance(vector, list) and len(vector) == 512 and
                  all(type(v) in (int, float) and math.isfinite(v) for v in vector), "向量形状或数值错误")
        return "HTTP 200，脱敏标记正常，" + ("512 维向量" if "query_embedding" in body else "无可选向量")

    def synthesize(self):
        _, body = self.agent(SYNTH, {**PROBE, "message": "本周怎么准备进组？",
                                    "evidence": [{"eid": "E1", "title": "入门建议",
                                                  "snippet": "本周先阅读课题组公开的研究方向。"}]})
        cards = body.get("decision_tradeoffs")
        check(isinstance(body.get("reply"), str) and body["reply"].strip() and len(body["reply"]) <= 1800
              and isinstance(cards, list) and len(cards) <= 4 and all(map(valid_card, cards)),
              "reply 或 decision_tradeoffs 无效")
        return "HTTP 200"

    def breaker(self):
        # Two valid calls already ran. For a higher IP threshold use invalid
        # requests to fill the local sliding window without spending model quota.
        for attempt in range(25):
            payload = PROBE if attempt in (0, 1, 24) else {}
            status, _, body = self.request(PLAN, payload)
            if status == 429:
                flags = [k for k in ("budget_exhausted", "rate_limited") if body.get(k) is True]
                check(len(flags) == 1 and body.get("error"), "429 错误标识不明确")
                return "HTTP 429 " + flags[0]
            check(status == (200 if payload else 400), f"熔断前出现意外 HTTP {status}")
        raise ValueError("探测次数已达上限，请用独立测试实例将日请求数或每分钟限额设为 2")


def main():
    parser = argparse.ArgumentParser(description="核验代理。常规检查会向模型发送两次合成测试请求。")
    parser.add_argument("--url", required=True, help="代理根 URL")
    parser.add_argument("--origin", default=ORIGIN)
    parser.add_argument("--test-budget-breaker", action="store_true", help="仅测试实例使用，最多额外 3 次模型请求")
    args = parser.parse_args()
    url = urlsplit(args.url)
    if not url.hostname or url.username is not None or url.query or url.fragment or not (
        url.scheme == "https" or (url.scheme == "http" and url.hostname in ("localhost", "127.0.0.1", "::1"))
    ):
        parser.error("请提供不含凭据、查询参数和片段的 HTTPS 根地址，本地可用 HTTP")
    verifier = Verifier(args.url, args.origin)
    tests = [("健康与凭据", verifier.health), ("非法来源", verifier.forbidden),
             ("合法预检", verifier.cors), ("规划与脱敏", verifier.plan),
             ("证据综合", verifier.synthesize)]
    if args.test_budget_breaker:
        tests.append(("预算或限流", verifier.breaker))
    passed = 0
    for i, (label, test) in enumerate(tests, 1):
        try:
            detail = test()
        except ValueError as exc:
            print(f"[FAIL] {i} {label}  {exc}")
        except (URLError, OSError, OverflowError, RecursionError) as exc:
            print(f"[FAIL] {i} {label}  {type(exc).__name__}")
        else:
            print(f"[PASS] {i} {label}  {detail}")
            passed += 1
    if not args.test_budget_breaker:
        print("[SKIP] 6 预算或限流  使用 --test-budget-breaker 开启")
    print(f"通过 {passed}/{len(tests)}")
    return int(passed != len(tests))


if __name__ == "__main__":
    sys.exit(main())
