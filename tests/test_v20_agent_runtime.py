"""Offline contract, routing, grounding and browser regression gates."""
import asyncio
from dataclasses import replace
import gzip
import struct

import httpx
from pydantic import ValidationError
import json
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from time import perf_counter
import unittest
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.core.agent_schemas import AgentTurnRequest
from backend.app.engines.agent_tools.fallback_router import count_for, route_message, turn_relation
from backend.app.data.rag_store import RagStore
from backend.app.engines.agent_tools.grounding_critic import GroundingCritic, CatalogEntityIndex
from backend.app.engines.agent_tools.registry import TOOLS, ToolRegistry
from backend.app.engines.rag.hybrid_index import HybridIndex, model_directory
from backend.app.llm.model_client import ModelClient, parse_json, valid_url
from backend.app.main import create_app
from backend.app.routers.deps import get_data
from scripts.build_rag_index import validate_public_index, DATA, IndexSource, OUT, ROOT
if __package__:
    from .test_v4_full_platform import NODE_SETUP
    from .test_v7_platform import HOOKS
else:
    from test_v4_full_platform import NODE_SETUP
    from test_v7_platform import HOOKS


class AgentTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = IndexSource(DATA).reload(strict=True)
        app = create_app(Settings(_env_file=None, agent_backend="offline_hybrid", rag_index_dir=OUT))
        app.dependency_overrides[get_data] = lambda: cls.data
        cls.runtime = app.state.agent_runtime
        cls.registry, cls.critic = cls.runtime.tools_for(cls.data)
        cls.client = cls.enterClassContext(TestClient(app))

    def turn(self, message, **values):
        res = self.client.post("/api/v1/advisor/agent-turn", json={"message": message, **values})
        self.assertEqual(res.status_code, 200, res.text[:300])
        return res.json()

    def test_scoped_turns_references_and_custom_slots(self):
        first = self.turn("大二计科，每周12小时，查两个深度学习课题组")
        memory = first["updated_memory"]
        self.assertEqual(memory["weekly_hours_num"],12)
        self.assertEqual(len(first["recommended_labs"]),2)
        prior = [{"role":"user","content":"深度学习课题组"},{"role":"assistant","content":"资料"*2500}]
        q = "每周12小时，请安排两个任务"
        req = AgentTurnRequest(message=q,target_slot="weekly_hours",history=prior,session_memory=memory)
        self.assertEqual(route_message(req), q)
        self.assertEqual(turn_relation(req),"refinement")
        tasks = self.turn(q,target_slot="weekly_hours",history=prior,session_memory=memory)
        self.assertIn("12小时",tasks["reply"])
        # The primary lab task carries more weight than the second task.
        minutes = [411, 309]
        for value in minutes:
            self.assertIn(f"{value}分钟", tasks["reply"])
        with patch.object(self.runtime.client,"mode","local_gguf"), patch.object(
                self.runtime.client,"complete",new=AsyncMock(side_effect=[
                    {}, {"reply":"每周12小时\n1. 阅读9小时 [E1]\n2. 实验8小时 [E2]"}])):
            fixed = self.turn(q, history=prior, session_memory=memory)
            for value in minutes:
                self.assertIn(f"{value}分钟", fixed["reply"])
        with patch.object(self.runtime.client,"mode","local_gguf"), patch.object(
                self.runtime.client,"complete",new=AsyncMock(side_effect=[{},{"reply":"先看技能 [E1]"}])) as model:
            second = self.turn("第二个课题组需要什么技能？",history=prior,session_memory=memory)
            payload = model.await_args.args[1]
            self.assertEqual(payload["turn_relation"],"reference")
            self.assertLessEqual(len(payload["history"][-1]["content"]),260)
            lab = first["recommended_labs"][1]
            self.assertEqual(payload["referenced_entities"][0]["entity_id"], lab["lab_id"])
            self.assertEqual(second["recommended_labs"][0]["lab_id"],lab["lab_id"])
        for msg in ("换个话题，只查上海金融实习企业","先不看科研改问上海金融实习企业","上海金融实习企业有哪些"):
            with patch.object(self.runtime.client,"mode","local_gguf"), patch.object(
                    self.runtime.client,"complete",new=AsyncMock(side_effect=[
                        {"action":"call_tools","calls":[{"name":"search_labs_hybrid","arguments":{"query":"深度学习"}}]},
                        {"reply":"这家在上海 [E1]"}])) as model:
                switched = self.turn(msg,target_slot="weekly_hours",history=prior,session_memory=memory)
                for call in model.await_args_list:
                    body = call.args[1]
                    self.assertEqual(body["history"],[])
                    self.assertEqual(body["turn_relation"],"new_topic")
                    self.assertNotIn("深度学习",str(body["memory"]))
                self.assertEqual(switched["backend_mode"],"local_gguf")
                self.assertFalse(switched["recommended_labs"])
                self.assertEqual({c["city"] for c in switched["matched_companies"]},{"上海"})
                self.assertEqual(switched["updated_memory"]["weekly_hours_num"],12)
        refined = self.turn("每周 3 小时",session_memory=switched["updated_memory"],history=[dict(role="user",content=msg)])
        self.assertEqual({c["city"] for c in refined["matched_companies"]},{"上海"})

    def test_ordinals_same_category_corrections_and_custom_pace(self):
        topic = "查两个深度学习课题组"
        first = self.turn(topic)
        prior = dict(history=[dict(role="user", content=topic)], session_memory=first["updated_memory"])
        ref = "刚才第二个课题组呢？"
        second = self.turn(ref, **prior)
        self.assertEqual(second["recommended_labs"][0]["lab_id"], first["recommended_labs"][1]["lab_id"])
        corrections = ["不看深度学习了，改成金融课题组", "不看深度学习了，换成金融课题组", "不想深度学习了，改成金融课题组",
                       "换成金融课题组", "改成金融课题组"]
        for text in corrections:
            with patch.object(self.runtime.client, "complete", return_value={}) as model:
                result = self.turn(text, **prior)
                body = model.await_args.args[1]
                self.assertEqual(body["turn_relation"], "correction")
                self.assertEqual(body["history"], [])
                self.assertEqual(result["updated_memory"]["active_interests"], ["金融"])
                self.assertNotIn("深度学习", result["updated_memory"]["active_topic"])
                self.assertNotIn("深度学习", result["updated_memory"]["interests"])
        pace = "隔周参加一次项目"
        custom = self.turn(pace, target_slot="academic_pace", **prior)
        self.assertEqual(custom["updated_memory"]["academic_pace"], pace)
        self.browser(r"""
const {agentTurn} = require("./src/lib/static/staticAgentRuntime");
const first = await agentTurn({...req,message:fixture.topic});
const prior = {...req,history:[{role:"user",content:fixture.topic}],session_memory:first.updated_memory};
const second = await agentTurn({...prior,message:fixture.ref});
assert.equal(second.recommended_labs[0].lab_id,first.recommended_labs[1].lab_id);
for (const message of fixture.corrections) {
  const bodies = [];
  const answer = await agentTurn({...prior,message},{mode:"local_gguf",model:"mock",
    async request(stage,body) {bodies.push(body);return {};}});
  assert.ok(bodies.length);
  for (const body of bodies) {
    assert.equal(body.turn_relation,"correction");
    assert.deepEqual(body.history,[]);
    assert.deepEqual(body.memory.active_interests,["金融"]);
    assert.doesNotMatch(body.memory.active_topic,/深度学习/);
  }
  assert.ok(!answer.updated_memory.interests.includes("深度学习"));
}
const custom = await agentTurn({...prior,message:fixture.pace,target_slot:"academic_pace"});
assert.equal(custom.updated_memory.academic_pace,fixture.pace);
""", dict(topic=topic, ref=ref, corrections=corrections, pace=pace))

    def test_false_filter_and_first_turn_tool_reconciliation(self):
        cases = [
            ("查不考408的自命题考研专业", "search_grad_programs", {"query":"计算机", "uses_408":True},
             "search_grad_programs", "matched_graduate_programs", "uses_national_408", False),
            ("上海实习企业有哪些", "search_labs_hybrid", {"query":"深度学习"},
             "search_companies_hybrid", "matched_companies", "city", "上海"),
        ]
        fixtures = []
        for msg, tool, args, expected, field, key, value in cases:
            plan = dict(action="call_tools", calls=[dict(name=tool, arguments=args)])
            with patch.object(self.runtime.client, "complete", return_value=plan):
                result = self.turn(msg)
                self.assertEqual([s["tool_name"] for s in result["tool_trace"] if s["tool_name"]], [expected])
                self.assertTrue(result[field])
                self.assertEqual({r[key] for r in result[field]}, {value})
            fixtures.append([msg, plan, expected, field, key, value])
        self.browser(r"""
const {agentTurn} = require("./src/lib/static/staticAgentRuntime");
for (const [message,plan,expected,field,key,value] of fixture) {
  const answer = await agentTurn({...req,message},{mode:"local_gguf",model:"mock",
    request:async stage => stage==="plan" ? plan : {}});
  assert.deepEqual(answer.tool_trace.filter(t=>t.tool_name).map(t=>t.tool_name),[expected]);
  assert.ok(answer[field].length && answer[field].every(r=>r[key]===value));
}
""", fixtures)

    def test_task_counts_and_exact_weekly_budget_in_both_runtimes(self):
        subject = "任务|行动|小目标|件事儿?|事情|步"
        cases = {"这周先干哪两件事最划算？": 2, "三件事儿": 3, "两件事情": 2, "分三步": 3,
                 "大二的任务": None, "12小时准备行动": None, "2个小时的任务": None}
        for text, expected in cases.items():
            self.assertEqual(count_for(text, subject), expected, text)
        message = "如果我每周能抽12小时准备去上海实习，这周先干哪两件事最划算？"
        result = self.turn(message)
        self.assertEqual(result["updated_memory"]["weekly_hours_num"], 12)
        lines = result["reply"].splitlines()[1:]
        self.assertEqual(len(lines), 2)
        for i, line in enumerate(lines, 1):
            self.assertTrue(line.startswith(f"{i}. "))
            self.assertIn("（6小时）", line)
        self.browser(r"""
const {countFor} = require("./src/lib/static/turnContext");
const {agentTurn} = require("./src/lib/static/staticAgentRuntime");
for (const [text,count] of Object.entries(fixture.cases))
  assert.equal(countFor(text, new RegExp(fixture.subject)) ?? null, count, text);
const result = await agentTurn({...req, message:fixture.message});
assert.equal(result.updated_memory.weekly_hours_num,12);
assert.deepEqual(result.reply.split("\n").slice(1).map(s=>s.match(/（(\d+)小时）/)[1]),["6","6"]);
""", dict(cases=cases, subject=subject, message=message))

    def test_goal_corrections_and_acknowledgement(self):
        for text,old,new,tool in [
            ("不想科研了，只想找工作","research_lab","direct_employment","search_labs_hybrid"),
            ("不保研了改考研","postgrad_recommend","postgrad_exam","lookup_policy_clauses"),
        ]:
            result = self.turn(text,session_memory={"goals":[old],"active_goals":[old]})
            m = result["updated_memory"]
            self.assertEqual(m["goals"],[new])
            self.assertEqual(m["active_goals"],[new])
            self.assertTrue(m["excluded_preferences"])
            self.assertNotIn(tool,[s["tool_name"] for s in result["tool_trace"]])
        result = self.turn("我很迷茫，纠结保研还是就业")
        self.assertEqual(result["action_taken"],"clarify")
        self.assertIn("保研",result["reply"])
        self.assertNotEqual(result["reply"], result["follow_up_cards"][0]["reason"])

    def test_balanced_evidence_and_planner_timeout_synthesis(self):
        draft = dict(reply="建议先做一次复现 [E1]。", decision_tradeoffs=[
            dict(option_title="第一项",fit_for="准备校内选拔",upside="看看往届赛题",risk_warning="小心",evidence_ids=["E1"])])
        async def complete(stage, payload, **kwargs):
            if stage == "plan":
                self.runtime.client.last_error_reason = "timeout"
                return {}
            return draft
        with patch.object(self.runtime.client,"mode","local_gguf"), patch.object(
                self.runtime.client,"complete",side_effect=complete) as model:
            result = self.turn("查两个深度学习课题组和两项竞赛",major_id="cs_2025")
        self.assertEqual(model.await_count,2)
        evidence = model.await_args.args[1]["evidence"]
        self.assertEqual([e["entity_type"] for e in evidence],["lab","competition"]*2)
        self.assertEqual([e["eid"] for e in evidence],["E1","E2","E3","E4"])
        self.assertEqual([e["title"] for e in evidence],[e["title"] for e in result["cited_sources"]])
        self.assertIn("timeout",result["tool_trace"][1]["summary"])
        self.assertIn("[E2]",result["reply"])
        self.assertIn("先做一次复现",result["reply"])
        self.assertNotIn("往届赛题",str(result["decision_tradeoffs"]))
        self.assertEqual(result["grounding_audit"]["checked_evidence_count"],4)

        lab = self.registry.execute("search_labs_hybrid", {"query":"深度学习", "top_k":2})
        _, accepted = self.critic.check("推荐两个深度学习课题组 [E1] [E2]", lab.whitelist_delta)
        self.assertEqual(accepted.status, "passed")
        _, rejected = self.critic.check("推荐齐虚构课题组 [E1]", lab.whitelist_delta)
        self.assertEqual(rejected.status, "fallback_evidence")
        companies = self.registry.execute("search_companies_hybrid", {"query":"金融", "city":"上海"})
        _, rejected = self.critic.check("[E1] 虚构资本股份有限公司", companies.whitelist_delta)
        self.assertEqual(rejected.status, "fallback_evidence")
        _, accepted = self.critic.check("[E1] " + companies.evidence[0].title, companies.whitelist_delta)
        self.assertEqual(accepted.status, "passed")

    def test_synth_credentials_are_scoped_to_normalized_origin(self):
        async def check(base, synth, override, expected):
            client = ModelClient(Settings(_env_file=None, agent_backend="cloud_api", agent_base_url=base,
                agent_api_key="planner-fixture", agent_synth_base_url=synth, agent_synth_api_key=override))
            response = httpx.Response(200, request=httpx.Request("POST", synth),
                json={"choices": [{"message": {"content": '{"reply":"ok"}'}}]})
            with patch.object(httpx.AsyncClient, "post", return_value=response) as post:
                for stage in ("plan", "synthesize", "interview_synthesize"):
                    self.assertTrue(await client.complete(stage, {}))
                    key = "planner-fixture" if stage == "plan" else expected
                    self.assertEqual(post.await_args.kwargs["headers"], {"Authorization":"Bearer "+key} if key else {})
            await client.aclose()

        for base, synth, override, expected in (
            ("https://a.test/v1", "https://b.test/v1", "", ""),
            ("https://a.test/v1", "https://a.test:8443/v1", "", ""),
            ("http://localhost:443/v1", "https://localhost/v1", "", ""),
            ("https://a.test/v1", "https://A.TEST:443/native", "", "planner-fixture"),
            ("http://localhost/v1", "http://localhost:80/v1", "", "planner-fixture"),
            ("https://a.test/v1", "https://b.test/v1", "synth-fixture", "synth-fixture"),
        ):
            with self.subTest(base=base, synth=synth):
                asyncio.run(check(base, synth, override, expected))

    def test_adapter_reset_failures_never_generate_with_planner_scale(self):
        def status(code):
            return httpx.HTTPStatusError("adapter", request=httpx.Request("POST","http://localhost"),
                                         response=httpx.Response(code))
        response = {"choices":[{"message":{"content":'{"reply":"ok"}'}}]}
        settings = Settings(_env_file=None, agent_backend="local_gguf", agent_planner_lora_id=0,
                            agent_synth_base_url="")

        async def probe():
            for error in (httpx.ReadTimeout("late"), httpx.ConnectError("down"), status(500), status(503)):
                client = ModelClient(settings)
                with patch.object(client, "_post", side_effect=[[],response,error,[],response]) as post:
                    self.assertTrue(await client.complete("plan", {}))
                    self.assertEqual(await client.complete("synthesize", {}), {})
                    self.assertTrue(client.lora_split_enabled)
                    self.assertEqual(post.await_count, 3)
                    self.assertTrue(await client.complete("interview_synthesize", {}))
                    scales = [c.args[1][0]["scale"] for c in post.await_args_list if c.args[0].endswith("/lora-adapters")]
                    self.assertEqual(scales, [1.,0.,0.])
            for code in (404,405,501):
                client = ModelClient(settings)
                with patch.object(client, "_post", side_effect=[status(code),response,response]) as post:
                    self.assertTrue(await client.complete("plan", {}))
                    self.assertTrue(await client.complete("synthesize", {}))
                    self.assertFalse(client.lora_split_enabled)
                    self.assertEqual(post.await_count, 3)
            client = ModelClient(settings)
            with patch.object(client, "_post", side_effect=[[],response,status(405)]) as post:
                self.assertTrue(await client.complete("plan", {}))
                self.assertFalse(await client.complete("synthesize", {}))
                self.assertFalse(await client.complete("interview_synthesize", {}))
                self.assertEqual(post.await_count, 3)
        asyncio.run(probe())

    def test_independent_synthesizer_survives_planner_connection_failure(self):
        client = self.runtime.client
        async def complete(stage, payload, **kwargs):
            if stage == "plan":
                client.last_error_reason = "connect_error"
                return {}
            self.assertTrue(payload["evidence"])
            return {"reply":"独立诊断 [E1]"}
        with patch.object(client, "mode", "cloud_api"), patch.object(client, "complete", side_effect=complete) as model:
            for url, calls in ((client.url, 1), ("https://independent.test/v1", 2)):
                with patch.object(client, "synth_url", url):
                    model.reset_mock()
                    result = self.turn("深度学习课题组")
                    self.assertEqual(model.await_count, calls)
                    self.assertEqual("独立诊断" in result["reply"], calls == 2)

    def test_transport_timeouts_and_pool_ownership(self):
        calls = []

        async def post(client, url, **kwargs):
            calls.append((client, kwargs["timeout"].connect))
            data = {"action": "direct_answer"}
            if url.endswith("/chat/completions"):
                data = {"choices": [{"message": {"content": json.dumps(data)}}]}
            return httpx.Response(200, json=data, request=httpx.Request("POST", url))

        async def probe(client, connect):
            self.assertTrue(await client.complete("plan", {}))
            self.assertTrue(await client.complete("synthesize", {}))
            first, second = calls[-2:]
            self.assertIs(first[0], second[0])
            self.assertFalse(first[0].trust_env)
            self.assertEqual((first[1], second[1]), (connect, connect))
            await first[0].aclose()
            self.assertTrue(await client.complete("plan", {}))
            self.assertIsNot(calls[-1][0], first[0])
            await client.aclose()
            self.assertTrue(calls[-1][0].is_closed)

        with patch.object(httpx.AsyncClient, "post", post):
            for mode in ("local_gguf", "cloud_api", "cloud_proxy", "direct_api"):
                url = "http://127.0.0.1:11434/v1" if mode == "local_gguf" else "https://model.test/v1"
                client = ModelClient(Settings(_env_file=None, agent_backend=mode, agent_base_url=url))
                asyncio.run(probe(client, 2.0 if mode == "local_gguf" else 6.0))
            client = ModelClient(Settings(_env_file=None, agent_backend="cloud_api",
                                          agent_base_url="https://model.test/v1", agent_plan_timeout_s=3.0))
            # Leave the first loop's client open to exercise loop isolation independently of is_closed.
            self.assertTrue(asyncio.run(client.complete("plan", {})))
            self.assertTrue(asyncio.run(client.complete("plan", {})))
            self.assertEqual(calls[-1][1], 3.0)
            self.assertIsNot(calls[-1][0], calls[-2][0])

    def test_ipv4_retry_only_once_for_remote_connect_failures(self):
        async def probe():
            client = ModelClient(Settings(_env_file=None, agent_backend="cloud_api", agent_base_url="https://model.test/v1"))
            response = httpx.Response(200, request=httpx.Request("POST", client.url),
                                      json={"choices": [{"message": {"content": '{"action":"direct_answer"}'}}]})
            with patch.object(httpx, "AsyncHTTPTransport", wraps=httpx.AsyncHTTPTransport) as transport:
                for error in (httpx.ConnectError, httpx.ConnectTimeout):
                    with patch.object(httpx.AsyncClient, "post", side_effect=[error("cold"), response]) as post:
                        self.assertEqual(await client.complete("plan", {}), {"action": "direct_answer"})
                        first, retry = post.await_args_list
                        self.assertEqual(first.args, retry.args)
                        self.assertEqual(first.kwargs["json"], retry.kwargs["json"])
                        self.assertLessEqual(retry.kwargs["timeout"].connect, 6.0)
                transport.assert_called_once()
                self.assertEqual(transport.call_args.kwargs["local_address"], "0.0.0.0")
            for error, attempts, reason in ((httpx.ConnectError, 2, "connect_error"),
                                            (httpx.ConnectTimeout, 2, "timeout"), (httpx.ReadTimeout, 1, "timeout")):
                with patch.object(httpx.AsyncClient, "post", side_effect=error("down")) as post:
                    self.assertEqual(await client.complete("plan", {}), {})
                    self.assertEqual(client.last_error_reason, reason)
                    self.assertEqual(post.await_count, attempts)
            with patch.object(httpx.AsyncClient, "post", side_effect=httpx.ConnectError("late")) as post, patch(
                    "backend.app.llm.model_client.monotonic", side_effect=[0, 10]):
                with self.assertRaises(httpx.ConnectError):
                    await client._post(client.url, {}, "")
                self.assertEqual(post.await_count, 1)
            await client.aclose()
            local = ModelClient(Settings(_env_file=None, agent_backend="local_gguf"))
            with patch.object(httpx.AsyncClient, "post", side_effect=httpx.ConnectError("down")) as post:
                self.assertEqual(await local.complete("plan", {}), {})
                self.assertEqual(post.await_count, 1)
            await local.aclose()
        asyncio.run(probe())

    def test_client_timeouts_split_and_dual_endpoint(self):
        def make(**kw):
            return ModelClient(Settings(_env_file=None,agent_backend="local_gguf",agent_planner_lora_id=0,**kw))
        async def probe():
            for profile, expected in (("gpu",(10,20,35)),("cpu",(35,75,120))):
                c = make(agent_timeout_profile=profile)
                self.assertEqual((c.plan_timeout_s,c.synth_timeout_s,c.turn_timeout_s),expected)
            c = make(agent_plan_timeout_s=.1,agent_turn_timeout_s=1)
            self.assertEqual(c.plan_timeout_s,.1)
            response = {"choices":[{"message":{"content":'{"reply":"ok"}'}}]}
            with patch.object(c,"_post",new=AsyncMock(return_value=response)) as post:
                await c.queue.acquire()
                blocked = asyncio.create_task(c.complete("plan",{}))
                await asyncio.sleep(.12)
                c.queue.release()
                self.assertTrue(await blocked)
                await c.complete("synthesize",{})
                await c.complete("interview_synthesize",{})
                scales = [p.args[1][0]["scale"] for p in post.await_args_list if p.args[0].endswith("/lora-adapters")]
                self.assertEqual(scales,[1.,0.])
                await c.queue.acquire()
                self.assertEqual(await c.complete("plan",{},deadline=0),{})
                self.assertEqual(c.last_error_reason,"queue_timeout")
                c.queue.release()
            error = httpx.HTTPStatusError("unsupported", request=httpx.Request("POST",c.url),response=httpx.Response(404))
            with patch.object(c,"_post",new=AsyncMock(side_effect=[error,response,response])) as post:
                self.assertTrue(await c.complete("plan",{}))
                self.assertTrue(await c.complete("synthesize",{}))
                self.assertFalse(c.lora_split_enabled)
                self.assertEqual(post.await_count,3)
            c = make(agent_synth_base_url="http://localhost:18888/v1",agent_synth_model="native")
            with patch.object(c,"_post",new=AsyncMock(return_value=response)) as post:
                await c.complete("plan",{})
                await c.complete("synthesize",{})
                self.assertEqual(post.await_count,2)
                self.assertEqual(post.await_args.args[0],"http://localhost:18888/v1/chat/completions")
                self.assertEqual(post.await_args.args[1]["model"],"native")
            for exc,reason in [(httpx.ConnectError("down"),"connect_error"),(TimeoutError(),"timeout"),
                               (error,"http_error"),(ValueError(),"invalid_json")]:
                with patch.object(c,"_post",new=AsyncMock(side_effect=exc)):
                    self.assertEqual(await c.complete("plan",{}),{})
                    self.assertEqual(c.last_error_reason,reason)
        asyncio.run(probe())

    def test_index_and_static_budget(self):
        docs = json.loads((OUT / "rag_meta.json").read_text("utf8"))
        self.assertEqual(docs["counts"], dict(lab=1105, outlet=306, company=235, grad=227, competition=175,
                                            major=143, policy=338, calendar=100, direction=60, playbook=6))
        self.assertEqual(len(docs["docs"]), 2695)
        self.assertGreaterEqual(len(self.data.intent_taxonomy["colloquial_synonyms"]), 770)
        self.assertIn(docs["vector_mode"], ("deterministic_concept_512", "bge_small_zh_v1.5"))
        self.assertEqual((OUT / "rag_vectors_i8.bin").stat().st_size, 16+2695*516)
        self.assertLess((OUT / "rag_vectors_i8.bin").stat().st_size, 1_450_000)
        self.assertLess(len(gzip.compress((OUT/"rag_bm25_index.json").read_bytes())), 200000)
        public = ROOT / "frontend/public/data-chunks"
        self.assertLessEqual((public/"bootstrap.json").stat().st_size, 476_998)
        for name in ("rag_vectors_i8.bin", "rag_bm25_index.json", "rag_meta.json"):
            self.assertEqual((public/"rag"/name).read_bytes(), (OUT/name).read_bytes())
        self.assertTrue(self.runtime.index.store.bm25)
        self.assertEqual(self.runtime.index.store.vector_mode, docs["vector_mode"])

    def test_corrupt_vectors_no_network_and_bm25(self):
        with TemporaryDirectory() as tmp, patch("socket.socket.connect", side_effect=AssertionError("network")):
            folder = Path(tmp)
            self.assertIsNone(model_directory(folder))
            for f in OUT.glob("*.json"):
                shutil.copy(f, folder)
            (folder/"rag_vectors_i8.bin").write_bytes(b"broken")
            store = RagStore(folder)
            self.assertEqual(store.vector_mode, "bm25_only")
            self.assertTrue(store.bm25)
            tool = ToolRegistry(self.data, HybridIndex(store))
            self.assertIn("Agent", tool.execute("search_outlets_hybrid", {"query":"agent"}).evidence[0].title)
            self.assertEqual(RagStore(folder/"missing").docs, [])

    def test_all_tools_with_filters_and_evidence(self):
        examples = {
            "query_major_plan": ({"major_id":"计科", "current_semester":2, "target_transfer_major_id":"se_2025"},
                                 lambda r: r["major_id"] == "cs_2025" and r["equivalences"] and all(c["recommended_semester"] == 2 for c in r["stage_courses"])),
            "search_labs_hybrid": ({"query":"深度学习", "known_skills":["Python"]}, lambda r: "Python" in r["matched_skills"]),
            "search_outlets_hybrid": ({"query":"Agent", "exclude_high_ai_risk":True}, lambda r: r["ai_impact_warning"]["risk_score"] < 4),
            "search_companies_hybrid": ({"query":"研发", "city":"上海"}, lambda r: r["city"] == "上海"),
            "search_competitions_hybrid": ({"query":"建模", "tier":"T0", "only_84_whitelist":True},
                                           lambda r: r["tier"] == "T0" and r["in_84_whitelist"]),
            "search_grad_programs": ({"query":"计算机", "uses_408":True}, lambda r: r["uses_408"]),
            "lookup_policy_clauses": ({"query":"保研", "policy_tabs":["postgrad_recommendation"]},
                                      lambda r: r["policy_tab"] == "postgrad_recommendation"),
            "check_gpa_and_calendar": ({"month":9,"grade":1}, lambda r: r["month"] == 9 and r["checklist_items"]),
        }
        self.assertEqual(set(examples), set(TOOLS))
        for name, (args, predicate) in examples.items():
            with self.subTest(tool=name):
                b = self.registry.execute(name,args)
                self.assertTrue(b.hit_count and all(predicate(r) for r in b.items))
                for e in b.evidence:
                    self.assertTrue(e.source_url.startswith("http"), e)
                    self.assertIn(e.eid,b.whitelist_delta.eids)

    def test_recall_and_status(self):
        status = self.client.get("/api/v1/advisor/agent-status").json()
        self.assertEqual(status["document_count"],2695)
        self.assertEqual(status["backend_mode"],"offline_hybrid")
        self.assertNotIn("api_key",str(status))
        for q in ("深度学习", "Agent"):
            turn = self.turn(q+"课题组和岗位")
            self.assertIn(q,turn["recommended_labs"][0]["lab_name"])
            self.assertIn(q,turn["recommended_outlets"][0]["title"])
            self.assertTrue(turn["decision_tradeoffs"])
            self.assertEqual(turn["grounding_audit"]["status"],"passed")
            self.assertEqual(len(turn["cited_sources"]),turn["grounding_audit"]["checked_evidence_count"])

    def test_critic_all_six_rules(self):
        b = self.registry.execute("search_labs_hybrid",{"query":"Agent","top_k":1})
        other = next(r.advisor_name for r in self.data.labs if r.advisor_name not in b.whitelist_delta.advisors)
        probe = f"请联系{other}教授和齐虚构老师 fake@suda.edu.cn。要求999学分，见 https://bad.invalid [E99]。月薪20k，学号20251234。"
        probe += "另外可考虑"+self.data.competitions[0].name+"。" + "先核对官网材料。"*40
        start = perf_counter()
        clean, audit = self.critic.check(probe,b.whitelist_delta)
        elapsed = (perf_counter()-start)*1000
        self.assertLess(elapsed,10)
        self.assertLess(audit.critic_latency_ms,5)
        self.assertEqual({i.code for i in audit.issues},{"FABRICATED_EMAIL","UNGROUNDED_ADVISOR","INVENTED_ADVISOR",
            "UNVERIFIED_NUMBER","INVALID_CITATION","COMPLIANCE_REDACTED","UNGROUNDED_ENTITY"})
        self.assertFalse(audit.guardrail_passed)
        for value in (other, "齐虚构","fake@", "999", "bad.invalid", "E99","20k","20251234"):
            self.assertNotIn(value,clean+audit.model_dump_json(exclude={"critic_latency_ms"}))
        ok, audit = self.critic.check(b.evidence[0].source_url+" [E1]",b.whitelist_delta)
        self.assertEqual(audit.status,"passed")
        self.assertIn("[E1]",ok)
        _, minor = self.critic.check("需888学分 [E12]",b.whitelist_delta)
        self.assertEqual(minor.status,"patched_locally")

    def test_malformed_planner_and_preflight(self):
        self.assertTrue(valid_url("http://localhost:11434/v1"))
        self.assertFalse(valid_url("http://localhost.evil.invalid/v1"))
        self.assertEqual(parse_json('<think>skip</think>\n```json\n{"action":"clarify"}\n```')["action"],"clarify")
        with patch.object(self.runtime.client,"complete",new=AsyncMock(return_value="oops {{{")) as model:
            result = self.turn("考研408",history=[{"role":"user","content":"学号20251234"}],profile_context="mock@example.edu")
            self.assertNotIn("20251234",str(model.call_args))
            self.assertNotIn("mock@",str(model.call_args))
            self.assertEqual(model.await_count,1)
            self.assertEqual(result["tool_trace"][1]["status"],"fallback")
            self.assertTrue(result["matched_graduate_programs"])
            self.assertEqual(self.turn("岗位月薪20k")["action_taken"],"refuse")
            self.assertEqual(model.await_count,1)

    def test_generated_card_critic_and_call_budget(self):
        model = self.runtime.client
        plan = {"action":"call_tools","calls":[{"name":"search_labs_hybrid","arguments":{"query":"Agent","top_k":99}}]}
        draft = {"reply":"见 [E1]","decision_tradeoffs":[dict(option_title="齐虚构教授",fit_for="同学",upside="学习",risk_warning="核对",evidence_ids=["E888"])]}
        with patch.object(model,"mode","local_gguf"), patch.object(model,"complete",new=AsyncMock(side_effect=[plan,draft])) as client:
            result = self.turn("Agent")
            self.assertEqual(client.await_count,2)
            self.assertEqual(len(result["recommended_labs"]),5)
            self.assertEqual(result["grounding_audit"]["status"],"fallback_evidence")
            self.assertNotIn("齐虚构",str(result))
            self.assertNotIn("E888",str(result))

    def test_two_turn_limit_and_memory(self):
        first = self.turn("大二软工，会Python，很迷茫")
        self.assertEqual(first["action_taken"],"clarify")
        second = self.turn("进组做科研",session_memory=first["updated_memory"],selected_option_id="lab")
        self.assertEqual(second["follow_up_cards"][0]["target_slot"],"weekly_hours")
        result = self.turn("每周 6 小时",session_memory=second["updated_memory"],selected_option_id="regular")
        m = result["updated_memory"]
        self.assertEqual((m["major_id"],m["grade"],m["weekly_hours"],m["clarify_rounds_used"]),("se_2025",2,"6小时",2))
        self.assertIn("Python",m["known_skills"])
        self.assertIn("research_lab",m["goals"])
        self.assertTrue(result["recommended_labs"])
        self.assertEqual(result["action_taken"],"call_tools")
        self.assertFalse(result["follow_up_cards"])
        self.assertEqual(self.turn("我很迷茫",force_skip_clarify=True)["action_taken"],"call_tools")
        target = "上海实习企业"
        original = self.turn(target)
        refined = self.turn("每周 3 小时", selected_option_id="light", session_memory=original["updated_memory"],
                            history=[{"role":"user","content":target}])
        self.assertTrue(refined["matched_companies"])
        self.assertEqual({r["city"] for r in refined["matched_companies"]}, {"上海"})

    def browser(self, body, fixture=None):
        script = "const fixture=" + json.dumps(fixture) + ";\n" + NODE_SETUP + HOOKS + r"""
react.useLayoutEffect = react.useEffect;
window.location = {hostname:"example.test"};
window.setTimeout = setTimeout;
window.clearTimeout = clearTimeout;
const tick = () => new Promise(r => setImmediate(r));
const req = {major_id:"",grade:1,goals:[],history:[],message:"Agent课题组"};
const local = url => new Response(fs.readFileSync("public"+url.split("?")[0]));
global.fetch = async url => local(url);
(async () => {
""" + body + "\n})().catch(e=>{console.error(e);process.exitCode=1});"
        result = subprocess.run(["node","-"],input=script,encoding="utf8",cwd=ROOT/"frontend",
                                capture_output=True,timeout=65)
        self.assertEqual(result.returncode,0,result.stderr or result.stdout)

    def test_privacy_and_critic_both_runtimes(self):
        cases = [(f"foo@{c}example.org", "foo@") for c in "\u200b\u200c\u200d\u200e\u200f\u2060\ufeff"]
        cases += [(s,"20251234") for s in ("学号2025\u200b1234","学号 S20251234","学号:A20251234")]
        cases += [(s,"13800000000") for s in ("Tel13800000000","tel:13800000000","mobile13800000000")]
        cases += [(s,s) for s in ("年收30万","年入20万","每个月能拿20k","每月能拿15k","月拿8千","一年赚30w")]
        benign = ["CS13800000000", "2025-12-01T12:00:00", "国家助学金3700元/年", "每个月能拿20学分"]
        b = self.registry.execute("search_labs_hybrid", {"query":"Agent","top_k":1})
        fakes = ["保研必须999学分 [E1]", "导师：齐虚构 [E1]", "课题组：齐虚构 [E1]", "门槛为999 [E1]",
                 self.data.competitions[0].name+" [E1]"]
        for raw, token in cases:
            with self.subTest(text=raw):
                clean, passed = self.runtime.guardrail.filter_text(raw)
                self.assertFalse(passed)
                output, audit = self.critic.check(raw,b.whitelist_delta,raw)
                self.assertNotEqual(audit.status,"passed")
                self.assertNotIn(token,(clean+output).replace("\u200b",""))
        for raw in fakes:
            clean, audit = self.critic.check(raw,b.whitelist_delta,raw)
            self.assertNotEqual(audit.status,"passed",raw)
            self.assertNotIn(raw.split(" [")[0],clean)
        for text in benign:
            self.assertEqual(self.runtime.guardrail.filter_text(text),(text,True))
        self.browser(r"""
const {safeStudentText} = require("./src/lib/privacy");
const {groundingCritic} = require("./src/lib/core/groundingCritic");
const docs = [{doc_type:"competition",title:snapshot.competitions[0].name}];
const evidence = [{eid:"E1",title:"公开资料",snippet:"学业建议",source_url:""}];
for (const [raw,token] of fixture.cases) {
  const safe = safeStudentText(raw);
  const {reply,audit} = groundingCritic(raw,evidence,docs,raw);
  assert.notEqual(safe,raw);
  assert.notEqual(audit.status,"passed",raw);
  assert.ok(!(safe+reply).replace(/[\u200b-\u200f\u2060\ufeff]/g,"").includes(token));
}
for (const raw of fixture.fakes) {
  const {reply,audit} = groundingCritic(raw,evidence,docs,raw);
  assert.notEqual(audit.status,"passed",raw);
  assert.ok(!reply.includes(raw.split(" [")[0]));
}
for (const text of fixture.benign) assert.equal(safeStudentText(text),text);
""",dict(cases=cases,fakes=fakes,benign=benign))

    def test_detached_salary_and_independent_policy_clauses(self):
        samples = ["实习月薪；20k", "实习月薪； ；20k", "实习月薪; 约20K；国家奖学金10000元/年",
                   "实习月薪；20000；推免条件", "实习月薪；20k以及内部关系保研通道"]
        for raw in samples:
            clean, passed = self.runtime.guardrail.filter_text(raw)
            self.assertFalse(passed)
            self.assertNotRegex(clean, "20[kK]|20000")
            for term in ("国家奖学金10000元/年", "推免条件", "内部关系保研通道"):
                self.assertEqual(term in clean, term in raw)
        self.browser(r"""
const {cleanPayload} = require("./src/lib/privacy");
for (const raw of fixture) {
  const clean = cleanPayload({message:raw}).message;
  assert.doesNotMatch(clean,/20k|20000/i);
  for (const term of ["国家奖学金10000元/年","推免条件","内部关系保研通道"])
    assert.equal(clean.includes(term),raw.includes(term));
}
""", samples)

    def test_generated_policy_requires_matching_evidence_in_both_critics(self):
        claims = ["校赛获奖就能自动保研", "本校提供内部关系推免通道", "只要获得校赛金奖就可以保研"]
        bundle = self.registry.execute("search_labs_hybrid", {"query":"Agent","top_k":1})
        allowed = bundle.whitelist_delta
        for claim in claims:
            text = claim + " [E1]。"
            for snippet in ("申请条件见学院公告", "不存在" + claim, "仅限特殊情况" + claim):
                allowed.snippets = {snippet}
                clean, audit = self.critic.check(text, allowed, text)
                self.assertEqual(audit.status, "fallback_evidence", (claim, snippet))
                self.assertNotIn(claim, clean)
            allowed.snippets = {claim+"。"}
            self.assertEqual(self.critic.check(text, allowed)[1].status, "passed")
        self.browser(r"""
const {groundingCritic} = require("./src/lib/core/groundingCritic");
const {agentTurn} = require("./src/lib/static/staticAgentRuntime");
for (const claim of fixture) {
  const text = claim+" [E1]。";
  const check = snippet => groundingCritic(text,[{eid:"E1",snippet,title:"政策"}],[],text);
  for (const s of ["申请条件见学院公告","不存在"+claim,"仅限特殊情况"+claim]) {
    assert.equal(check(s).audit.status,"fallback_evidence",s);
    assert.ok(!check(s).reply.includes(claim));
  }
  assert.equal(check(claim+"。").audit.status,"passed");
  const answer = await agentTurn(req,{mode:"cloud_proxy",model:"mock",
    request:async stage=>stage==="plan"?{}:{reply:text}});
  assert.equal(answer.grounding_audit.status,"fallback_evidence");
  assert.ok(!answer.reply.includes(claim));
}
""", claims)

    def test_interview_preserves_policy_and_round_robin_citation_order(self):
        payload = {"intake":{"step":6, "grade":2, "major_id":"cs_2025", "special_concerns":["奖学金"]}}
        with patch.object(self.runtime.client, "mode", "cloud_api"), patch.object(
                self.runtime.client, "complete", return_value={"reply":"先试一次 [E1]，再复盘 [E2]。"}) as model:
            report = self.client.post("/api/v1/advisor/interview", json=payload).json()
            evidence = model.await_args.args[1]["evidence"]
            self.assertEqual([e["eid"] for e in evidence], [f"E{i+1}" for i in range(len(evidence))])
            self.assertEqual([s["title"] for s in report["cited_sources"]], [e["title"] for e in evidence])
            self.assertEqual(report["diagnosis_summary"], report["reply"])
            for part in ("先试一次 [E1]", "10000元/年", "6000元/年"):
                self.assertIn(part, report["reply"])
            model.return_value = {"reply":"建议先查资料 [E1]。实习月薪；20k"}
            redacted = self.client.post("/api/v1/advisor/interview", json=payload).json()
            self.assertNotIn("20k", redacted["reply"])
            self.assertFalse(redacted["guardrail_passed"])

    def test_weekly_hours_are_bounded_and_consistent(self):
        invalid = [0, -3, 85, 13812345678, "13812345678", True, 3.5]
        for value in invalid:
            with self.assertRaises(ValidationError):
                AgentTurnRequest(message="计划", session_memory={"weekly_hours_num":value})
            self.assertEqual(self.runtime.guardrail.filter_fields({"weekly_hours_num":value}),
                             ({"weekly_hours_num":None}, False))
        for value in (None, 1, 84):
            result = self.turn("推荐课题组",session_memory={"weekly_hours_num":value})
            self.assertEqual(result["updated_memory"]["weekly_hours_num"],value)
        for value in (0, 85, 99):
            self.assertIsNone(self.turn(f"每周{value}小时")["updated_memory"]["weekly_hours_num"])
        memory = dict(weekly_hours="3小时",weekly_hours_num=70)
        self.assertEqual(self.turn("推荐课题组",session_memory=memory)["updated_memory"]["weekly_hours_num"],3)
        self.browser(r"""
const {agentTurn} = require("./src/lib/static/staticAgentRuntime");
for (const value of [...fixture,1,84,null]) {
  const expected = fixture.includes(value) ? null : value;
  const seen = [];
  const result = await agentTurn({...req,message:"课题组，安排两个任务",session_memory:{weekly_hours_num:value}},
    {mode:"local_gguf",model:"mock",async request(stage,body) {seen.push(body);return {};}});
  assert.ok(seen.length);
  for (const p of seen) assert.deepEqual([p.weekly_hours_num,p.memory.weekly_hours_num],[expected,expected]);
  assert.equal(result.updated_memory.weekly_hours_num,expected);
  assert.doesNotMatch(JSON.stringify([result,seen]),/13812345678/);
}
for (const n of [0,85,99]) assert.equal((await agentTurn({...req,message:"每周"+n+"小时"})).updated_memory.weekly_hours_num,null);
const r = await agentTurn({...req,session_memory:{weekly_hours:"3小时",weekly_hours_num:70}});
assert.equal(r.updated_memory.weekly_hours_num,3);
""", invalid)

    def test_outbound_projection_and_expanding_fields(self):
        dirty = "Tel13800000000，foo@\u200bexample.org，学号:A20251234，每月能拿15k"
        plan = {"action":"call_tools","calls":[{"name":"search_labs_hybrid","arguments":{"query":"Agent"}}]}
        original = self.registry.execute

        def contaminated(*args):
            result = original(*args)
            result.evidence[0] = replace(result.evidence[0], snippet=dirty)
            return result

        with patch.object(self.runtime.client,"mode","cloud_proxy"), patch.object(
                self.runtime.client,"complete",new=AsyncMock(side_effect=[plan,{"reply":"见 [E1]"}])) as model, patch.object(
                self.registry,"execute",side_effect=contaminated):
            result = self.turn("Agent",history=[dict(role="user",content=dirty)],profile_context=dirty,
                               session_memory={"special_concerns":[dirty]},selected_option_id="月薪，"*16,model_name="月薪，"*40)
            self.assertFalse(result["guardrail_passed"])
            self.assertEqual([c.args[0] for c in model.await_args_list],["plan","synthesize"])
            for call in model.await_args_list:
                self.assertNotRegex(str(call.args[1]),"13800000000|foo@|20251234|15k")
        self.browser(r"""
const {agentTurn} = require("./src/lib/static/staticAgentRuntime");
const calls = [];
const answer = await agentTurn({...req,profile_context:fixture.dirty,history:[{role:"user",content:fixture.dirty}]},
  {mode:"cloud_proxy",model:"mock",async request(stage,body) {
    calls.push(stage);
    assert.doesNotMatch(JSON.stringify(body),/13800000000|foo@|20251234|15k|@suda\.edu\.cn/i);
    return stage==="plan" ? fixture.plan : {reply:"见 [E1]"};
  }});
assert.deepEqual(calls,["plan","synthesize"]);
assert.equal(answer.backend_mode,"cloud_proxy");
""",dict(dirty=dirty,plan=plan))

    def test_negation_identity_skip_and_slot_input(self):
        for negative in ("不想","不考虑","不打算","避开","排斥"):
            result = self.turn("我不会Python，没学过SQL，"+negative+"考研，只想工作",
                               session_memory=dict(known_skills=["Python"],goals=["postgrad_exam"]))
            m = result["updated_memory"]
            self.assertEqual(m["known_skills"],[])
            self.assertEqual(m["goals"],["direct_employment"])
            self.assertIn("Python",m["excluded_preferences"])
            self.assertNotIn("search_grad_programs", [s["tool_name"] for s in result["tool_trace"]])
        for q in ("想了解计算机学院的课","想跨考软件工程"):
            self.assertEqual(self.turn(q,major_id="law_2025")["updated_memory"]["major_id"],"law_2025")
        self.assertEqual(self.turn("我读软件工程",major_id="law_2025")["updated_memory"]["major_id"],"se_2025")
        first = self.turn("Agent课题组")
        memory = first["updated_memory"]
        self.assertIn("weekly_hours",memory["asked_slots"])
        skipped = self.turn("按现有信息给我建议",session_memory=memory,force_skip_clarify=True)
        self.assertFalse(skipped["follow_up_cards"])
        self.assertIn("weekly_hours",skipped["updated_memory"]["skipped_slots"])
        hours = self.turn("每周10小时",session_memory=memory,target_slot="weekly_hours")
        self.assertEqual(hours["updated_memory"]["weekly_hours"],"10小时")
        pace = self.turn("先稳住课内",session_memory=hours["updated_memory"],target_slot="academic_pace")
        self.assertEqual(pace["updated_memory"]["academic_pace"],"先稳住课内")
        self.assertIn("academic_pace",pace["updated_memory"]["asked_slots"])
        self.assertFalse(pace["follow_up_cards"])

    def test_tool_contract_and_relevance(self):
        invalid = dict(query_major_plan={"current_semester":True}, search_labs_hybrid={"known_skills":[7]},
                       search_outlets_hybrid={"exclude_hardware":"false"},search_companies_hybrid={"city":[]},
                       search_competitions_hybrid={"tier":"T5"}, search_grad_programs={"uses_408":1},
                       lookup_policy_clauses={"policy_tabs":"abc"},check_gpa_and_calendar={"month":13})
        self.assertEqual(set(invalid), set(TOOLS))
        for name, args in invalid.items():
            for bad in (args, {"top_k":"abc"}, {"extra":"bad"}):
                with self.subTest(name=name,args=bad), self.assertRaises(ValueError):
                    self.registry.arguments(name,bad)
        for q in ("  ","zzzznomatchzzzz"):
            self.assertEqual(self.registry.execute("search_labs_hybrid",{"query":q}).hit_count,0)
        self.assertTrue(self.registry.execute("search_labs_hybrid",{"college":self.data.labs[0].college}).hit_count)
        self.assertTrue(self.registry.execute("search_competitions_hybrid",{"tier":"T0"}).hit_count)
        self.assertTrue(self.registry.execute("check_gpa_and_calendar",{"month":9}).hit_count)
        plan = {"action":"call_tools","calls":[{"name":"search_labs_hybrid","arguments":{"top_k":"abc"}}]}
        with patch.object(self.runtime.client,"complete",new=AsyncMock(return_value=plan)):
            self.assertEqual(self.turn("Agent")["tool_trace"][1]["status"],"fallback")
        self.browser(r"""
const {executeTool,validateCall} = require("./src/lib/static/hybridRag");
const {loadRagChunks} = require("./src/lib/static/ragChunks");
const {agentTurn} = require("./src/lib/static/staticAgentRuntime");
const assets = await loadRagChunks();
assert.ok(assets.vectors);
for (const [name,args] of Object.entries(fixture)) {
  for (const bad of [args,{top_k:"abc"},{extra:"bad"}]) assert.equal(validateCall({name,arguments:bad},snapshot),undefined);
}
const hits = async (name,args) => (await executeTool({name,arguments:args},snapshot,assets)).evidence;
for (const query of ["   ","zzzznomatchzzzz"]) assert.equal((await hits("search_labs_hybrid",{query})).length,0);
for (const [name,args] of [["check_gpa_and_calendar",{month:9}],["search_labs_hybrid",{college:snapshot.labs[0].college}],
  ["query_major_plan",{major_id:"cs_2025"}],["search_competitions_hybrid",{tier:"T0"}]]) assert.ok((await hits(name,args)).length);
const result = await agentTurn(req,{mode:"cloud_proxy",model:"mock",request:async()=>({action:"call_tools",
  calls:[{name:"search_labs_hybrid",arguments:{top_k:"abc"}}]})});
assert.equal(result.tool_trace[1].status,"fallback");
""",invalid)

    def test_local_transport_and_invalid_urls(self):
        for url in ("http://localhost:bad/v1","https://localhost:65536", "http://localhost:0",
                    "http://localhost:/v1","https://user@localhost", "http://[::1]evil:80/v1"):
            self.assertFalse(valid_url(url),url)
        for host in ("localhost","127.0.0.1","[::1]"):
            self.assertTrue(valid_url(f"http://{host}:11434/v1",local_only=True))
        self.assertFalse(valid_url("https://remote.test/v1",local_only=True))

        async def probe():
            client = ModelClient(Settings(_env_file=None,agent_backend="local_gguf",
                agent_base_url="http://[::1]:11434/v1",agent_embed_base_url="https://external.test/v1"))
            self.assertEqual(client.mode,"local_gguf")
            with patch.object(client,"_post",new=AsyncMock()) as post:
                self.assertIsNone(await client.embedding("不得外发"))
                post.assert_not_awaited()
                client.settings.agent_embed_base_url = "http://localhost:8000/v1"
                for error in (httpx.InvalidURL("invalid"),ValueError("invalid")):
                    post.side_effect = error
                    self.assertIsNone(await client.embedding("test"))
                    self.assertEqual(await client.complete("plan",{}),{})
                self.assertEqual(post.await_count,4)
        asyncio.run(probe())

    def test_corrupt_assets_and_public_export_checks(self):
        for value in ("Tel13800000000","abc@\u200bexample.org","学号:A20251234","每个月能拿20k"):
            for key in ("college","advisor_name","title"):
                with self.assertRaises(ValueError):
                    validate_public_index({"docs":[{key:value}]},{})
            with self.assertRaises(ValueError):
                validate_public_index({},{"postings":{value:[1,2]}})
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            for path in OUT.glob("rag_*"):
                shutil.copy(path,root)
            meta, sparse, vectors = (root/name for name in ("rag_meta.json","rag_bm25_index.json","rag_vectors_i8.bin"))
            m = json.loads(meta.read_bytes())
            m["docs"][0]["advisor_name"] = ["bad"]
            m.pop("focus")
            m["concept_synonyms"] = None
            meta.write_text(json.dumps(m),encoding="utf8")
            store = RagStore(root)
            self.assertTrue(store.vectors and store.bm25)
            self.assertFalse(store.synonyms)
            CatalogEntityIndex.from_store(store)
            blob = bytearray(vectors.read_bytes())
            for scale in (float("nan"),float("inf"),-1.0,0.0):
                struct.pack_into("<f",blob,16,scale)
                vectors.write_bytes(blob)
                store = RagStore(root)
                self.assertIsNone(store.vectors)
                self.assertTrue(store.bm25)
            shutil.copy(OUT/vectors.name,root)
            s = json.loads(sparse.read_bytes())
            for key,value in (("index_id","bad"),("doc_len",[]),("postings",{"x":[-1]}),("idf",["x"])):
                sparse.write_text(json.dumps({**s,key:value}),encoding="utf8")
                store = RagStore(root)
                self.assertFalse(store.bm25)
                self.assertTrue(store.vectors)
            shutil.copy(OUT/sparse.name,root)
            for key in ("dim","vector_sha256"):
                meta.write_text(json.dumps({**m,key:0}),encoding="utf8")
                store = RagStore(root)
                self.assertTrue(store.bm25)
                self.assertIsNone(store.vectors)
            meta.write_text(json.dumps({**m,"count":1}),encoding="utf8")
            self.assertFalse(RagStore(root).docs)

        self.browser(r"""
const {executeTool} = require("./src/lib/static/hybridRag");
const assetPath = "./src/lib/static/ragChunks";
async function load(mutator) {
  delete require.cache[require.resolve(assetPath)];
  global.fetch = async url => {
    const raw = fs.readFileSync("public"+url.split("?")[0]);
    const data = url.includes("bin") ? raw : JSON.parse(raw);
    mutator(url,data);
    return new Response(Buffer.isBuffer(data) ? data : JSON.stringify(data));
  };
  return require(assetPath).loadRagChunks();
}
for (const s of [0,-1,NaN,Infinity]) {
  const a = await load((url,data)=>{ if (Buffer.isBuffer(data)) data.writeFloatLE(s,16); });
  assert.equal(a.vector_mode,"bm25_only");
  assert.ok(a.words.length);
}
const sparse = await load((url,data)=>{ if(url.includes("bm25")) data.index_id = "wrong"; });
assert.equal(sparse.words.length,0);
assert.ok(sparse.vectors);
const partial = await load((url,data)=>{
  if(url.includes("meta")) {
    delete data.focus;
    data.docs[0].advisor_name = {};
    data.concept_synonyms = {bad:[null]};
  }
});
assert.ok(partial.words.length && partial.vectors);
assert.deepEqual(partial.focus,{});
assert.equal(partial.docs[0].advisor_name,undefined);
for (const assets of [sparse,partial]) {
  const result = await executeTool({name:"search_labs_hybrid",arguments:{query:"Agent"}},snapshot,assets);
  assert.ok(result.evidence.length);
}
""")

    def test_mascot_placement_clamps_and_repositions_bubble(self):
        self.browser(r"""
const {composerPlacement,SIZE_SPECS} = require("./src/components/mascot/petConfig");
const place = (y,height,top,bottom) => composerPlacement({x:10,y},SIZE_SPECS.md,height,{left:0,right:400,top,bottom});
assert.deepEqual(place(160,400,170,380),{safeY:0,bubbleBelow:true});
assert.deepEqual(place(10,400,20,215),{safeY:190,bubbleBelow:false});
assert.deepEqual(place(10,800,20,215),{safeY:231,bubbleBelow:false});
assert.deepEqual(place(440,800,520,700),{safeY:290,bubbleBelow:false});
assert.deepEqual(place(10,100,20,90),{safeY:0,bubbleBelow:true});
""")

    def test_static_planner_errors_only_block_an_unavailable_server(self):
        self.browser(r"""
const {agentTurn} = require("./src/lib/static/staticAgentRuntime");
for (const [error,available] of [[new DOMException("late","TimeoutError"),true],[new SyntaxError("plan"),true],
  [new TypeError("Failed to fetch"),false],[new Error("connect_error"),false]]) {
  const stages = [];
  const result = await agentTurn(req,{mode:"local_gguf",model:"mock",async request(stage,body) {
    stages.push(stage);
    if (stage==="plan") throw error;
    return {reply:"先核对资料 [E1]"};
  }});
  assert.ok(result.recommended_labs.length);
  assert.deepEqual(stages,available?["plan","synthesize"]:["plan"]);
  assert.equal(result.reply.includes("先核对资料"),available);
}
await assert.rejects(agentTurn(req,{mode:"local_gguf",model:"mock",async request(){
  throw new DOMException("cancel","AbortError");
}}),{name:"AbortError"});
""")

    def test_static_topic_switch_and_report_handoff(self):
        self.browser(r"""
const {agentTurn} = require("./src/lib/static/staticAgentRuntime");
const {assistantHistory,reportMemory} = require("./src/lib/advisorPresentation");
const first = await agentTurn({...req,message:"两个深度学习课题组和两项竞赛",major_id:"cs_2025"});
assert.deepEqual(first.updated_memory.last_shown_entities.map(e=>e.entity_type),["lab","competition","lab","competition"]);
assert.ok(assistantHistory({...first,reply:"建议".repeat(3000)}).length<=260);
const prior = [{role:"user",content:"两个深度学习课题组和两项竞赛"}];
const follow = text => ({...req,history:prior,session_memory:first.updated_memory,message:text,target_slot:"weekly_hours"});
const second = await agentTurn(follow("第二个课题组适合我吗"));
assert.equal(second.recommended_labs[0].lab_id,first.recommended_labs[1].lab_id);
const switched = await agentTurn(follow("换个话题，只查上海金融实习企业"),{mode:"local_gguf",model:"mock",
  async request(stage,body) {
    assert.deepEqual(body.history,[]);
    assert.doesNotMatch(JSON.stringify(body.memory),/深度学习/);
    return stage==="plan" ? {action:"call_tools",calls:[{name:"search_labs_hybrid",arguments:{query:"深度学习"}}]} : {reply:"见 [E1]"};
  }});
assert.ok(switched.matched_companies.length && switched.matched_companies.every(c=>c.city==="上海"));
assert.equal(switched.recommended_labs.length,0);
const corrected = await agentTurn(follow("不保研了改考研"));
assert.deepEqual(corrected.updated_memory.active_goals,["postgrad_exam"]);
const {api}=require("./src/lib/api");
const workspace=require("./src/lib/workspace");
const client=require("./src/lib/llmClient");
workspace.useRemote=key=>({data:key==="interview-majors"?snapshot.majors_catalog:undefined});
const {ConversationalHubView}=require("./src/components/ConversationalHubView");
const intake={step:6,major_id:"cs_2025",grade:2,primary_goals:["research_lab"],known_skills:["Python"],
  interest_areas:["深度学习"],academic_pace:"课内优先",excluded_preferences:["no_hardware"],special_concerns:["绩点"],
  weekly_hours:"7–12 小时",extra_notes:"每周12小时",skill_level:"入门"};
const report={...first,intake,model_used:"native",completed:true,diagnosis_summary:"诊断 [E1]"};
api.advisorInterview=async()=>report;
let enhanced=0;
client.enhanceReplyWithLlm=async()=>{enhanced++;return report};
const props={profile:{major:"",grade:1,goals:[]},active:true,agentEnabled:true,onProfile:p=>props.profile=p,onOpen(){}};
const render=renderer(ConversationalHubView,props);
find(render(),n=>n.type==="form").props.onSubmit({preventDefault(){}});
await tick();
assert.equal(enhanced,0);
const calls=[];
api.agentTurn=async input=>{calls.push(input);return first};
api.advisorChat=async()=>{throw Error("legacy")};
find(render(),n=>n.props.report && n.props.onAsk).props.onAsk("第二个课题组呢");
await tick();
assert.deepEqual(calls[0].session_memory,reportMemory(report));
assert.equal(calls[0].session_memory.weekly_hours_num,12);
assert.ok(find(render(),n=>n.props.children==="新对话"));
global.requestAnimationFrame = cb => cb();
const interviewTab = () => find(render(),n=>n.type==="button" && n.props.children==="引导式诊断访谈（推荐）").props.onClick();
interviewTab();
let pendingSignal, finish;
api.agentTurn = (input,signal) => new Promise(resolve=>{pendingSignal=signal;finish=resolve;});
find(render(),n=>n.props.report && n.props.onAsk).props.onAsk("稍后返回的旧问题");
assert.equal(pendingSignal.aborted,false);
interviewTab();
find(render(),n=>n.props.onChat && n.props.answer===report).props.onChat();
assert.equal(pendingSignal.aborted,true);
finish(first);
await tick();
assert.ok(!find(render(),n=>n.props.className==="advisor-question"));
api.agentTurn=async input=>{calls.push(input);return first};
find(render(),n=>n.props.id==="advisor-message").props.onChange({target:{value:"继续讨论"}});
find(render(),n=>n.props.className==="advisor-composer").props.onSubmit({preventDefault(){}});
assert.deepEqual(calls[1].session_memory,reportMemory(report));
assert.deepEqual(calls[1].history,[]);
""")

    def test_managed_timeouts_and_save_during_status_discovery(self):
        self.browser(r"""
delete process.env.NEXT_PUBLIC_STATIC_DEMO;
window.sessionStorage = {...window.localStorage, removeItem:key=>records.delete(key)};
const cfg = require("./src/lib/llmClient");
const {api} = require("./src/lib/api");
const {LlmEngineBar} = require("./src/components/AdvisorInsights");
const timeouts = [], calls = [];
const timeout = AbortSignal.timeout;
AbortSignal.timeout = ms => {timeouts.push(ms);return timeout(ms);};
for (const [mode,choice] of [["local_gguf","本地自训东吴 3B"],["cloud_api","云端智能体代理"]]) {
  cfg.clearSessionLlmConfig();
  let resolve, probes = 0;
  global.fetch = async (url,opts) => {
    if (url.endsWith("/advisor/agent-status")) {
      probes++;
      return new Promise(r=>{resolve=r;});
    }
    calls.push(url);
    return Response.json({updated_memory:{},grounding_audit:{}});
  };
  const draw = renderer(LlmEngineBar);
  find(draw(),n=>n.props.children===choice && n.type==="button").props.onClick();
  const save = find(draw(),n=>n.props.children==="启用并保存本页配置");
  assert.equal(save.props.disabled,true);
  save.props.onClick();
  assert.equal(cfg.loadSessionLlmConfig().baseUrl,"");
  resolve(Response.json({backend_mode:mode,model_used:"fixture",turn_timeout_ms:mode==="local_gguf"?120000:9000}));
  await tick();
  assert.equal(cfg.loadSessionLlmConfig().serverManaged,true);
  assert.equal(cfg.loadSessionLlmConfig().baseUrl,"");
  timeouts.length=0;
  await api.agentTurn(req);
  await api.advisorInterview({generate_now:true});
  assert.equal(probes,1);
  assert.deepEqual(timeouts,mode==="local_gguf"?[130000,130000]:[45000,45000]);
  assert.deepEqual(calls.splice(0),["/api/v1/advisor/agent-turn","/api/v1/advisor/interview"]);
}
""")

    def test_cloud_engine_badge_preserves_fastapi_and_browser_overrides(self):
        self.browser(r"""
delete process.env.NEXT_PUBLIC_STATIC_DEMO;
delete process.env.NEXT_PUBLIC_AGENT_PROXY_URL;
window.sessionStorage = {...window.localStorage, removeItem:key=>records.delete(key)};
const cfg = require("./src/lib/llmClient");
const {api} = require("./src/lib/api");
const {LlmEngineBar} = require("./src/components/AdvisorInsights");
const choice = (draw, name) => find(draw(),n=>n.type==="button" && n.props.children===name);
const badge = draw => find(draw(),n=>n.props.className==="engine-active").props.children.join("");
let status, turns = 0, probes = 0;
global.fetch = async (url, options) => {
  if (url.endsWith("/advisor/agent-status")) { probes++; return Response.json(status); }
  assert.ok(url.endsWith("/advisor/agent-turn"),url);
  assert.equal(options.headers.has("Authorization"),false);
  turns++;
  return Response.json({updated_memory:{},grounding_audit:{}});
};
for (const backend_mode of ["cloud_api","cloud_proxy"]) {
  cfg.clearSessionLlmConfig();
  status = {backend_mode,model_used:"cloud-model"};
  const draw = renderer(LlmEngineBar);
  draw(); await tick();
  assert.match(badge(draw),/云端大模型（服务托管）/);
  assert.equal(choice(draw,"云端智能体代理").props["aria-pressed"],true);
  assert.match(find(draw(),n=>n.type==="p").props.children,/FastAPI.*cloud-model.*无需填写密钥/);
  assert.ok(!find(draw(),n=>n.type==="input"));
  await api.agentTurn(req);
  choice(draw,"云端智能体代理").props.onClick();
  assert.equal(cfg.loadSessionLlmConfig().serverManaged,true);
  assert.equal(cfg.activeAgentMode(),"cloud_proxy");
  assert.equal(cfg.loadSessionLlmConfig().apiKey,"");
  await api.agentTurn(req);
  delete require.cache[require.resolve("./src/lib/llmClient")];
  const afterReload = require("./src/lib/llmClient").loadSessionLlmConfig();
  assert.equal(afterReload.serverManaged,true);
  assert.equal(afterReload.model,status.model_used);
  choice(draw,"自定义 API").props.onClick();
  assert.ok(find(draw(),n=>n.props.type==="password"));
  choice(draw,"离线混合检索").props.onClick();
  assert.match(badge(draw),/离线混合检索/);
  assert.equal(cfg.explicitOffline(),true);
}
assert.equal(turns,4);
assert.equal(probes,2);
cfg.saveSessionLlmConfig({enabled:true,agentMode:"cloud_proxy",model:"custom",baseUrl:"https://proxy.test/v1/agent",apiKey:""});
const own = renderer(LlmEngineBar);
own(); await tick();
assert.match(badge(own),/云端智能体代理/);
assert.equal(find(own(),n=>n.props.type==="url").props.value,"https://proxy.test/v1/agent");
cfg.saveSessionLlmConfig({enabled:true,agentMode:"direct_api",model:"custom",baseUrl:"https://model.test/v1",apiKey:"stub"});
const direct = renderer(LlmEngineBar);
direct(); await tick();
assert.match(badge(direct),/自定义 API/);
assert.ok(find(direct(),n=>n.props.type==="password"));
assert.equal(probes,2);
""")

    def test_local_engine_selection_keeps_server_transport(self):
        self.browser(r"""
delete process.env.NEXT_PUBLIC_STATIC_DEMO;
delete process.env.NEXT_PUBLIC_AGENT_PROXY_URL;
const {api}=require("./src/lib/api");
const {LlmEngineBar}=require("./src/components/AdvisorInsights");
const {agentClient}=require("./src/lib/adapter/agentClient");
api.agentStatus=async()=>({backend_mode:"local_gguf",model_used:"soopath-3b"});
const draw=renderer(LlmEngineBar);
draw();await tick();
const localChoice=find(draw(),n=>n.type==="button" && n.props.children==="本地自训东吴 3B");
assert.equal(localChoice.props["aria-pressed"],true);
localChoice.props.onClick();
let server=0;
global.fetch=async()=>{throw Error("browser bypass")};
await agentClient(req,async()=>{server++;return {updated_memory:{},grounding_audit:{}}});
assert.equal(server,1);
""")

    def test_static_memory_and_merge(self):
        self.browser(r"""
const {agentTurn} = require("./src/lib/static/staticAgentRuntime");
const driver = calls => ({mode:"cloud_proxy",model:"mock",async request(stage) {
  return stage==="plan" ? {action:"call_tools",calls} : {reply:"见 [E1]"};
}});
const neg = await agentTurn({...req,message:"我不会Python，没学过SQL，不想考研，只想工作",
  session_memory:{goals:["postgrad_exam"],known_skills:["Python"]}},
  driver([{name:"search_grad_programs",arguments:{query:"考研"}}]));
assert.deepEqual(neg.updated_memory.goals,["direct_employment"]);
assert.deepEqual(neg.updated_memory.known_skills,[]);
assert.ok(neg.updated_memory.excluded_preferences.includes("考研"));
assert.ok(!neg.tool_trace.some(t=>t.tool_name==="search_grad_programs"));
for (const message of ["想了解计算机学院的课","想跨考软件工程"])
  assert.equal((await agentTurn({...req,major_id:"law_2025",message})).updated_memory.major_id,"law_2025");
assert.equal((await agentTurn({...req,message:"我学软件工程"})).updated_memory.major_id,"se_2025");
const first = await agentTurn(req);
const skipped = await agentTurn({...req,message:"按现有信息给我建议",session_memory:first.updated_memory,force_skip_clarify:true});
assert.deepEqual(skipped.follow_up_cards,[]);
assert.ok(skipped.updated_memory.skipped_slots.includes("weekly_hours"));
const hours = await agentTurn({...req,message:"每周10小时",target_slot:"weekly_hours",session_memory:first.updated_memory});
assert.equal(hours.updated_memory.weekly_hours,"10小时");
const pace = await agentTurn({...req,message:"先稳住课内",target_slot:"academic_pace",session_memory:hours.updated_memory});
assert.equal(pace.updated_memory.academic_pace,"先稳住课内");
assert.ok(pace.updated_memory.asked_slots.includes("academic_pace"));
assert.deepEqual(pace.follow_up_cards,[]);
for (const [name,field,key,title] of [["search_labs_hybrid","recommended_labs","lab_id","lab_name"],
  ["search_outlets_hybrid","recommended_outlets","outlet_id","title"]]) {
  const message = name === "search_labs_hybrid" ? "Agent课题组" : "Agent岗位";
  const result = await agentTurn({...req,message},driver(["Agent","深度学习","Agent"].map(query=>({name,arguments:{query,top_k:1}}))));
  assert.equal(new Set(result[field].map(r=>r[key])).size,2);
  assert.deepEqual(result.cited_sources.map(s=>s.title),result[field].map(r=>r[title]));
  assert.equal(result.grounding_audit.checked_evidence_count,2);
}
""")

    def test_offline_storage_status_and_failure_boundary(self):
        self.browser(r"""
delete process.env.NEXT_PUBLIC_STATIC_DEMO;
delete process.env.NEXT_PUBLIC_AGENT_PROXY_URL;
process.env.NEXT_PUBLIC_LLM_PROXY_URL = "https://legacy.test";
const cfg = require("./src/lib/llmClient");
const {api} = require("./src/lib/api");
const {LlmEngineBar} = require("./src/components/AdvisorInsights");
const workspace = require("./src/lib/workspace");
const {ConversationalHubView} = require("./src/components/ConversationalHubView");
const stale = {enabled:true,agentMode:"direct_api",model:"test",baseUrl:"https://old.test",apiKey:"old"};
window.sessionStorage = {getItem:()=>JSON.stringify(stale),setItem(){throw Error("blocked")}};
assert.equal(cfg.agentProxyUrl,"");
assert.equal(cfg.activeAgentMode({...stale,agentMode:"cloud_proxy",baseUrl:"https://legacy.test"}),"offline_hybrid");
assert.equal(cfg.activeAgentMode(stale),"direct_api");
assert.equal(cfg.activeAgentMode({...stale,agentMode:"local_gguf",baseUrl:"http://[::1]:8080/v1"}),"local_gguf");
let resolve;
api.agentStatus = () => new Promise(r=>{resolve=r});
const engine = renderer(LlmEngineBar);
find(engine(),n=>n.type==="button" && n.props.children==="离线混合检索").props.onClick();
resolve({backend_mode:"direct_api"});
await tick();
assert.equal(cfg.activeAgentMode(),"offline_hybrid");
assert.equal(cfg.loadSessionLlmConfig().apiKey,"");
assert.match(find(engine(),n=>n.props.role==="status").props.children,/当前会话仅内存生效/);
assert.ok(find(engine(),n=>n.props.className==="engine-active").props.children.includes("离线混合检索"));
const requests = [];
global.fetch = async (url,opt={}) => { requests.push([url,opt.method || "GET"]); throw Error("missing"); };
await assert.rejects(api.agentTurn(req));
await assert.rejects(api.advisorChat(req));
await assert.rejects(api.advisorInterview({user_input:"测试"}));
workspace.useRemote = () => ({});
let legacy = 0;
api.advisorChat = async () => { legacy++; };
const view = renderer(ConversationalHubView,{profile:{major:"",grade:1,goals:[]},active:true,agentEnabled:true,defaultMode:"chat"});
find(view(),n=>n.props.id==="advisor-message").props.onChange({target:{value:"测试"}});
find(view(),n=>n.props.className==="advisor-composer").props.onSubmit({preventDefault(){}});
await tick();await tick();
assert.equal(legacy,0);
assert.ok(requests.length && requests.every(([url,method])=>method==="GET" && !url.includes("/api/")));
assert.ok(find(view(),n=>n.props.retry && /离线资料/.test(n.props.message)));
""")

    def test_agent_proxy_worker_protocol_and_abort(self):
        self.browser(r"""
process.env.NEXT_PUBLIC_AGENT_PROXY_URL = "https://worker.test";
process.env.NEXT_PUBLIC_LLM_PROXY_URL = "https://legacy.test";
const cfg = require("./src/lib/llmClient");
const {agentClient} = require("./src/lib/adapter/agentClient");
const source = fs.readFileSync("../deploy/llm-proxy/cloudflare-worker.js","utf8");
const worker = (await import("data:text/javascript;base64,"+Buffer.from(source).toString("base64"))).default;
const env = {LLM_BASE_URL:"https://upstream.test/v1",LLM_API_KEY:"stub",ALLOWED_ORIGIN:"https://65481932768624.github.io"};
const request = (path,body,origin=env.ALLOWED_ORIGIN) => new Request("https://worker.test"+path,{
  headers:{Origin:origin},method:"POST",body:JSON.stringify(body)});
const sent = [], upstream = [];
let response = "legacy reply";
global.fetch = async (url,opt={})=>{
  if (!opt.body) return local(url);
  const body = JSON.parse(opt.body);
  if (url==="https://upstream.test/v1/chat/completions") {
    upstream.push(body);
    return Response.json({choices:[{message:{content:response}}]});
  }
  sent.push([url,body]);
  response = JSON.stringify(url.endsWith("/plan") ?
    {action:"call_tools",calls:[{name:"search_labs_hybrid",arguments:{query:"Agent"}}]} :
    {reply:"核对 [E1]",decision_tradeoffs:[]});
  return worker.fetch(request(new URL(url).pathname,body),env);
};
const legacy = {messages:[{role:"user",content:"旧接口"}]};
assert.equal((await worker.fetch(request("/",legacy),env)).status,403);
assert.equal(upstream.length,0);
env.ENABLE_LEGACY_CHAT = "1";
assert.equal((await worker.fetch(request("/",legacy,"https://bad.test"),env)).status,403);
assert.equal((await (await worker.fetch(request("/",legacy),env)).json()).content,response);
assert.equal((await worker.fetch(request("/v1/agent/plan",legacy),env)).status,400);
const result = await agentClient({...req,profile_context:"学号:S20251234，Tel13800000000，年收30万，foo@\u200bexample.org"});
assert.equal(result.backend_mode,"cloud_proxy");
assert.deepEqual(sent.map(a=>a[0]),["https://worker.test/v1/agent/plan","https://worker.test/v1/agent/synthesize"]);
assert.ok(sent[1][1].evidence[0].eid);
assert.doesNotMatch(JSON.stringify({sent,upstream}),/20251234|13800000000|30万|foo@/);
assert.equal(upstream.length,3);
let notify;
const started = new Promise(r=>{notify=r});
global.fetch = (url,opts) => new Promise((resolve,reject)=>{
  notify(opts.signal);
  opts.signal.addEventListener("abort",()=>reject(opts.signal.reason),{once:true});
});
const controller = new AbortController();
const pending = agentClient(req,undefined,controller.signal);
const transport = await started;
controller.abort();
assert.ok(transport.aborted);
await assert.rejects(pending,{name:"AbortError"});
assert.equal(cfg.activeAgentMode(),"cloud_proxy");
""")

    def test_chat_profile_refresh_and_request_cancellation(self):
        self.browser(r"""
const {api} = require("./src/lib/api");
const workspace = require("./src/lib/workspace");
workspace.useRemote = () => ({data:snapshot.majors_catalog});
const {ConversationalHubView} = require("./src/components/ConversationalHubView");
const {FollowUpCardGroup} = require("./src/components/FollowUpCardGroup");
const {agentTurn} = require("./src/lib/static/staticAgentRuntime");
const answer = await agentTurn(req);
const props = {profile:{major:"cs_2025",grade:2,goals:["research_lab"],knownSkills:["Python"]},
  active:true,agentEnabled:true,defaultMode:"chat",onProfile(){},onOpen(){}};
const render = renderer(ConversationalHubView,props);
const submit = text => {
  find(render(),n=>n.props.id==="advisor-message").props.onChange({target:{value:text}});
  find(render(),n=>n.props.className==="advisor-composer").props.onSubmit({preventDefault(){}});
};
const calls = [];
api.agentTurn = async (input,signal) => {calls.push({input,signal}); return answer;};
submit("课题组");
await tick();
props.profile = {major:"se_2025",grade:3,goals:["direct_employment"],knownSkills:["SQL"]};
submit("岗位");
await tick();
assert.deepEqual(calls[1].input.history,[]);
const m = calls[1].input.session_memory;
assert.deepEqual([m.major_id,m.grade,m.goals,m.known_skills],["se_2025",3,["direct_employment"],["SQL"]]);
const group = find(render(),n=>n.type===FollowUpCardGroup);
const follow = group.type(group.props).props.children[0][0];
const card = renderer(follow.type,follow.props);
find(card(),n=>n.type==="input").props.onChange({target:{value:"每周10小时"}});
find(card(),n=>n.type==="form").props.onSubmit({preventDefault(){}});
assert.equal(calls[2].input.target_slot,"weekly_hours");
await tick();
api.agentTurn = (input,signal) => new Promise((resolve,reject)=>{
  calls.push({input,signal});
  signal.addEventListener("abort",()=>reject(signal.reason),{once:true});
});
submit("旧问题");
submit("新问题");
assert.ok(calls[3].signal.aborted);
assert.ok(!calls[4].signal.aborted);
find(render(),n=>n.props.children==="新对话").props.onClick();
assert.ok(calls[4].signal.aborted);
assert.equal(find(render(),n=>n.props.id==="advisor-message").props.value,"");
for (const hook of render.state) hook?.cleanup?.();
assert.ok(calls[4].signal.aborted);
await tick();
""")

    def test_static_runtime_and_ui(self):
        expected = self.turn("Agent课题组和岗位")
        fixture = [expected["recommended_labs"][0]["lab_id"],expected["recommended_outlets"][0]["outlet_id"]]
        script = NODE_SETUP+HOOKS+r"""
const urls = [];
window.setTimeout = setTimeout;
global.fetch = async url => {
  urls.push(url);
  return new Response(fs.readFileSync("public"+url.split("?")[0]));
};
const { staticDemoApi:a } = require("./src/lib/staticDemo");
const { validEndpoint } = require("./src/lib/llmClient");
const { api } = require("./src/lib/api");
const workspace = require("./src/lib/workspace");
const { ConversationalHubView } = require("./src/components/ConversationalHubView");
const { AgentTracePanel } = require("./src/components/AgentTracePanel");
const { FollowUpCardGroup } = require("./src/components/FollowUpCardGroup");
const { DecisionTradeoffCards } = require("./src/components/DecisionTradeoffCards");
const { renderToStaticMarkup:html } = require("react-dom/server");
const { createElement:h } = react;
react.useLayoutEffect = react.useEffect;
workspace.useRemote = key => ({ data:key === "interview-majors" ? snapshot.majors_catalog : undefined });
const req = {major_id:"",grade:1,goals:[],history:[]};
(async()=>{
  assert.ok(validEndpoint("http://localhost:11434/v1"));
  assert.ok(validEndpoint("http://127.0.0.1:8080/v1"));
  assert.ok(!validEndpoint("http://localhost.evil.invalid"));
  assert.ok(!validEndpoint("http://localhost@evil.invalid"));
  await a.agentStatus();
  let intro = await a.advisorInterview({protocol_version:5});
  for(const user_input of ["大二计科","考研","会Python","大模型"]) {
    intro=await a.advisorInterview({protocol_version:5,intake:intro.intake,user_input});
  }
  assert.equal(intro.intake.step,5);
  assert.ok(!urls.some(url=>url.includes("/rag/")));
  const props = {profile:{major:"",grade:1,goals:[],competition:false},active:true,onOpen(){},onProfile(){}};
  const input = tree=>find(tree,n=>n.props.id==="advisor-message");
  assert.ok(!input(renderer(ConversationalHubView,props)()));
  const render=renderer(ConversationalHubView,{...props,defaultMode:"chat",agentEnabled:true});
  const q = "Agent课题组和岗位";
  const result = await a.agentTurn({...req,message:q});
  assert.deepEqual([result.recommended_labs[0].lab_id,result.recommended_outlets[0].outlet_id],fixture);
  assert.equal(result.grounding_audit.status,"passed");
  assert.match(html(h(AgentTracePanel,{answer:result})),/核验通过/);
  assert.match(html(h(DecisionTradeoffCards,{answer:result})),/href="https:/);
  assert.match(html(h(FollowUpCardGroup,{cards:result.follow_up_cards,disabled:false,onChoose(){}})),/每周/);
  const calls = [];
  api.agentTurn = async req => { calls.push(req); return result; };
  input(render()).props.onChange({target:{value:q}});
  find(render(),n=>n.props.className==="advisor-composer").props.onSubmit({preventDefault(){}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.ok(find(render(),n=>n.type===AgentTracePanel));
  const group = find(render(),n=>n.type===FollowUpCardGroup);
  const opt = group.props.cards[0].options[0];
  group.props.onChoose(opt.prompt_text,opt);
  assert.equal(calls[1].session_memory.weekly_hours,"3小时");
  assert.equal(calls[1].selected_option_id,opt.option_id);
  const first = await a.agentTurn({...req,message:"大二软工，会Python，很迷茫"});
  const second = await a.agentTurn({...req,message:"进组做科研",session_memory:first.updated_memory,selected_option_id:"lab"});
  const third = await a.agentTurn({...req,message:"每周 6 小时",session_memory:second.updated_memory,selected_option_id:"regular"});
  assert.equal(third.updated_memory.major_id,"se_2025");
  assert.equal(third.action_taken,"call_tools");
  assert.equal(third.updated_memory.clarify_rounds_used,2);
  assert.equal(urls.filter(u=>u.includes("rag_vectors_i8.bin")).length,1);
})().catch(e=>{ console.error(e); process.exitCode=1; });
"""
        result = subprocess.run(["node","-"],input="const fixture="+json.dumps(fixture)+";\n"+script,
                                encoding="utf8",cwd=ROOT/"frontend",capture_output=True,timeout=45)
        self.assertEqual(result.returncode,0,result.stderr or result.stdout)
