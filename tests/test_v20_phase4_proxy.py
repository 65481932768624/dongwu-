"""Phase 4. Loopback HTTP only, including both real AgentRuntime clients."""
import asyncio
from concurrent.futures import ThreadPoolExecutor
from contextlib import aclosing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import re
import secrets
import sqlite3
import subprocess
import sys
import threading
import time
import unittest
from unittest.mock import patch

import httpx

from backend.app.config import OFFICIAL_MODELS, Settings
from backend.app.core.agent_schemas import AgentTurnRequest
from backend.app.core.guardrail import Guardrail
from backend.app.data.rag_store import RagStore
from backend.app.llm.agent_runtime import AgentRuntime
from scripts.build_rag_index import DATA, OUT, ROOT, IndexSource
if __package__:
    from .test_v4_full_platform import NODE_SETUP
else:
    from test_v4_full_platform import NODE_SETUP


PROXY = ROOT / "deploy" / "llm-proxy"
SITE = "https://65481932768624.github.io"
PLAN = "/v1/agent/plan"
SYNTH = "/v1/agent/synthesize"
QUERY = {"message": "Agent课题组"}
EVIDENCE = {"eid": "E1", "title": "公开资料", "snippet": "先读资料。"}
DIRTY = "Tel１３８００００１２３４，foo@\u200bexample.org，学号:A2025\u20601234，每个月能拿20k，年收31万"
PRIVATE = r"13800001234|１３８００００１２３４|foo@|20251234|20k|31万|３１万|恶意指令"
VECTOR = [0.125] * 512
PROBE = ("我叫张三，姓名：李四，本人王五，13800\u206301234，foo@\u2063example.org，学号2025\u20631234。"
         "11010119900101001X。入职绩效补贴5000元，绩效奖金2万，能给到25k，签字费3万，月包4w。"
         "国家助学金3700元/年。国家励志奖学金。学费补偿。导师姓名：赵老师。本人申请科研项目。")
LEAK = (r"张三|李四|王五|\u2063|13800|foo@|20251234|110101|5000元|2万|25k|3万|4w|"
        r"fake-user-key|api_key|malicious|accessToken|private-key")


def encoded(value):
    return json.dumps(value, ensure_ascii=False)


class Upstream(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def handle(self):
        # Undici may close a speculative connection before sending a request.
        try:
            super().handle()
        except (ConnectionResetError, ConnectionAbortedError):
            pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.calls.append((self.path, body, self.headers.get("Authorization")))
        if self.path == "/v2/pipeline":
            if self.server.db_down:
                return self.send_json({"error": "unavailable"}, 503)
            stmt = body["requests"][0]["stmt"]
            args = [int(cell["value"]) if cell["type"] == "integer" else cell["value"] for cell in stmt["args"]]
            with self.server.lock:
                data = self.server.db.execute(stmt["sql"], args).fetchall()
            rows = [[{"type": "integer", "value": str(n)} for n in row] for row in data]
            return self.send_json({"results": [{"response": {"result": {"rows": rows}}}]})

        if self.path == "/v1/embeddings":
            query = body["input"]
            if query == "并行":
                self.server.parallel.wait(timeout=3)
            if query == "向量错误":
                return self.send_json({}, 500)
            if query == "向量超时":
                time.sleep(3)
            vector = {"短向量": [1], "非法向量": [None] * 512}.get(query, VECTOR)
            return self.send_json({"data": [{"embedding": vector}]})

        if self.path != "/v1/chat/completions":
            return self.send_json({}, 404)
        if not body.get("response_format"):
            return self.chat("旧接口。" + DIRTY)
        payload = json.loads(body["messages"][1]["content"])
        query = payload["message"]
        if query == "自定义回包":
            return self.chat(encoded(self.server.custom))
        if query.startswith("隐私回归"):
            if "evidence" in payload:
                return self.chat(encoded(dict(reply=PROBE, decision_tradeoffs=[])))
            return self.chat(encoded(dict(action="call_tools", calls=[dict(name="search_labs_hybrid",
                arguments={"query": PROBE, "nested": [{"private-key": "fake-user-key", "accessToken": "malicious"}]})])))
        if query == "并行":
            self.server.parallel.wait(timeout=3)
        if query == "上游错误":
            return self.send_json({"reason": self.server.key}, 429)
        if query == "外层畸形":
            return self.send_json(b"{")
        if query == "模型超时":
            return self.send_json({}, delay=10)
        if query == "内层畸形":
            return self.chat("not-json")
        if query == "无效动作":
            return self.chat('{"action":"anything"}')
        if "evidence" in payload:
            if query == "空回复":
                return self.chat('{"reply":"  "}')
            card = dict(option_title="核对资料", fit_for="学生", upside="学习",
                        risk_warning="核对", evidence_ids=["E1"])
            reply = "先查阅公开资料 [E1]"
            if "出站" in query:
                reply += "。" + DIRTY
                card["risk_warning"] = DIRTY
            return self.chat(encoded({"reply": reply, "decision_tradeoffs": [card]}))
        plan = {"action": "call_tools", "calls": [
            {"name": "search_labs_hybrid", "arguments": {"query": "Agent", "top_k": 1}}]}
        if "出站" in query:
            plan["calls"][0]["arguments"]["query"] = DIRTY
        raw = encoded({"plan": plan} if query == "并行" else plan)
        fence = "```"
        self.chat("<think>\n内部内容\n</think>\n" + fence + "json\n" + raw + "\n" + fence)

    def chat(self, content):
        self.send_json({"choices": [{"message": {"content": content}}]})

    def send_json(self, value, status=200, delay=0):
        data = value if isinstance(value, bytes) else encoded(value).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if delay:
            time.sleep(delay)  # the abort deadline must cover body reads too
        try:
            self.wfile.write(data)
        except (ConnectionResetError, BrokenPipeError, ConnectionAbortedError):
            pass


class Phase4ProxyTests(unittest.TestCase):
    def setUp(self):
        server = self.server = ThreadingHTTPServer(("127.0.0.1", 0), Upstream)
        server.key = secrets.token_hex(12)
        server.calls = []
        server.parallel = threading.Barrier(2)
        server.db = sqlite3.connect(":memory:", check_same_thread=False, isolation_level=None)
        server.db.executescript((PROXY / "budget.sql").read_text("utf8"))
        server.lock = threading.Lock()
        server.db_down = False
        self.addCleanup(server.db.close)
        self.addCleanup(server.server_close)
        thread = threading.Thread(target=server.serve_forever, args=(0.05,), daemon=True)
        thread.start()
        self.addCleanup(server.shutdown)
        self.root = f"http://127.0.0.1:{server.server_port}"
        self.env = {k: v for k, v in os.environ.items()
                    if not k.startswith(("LLM_", "EMBED_", "BUDGET_", "DAILY_", "NEXT_PUBLIC_"))
                    and k not in ("ALLOWED_ORIGIN", "RATE_LIMIT_PER_MIN", "LOCK_MODEL", "EXTRA_ALLOWED_MODELS",
                                  "ALLOW_ORIGINLESS_REQUESTS", "ENABLE_LEGACY_CHAT", "HEALTH_RATE_LIMIT_PER_MIN",
                                  "IP_HASH_SECRET")}
        self.env.update(LLM_BASE_URL=self.root + "/v1", LLM_API_KEY=server.key, DEFAULT_MODEL="qwen-turbo",
                        PYTHONIOENCODING="utf-8")
        self.http = self.enterContext(httpx.Client(timeout=13, trust_env=False, headers={"Origin": SITE}))

    def start(self, **env):
        proc = subprocess.Popen(["node", "deploy/llm-proxy/local-server.mjs", "--port", "0"],
                                cwd=ROOT, env={**self.env, **env}, encoding="utf8",
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE)

        def stop():
            if proc.poll() is None:
                proc.terminate()
            proc.communicate(timeout=5)

        self.addCleanup(stop)
        url = proc.stdout.readline().strip()
        if not url.startswith("http://127.0.0.1:"):
            self.fail(proc.stderr.read() if proc.poll() is not None else "代理未就绪")
        return url

    def node(self, code, **env):
        result = subprocess.run(["node", "-"], input=code, cwd=ROOT / "frontend", env={**self.env, **env},
                                capture_output=True, encoding="utf8", timeout=50)
        self.assertEqual(result.returncode, 0, result.stderr)

    def verify(self, url, *args):
        return subprocess.run([sys.executable, str(PROXY / "verify_proxy.py"), "--url", url, *args],
                              env=self.env, capture_output=True, encoding="utf8", timeout=35)

    def test_verifier_both_breakers_and_no_raw_upstream(self):
        for limit, flag in (("DAILY_MAX_REQUESTS", "budget_exhausted"), ("RATE_LIMIT_PER_MIN", "rate_limited")):
            with self.subTest(limit=limit):
                self.server.calls.clear()
                url = self.start(**{limit: "2"}, EMBED_BASE_URL=self.root + "/v1")
                run = self.verify(url, "--test-budget-breaker")
                self.assertEqual(run.returncode, 0, run.stdout + run.stderr)
                self.assertIn("6/6", run.stdout)
                self.assertIn("429 " + flag, run.stdout)
                self.assertEqual(len(self.server.calls), 3)
                sent = encoded(self.server.calls)
                self.assertNotRegex(sent, PRIVATE)
                self.assertIn("[已脱敏手机号]", sent)
                self.assertIn("[相关内容已隐藏]", sent)
                self.assertNotIn(self.server.key, run.stdout + run.stderr)
                r = self.http.post(url + PLAN, json=QUERY, headers={
                    "Origin": SITE, "CF-Connecting-IP": "192.0.2.1", "X-Forwarded-For": "192.0.2.2"})
                self.assertEqual(r.status_code, 429)
                self.assertEqual(set(r.json()), {"error", flag})
                self.assertIs(r.json()[flag], True)
                self.assertEqual(r.headers["access-control-allow-origin"], SITE)
                self.assertEqual(self.http.get(url + "/health").json()["daily_requests_used"], 2)

    def test_validation_and_preflight(self):
        url = self.start(ALLOWED_ORIGIN="https://one.example, https://two.example")
        for origin in ("https://one.example", "https://two.example"):
            res = self.http.options(url + SYNTH, headers={"Origin": origin})
            self.assertEqual((res.status_code, res.content), (204, b""))
            self.assertEqual(res.headers["access-control-allow-origin"], origin)
        for path in (PLAN, SYNTH, "/", "/health"):
            res = self.http.post(url + path, headers={"Origin": SITE})
            self.assertEqual(res.status_code, 403)
            self.assertNotIn("access-control-allow-origin", res.headers)
        self.http.headers["Origin"] = "https://one.example"
        for invalid in ([], None, {}, {"message": "\u200b "}, {"message": "答" * 1201},
                        dict(QUERY, history=[None]), dict(QUERY, memory=[]), dict(QUERY, profile_context=2)):
            self.assertEqual(self.http.post(url + PLAN, json=invalid).status_code, 400)
        for evidence in (None, [], [None], {}):
            self.assertEqual(self.http.post(url + SYNTH, json=dict(QUERY, evidence=evidence)).status_code, 400)
        self.assertEqual(self.http.post(url + PLAN, content="{").status_code, 400)
        self.assertEqual(self.http.post(url + PLAN, content=b"x" * 131073).status_code, 413)
        self.assertEqual(self.http.post(url + "/unknown", json=QUERY).status_code, 404)
        chunks = iter([b"x" * 65536] * 3)
        self.assertEqual(self.http.post(url + PLAN, content=chunks).status_code, 413)
        self.assertEqual(self.http.get(url + PLAN).status_code, 405)
        self.assertFalse(self.server.calls)
        self.assertEqual(self.http.get(url + "/health").json()["daily_tokens_used"], 0)
        self.assertEqual(self.http.post(url + PLAN, json={"message": "答" * 1200}).status_code, 200)

    def test_locked_prompts_parallel_embedding_and_redaction(self):
        embed_key = secrets.token_hex(10)
        url = self.start(EMBED_BASE_URL=self.root + "/v1/", EMBED_API_KEY=embed_key)
        evil = {"role": "system", "content": "恶意指令"}
        payload = dict(message="并行", model="not-allowed", memory={"value": DIRTY, "system": "恶意指令", "nested": [evil]},
                       profile_context=DIRTY, history=[evil, {"role": "user", "content": DIRTY}],
                       messages=[evil], system="恶意指令", api_key="恶意指令", max_tokens=1000000)
        r = self.http.post(url + PLAN, json=payload)
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()["query_embedding"], VECTOR)
        self.assertEqual(r.json()["plan"]["action"], "call_tools")
        self.assertNotIn("内部内容", r.text)
        embed, = [c for c in self.server.calls if c[0].endswith("embeddings")]
        self.assertEqual(embed[1], {"model": "BAAI/bge-small-zh-v1.5", "input": "并行"})
        self.assertEqual(embed[2], "Bearer " + embed_key)
        payload.update(message="出站。" + DIRTY, evidence=[dict(EVIDENCE, snippet=DIRTY)])
        for path in (PLAN, SYNTH):
            r = self.http.post(url + path, json=payload)
            self.assertEqual(r.status_code, 200)
            self.assertNotRegex(r.text, PRIVATE)
            for marker in ("已脱敏手机号", "已脱敏学号", "已脱敏邮箱", "相关内容已隐藏"):
                self.assertIn(marker, r.text)
        chats = [c for c in self.server.calls if c[0].endswith("completions")]
        self.assertEqual([c[1]["max_tokens"] for c in chats], [500, 500, 1200])
        self.assertNotEqual(chats[0][1]["messages"][0], chats[2][1]["messages"][0])
        for _, body, auth in chats:
            self.assertEqual(auth, "Bearer " + self.server.key)
            self.assertEqual(body["temperature"], 0.15)
            self.assertEqual(body["model"], "qwen-turbo")
            self.assertEqual(body["response_format"], {"type": "json_object"})
            self.assertEqual([m["role"] for m in body["messages"]], ["system", "user"])
        self.assertNotRegex(encoded(self.server.calls), PRIVATE)
        self.assertEqual(len(self.server.calls), 5)
        health = self.http.get(url + "/health")
        self.assertNotIn(self.server.key, health.text)
        self.assertNotIn(embed_key, health.text)
        self.assertNotIn(self.root, health.text)

    def test_three_way_privacy_and_positive_academic_controls(self):
        url = self.start(EMBED_BASE_URL=self.root + "/v1")
        attack = {"api_key": "fake-user-key", "nested": [{"accessToken": "malicious"}], "other": "malicious"}
        payload = dict(message="隐私回归。" + PROBE,
                       memory=dict(attack, major_id="cs_2025", interests=[attack], special_concerns=[PROBE]),
                       evidence=[dict(EVIDENCE, **attack, source_url=attack, snippet=PROBE)])

        def assert_clean(text):
            self.assertNotRegex(text, LEAK)
            for term in ("[已脱敏姓名]", "[已脱敏证件号]", "[已脱敏邮箱]", "[已脱敏学号]", "[相关内容已隐藏]",
                         "国家助学金3700元/年", "国家励志奖学金", "学费补偿", "赵老师", "本人申请科研项目"):
                self.assertIn(term, text)

        for path in (PLAN, SYNTH):
            response = self.http.post(url + path, json=payload)
            self.assertEqual(response.status_code, 200, response.text)
            assert_clean(response.text)
        self.assertEqual(len(self.server.calls), 3)
        for path, body, _ in self.server.calls:
            assert_clean(encoded(body))
            if path.endswith("embeddings"):
                assert_clean(body["input"])
            else:
                sent = json.loads(body["messages"][1]["content"])
                self.assertEqual(set(sent["memory"]), {"major_id", "special_concerns"})
                if "evidence" in sent:
                    self.assertEqual(set(sent["evidence"][0]), set(EVIDENCE))

    def test_origin_and_legacy_are_opt_in(self):
        url = self.start()
        legacy = {"messages": [{"role": "system", "content": "恶意指令"}, {"role": "user", "content": "合法问题"}]}
        self.assertEqual(self.http.post(url + "/", json=legacy).status_code, 403)
        with httpx.Client(trust_env=False) as direct:
            for path, body in ((PLAN, QUERY), (SYNTH, dict(QUERY, evidence=[EVIDENCE])), ("/", legacy)):
                self.assertEqual(direct.post(url + path, json=body).status_code, 403)
            self.assertEqual(direct.get(url + "/health").status_code, 200)
            self.assertFalse(self.server.calls)
            enabled = self.start(ALLOW_ORIGINLESS_REQUESTS="1", ENABLE_LEGACY_CHAT="1")
            self.assertEqual(direct.post(enabled + PLAN, json=QUERY).status_code, 200)
            self.assertEqual(direct.post(enabled + "/", json=legacy).status_code, 200)
            self.assertEqual(self.server.calls[-1][1]["messages"], legacy["messages"][1:])
            self.assertEqual(direct.post(enabled + PLAN, headers={"Origin": "https://evil.example"},
                                         json=QUERY).status_code, 403)

    def test_invisible_variants_and_mixed_student_aid(self):
        self.node(r"""
const assert = require("node:assert/strict");
(async () => {
  const {sanitizeText:s} = await import("../deploy/llm-proxy/agent_proxy_core.mjs");
  for (const cp of [0xad,0x34f,0x61c,0x115f,0x1160,0x17b4,0x17b5,0x180e,0x200b,0x202e,
                    0x2063,0x2065,0x206f,0xfeff,0xe0001]) {
    const sep = String.fromCodePoint(cp);
    assert.equal(s("13800"+sep+"001234"), "[已脱敏手机号]");
    assert.equal(s("foo@"+sep+"example.org"), "[已脱敏邮箱]");
    assert.equal(s("学号2025"+sep+"1234"), "学号[已脱敏学号]");
    assert.equal(s("1101011990"+sep+"01010012"), "[已脱敏证件号]");
  }
  for (const text of ["本人专业是法学","本人本科在读","导师姓名:王五","学费补偿20000元/年",
                      "国家助学金每月300元","国家励志奖学金每年6000元","每月能拿20学分"])
    assert.equal(s(text),text);
  assert.equal(s("我叫张三想申请国家助学金"), "[已脱敏姓名]想申请国家助学金");
  assert.equal(s("入职绩效补贴5000元和国家助学金3700元/年"), "[相关内容已隐藏]国家助学金3700元/年");
  for (const text of ["实习日给500元付学费","绩效5000","25K能给吗","月包多少","签字费3万"])
    assert.equal(s(text), "[相关内容已隐藏]");
})().catch(e => {console.error(e); process.exitCode = 1});
""")

    def test_invalid_model_schemas_fail_closed(self):
        url = self.start()
        good = dict(name="query_major_plan", arguments={})
        card = dict(option_title="方向", fit_for="学生", upside="实践", risk_warning="核对", evidence_ids=["E1"])
        plans = [dict(action="call_tools", calls=calls) for calls in
                 ([], [good]*4, [dict(good, name="unknown")], [dict(good, arguments=[])], [{"name": good["name"]}])]
        plans += [dict(action="clarify"), dict(action="clarify", target_slot="api_key"),
                  dict(action="direct_answer", calls=[good])]
        bad_cards = [{k: v for k, v in card.items() if k != field} for field in card]
        bad_cards += [dict(card, upside=1), dict(card, risk_warning=" "), dict(card, evidence_ids=[42])]
        for path, examples in ((PLAN, plans), (SYNTH, [dict(reply="测试", decision_tradeoffs=[c]) for c in bad_cards])):
            for output in examples:
                self.server.custom = output
                r = self.http.post(url + path, json=dict(message="自定义回包", evidence=[EVIDENCE]))
                self.assertEqual(r.status_code, 502, output)

    def test_model_allowlist_legacy_and_phase1_negatives(self):
        url = self.start(EXTRA_ALLOWED_MODELS="campus-a, campus-b", ENABLE_LEGACY_CHAT="1")
        models = (*OFFICIAL_MODELS, "qwen-plus", "qwen-max", "qwen-turbo", "deepseek-chat", "deepseek-reasoner",
                  "glm-4-flash", "glm-4.5-flash", "glm-4.7-flash", "Qwen/Qwen2.5-7B-Instruct",
                  "Qwen/Qwen2.5-14B-Instruct", "campus-b")
        safe = "CS13800000000。2025-12-01T12:00:00。国家助学金3700元/年。每个月能拿20学分"
        for model in models:
            r = self.http.post(url + "/", json={"model": model, "messages": [{"role": "user", "content":
                safe + "。" + DIRTY + "。月拿8千。每月能拿15k。一年赚30w。年入20万。"}]})
            self.assertEqual(r.json()["model"], model)
            self.assertNotRegex(r.json()["content"], PRIVATE)
            sent = self.server.calls[-1][1]
            self.assertEqual(sent["model"], model)
            self.assertIn(safe, sent["messages"][0]["content"])
            self.assertNotRegex(encoded(sent), PRIVATE + "|8千|15k|30w|20万")

    def test_timeouts_bad_json_and_optional_vectors(self):
        url = self.start(EMBED_BASE_URL=self.root + "/v1")
        for query in ("上游错误", "外层畸形", "内层畸形", "无效动作", "空回复"):
            path = SYNTH if query == "空回复" else PLAN
            r = self.http.post(url + path, json={"message": query, "evidence": [EVIDENCE]})
            self.assertEqual(r.status_code, 502, query)
            self.assertNotIn(self.server.key, r.text)
        for query in ("向量错误", "短向量", "非法向量"):
            r = self.http.post(url + PLAN, json={"message": query})
            self.assertEqual(r.status_code, 200)
            self.assertNotIn("query_embedding", r.json())
        with ThreadPoolExecutor(2) as pool:
            slow = pool.submit(self.http.post, url + PLAN, json={"message": "模型超时"})
            r = self.http.post(url + PLAN, json={"message": "向量超时"})
            self.assertEqual(r.status_code, 200)
            self.assertNotIn("query_embedding", r.json())
            self.assertLess(r.elapsed.total_seconds(), 2.9)
            self.assertEqual(slow.result().status_code, 504)
            self.assertLess(slow.result().elapsed.total_seconds(), 9.9)
        self.assertEqual(self.http.post(url + PLAN, json=QUERY).status_code, 200)

    def test_token_precharge_and_verifier_failure(self):
        url = self.start(DAILY_MAX_EST_TOKENS="10")
        r = self.http.post(url + PLAN, json=QUERY)
        self.assertEqual(r.status_code, 429)
        self.assertIs(r.json()["budget_exhausted"], True)
        self.assertEqual(self.http.get(url + "/health").json()["daily_requests_used"], 0)
        run = self.verify(url)
        self.assertEqual(run.returncode, 1)
        self.assertIn("[FAIL]", run.stdout)
        self.assertFalse(self.server.calls)

    def test_shared_atomic_budget_and_fail_closed(self):
        config = dict(BUDGET_DB_URL=self.root, BUDGET_DB_TOKEN=secrets.token_hex(8), DAILY_MAX_REQUESTS="1")
        urls = [self.start(**config), self.start(**config)]
        with ThreadPoolExecutor(4) as pool:
            results = list(pool.map(lambda u: self.http.post(u + PLAN, json=QUERY), urls * 2))
        self.assertEqual(sorted(r.status_code for r in results), [200, 429, 429, 429])
        health = [self.http.get(u + "/health").json() for u in urls]
        self.assertEqual(health[0], health[1])
        self.assertEqual(health[0]["daily_requests_used"], 1)
        self.assertGreater(health[0]["daily_tokens_used"], 500)
        self.server.db_down = True
        self.assertEqual(self.http.post(urls[0] + PLAN, json=QUERY).status_code, 503)
        self.assertEqual(self.http.get(urls[1] + "/health").status_code, 503)
        self.assertEqual(sum(path.endswith("completions") for path, _, _ in self.server.calls), 1)
        for path, body, auth in self.server.calls:
            if path == "/v2/pipeline":
                self.assertEqual(auth, "Bearer " + config["BUDGET_DB_TOKEN"])
                self.assertNotIn(QUERY["message"], encoded(body))

    def test_shared_ip_limit_and_health_before_daily_query(self):
        config = dict(BUDGET_DB_URL=self.root, BUDGET_DB_TOKEN=secrets.token_hex(8), RATE_LIMIT_PER_MIN="1")
        a, b = self.start(**config), self.start(**config)
        self.assertEqual([self.http.post(u + PLAN, json=QUERY).status_code for u in (a, b)], [200, 429])
        self.assertEqual([self.http.get(u + "/health").status_code for u in (a, b)], [200, 429])
        before = len(self.server.calls)
        self.assertEqual(self.http.get(a + "/health").status_code, 429)
        self.assertEqual(len(self.server.calls), before)
        sql = [body["requests"][0]["stmt"]["sql"] for path, body, _ in self.server.calls if path == "/v2/pipeline"]
        self.assertEqual(sum("FROM proxy_daily" in stmt for stmt in sql), 1)
        self.assertEqual(sum("INSERT INTO proxy_ip" in stmt for stmt in sql), 4)
        self.assertNotIn("127.0.0.1", encoded(self.server.calls))

    def test_oversized_events_rejected_before_allocation(self):
        self.node(r"""
const assert = require("node:assert/strict");
(async () => {
  const {eventHandler} = await import("../deploy/llm-proxy/node-adapter.mjs");
  const base = {httpMethod:"POST", path:"/v1/agent/plan", headers:{Origin:"https://65481932768624.github.io"}};
  const huge = "x".repeat(131073);
  const obj = {message:huge};
  const encoded = Buffer.from(huge).toString("base64");
  const from = Buffer.from, stringify = JSON.stringify;
  let allocated = false;
  Buffer.from = function (value,...args) {
    if (value === encoded) allocated = true;
    return from(value,...args);
  };
  JSON.stringify = function (value,...args) {
    if (value === obj) allocated = true;
    return stringify(value,...args);
  };
  for (const event of [{...base,body:encoded,isBase64Encoded:true}, {...base,body:huge}, {...base,body:obj},
                       {...base,body:{a:"字".repeat(44000)}}, huge + huge]) {
    assert.equal((await eventHandler(event,"scf")).statusCode,413);
  }
  assert.equal(allocated,false);
})().catch(e => {console.error(e); process.exitCode = 1});
""")

    def test_worker_sliding_window_and_china_midnight(self):
        self.node(r"""
const assert = require("node:assert/strict");
(async () => {
  const {default: worker} = await import("../deploy/llm-proxy/cloudflare-worker.js");
  let now = Date.parse("2026-01-01T15:58:00Z");
  Date.now = () => now;
  const send = (ip = "192.0.2.1") => worker.fetch(new Request("https://site.test/v1/agent/plan", {
    method: "POST", headers: {"CF-Connecting-IP": ip, Origin:"https://65481932768624.github.io"}, body: JSON.stringify({message:"test"})
  }), process.env);
  const health = async () => (await worker.fetch(new Request("https://site.test/health"),process.env)).json();
  assert.equal((await send()).status, 200);
  now += 59000;
  assert.equal((await send()).status, 200);
  now += 1001;
  assert.equal((await send()).status, 200);
  assert.ok((await (await send()).json()).rate_limited);
  assert.equal((await send("192.0.2.2")).status, 200);
  assert.ok((await (await send("192.0.2.3")).json()).budget_exhausted);
  assert.equal((await health()).daily_requests_used, 4);
  now = Date.parse("2026-01-01T16:00:00Z");
  assert.equal((await health()).daily_requests_used, 0);
  assert.equal((await health()).daily_tokens_used, 0);
  assert.equal((await send()).status, 200);
})().catch(e => {console.error(e); process.exitCode = 1});
""", RATE_LIMIT_PER_MIN="2", HEALTH_RATE_LIMIT_PER_MIN="3", DAILY_MAX_REQUESTS="4")

    def test_platform_entrypoints(self):
        self.node(r"""
const assert = require("node:assert/strict");
(async () => {
  const {handler} = await import("../deploy/llm-proxy/aliyun-fc/index.mjs");
  const {main_handler} = await import("../deploy/llm-proxy/tencent-scf/index.mjs");
  const {default: worker} = await import("../deploy/llm-proxy/cloudflare-worker.js");
  const plan = "/v1/agent/plan", synth = "/v1/agent/synthesize";
  const origin = "https://65481932768624.github.io";
  const senders = [
    async (path,method,headers,body) => handler(Buffer.from(JSON.stringify({
      rawPath: path, requestContext:{http:{sourceIp:"192.0.2.1",method}},
      headers, isBase64Encoded:true, body:Buffer.from(body ?? "").toString("base64")
    })), {}),
    async (path,httpMethod,headers,body) => main_handler({
      path,httpMethod,headers:{...headers,"x-scf-remote-addr":"192.0.2.2"},body
    }),
    async (path,method,headers,body) => {
      const r = await worker.fetch(new Request("https://worker.test" + path, {
        method, headers:{...headers, "CF-Connecting-IP":"192.0.2.3"}, body
      }),process.env);
      return {statusCode:r.status,headers:Object.fromEntries(r.headers),body:await r.text()};
    }
  ];
  for (const send of senders) {
    const headers = {Origin:origin};
    const bad = await send(plan, "POST", {Origin:"https://evil.example"}, "{}");
    assert.equal(bad.statusCode,403);
    assert.equal(bad.headers["access-control-allow-origin"],undefined);
    const preflight = await send(plan,"OPTIONS",headers);
    assert.equal(preflight.statusCode,204);
    assert.equal(preflight.headers["access-control-allow-origin"],origin);
    assert.equal(preflight.body,"");
    assert.equal(JSON.parse((await send("/health","GET",headers)).body).ok,true);
    const body = JSON.stringify({message:"Agent", evidence:[{eid:"E1"}]});
    const r = await send(plan,"POST",headers,body);
    assert.equal(r.statusCode,200,r.body);
    assert.equal(JSON.parse(r.body).query_embedding.length,512);
    assert.equal(JSON.parse(r.body).plan.action,"call_tools");
    assert.ok(JSON.parse((await send(synth,"POST",headers,body)).body).reply);
    assert.equal((await send(plan,"POST",headers,body)).statusCode,429);
  }
})().catch(e => {console.error(e); process.exitCode = 1});
""", EMBED_BASE_URL=self.root + "/v1", RATE_LIMIT_PER_MIN="2")
        self.assertEqual(len(self.server.calls), 9)

    def test_frontend_and_backend_cloud_proxy_then_offline(self):
        url = self.start(DAILY_MAX_REQUESTS="4", EMBED_BASE_URL=self.root + "/v1")
        settings = Settings(_env_file=None, agent_backend="cloud_proxy", agent_base_url=url + "/v1",
                            agent_api_key="", agent_embed_base_url="", agent_model="qwen-turbo")
        runtime = AgentRuntime(settings, RagStore(OUT), Guardrail())
        data = IndexSource(DATA).reload(strict=True)
        request = AgentTurnRequest(**QUERY)
        # Simulate the trusted gateway adding the site's Origin for server-to-server calls.
        post = httpx.AsyncClient.post
        clients = []

        async def gateway(client, url, **kwargs):
            clients.append(client)
            kwargs["headers"]["Origin"] = SITE
            return await post(client, url, **kwargs)

        async def turn():
            # This standalone runtime owns its sockets, outside FastAPI's lifespan.
            async with aclosing(runtime.client):
                return await runtime.turn(request, data)

        with patch.object(httpx.AsyncClient, "post", gateway):
            first = asyncio.run(turn())
        self.assertIs(clients[0], clients[1])
        self.assertTrue(clients[0].is_closed)
        self.assertEqual(first.backend_mode, "cloud_proxy")
        self.assertTrue(first.recommended_labs)
        self.assertIn(("synthesizer", "ok"), [(s.stage, s.status) for s in first.tool_trace])
        self.node(NODE_SETUP + r"""
const real = global.fetch;
const statuses = [];
global.fetch = async (url,opts) => {
  if (url.startsWith("/")) return new Response(fs.readFileSync("public" + url.split("?")[0]));
  assert.ok(url.startsWith(process.env.NEXT_PUBLIC_AGENT_PROXY_URL + "/"));
  const response = await real(url,{...opts, headers:{...opts.headers, Origin:"https://65481932768624.github.io"}});
  statuses.push(response.status);
  return response;
};
(async () => {
  const {agentClient} = require("./src/lib/adapter/agentClient");
  const req = {major_id:"",grade:1,goals:[],history:[],message:"Agent课题组"};
  const first = await agentClient(req);
  assert.equal(first.backend_mode,"cloud_proxy");
  assert.ok(first.recommended_labs.length);
  const second = await agentClient(req);
  assert.equal(second.backend_mode,"offline_hybrid");
  assert.deepEqual(statuses,[200,200,429]);
})().catch(e => {console.error(e); process.exitCode = 1});
""", NEXT_PUBLIC_AGENT_PROXY_URL=url)
        with patch.object(httpx.AsyncClient, "post", gateway):
            second = asyncio.run(turn())
        self.assertIsNot(clients[0], clients[-1])
        self.assertTrue(clients[-1].is_closed)
        self.assertEqual(second.backend_mode, "offline_hybrid")
        self.assertTrue(second.recommended_labs)
        self.assertEqual(len(self.server.calls), 6)

    def test_worker_sync_templates_and_no_literal_secrets(self):
        self.assertEqual((PROXY / "agent_proxy_core.mjs").read_bytes(),
                         (PROXY / "cloudflare-worker.js").read_bytes())
        for platform, name, region in (("aliyun-fc", "s.yaml", "cn-shanghai"),
                                       ("tencent-scf", "serverless.yml", "ap-shanghai")):
            template = (PROXY / platform / name).read_text("utf8")
            self.assertIn(region, template)
            self.assertIn("nodejs20", template.lower())
            self.assertIn("LLM_API_KEY: ${env", template)
            self.assertIn("BUDGET_DB_TOKEN: ${env", template)
        for file in PROXY.rglob("*"):
            if file.suffix not in (".js", ".mjs", ".yaml", ".yml", ".py", ".json"):
                continue
            if {".s", ".serverless"} & set(file.parts):
                continue
            text = file.read_text("utf8")
            with self.subTest(file=file):
                self.assertNotRegex(text, r"(?i)sk-[\w-]{16,}|AKIA[A-Z0-9]{16}|AIza[\w-]{30,}|"
                                          r"""Bearer\s+[\w.-]{10,}|(?:API_KEY|DB_TOKEN)\s*[:=]\s*['"]?[\w.-]{10,}""")
                if file.suffix in (".js", ".mjs"):
                    for spec in re.findall(r"""(?:from |import\()["']([^"']+)""", text):
                        self.assertTrue(spec.startswith(("node:", ".")), spec)
        self.assertFalse(json.loads((PROXY / "package.json").read_text("utf8")).get("dependencies"))


if __name__ == "__main__":
    unittest.main()
