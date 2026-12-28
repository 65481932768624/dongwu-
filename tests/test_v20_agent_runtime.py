"""Offline contract, routing, grounding and browser regression gates."""
import asyncio
from dataclasses import replace
import gzip
import struct

import httpx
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

    def test_index_and_static_budget(self):
        docs = json.loads((OUT / "rag_meta.json").read_text("utf8"))
        self.assertEqual(docs["counts"], dict(lab=1105, outlet=306, company=235, grad=227, competition=175,
                                            major=143, policy=258, calendar=100, direction=60, playbook=6))
        self.assertEqual(len(docs["docs"]), 2615)
        self.assertGreaterEqual(len(self.data.intent_taxonomy["colloquial_synonyms"]), 770)
        self.assertIn(docs["vector_mode"], ("deterministic_concept_512", "bge_small_zh_v1.5"))
        self.assertEqual((OUT / "rag_vectors_i8.bin").stat().st_size, 16+2615*516)
        self.assertLess((OUT / "rag_vectors_i8.bin").stat().st_size, 1_450_000)
        self.assertLess(len(gzip.compress((OUT/"rag_bm25_index.json").read_bytes())), 200000)
        public = ROOT / "frontend/public/data-chunks"
        self.assertEqual((public/"bootstrap.json").stat().st_size, 476998)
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
        self.assertEqual(status["document_count"],2615)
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
  const result = await agentTurn(req,driver(["Agent","深度学习","Agent"].map(query=>({name,arguments:{query,top_k:1}}))));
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
