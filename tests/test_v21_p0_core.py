"""v21.0 P0-Core regression suite: tokenizer, Contextual RAG, soft skills, count_for,
multi-turn topic continuity, Critic anti-false-positive, Hop-2 adaptive retrieval,
MCP tool annotations, and cloud proxy v21 compatibility (Python + Node parity)."""
import asyncio
from contextlib import aclosing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import secrets
import subprocess
import threading
import unittest
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient
import httpx

from backend.app.config import Settings
from backend.app.core.agent_schemas import AgentTurnRequest
from backend.app.core.guardrail import Guardrail
from backend.app.data.rag_store import RagStore
from backend.app.engines.agent_tools.fallback_router import TOPICS, count_for, extract_query_terms
from backend.app.engines.agent_tools.registry import TOOL_ANNOTATIONS, TOOLS, TurnEvidenceWhitelist
from backend.app.engines.rag.hybrid_index import ACADEMIC_BRIDGES, FOCUS, terms
from backend.app.llm.agent_runtime import AgentRuntime
from backend.app.main import create_app
from backend.app.routers.deps import get_data
from scripts.build_rag_index import DATA, IndexSource, OUT, ROOT

if __package__:
    from .test_v4_full_platform import NODE_SETUP
else:
    from test_v4_full_platform import NODE_SETUP

PROXY = ROOT / "deploy" / "llm-proxy"
SITE = "https://65481932768624.github.io"
GAOHONG_ID = "lab_v17_b1_18"


class _ProxyUpstream(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def handle(self):
        try:
            super().handle()
        except (ConnectionResetError, ConnectionAbortedError):
            pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.calls.append((self.path, body))
        if self.path != "/v1/chat/completions":
            self.send_response(404)
            self.end_headers()
            return
        payload = json.loads(body["messages"][1]["content"])
        if "evidence" in payload:
            content = json.dumps(self.server.synth_response, ensure_ascii=False)
        else:
            content = json.dumps(self.server.plan_response, ensure_ascii=False)
        raw = json.dumps({"choices": [{"message": {"content": content}}]}, ensure_ascii=False).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


class V21P0CoreTests(unittest.TestCase):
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

    def run_node(self, body, fixture=None):
        script = (
            "const fixture=" + json.dumps(fixture, ensure_ascii=False) + ";\n"
            + NODE_SETUP
            + r"""
global.fetch = async url => new Response(fs.readFileSync("public" + url.split("?")[0]));
(async () => {
"""
            + body
            + "\n})().catch(e => { console.error(e); process.exitCode = 1; });"
        )
        run = subprocess.run(
            ["node", "-"],
            input=script,
            cwd=ROOT / "frontend",
            capture_output=True,
            encoding="utf8",
            timeout=65,
        )
        self.assertEqual(run.returncode, 0, run.stderr or run.stdout)

    # 1. Tokenization regex + FOCUS purity (Python + TS 100% parity)
    def test_tokenizer_regex_and_focus_purity_both_runtimes(self):
        sample = "我想学3DGS 3D 2D 4D 5G 6G ROS2 C++ C# 408 84 a d g"
        py_tokens = list(terms(sample))
        expected_keep = ["3dgs", "3d", "2d", "4d", "5g", "6g", "ros2", "c++", "c#", "408", "84"]
        for tok in expected_keep:
            self.assertIn(tok, py_tokens, f"Missing token {tok} in {py_tokens}")
        for noise in ("a", "d", "g"):
            self.assertNotIn(noise, py_tokens, f"Single-char noise {noise} leaked into {py_tokens}")
        for polluted in ("计科", "软工", "进组"):
            self.assertNotIn(polluted, FOCUS)
        for concept in ("3dgs", "3d高斯泼溅", "nerf", "vla", "pinn", "单细胞"):
            self.assertIn(concept, FOCUS)
            self.assertIn(concept, ACADEMIC_BRIDGES)

        self.run_node(
            r"""
const { grams, DEFAULT_FOCUS, ACADEMIC_BRIDGES } = require("./src/lib/core/conceptSynonyms");
const tsTokens = grams(fixture.sample);
for (const tok of fixture.expectedKeep) {
  assert.ok(tsTokens.includes(tok), "Missing TS token " + tok + " in " + JSON.stringify(tsTokens));
}
for (const noise of ["a", "d", "g"]) {
  assert.ok(!tsTokens.includes(noise), "TS noise token leaked: " + noise);
}
for (const polluted of ["计科", "软工", "进组"]) {
  assert.equal(Object.hasOwn(DEFAULT_FOCUS, polluted), false);
}
for (const concept of ["3dgs", "3d高斯泼溅", "nerf", "vla", "pinn", "单细胞"]) {
  assert.ok(Object.hasOwn(DEFAULT_FOCUS, concept));
  assert.ok(Object.hasOwn(ACADEMIC_BRIDGES, concept));
}
""",
            dict(sample=sample, expectedKeep=expected_keep),
        )

    # 2. Contextual RAG index + 3DGS / NeRF / VLA / PINN / 单细胞 / 高宏 recall (Python + Node)
    def test_contextual_rag_3dgs_and_frontier_recall_both_runtimes(self):
        bm25 = json.loads((OUT / "rag_bm25_index.json").read_text("utf8"))
        meta = json.loads((OUT / "rag_meta.json").read_text("utf8"))
        gaohong_doc = next(d for d in meta["docs"] if d["entity_id"] == GAOHONG_ID)
        gid = gaohong_doc["doc_id"]
        for token in ("3dgs", "3d", "gaussian", "splatting", "3d高斯泼溅", "高斯泼溅", "高宏", "c#", "pytorch"):
            self.assertIn(gid, bm25["postings"].get(token, []), f"BM25 missing {token} for {GAOHONG_ID}")

        gaohong_queries = [
            "我是大一计科的，我想学3DGS该进哪一个课题组",
            "我想学3DGS进组",
            "3D高斯泼溅课题组",
        ]
        for q in gaohong_queries:
            with self.subTest(query=q):
                res = self.turn(q)
                self.assertTrue(res["recommended_labs"], q)
                self.assertEqual(res["recommended_labs"][0]["lab_id"], GAOHONG_ID, q)
                self.assertEqual(res["recommended_labs"][0]["match_mode"], "exact", q)
                self.assertGreaterEqual(len(res["recommended_labs"]), 2, q)

        # NeRF has 0 literal exact labs -> Hop-2 adjacent recall must still surface 3D/rendering labs (including 高宏).
        nerf = self.turn("我想学NeRF课题组")
        self.assertTrue(nerf["recommended_labs"])
        self.assertEqual(nerf["recommended_labs"][0]["lab_id"], GAOHONG_ID)
        self.assertTrue(all(lab["match_mode"] == "adjacent" for lab in nerf["recommended_labs"]))
        self.assertIn("hop2_expand", [s["stage"] for s in nerf["tool_trace"]])

        # VLA, PINN, 单细胞 frontier recall
        vla = self.turn("我想学VLA具身智能课题组")
        self.assertTrue({"lab_future_ex_025", "lab_scst_ex_048"} & {l["lab_id"] for l in vla["recommended_labs"]})
        pinn = self.turn("我想学PINN物理信息神经网络课题组")
        self.assertTrue({"lab_v17_b1_22", "lab_v17_b2_46"} & {l["lab_id"] for l in pinn["recommended_labs"]})
        sc = self.turn("单细胞测序课题组")
        self.assertTrue(sc["recommended_labs"])

        self.run_node(
            r"""
const { agentTurn } = require("./src/lib/static/staticAgentRuntime");
const baseReq = { major_id: "", grade: 1, goals: [], history: [] };
for (const q of fixture.gaohongQueries) {
  const res = await agentTurn({ ...baseReq, message: q });
  assert.ok(res.recommended_labs.length >= 2, q);
  assert.equal(res.recommended_labs[0].lab_id, fixture.gaohongId, q);
  assert.equal(res.recommended_labs[0].match_mode, "exact", q);
}
const nerf = await agentTurn({ ...baseReq, message: "我想学NeRF课题组" });
assert.ok(nerf.recommended_labs.length > 0);
assert.equal(nerf.recommended_labs[0].lab_id, fixture.gaohongId);
assert.ok(nerf.recommended_labs.every(l => l.match_mode === "adjacent"));
assert.ok(nerf.tool_trace.some(s => s.stage === "hop2_expand"));
""",
            dict(gaohongQueries=gaohong_queries, gaohongId=GAOHONG_ID),
        )

    # 3. Soft known_skills boost, expanded_queries validation, MCP TOOL_ANNOTATIONS
    def test_known_skills_soft_boost_expanded_queries_and_mcp_annotations(self):
        # Student knows Java (not in 高宏's skills) and wants 3DGS -> must NOT be hard-filtered out!
        res = self.turn("我会Java，想学3DGS，推荐课题组")
        self.assertIn("Java", res["updated_memory"]["known_skills"])
        self.assertEqual(res["recommended_labs"][0]["lab_id"], GAOHONG_ID)
        self.assertEqual(res["recommended_labs"][0]["matched_skills"], [])

        # Student knows Python and wants 深度学习 -> Python labs get soft boost & matched_skills populated.
        py_bundle = self.registry.execute("search_labs_hybrid", {"query": "深度学习", "known_skills": ["Python"]})
        self.assertTrue(py_bundle.hit_count)
        self.assertTrue(all("Python" in r["matched_skills"] for r in py_bundle.items))

        # expanded_queries validation (accept <=3 non-empty strings, reject >3 or empty strings)
        valid = self.registry.arguments("search_labs_hybrid", {"query": "3DGS", "expanded_queries": ["三维重建", "实时渲染"]})
        self.assertEqual(valid.expanded_queries, ["三维重建", "实时渲染"])
        for bad in (["a", "b", "c", "d"], [""], [123], "三维重建"):
            with self.assertRaises(ValueError):
                self.registry.arguments("search_labs_hybrid", {"query": "3DGS", "expanded_queries": bad})

        # MCP-compatible TOOL_ANNOTATIONS & /advisor/agent-status tool_descriptors
        self.assertEqual(set(TOOL_ANNOTATIONS), set(TOOLS))
        for name, meta in TOOL_ANNOTATIONS.items():
            for key in ("title", "readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"):
                self.assertIn(key, meta, f"{name} missing {key}")
            self.assertIs(meta["readOnlyHint"], True)
            self.assertIs(meta["destructiveHint"], False)
        status = self.client.get("/api/v1/advisor/agent-status").json()
        self.assertEqual(len(status["tool_descriptors"]), len(TOOLS))
        self.assertEqual({d["name"] for d in status["tool_descriptors"]}, set(TOOLS))
        self.assertIn("readOnlyHint", status["tool_descriptors"][0]["annotations"])

        self.run_node(
            r"""
const { agentTurn } = require("./src/lib/static/staticAgentRuntime");
const { TOOL_ANNOTATIONS, toolKinds, validateCall } = require("./src/lib/static/hybridRag");
const res = await agentTurn({ major_id: "", grade: 1, goals: [], history: [], message: "我会Java，想学3DGS，推荐课题组" });
assert.equal(res.recommended_labs[0].lab_id, fixture.gaohongId);
assert.deepEqual(res.recommended_labs[0].matched_skills, []);
assert.ok(validateCall({ name: "search_labs_hybrid", arguments: { query: "3DGS", expanded_queries: ["三维重建", "实时渲染"] } }, snapshot));
for (const bad of [["a","b","c","d"], [""], [123], "三维重建"]) {
  assert.equal(validateCall({ name: "search_labs_hybrid", arguments: { query: "3DGS", expanded_queries: bad } }, snapshot), undefined);
}
assert.deepEqual(Object.keys(TOOL_ANNOTATIONS).sort(), Object.keys(toolKinds).sort());
""",
            dict(gaohongId=GAOHONG_ID),
        )

    # 4. count_for anti-false-positive + multi-turn active_query_terms continuity (Python + Node)
    def test_count_for_and_multiturn_campus_continuity_both_runtimes(self):
        none_cases = [
            ["推荐三维重建课题组", TOPICS["lab"]], ["推荐二维材料课题组", TOPICS["lab"]],
            ("我是大一计科的，我想学3DGS该进哪一个课题组", TOPICS["lab"]),
            ("这一个课题组怎么样", TOPICS["lab"]),
            ("某一个实验室方向", TOPICS["lab"]),
            ("那一个课题组", TOPICS["lab"]),
            ("每一个导师", TOPICS["lab"]),
            ("唯一一个课题组", TOPICS["lab"]),
            ("5G通信课题组", TOPICS["lab"]),
            ("2D材料课题组", TOPICS["lab"]),
            ("3D高斯泼溅课题组", TOPICS["lab"]),
            ("4D打印实验室", TOPICS["lab"]),
            ("ROS2机器人课题组", TOPICS["lab"]),
            ("408考研专业", TOPICS["grad"]),
            ("84白名单竞赛", TOPICS["competition"]),
            ("3学分的专业课", TOPICS["major"]),
            ("30分钟的行动计划", "任务|行动|小目标|件事儿?|事情|步"),
        ]
        for text, pattern in none_cases:
            self.assertIsNone(count_for(text, pattern), f"False positive count_for on: {text}")
        valid_cases = [
            ["推荐两个3DGS课题组", TOPICS["lab"], 2],
            ("查两个深度学习课题组", TOPICS["lab"], 2),
            ("推荐3个AI课题组", TOPICS["lab"], 3),
            ("这周先干哪两件事最划算？", "任务|行动|小目标|件事儿?|事情|步", 2),
            ("每周6小时分三步推进", "任务|行动|小目标|件事儿?|事情|步", 3),
        ]
        for text, pattern, expected in valid_cases:
            self.assertEqual(count_for(text, pattern), expected, text)

        # Multi-turn: Turn 1 (大一计科 + 3DGS) -> Turn 2 (哪些在未来校区 / 只看未来校区) -> Turn 3 (换话题)
        t1_msg = "我是大一计科的，我想学3DGS该进哪一个课题组"
        t1 = self.turn(t1_msg)
        self.assertIn("3DGS", t1["updated_memory"]["active_query_terms"])
        self.assertEqual(t1["recommended_labs"][0]["lab_id"], GAOHONG_ID)
        for follow in ("哪些在未来校区", "只看未来校区"):
            t2 = self.turn(
                follow,
                session_memory=t1["updated_memory"],
                history=[{"role": "user", "content": t1_msg}],
            )
            self.assertTrue(t2["recommended_labs"], follow)
            self.assertEqual(t2["recommended_labs"][0]["lab_id"], GAOHONG_ID, follow)
            self.assertEqual({l["campus"] for l in t2["recommended_labs"]}, {"未来校区"}, follow)
            self.assertIn("3DGS", t2["updated_memory"]["active_query_terms"])

        # Topic switch clears active_query_terms cleanly
        t3 = self.turn(
            "换个话题，只查上海金融实习企业",
            session_memory=t1["updated_memory"],
            history=[{"role": "user", "content": t1_msg}],
        )
        self.assertNotIn("3DGS", t3["updated_memory"]["active_query_terms"])
        self.assertTrue(t3["matched_companies"])
        self.assertEqual({c["city"] for c in t3["matched_companies"]}, {"上海"})

        self.run_node(
            r"""
const { countFor, topics } = require("./src/lib/static/turnContext");
const { agentTurn } = require("./src/lib/static/staticAgentRuntime");
for (const [text, kind] of fixture.noneChecks) {
  assert.equal(countFor(text, topics[kind] || new RegExp(kind)), undefined, text);
}
for (const [text, kind, expected] of fixture.validChecks) {
  assert.equal(countFor(text, topics[kind] || new RegExp(kind)), expected, text);
}
const baseReq = { major_id: "", grade: 1, goals: [], history: [] };
const t1 = await agentTurn({ ...baseReq, message: fixture.t1Msg });
assert.ok(t1.updated_memory.active_query_terms.includes("3DGS"));
assert.equal(t1.recommended_labs[0].lab_id, fixture.gaohongId);
for (const follow of ["哪些在未来校区", "只看未来校区"]) {
  const t2 = await agentTurn({
    ...baseReq,
    message: follow,
    session_memory: t1.updated_memory,
    history: [{ role: "user", content: fixture.t1Msg }],
  });
  assert.ok(t2.recommended_labs.length > 0, follow);
  assert.equal(t2.recommended_labs[0].lab_id, fixture.gaohongId, follow);
  assert.ok(t2.recommended_labs.every(l => l.campus === "未来校区"), follow);
  assert.ok(t2.updated_memory.active_query_terms.includes("3DGS"));
}
const t3 = await agentTurn({
  ...baseReq,
  message: "换个话题，只查上海金融实习企业",
  session_memory: t1.updated_memory,
  history: [{ role: "user", content: fixture.t1Msg }],
});
assert.ok(!t3.updated_memory.active_query_terms.includes("3DGS"));
assert.ok(t3.matched_companies.length && t3.matched_companies.every(c => c.city === "上海"));
""",
            dict(
                noneChecks=[
                    ["推荐三维重建课题组", "lab"], ["推荐二维材料课题组", "lab"],
                    ["我是大一计科的，我想学3DGS该进哪一个课题组", "lab"],
                    ["这一个课题组怎么样", "lab"],
                    ["某一个实验室方向", "lab"],
                    ["5G通信课题组", "lab"],
                    ["2D材料课题组", "lab"],
                    ["3D高斯泼溅课题组", "lab"],
                    ["4D打印实验室", "lab"],
                    ["ROS2机器人课题组", "lab"],
                    ["408考研专业", "grad"],
                    ["84白名单竞赛", "competition"],
                    ["30分钟的行动计划", "任务|行动|小目标|件事儿?|事情|步"],
                ],
                validChecks=[
                    ["推荐两个3DGS课题组", "lab", 2],
                    ["查两个深度学习课题组", "lab", 2],
                    ["推荐3个AI课题组", "lab", 3],
                    ["这周先干哪两件事最划算？", "任务|行动|小目标|件事儿?|事情|步", 2],
                ],
                t1Msg=t1_msg,
                gaohongId=GAOHONG_ID,
            ),
        )

    # 5. Critic anti-false-positive with zero-hallucination floor preserved (Python + Node)
    def test_critic_false_positives_and_hallucination_floor_both_runtimes(self):
        bundle = self.registry.execute("search_labs_hybrid", {"query": "3DGS", "top_k": 1})
        self.assertEqual(bundle.evidence[0].entity_id, GAOHONG_ID)
        title = bundle.evidence[0].title

        # Pass cases (no false positives)
        for text, kwargs in [
            ("导师是高宏老师 [E1]。", {}),
            ("导师是高宏老师的团队 [E1]。", {}),
            ("导师是高宏副教授 [E1]。", {}),
            ("每周6小时，分3天推进 [E1]。", {"weekly_hours_budget": 6}),
            ("可用90分钟学C++ [E1]。", {"weekly_hours_budget": 6}),
            ("课题组是高宏课题组 [E1]。", {}),
            (f"你是计算机科学与技术专业，推荐{title} [E1]。", {"context_majors": ["计算机科学与技术"]}),
            ("可用90分钟学C++，30分钟看论文 [E1]。", {}),
            ("每周6小时，分3天推进，每次可用90分钟学C++，30分钟复现 [E1]。", {"weekly_hours_budget": 6}),
            ("且这些是导师/课题组信息，所有导师方向须以学院正式通知和导师本人确认为准 [E1]。", {}),
            ("作为青年导师可备选，未来校区这几位老师、四位老师与年轻导师均可核查 [E1]。", {}),
            ("每周 6 小时是上限，可用 2 小时查证官网与阅读论文 [E1]。", {"weekly_hours_budget": 6}),
            ("大二同时想进课题组和找实习，先以进课题组为主，便于兼顾课题组，继续留在课题组，可联系课程老师或本科生导师 [E1]。", {}),
            ("本轮只有课题组条目，苏大现有课题组方向参考：高宏课题组：聚焦3DGS实时渲染与空间交互 [E1]。", {}),
            ("课题组：暂未查到直接命中该方向的校内条目 [E1]。", {}),
            ("根据苏州大学计算机科学与技术学院公开方向，推荐高宏课题组 [E1]。", {"context_majors": ["计算机科学与技术"]}),
            ("本周 6 小时安排（建议分 3 次，每次 2 小时），第 1 小时打基础，第 6 小时复盘，第 1 天（1.5 小时）配环境，第 2 天花 30 分钟浏览课题组方向，按 2+2+2 分三天且卡住超过 15 分钟先跳过 [E1]。", {"weekly_hours_budget": 6}),
        ]:
            out, audit = self.critic.check(text, bundle.whitelist_delta, **kwargs)
            self.assertEqual(audit.status, "passed", (text, audit.issues))
            self.assertEqual(audit.issues, [], text)
            self.assertEqual(out, text)

        grad_bundle = self.registry.execute("search_grad_programs", {"uses_408": True, "top_k": 3})
        out_g, audit_g = self.critic.check(
            "根据苏州大学计算机科学与技术学院招生目录，以下方向初试考408 [E1]。",
            grad_bundle.whitelist_delta,
            context_majors=["计算机科学与技术"],
        )
        self.assertEqual(audit_g.status, "passed", audit_g.issues)
        self.assertEqual(out_g, "根据苏州大学计算机科学与技术学院招生目录，以下方向初试考408 [E1]。")

        # Paraphrased policy numbers that ARE present in evidence must pass; unverified ones must still fail
        policy_bundle = self.registry.execute("lookup_policy_clauses", {"query": "当兵入伍 保留学籍 学费补偿 考研加10分", "top_k": 4})
        paraphrased_ok = "退役后3年内考研初试可加10分，享受学费补偿最高20000元，国家助学金3700元/年 [E1][E4]。"
        out_p, audit_p = self.critic.check(paraphrased_ok, policy_bundle.whitelist_delta)
        self.assertEqual(audit_p.status, "passed", audit_p.issues)
        self.assertEqual(out_p, paraphrased_ok)

        # Explicit competition alias recall bypasses major filter and includes 西门子杯 + 电赛 in both runtimes
        comp_bundle = self.registry.execute(
            "search_competitions_hybrid",
            {"major_id": "eie_2025", "query": "西门子杯和全国大学生电子设计竞赛", "top_k": 5},
        )
        comp_ids = {item["comp_id"] for item in comp_bundle.items}
        self.assertIn("comp_siemens", comp_ids)
        self.assertTrue(any("nuedc" in cid or "电子设计" in item["name"] for cid, item in zip(comp_ids, comp_bundle.items)))

        # Verified major plan evidence carries graduation credits + CCF CSP requirement, and Critic accepts paraphrased 161学分 while rejecting 160学分
        major_bundle = self.registry.execute("query_major_plan", {"major_id": "cs_2025"})
        self.assertIn("161", major_bundle.evidence[0].snippet)
        self.assertIn("CCF CSP", major_bundle.evidence[0].snippet)
        ok_major, audit_major = self.critic.check("计科2025级毕业总学分为161学分，必修131学分，CCF CSP成绩≥200分合格 [E1]。", major_bundle.whitelist_delta)
        self.assertEqual(audit_major.status, "passed", audit_major.issues)
        self.assertEqual(ok_major, "计科2025级毕业总学分为161学分，必修131学分，CCF CSP成绩≥200分合格 [E1]。")
        _, bad_major = self.critic.check("计科2025级毕业总学分为160学分 [E1]。", major_bundle.whitelist_delta)
        self.assertIn("UNVERIFIED_NUMBER", [i.code for i in bad_major.issues])

        # Fail cases (hallucinations MUST still be caught!)
        for text, expected_code, kwargs in [
            ("导师是李明老师 [E1]。", "INVENTED_ADVISOR", {}),
            ("导师：李明 [E1]。", "INVENTED_ADVISOR", {}),
            ("课题组：量子光速飞船实验室 [E1]。", "UNGROUNDED_ENTITY", {}),
            ("齐进老师建议进组 [E1]。", "INVENTED_ADVISOR", {}),
            ("李明老师建议进组 [E1]。", "INVENTED_ADVISOR", {}),
            ("你是软件工程专业，推荐高宏课题组 [E1]。", "UNGROUNDED_ENTITY", {"context_majors": ["计算机科学与技术"]}),
            ("每次 8 小时学习深度学习 [E1]。", "UNVERIFIED_NUMBER", {"weekly_hours_budget": 6}),
            ("保研要求绩点3.8，分数线380分 [E1]。", "UNVERIFIED_NUMBER", {"weekly_hours_budget": 6}),
            ("毕业需要160学分，奖学金5000元 [E1]。", "UNVERIFIED_NUMBER", {"weekly_hours_budget": 6}),
            ("公示7天内提交申请 [E1]。", "UNVERIFIED_NUMBER", {"weekly_hours_budget": 6}),
        ]:
            out, audit = self.critic.check(text, bundle.whitelist_delta, **kwargs)
            self.assertIn(expected_code, [i.code for i in audit.issues], (text, audit.issues))
            self.assertNotEqual(audit.status, "passed", text)

        failures = ["导师是高宏教授", "导师是高宏研究员", "学分认定周期为3天", "学院规定每周请假7天",
                    "保研面试限时90分钟", "计算机科学与技术专业可免修微积分"]
        for claim in failures:
            with self.subTest(claim=claim):
                _, audit = self.critic.check(claim + " [E1]。", bundle.whitelist_delta,
                                             context_majors=["计算机科学与技术"], weekly_hours_budget=6)
                self.assertNotEqual(audit.status, "passed")

        # End-to-end runtime automatically injects student's major_name + weekly_hours_num into Critic!
        plan = {"action": "call_tools", "calls": [{"name": "search_labs_hybrid", "arguments": {"query": "3DGS", "top_k": 1}}]}
        synth = {
            "reply": f"你是计算机科学与技术专业，导师是高宏老师，推荐{title} [E1]。每周6小时，分3天推进，每次可用90分钟学C++。",
            "decision_tradeoffs": [],
        }
        with patch.object(self.runtime.client, "mode", "cloud_api"), patch.object(
            self.runtime.client, "complete", new=AsyncMock(side_effect=[plan, synth])
        ):
            res = self.turn("我是大一计科的，每周6小时，我想学3DGS该进哪一个课题组")
        self.assertEqual(res["grounding_audit"]["status"], "passed", res["grounding_audit"])
        self.assertIn("计算机科学与技术专业", res["reply"])
        self.assertIn("高宏老师", res["reply"])
        self.assertIn("90分钟", res["reply"])
        self.assertNotIn("相关方向专业", res["reply"])

        # Natural weekly study plan (without explicit task count) MUST preserve cloud prose & cloud backend_mode
        weekly_synth = {
            "reply": f"本周 6 小时安排（建议分 3 次，每次 2 小时），先围绕{title} [E1] 推进，花 30 分钟浏览方向细节。",
            "decision_tradeoffs": [],
        }
        with patch.object(self.runtime.client, "mode", "cloud_api"), patch.object(
            self.runtime.client, "complete", new=AsyncMock(side_effect=[plan, weekly_synth])
        ):
            w_res = self.turn("我每周有6小时，给我安排一个本周学习计划，想学3DGS", major_id="cs_2025", grade=2)
        self.assertEqual(w_res["backend_mode"], "cloud_api", w_res["grounding_audit"])
        self.assertEqual(w_res["grounding_audit"]["status"], "passed", w_res["grounding_audit"])
        self.assertIn("每次 2 小时", w_res["reply"])
        w_prop = next(p for p in w_res["action_proposals"] if p["kind"] == "weekly_plan")
        self.assertEqual(w_prop["preview"]["total_minutes"], 360)

        self.run_node(
            r"""
const { groundingCritic } = require("./src/lib/core/groundingCritic");
const { agentTurn } = require("./src/lib/static/staticAgentRuntime");
const { loadRagChunks } = require("./src/lib/static/ragChunks");
const assets = await loadRagChunks();
const evidence = [{
  eid: "E1", entity_type: "lab", entity_id: fixture.gaohongId, title: fixture.title,
  snippet: "未来科学与工程学院 · 高宏 · 3D高斯泼溅(3DGS)与实时渲染",
  source_url: "https://web.suda.edu.cn/gaohong/", confidence_status: "已核实", collected_at: "2026-12-26",
  advisor_name: "高宏", advisor_title: "副教授", public_email: "gaohong@suda.edu.cn",
}];
for (const claim of fixture.failures) {
  const ctx = { majorNames: ["计算机科学与技术"], weeklyHoursBudget: 6 };
  assert.notEqual(groundingCritic(claim + " [E1]。", evidence, assets.docs, "", ctx).audit.status, "passed", claim);
}
for (const [text, ctx] of fixture.passCases) {
  const { reply, audit } = groundingCritic(text, evidence, assets.docs, "", ctx);
  assert.equal(audit.status, "passed", text + " -> " + JSON.stringify(audit.issues));
  assert.equal(reply, text);
}
for (const [text, code, ctx] of fixture.failCases) {
  const { audit } = groundingCritic(text, evidence, assets.docs, "", ctx);
  assert.ok(audit.issues.some(i => i.code === code), text + " expected " + code + " got " + JSON.stringify(audit.issues));
}
const weeklyOut = await agentTurn(
  { major_id: "cs_2025", grade: 2, goals: [], history: [], message: "我每周有6小时，给我安排一个本周学习计划，想学3DGS" },
  {
    mode: "cloud_proxy",
    model: "deepseek-chat",
    async request(stage) {
      if (stage === "plan") {
        return { action: "call_tools", calls: [{ name: "search_labs_hybrid", arguments: { query: "3DGS", top_k: 1 } }] };
      }
      return { reply: `本周 6 小时安排（建议分 3 次，每次 2 小时），先围绕${fixture.title} [E1] 推进，花 30 分钟浏览方向细节。`, decision_tradeoffs: [] };
    },
  },
);
assert.equal(weeklyOut.backend_mode, "cloud_proxy", JSON.stringify(weeklyOut.grounding_audit));
assert.equal(weeklyOut.grounding_audit.status, "passed", JSON.stringify(weeklyOut.grounding_audit));
assert.ok(weeklyOut.reply.includes("每次 2 小时"));
assert.equal(weeklyOut.action_proposals.find(p => p.kind === "weekly_plan").preview.total_minutes, 360);
""",
            dict(
                gaohongId=GAOHONG_ID,
                title=title,
                failures=failures,
                passCases=[
                    ["导师是高宏老师 [E1]。", {}],
                    ["导师是高宏老师的团队 [E1]。", {}],
                    ["导师是高宏副教授 [E1]。", {}],
                    ["每周6小时，分3天推进 [E1]。", {"weeklyHoursBudget": 6}],
                    ["可用90分钟学C++ [E1]。", {"weeklyHoursBudget": 6}],
                    ["课题组是高宏课题组 [E1]。", {}],
                    [f"你是计算机科学与技术专业，推荐{title} [E1]。", {"majorNames": ["计算机科学与技术"]}],
                    ["每周6小时，分3天推进，每次可用90分钟学C++，30分钟复现 [E1]。", {"weeklyHoursBudget": 6}],
                    ["且这些是导师/课题组信息，所有导师方向须以学院正式通知和导师本人确认为准 [E1]。", {}],
                    ["作为青年导师可备选，未来校区这几位老师、四位老师与年轻导师均可核查 [E1]。", {}],
                    ["每周 6 小时是上限，可用 2 小时查证官网与阅读论文 [E1]。", {"weeklyHoursBudget": 6}],
                    ["大二同时想进课题组和找实习，先以进课题组为主，便于兼顾课题组，继续留在课题组，可联系课程老师或本科生导师 [E1]。", {}],
                    ["本轮只有课题组条目，苏大现有课题组方向参考：高宏课题组：聚焦3DGS实时渲染与空间交互 [E1]。", {}],
                    ["课题组：暂未查到直接命中该方向的校内条目 [E1]。", {}],
                    ["根据苏州大学计算机科学与技术学院公开方向，推荐高宏课题组 [E1]。", {"majorNames": ["计算机科学与技术"]}],
                    ["本周 6 小时安排（建议分 3 次，每次 2 小时），第 1 小时打基础，第 6 小时复盘，第 1 天（1.5 小时）配环境，第 2 天花 30 分钟浏览课题组方向，按 2+2+2 分三天且卡住超过 15 分钟先跳过 [E1]。", {"weeklyHoursBudget": 6}],
                ],
                failCases=[
                    ["导师是李明老师 [E1]。", "INVENTED_ADVISOR", {}],
                    ["导师：李明 [E1]。", "INVENTED_ADVISOR", {}],
                    ["课题组：量子光速飞船实验室 [E1]。", "UNGROUNDED_ENTITY", {}],
                    ["齐进老师建议进组 [E1]。", "INVENTED_ADVISOR", {}],
                    ["你是软件工程专业，推荐高宏课题组 [E1]。", "UNGROUNDED_ENTITY", {"majorNames": ["计算机科学与技术"]}],
                    ["每次 8 小时学习深度学习 [E1]。", "UNVERIFIED_NUMBER", {"weeklyHoursBudget": 6}],
                    ["保研要求绩点3.8，分数线380分 [E1]。", "UNVERIFIED_NUMBER", {"weeklyHoursBudget": 6}],
                    ["公示7天内提交申请 [E1]。", "UNVERIFIED_NUMBER", {"weeklyHoursBudget": 6}],
                ],
            ),
        )

    # 6. Two-hop adaptive retrieval (0 extra LLM calls) + strong model query/expanded_queries preservation
    def test_hop2_exact_adjacent_and_model_query_preservation_both_runtimes(self):
        # Multi-turn follow-up where cloud model rewrites query + provides expanded_queries:
        # runtime MUST preserve model's query & expanded_queries while calibrating campus="未来校区".
        t1 = self.turn("我是大一计科的，我想学3DGS该进哪一个课题组")
        plan = {
            "action": "call_tools",
            "calls": [{
                "name": "search_labs_hybrid",
                "arguments": {
                    "query": "3DGS",
                    "expanded_queries": ["三维重建 机器视觉", "具身智能 空间交互"],
                    "top_k": 3,
                },
            }],
        }
        synth = {"reply": "优先看直接对口的高宏课题组 [E1]，邻近过渡可看 [E2] 和 [E3]。", "decision_tradeoffs": []}
        with patch.object(self.runtime.client, "mode", "cloud_api"), patch.object(
            self.runtime.client, "complete", new=AsyncMock(side_effect=[plan, synth])
        ) as mock_llm:
            res = self.turn(
                "只看未来校区",
                session_memory=t1["updated_memory"],
                history=[{"role": "user", "content": "我是大一计科的，我想学3DGS该进哪一个课题组"}],
            )
        # Strictly 2 LLM calls total (1 plan + 1 synthesize, 0 extra LLM round-trip for Hop-2!)
        self.assertEqual(mock_llm.await_count, 2)
        synth_payload = mock_llm.await_args_list[1].args[1]
        levels = [e["match_level"] for e in synth_payload["evidence"]]
        self.assertEqual(levels[0], "exact")
        self.assertIn("adjacent", levels)
        self.assertEqual(res["recommended_labs"][0]["lab_id"], GAOHONG_ID)
        self.assertEqual({l["campus"] for l in res["recommended_labs"]}, {"未来校区"})
        hop2_steps = [s for s in res["tool_trace"] if s["stage"] == "hop2_expand"]
        self.assertEqual(len(hop2_steps), 1)
        self.assertIn("三维重建 机器视觉", hop2_steps[0]["arguments_preview"]["expanded_queries"])

        self.run_node(
            r"""
const { agentTurn } = require("./src/lib/static/staticAgentRuntime");
const baseReq = { major_id: "", grade: 1, goals: [], history: [] };
const t1 = await agentTurn({ ...baseReq, message: "我是大一计科的，我想学3DGS该进哪一个课题组" });
let llmCalls = 0;
let synthPayload = null;
const driver = {
  mode: "cloud_proxy",
  model: "DeepSeek-v4.1-flash-1017",
  async request(stage, payload) {
    llmCalls++;
    if (stage === "plan") {
      return {
        action: "call_tools",
        calls: [{
          name: "search_labs_hybrid",
          arguments: { query: "3DGS", expanded_queries: ["三维重建 机器视觉", "具身智能 空间交互"], top_k: 3 },
        }],
      };
    }
    synthPayload = payload;
    return { reply: "直接对口推荐 [E1]，邻近过渡可看 [E2] 和 [E3]。" };
  },
};
const t2 = await agentTurn({
  ...baseReq,
  message: "只看未来校区",
  session_memory: t1.updated_memory,
  history: [{ role: "user", content: "我是大一计科的，我想学3DGS该进哪一个课题组" }],
}, driver);
assert.equal(llmCalls, 2);
assert.equal(t2.recommended_labs[0].lab_id, fixture.gaohongId);
assert.ok(t2.recommended_labs.every(l => l.campus === "未来校区"));
assert.equal(synthPayload.evidence[0].match_level, "exact");
assert.ok(synthPayload.evidence.some(e => e.match_level === "adjacent"));
assert.ok(t2.tool_trace.some(s => s.stage === "hop2_expand"));
""",
            dict(gaohongId=GAOHONG_ID),
        )

    def test_lab_evidence_and_ranking_parity(self):
        cases = [
            ("高宏的研究方向", [GAOHONG_ID]),
            ("黄河的研究方向", ["lab_scst_01", "lab_oese_ex_005"]),
            ("光电科学与工程学院黄河的研究方向", ["lab_oese_ex_005"]),
            ("对比高宏和黄河老师的课题组", [GAOHONG_ID, "lab_scst_01", "lab_oese_ex_005"]),
            ("推荐深度学习课题组", None),
            ("5G通信课题组", None), ("单细胞", None), ("RAG课题组", None),
            ("推荐两个3DGS课题组", None), ("NeRF课题组", None),
        ]
        fixtures = []
        for message, ids in cases:
            result = self.turn(message)
            labs = result["recommended_labs"]
            with self.subTest(message=message):
                if ids:
                    self.assertCountEqual([l["lab_id"] for l in labs], ids)
                if message == "单细胞":
                    self.assertIn(message, result["updated_memory"]["active_query_terms"])
                if message.startswith("推荐两个"):
                    self.assertEqual(len(labs), 2)
                if "深度学习" in message:
                    self.assertGreaterEqual(len(labs), 2)
                for term in ("5G", "单细胞"):
                    if term in message:
                        self.assertTrue(any(l["match_mode"] == "exact" for l in labs))
                        for lab in labs:
                            if lab["match_mode"] == "exact":
                                self.assertIn(term.lower(), lab["matched_excerpt"].lower())
                for lab in labs:
                    self.assertIn(lab["retrieval_hop"], (1, 2))
                    self.assertTrue(lab["matched_field"] and lab["matched_excerpt"])
                if "NeRF" in message:
                    self.assertIn("无直接命中", result["reply"])
            fixtures.append([message, [[l["lab_id"], l["match_mode"], l.get("retrieval_hop"),
                                       l.get("matched_field"), l.get("matched_excerpt")] for l in labs]])
        self.run_node(r"""
const { agentTurn } = require("./src/lib/static/staticAgentRuntime");
for (const [message, expected] of fixture) {
  const res = await agentTurn({ major_id:"", grade:1, goals:[], history:[], message });
  assert.deepEqual(res.recommended_labs.map(l => [l.lab_id,l.match_mode,l.retrieval_hop,l.matched_field,l.matched_excerpt]), expected, message);
  if (message === "单细胞") assert.ok(res.updated_memory.active_query_terms.includes(message));
  if (message.includes("NeRF")) assert.match(res.reply, /无直接命中/);
}
""", fixtures)

    def test_skill_boundaries_both_runtimes(self):
        skills = ["C", "R", "C++", "C#"]
        bundle = self.registry.execute("search_labs_hybrid", {"query": "", "known_skills": skills})
        self.assertEqual(len(bundle.items), 0)
        for text, expected in [("C++ PyTorch Transformer", ["C++"]), ("C# R", ["R", "C#"]), ("C", ["C"])]:
            from backend.app.engines.rag.hybrid_index import skill_matches
            self.assertEqual([s for s in skills if skill_matches(s, text)], expected)
        self.run_node(r"""
const { executeTool, skillMatches } = require("./src/lib/static/hybridRag");
const assets = await require("./src/lib/static/ragChunks").loadRagChunks();
const b = await executeTool({name:"search_labs_hybrid",arguments:{query:"",known_skills:fixture}},snapshot,assets);
assert.equal(b.items.length,0);
assert.deepEqual(fixture.filter(s=>skillMatches(s,"C++ PyTorch Transformer")),["C++"]);
assert.deepEqual(fixture.filter(s=>skillMatches(s,"C# R")),["R","C#"]);
assert.deepEqual(fixture.filter(s=>skillMatches(s,"C")),["C"]);
""", skills)

    def test_hard_slots_and_model_drift_both_runtimes(self):
        cases = [
            (["3DGS课题组", "只看未来校区", "推荐两个课题组"], "3DGS", "", []),
            (["3DGS课题组", "不是3DGS，是NeRF"], "NeRF", "", []),
            (["3DGS课题组", "不是3DGS，是NeRF"], "NeRF", "NeRF", ["3DGS", "法学"]),
            (["3DGS课题组", "只看未来校区"], "3DGS", "机器视觉", ["机器视觉"]),
            (["3DGS课题组", "图神经网络课题组"], "图神经网络", "3DGS", ["3DGS"]),
            (["3DGS课题组", "换个话题，查VLA课题组"], "VLA", "3DGS", ["3DGS"]),
        ]
        fixtures = []
        for messages, topic, rewrite, expansions in cases:
            memory = {}
            for message in messages[:-1]:
                memory = self.turn(message, session_memory=memory)["updated_memory"]
            plan = {"action": "call_tools", "calls": [{"name": "search_labs_hybrid", "arguments": {
                "query": rewrite, "expanded_queries": expansions, "known_skills": ["R"]}}]}
            if rewrite:
                with patch.object(self.runtime.client, "mode", "cloud_api"), patch.object(
                    self.runtime.client, "complete", new=AsyncMock(side_effect=[plan, {"reply": "参考 [E1]。"}])
                ):
                    result = self.turn(messages[-1], session_memory=memory)
            else:
                result = self.turn(messages[-1], session_memory=memory)
            labs = result["recommended_labs"]
            with self.subTest(messages=messages, rewrite=rewrite):
                state = result["updated_memory"]
                if rewrite:
                    self.assertEqual(result["model_used"], self.runtime.client.settings.agent_model)
                executed = next(s for s in result["tool_trace"] if s["stage"] == "tool_exec")
                self.assertIn(topic.lower(), executed["arguments_preview"]["query"].lower())
                self.assertIn(topic.lower(), [t.lower() for t in state["active_query_terms"]])
                if "不是" in messages[-1]:
                    self.assertIn("3dgs", [t.lower() for t in state["excluded_terms"]])
                    self.assertTrue(all(l["lab_id"] != GAOHONG_ID for l in labs))
                if "只看未来校区" in messages:
                    self.assertEqual(state["active_campus"], "未来校区")
                    self.assertTrue(labs)
                    self.assertTrue(all(l["campus"] == "未来校区" or "未来校区" in l["secondary_campuses"] for l in labs))
                    self.assertEqual(labs[0]["lab_id"], GAOHONG_ID)
                else:
                    self.assertNotIn("3dgs", str(state["active_query_terms"]).lower())
                    self.assertFalse(any(l["lab_id"] == GAOHONG_ID and l["match_mode"] == "exact" for l in labs))
                for step in result["tool_trace"]:
                    if step["stage"] in ("tool_exec", "hop2_expand"):
                        preview = step["arguments_preview"]
                        self.assertNotRegex(str([preview.get("query"), preview.get("expanded_queries")]),
                                            "法学|机器视觉" + ("|(?i:3dgs)" if topic != "3DGS" else ""))
            fixtures.append([messages, topic, plan if rewrite else None, [l["lab_id"] for l in labs]])
        self.run_node(r"""
const {agentTurn} = require("./src/lib/static/staticAgentRuntime");
for (const [messages,topic,plan,expected] of fixture) {
  let memory = {}, res;
  for (const message of messages) {
    const driver = plan && message === messages.at(-1) ? {mode:"cloud_proxy", model:"test",
      async request(stage){return stage === "plan" ? plan : {reply:"参考 [E1]。"};}} : undefined;
    res = await agentTurn({major_id:"",grade:1,goals:[],history:[],message,session_memory:memory},driver);
    memory = res.updated_memory;
  }
  assert.ok(res.tool_trace.some(s=>s.stage==="tool_exec" && s.arguments_preview.query.toLowerCase().includes(topic.toLowerCase())));
  assert.ok(memory.active_query_terms.some(t=>t.toLowerCase() === topic.toLowerCase()), messages);
  if (messages.includes("只看未来校区")) assert.equal(memory.active_campus,"未来校区");
  if (messages.at(-1).includes("不是")) assert.ok(memory.excluded_terms.some(t=>t.toLowerCase()==="3dgs"));
  if(topic!=="3DGS") assert.ok(!memory.active_query_terms.join(" ").toLowerCase().includes("3dgs"));
  for(const step of res.tool_trace.filter(s=>["tool_exec","hop2_expand"].includes(s.stage))){
    const {query,expanded_queries}=step.arguments_preview;
    assert.doesNotMatch(JSON.stringify([query,expanded_queries]),topic==="3DGS"?/法学|机器视觉/:/法学|机器视觉|3dgs/i);
  }
  assert.deepEqual(res.recommended_labs.map(l=>l.lab_id),expected,messages.join(" "));
}
""", fixtures)

    def test_proxy_header_isolation(self):
        from backend.app.llm.model_client import ModelClient
        client = ModelClient(Settings(_env_file=None, agent_backend="cloud_proxy",
            agent_base_url="https://proxy.example/v1", agent_api_key=secrets.token_hex(),
            agent_embed_base_url="https://embedding.example/v1", agent_embed_api_key=secrets.token_hex()))
        seen = []
        async def post(url, **kwargs):
            seen.append(kwargs["headers"])
            return httpx.Response(200, json={"data": [{"embedding": [1]}]}, request=httpx.Request("POST", url))
        async def exercise():
            with patch.object(client, "_http_client") as http:
                http.return_value.post = post
                await client.complete("plan", {"message": "3DGS"})
                await client.embedding("3DGS")
        asyncio.run(exercise())
        self.assertIn("X-Soopath-Proxy-Key", seen[0])
        self.assertNotIn("X-Soopath-Proxy-Key", seen[1])

    def test_release_entrypoints(self):
        subprocess.run(["node", str(PROXY / "build.mjs")], cwd=ROOT, check=True)
        self.run_node(r"""
const { randomUUID } = require("node:crypto");
const proxy = "../deploy/llm-proxy/";
const shared = randomUUID(), upstream = randomUUID();
const env = {LLM_BASE_URL:"https://mock.example/v1", LLM_API_KEY:upstream, PROXY_SHARED_SECRET:shared,
  RATE_LIMIT_PER_MIN:"8", DAILY_MAX_REQUESTS:"5", ALLOWED_ORIGIN:fixture};
let output = {reply:"OK"};
global.fetch = async (url,init) => {
  assert.equal(new Headers(init.headers).get("authorization"),"Bearer "+upstream);
  assert.ok(!new Headers(init.headers).has("X-Soopath-Proxy-Key"));
  return Response.json({choices:[{message:{content:JSON.stringify(output)}}]});
};
Object.assign(process.env,env);
for (const target of ["aliyun-fc","tencent-scf","agent_proxy_core.mjs","cloudflare-worker.js"]) {
  const fn = target.endsWith("js") ? (await import(proxy+target)).default.fetch :
    Object.values(require(proxy+target+"/.bundle/index.js"))[0];
  async function send(headers, method="POST"){
    const path="/v1/agent/synthesize";
    const body=method==="POST"?JSON.stringify({message:"查询",evidence:[{eid:"E1",title:"t",snippet:"s"}]}):undefined;
    if(target.endsWith("js")){
      const r=await fn(new Request("https://proxy.example"+path,{method,headers,body}),env);
      return [r.status,await r.text()];
    }
    const r=await fn({httpMethod:method,path,headers,body});
    return [r.statusCode,r.body];
  }
  const key={"X-Soopath-Proxy-Key":shared}, pages={Origin:fixture};
  output={reply:"OK"};
  assert.equal((await send({}))[0],403,target);
  assert.equal((await send({Authorization:"Bearer "+shared}))[0],200,target);
  assert.equal((await send(key))[0],200,target);
  assert.equal((await send({...key,Origin:"https://bad.example"}))[0],403,target);
  assert.equal((await send(pages))[0],200,target);
  assert.equal((await send(pages,"OPTIONS"))[0],204,target);
  output={reply:"bad",decision_tradeoffs:[{}]};
  assert.equal((await send(pages))[0],502,target);
  output={reply:"OK"};
  assert.equal((await send(pages))[0],200,target);
  assert.equal(JSON.parse((await send(pages))[1]).budget_exhausted,true,target);
  for(let n=0;n<2;n++) await send(pages);
  assert.equal(JSON.parse((await send(pages))[1]).rate_limited,true,target);
}
""", SITE)
        source = (PROXY / "agent_proxy_core.mjs").read_bytes()
        for path in ("cloudflare-worker.js", "aliyun-fc/.bundle/agent_proxy_core.mjs", "tencent-scf/.bundle/agent_proxy_core.mjs"):
            self.assertTrue(source == (PROXY / path).read_bytes(), path)

    # 7. Cloud proxy v21 fixes: reply-only synthesis (no 502), PROXY_SHARED_SECRET (no 403), v21 fields & Spotlighting
    def test_cloud_proxy_v21_reply_only_shared_secret_and_protocol_sync(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), _ProxyUpstream)
        server.calls = []
        server.plan_response = {
            "action": "call_tools",
            "calls": [{"name": "search_labs_hybrid", "arguments": {"query": "3DGS", "expanded_queries": ["三维重建"], "top_k": 3}}],
        }
        # Intentionally omit decision_tradeoffs to verify 502 bug is fixed!
        server.synth_response = {"reply": "优先看以人为本智能人机交互与XR具身智能课题组（高宏课题组）[E1]。"}
        self.addCleanup(server.server_close)
        thread = threading.Thread(target=server.serve_forever, args=(0.05,), daemon=True)
        thread.start()
        self.addCleanup(server.shutdown)

        shared_secret = "soopath-srv-" + secrets.token_hex(12)
        env = {k: v for k, v in os.environ.items()
               if not k.startswith(("LLM_", "EMBED_", "BUDGET_", "DAILY_", "PROXY_"))
               and k not in ("ALLOWED_ORIGIN", "ALLOW_ORIGINLESS_REQUESTS", "RATE_LIMIT_PER_MIN")}
        env.update(
            LLM_BASE_URL=f"http://127.0.0.1:{server.server_port}/v1",
            LLM_API_KEY="upstream-test-token",
            DEFAULT_MODEL="DeepSeek-v4.1-flash-1017",
            PROXY_SHARED_SECRET=shared_secret,
            PYTHONIOENCODING="utf-8",
        )
        proc = subprocess.Popen(
            ["node", "deploy/llm-proxy/local-server.mjs", "--port", "0"],
            cwd=ROOT,
            env=env,
            encoding="utf8",
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )

        def stop():
            if proc.poll() is None:
                proc.terminate()
            proc.communicate(timeout=5)

        self.addCleanup(stop)
        proxy_url = proc.stdout.readline().strip()
        self.assertTrue(proxy_url.startswith("http://127.0.0.1:"), proc.stderr.read() if proc.poll() else "proxy failed")

        with httpx.Client(timeout=10, trust_env=False) as http:
            # 1) Unauthenticated originless request -> STILL 403
            self.assertEqual(http.post(proxy_url + "/v1/agent/plan", json={"message": "3DGS课题组"}).status_code, 403)
            # 2) Wrong proxy key without Origin -> STILL 403
            self.assertEqual(
                http.post(proxy_url + "/v1/agent/plan", json={"message": "3DGS课题组"},
                          headers={"X-Soopath-Proxy-Key": "wrong-key"}).status_code,
                403,
            )
            # 3) Bad browser Origin even with valid key -> STILL 403
            self.assertEqual(
                http.post(proxy_url + "/v1/agent/plan", json={"message": "3DGS课题组"},
                          headers={"Origin": "https://evil.example", "X-Soopath-Proxy-Key": shared_secret}).status_code,
                403,
            )
            # 4) Valid X-Soopath-Proxy-Key without Origin -> 200! And v21 fields forwarded!
            plan_res = http.post(
                proxy_url + "/v1/agent/plan",
                headers={"X-Soopath-Proxy-Key": shared_secret},
                json={
                    "message": "只看未来校区",
                    "turn_relation": "refinement",
                    "requested_categories": ["lab"],
                    "weekly_hours_num": 6,
                    "requested_task_count": 2,
                    "referenced_entities": [{"eid": "E1", "entity_id": GAOHONG_ID, "entity_type": "lab", "title": "高宏课题组"}],
                    "memory": {
                        "major_id": "cs_2025",
                        "active_topic": "我想学3DGS进组",
                        "active_goals": ["research_lab"],
                        "active_interests": ["深度学习"],
                        "active_query_terms": ["3DGS"],
                        "weekly_hours_num": 6,
                    },
                },
            )
            self.assertEqual(plan_res.status_code, 200, plan_res.text)
            self.assertEqual(plan_res.json()["plan"]["calls"][0]["arguments"]["expanded_queries"], ["三维重建"])
            upstream_plan_body = server.calls[-1][1]
            self.assertIn("数据边界隔离", upstream_plan_body["messages"][0]["content"])
            self.assertIn("expanded_queries", upstream_plan_body["messages"][0]["content"])
            sent_user = json.loads(upstream_plan_body["messages"][1]["content"])
            self.assertEqual(sent_user["turn_relation"], "refinement")
            self.assertEqual(sent_user["requested_categories"], ["lab"])
            self.assertEqual(sent_user["weekly_hours_num"], 6)
            self.assertEqual(sent_user["requested_task_count"], 2)
            self.assertEqual(sent_user["memory"]["active_query_terms"], ["3DGS"])

            # 5) /v1/agent/synthesize when LLM returns reply-only (no decision_tradeoffs) -> 200 with []!
            synth_res = http.post(
                proxy_url + "/v1/agent/synthesize",
                headers={"Origin": SITE},
                json={
                    "message": "我想学3DGS进组",
                    "evidence": [{
                        "eid": "E1", "entity_type": "lab", "entity_id": GAOHONG_ID,
                        "title": "以人为本智能人机交互与XR具身智能课题组（高宏课题组）",
                        "snippet": "未来科学与工程学院 · 高宏 · 3D高斯泼溅(3DGS)",
                        "match_level": "exact",
                    }],
                },
            )
            self.assertEqual(synth_res.status_code, 200, synth_res.text)
            self.assertEqual(synth_res.json()["decision_tradeoffs"], [])
            upstream_synth_body = server.calls[-1][1]
            self.assertIn("match_level", upstream_synth_body["messages"][0]["content"])
            sent_synth_user = json.loads(upstream_synth_body["messages"][1]["content"])
            self.assertEqual(sent_synth_user["evidence"][0]["match_level"], "exact")

            # 6) Invalid decision_tradeoffs card STILL fails closed with 502!
            server.synth_response = {"reply": "测试", "decision_tradeoffs": [{"option_title": "bad"}]}
            bad_res = http.post(
                proxy_url + "/v1/agent/synthesize",
                headers={"Origin": SITE},
                json={"message": "测试", "evidence": [{"eid": "E1", "title": "t", "snippet": "s"}]},
            )
            self.assertEqual(bad_res.status_code, 502)

        # 7) Real backend AgentRuntime in cloud_proxy mode with agent_api_key=shared_secret succeeds without Origin!
        server.synth_response = {"reply": "推荐以人为本智能人机交互与XR具身智能课题组（高宏课题组）[E1]。"}
        settings = Settings(
            _env_file=None,
            agent_backend="cloud_proxy",
            agent_base_url=proxy_url + "/v1",
            agent_api_key=shared_secret,
            agent_embed_base_url="",
            agent_model="DeepSeek-v4.1-flash-1017",
        )
        rt = AgentRuntime(settings, RagStore(OUT), Guardrail())

        async def run_turn():
            async with aclosing(rt.client):
                return await rt.turn(AgentTurnRequest(message="我想学3DGS进组"), self.data)

        result = asyncio.run(run_turn())
        self.assertEqual(result.backend_mode, "cloud_proxy")
        self.assertEqual(result.recommended_labs[0].lab_id, GAOHONG_ID)
        self.assertEqual(result.grounding_audit.status, "passed")


if __name__ == "__main__":
    unittest.main()
