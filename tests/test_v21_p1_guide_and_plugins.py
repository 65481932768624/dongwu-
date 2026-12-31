"""v21.0 P1-A dual-end regression suite:
1. ID-Only dynamic major guide across all 143 majors × grades 1..5 (Python + Node TS parity)
2. Model fabricated candidate_id filtering, local hydration, deterministic backfill & 0 Critic false positives
3. Versioned Action-Proposal plugins (weekly_plan integer minutes, credit_checklist, outreach_email,
   competition_ics RFC 5545, compare_add idempotency, tool_shortcut strict whitelist) in Python + Node TS
4. Counselor governance insights (prerequisite_bottlenecks, campus_research_gaps, governance_spec) parity
5. Shared inputSchema tool/action descriptors, cloud proxy .bundle passthrough & PII scrubbing, layered notices.
"""
from __future__ import annotations

import asyncio
from dataclasses import replace
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import secrets
import subprocess
import threading
import unittest
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator

from backend.app.config import Settings
from backend.app.core.agent_schemas import AgentTurnRequest
from backend.app.engines.advisor.dynamic_guide import get_major_guide, resolve_dynamic_chips
from backend.app.engines.advisor.policy_index import policy_index
from backend.app.engines.agent_tools.action_builder import (
    build_credit_checklist_proposal,
    build_ics_content,
    build_outreach_email_proposal,
    rebalance_plan_minutes,
    validate_compare_add,
    validate_tool_shortcut,
)
from backend.app.engines.agent_tools.fallback_router import categories
from backend.app.engines.agent_tools.registry import (
    ACTION_PLUGIN_ANNOTATIONS,
    TOOLS,
    action_plugin_descriptors,
    tool_descriptors,
)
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

# PDF host, total, thesis and the seven module requirements in handbook order.
VERIFIED_2025 = {
    "cs_2025": ("scst", 161, 7, [10, 18, 24, 44, 27, 18, 20]),
    "ai_2025": ("future", 159, 10, [10, 18, 19, 44.5, 28, 17, 22.5]),
    "se_2025": ("scst", 161, 7, [10, 18, 24, 53.5, 22.5, 16, 17]),
    "eie_2025": ("dzxx", 159, 12, [10, 18, 26, 33, 30, 22, 20]),
    "law_2025": ("law", 154, 6, [10, 18, 22, 6, 66, 9, 23]),
    "physics_2025": ("physics", 159, 10, [10, 18, 26, 19, 47, 13, 26]),
    "me_2025": ("jdxy", 159, 8, [10, 18, 26, 46, 31, 18, 10]),
}
PENDING_2025 = ("math_2025", "chinese_2025", "clinical_med_2025", "finance_2025", "accounting_2025")


class _MockProxyUpstream(BaseHTTPRequestHandler):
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
        content = json.dumps(
            self.server.synth_response if "evidence" in payload else self.server.plan_response,
            ensure_ascii=False,
        )
        raw = json.dumps({"choices": [{"message": {"content": content}}]}, ensure_ascii=False).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


class V21P1GuideAndPluginsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = IndexSource(DATA).reload(strict=True)
        app = create_app(Settings(_env_file=None, agent_backend="offline_hybrid", rag_index_dir=OUT))
        app.dependency_overrides[get_data] = lambda: cls.data
        cls.runtime = app.state.agent_runtime
        cls.registry, cls.critic = cls.runtime.tools_for(cls.data)
        cls.client = cls.enterClassContext(TestClient(app))

    def run_node(self, body: str, fixture=None):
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
            timeout=90,
        )
        self.assertEqual(run.returncode, 0, run.stderr or run.stdout)
        return run.stdout

    # 1. All 143 majors × grades 1..5 in Python + Node TS
    def test_all_143_majors_x_all_grades_dynamic_guide_both_runtimes(self):
        majors = self.data.majors_catalog.majors
        self.assertEqual(len(majors), 143)
        dir_ids = {d.direction_id for d in self.data.directions.directions}
        lab_ids = {l.lab_id for l in self.data.labs}
        comp_ids = {c.comp_id for c in self.data.competitions}
        policy_ids = {f"policy_{i}" for i in range(len(policy_index(self.data.policies)))}

        signatures = {}
        for row in majors:
            plan = self.data.majors[row.major_id]
            course_ids = {c.course_id for c in plan.courses}
            verified = row.major_id in VERIFIED_2025
            if verified:
                host, total, thesis, modules = VERIFIED_2025[row.major_id]
                self.assertTrue(plan.source_url.startswith(f"https://{host}.suda.edu.cn/_upload/"))
                self.assertTrue(plan.source_url.endswith(".pdf"))
                self.assertEqual(plan.collected_at, "2026-12-31")
                self.assertEqual(plan.total_credits_required, total)
                self.assertEqual(plan.curriculum_requirements["total_credits_required"], total)
                self.assertEqual(plan.curriculum_requirements["graduation_thesis_credits"], thesis)
                self.assertEqual([m.required_credits for m in plan.modules], modules)
                self.assertEqual(row.module_credits, {m.module_name: m.required_credits for m in plan.modules})
                self.assertEqual(row.total_credits_reference, total)
                for field in ("source_url", "collected_at", "confidence_status", "curriculum_highlights", "credits_note"):
                    self.assertEqual(getattr(row, field), getattr(plan, field))
            elif row.major_id in PENDING_2025:
                self.assertTrue(plan.has_detailed_dag)
                self.assertEqual((plan.confidence_status, row.confidence_status), ("待核实", "待核实"))
            for grade in range(1, 6):
                guide = get_major_guide(row.major_id, grade, self.data)
                self.assertEqual(guide.major_id, row.major_id)
                self.assertEqual(guide.grade, grade)
                self.assertIs(guide.plan_verified, verified, (row.major_id, grade))
                if verified:
                    self.assertEqual(guide.missing_plan_notice, "")
                else:
                    self.assertIn("待核对", guide.missing_plan_notice)
                    self.assertIn("目录", guide.missing_plan_notice)
                self.assertTrue(3 <= len(guide.starter_chips) <= 4, (row.major_id, grade))
                self.assertGreaterEqual(len(guide.controlled_candidates), 4, (row.major_id, grade))
                scopes = {c.scope for c in guide.controlled_candidates}
                self.assertIn("official_major_track", scopes, row.major_id)
                self.assertIn("research_interest", scopes, row.major_id)

                cand_ids = {c.candidate_id for c in guide.controlled_candidates}
                for cand in guide.controlled_candidates:
                    if cand.kind == "course":
                        self.assertIn(cand.entity_id, course_ids, (row.major_id, cand.entity_id))
                    elif cand.kind == "direction":
                        self.assertIn(cand.entity_id, dir_ids, (row.major_id, cand.entity_id))
                    elif cand.kind == "lab":
                        self.assertIn(cand.entity_id, lab_ids, (row.major_id, cand.entity_id))
                    elif cand.kind == "competition":
                        self.assertIn(cand.entity_id, comp_ids, (row.major_id, cand.entity_id))
                    elif cand.kind == "policy":
                        self.assertIn(cand.entity_id, policy_ids, (row.major_id, cand.entity_id))
                    self.assertTrue(cand.collected_at, (row.major_id, cand.candidate_id))

                for chip in guide.starter_chips:
                    self.assertIn(chip.candidate_id, cand_ids, (row.major_id, chip.candidate_id))
                    self.assertTrue(chip.prompt_text.strip())

                signatures[f"{row.major_id}_g{grade}"] = {
                    "plan_verified": guide.plan_verified,
                    "candidate_ids": [c.candidate_id for c in guide.controlled_candidates],
                    "starter_entity_ids": [s.entity_id for s in guide.starter_chips],
                    "stage_courses": [c["course_id"] for c in guide.curriculum_summary.stage_core_courses],
                    "official_tracks": guide.curriculum_summary.official_tracks,
                }
        self.assertEqual(len(signatures), 715)
        self.assertEqual(sum(s["plan_verified"] for s in signatures.values()), 35)

        # Endpoint check + unknown major negative case
        ok_res = self.client.get("/api/v1/advisor/major-guide", params={"major_id": "cs_2025", "grade": 1})
        self.assertEqual(ok_res.status_code, 200)
        self.assertTrue(ok_res.json()["plan_verified"])
        bad_res = self.client.get("/api/v1/advisor/major-guide", params={"major_id": "nonexistent_major_999", "grade": 2})
        self.assertEqual(bad_res.status_code, 200)
        self.assertFalse(bad_res.json()["plan_verified"])
        self.assertIn("待核对", bad_res.json()["missing_plan_notice"])

        # Node TS parity across ALL 143 majors × grades 1..5
        self.run_node(
            r"""
const { buildMajorGuideFromCatalog, getMajorGuide } = require("./src/lib/static/dynamicGuide");
const dirIds = new Set(snapshot.directions.directions.map(d => d.direction_id));
const labIds = new Set(snapshot.labs.map(l => l.lab_id));
const compIds = new Set(snapshot.competitions.map(c => c.comp_id));
const policyIds = new Set(snapshot.advisor.policies.map((_, i) => "policy_" + i));
assert.equal(snapshot.majors_catalog.majors.length, 143);
let compared = 0;
for (const row of snapshot.majors_catalog.majors) {
  const plan = snapshot.major_plans[row.major_id];
  const courseIds = new Set(plan.courses.map(c => c.course_id));
  const verified = Object.hasOwn(fixture.verified, row.major_id);
  if (verified) {
    assert.equal(plan.total_credits_required, fixture.verified[row.major_id][1]);
    assert.equal(row.total_credits_reference, plan.total_credits_required);
    assert.equal(plan.curriculum_requirements.graduation_thesis_credits, fixture.verified[row.major_id][2]);
    assert.deepEqual(plan.modules.map(m => m.required_credits), fixture.verified[row.major_id][3]);
  }
  for (let grade = 1; grade <= 5; grade++) {
    const guide = buildMajorGuideFromCatalog(row.major_id, grade, snapshot, plan);
    assert.equal(guide.major_id, row.major_id);
    assert.equal(guide.plan_verified, verified, row.major_id);
    if (verified) assert.equal(guide.missing_plan_notice, "");
    else assert.match(guide.missing_plan_notice, /待核对/, row.major_id);
    assert.ok(guide.starter_chips.length >= 3 && guide.starter_chips.length <= 4, row.major_id);
    const candIds = new Set(guide.controlled_candidates.map(c => c.candidate_id));
    for (const c of guide.controlled_candidates) {
      if (c.kind === "course") assert.ok(courseIds.has(c.entity_id), row.major_id + ":" + c.entity_id);
      else if (c.kind === "direction") assert.ok(dirIds.has(c.entity_id), row.major_id + ":" + c.entity_id);
      else if (c.kind === "lab") assert.ok(labIds.has(c.entity_id), row.major_id + ":" + c.entity_id);
      else if (c.kind === "competition") assert.ok(compIds.has(c.entity_id), row.major_id + ":" + c.entity_id);
      else if (c.kind === "policy") assert.ok(policyIds.has(c.entity_id), row.major_id + ":" + c.entity_id);
    }
    for (const chip of guide.starter_chips) assert.ok(candIds.has(chip.candidate_id));
    const sigKey = row.major_id + "_g" + grade;
    assert.deepEqual({
      plan_verified: guide.plan_verified,
      candidate_ids: guide.controlled_candidates.map(c => c.candidate_id),
      starter_entity_ids: guide.starter_chips.map(s => s.entity_id),
      stage_courses: guide.curriculum_summary.stage_core_courses.map(c => c.course_id),
      official_tracks: guide.curriculum_summary.official_tracks,
    }, fixture.signatures[sigKey], sigKey);
    compared++;
  }
}
assert.equal(compared, 715);
for (const mid of [...Object.keys(fixture.verified), ...fixture.pending]) {
  const asyncGuide = await getMajorGuide(mid, 1);
  assert.equal(asyncGuide.major_id, mid);
  assert.equal(asyncGuide.plan_verified, Object.hasOwn(fixture.verified, mid), mid);
}
const badGuide = await getMajorGuide("nonexistent_major_999", 2);
assert.equal(badGuide.plan_verified, false);
assert.match(badGuide.missing_plan_notice, /待核对/);
""",
            dict(signatures=signatures, verified=VERIFIED_2025, pending=PENDING_2025),
        )

    def test_plan_provenance_and_structure_are_independent(self):
        mid = "cs_2025"
        base = self.data.majors[mid]
        self.assertEqual(base.confidence_status, "已核实")
        cases = [
            ({}, True),
            ({"confidence_status": "待核实"}, False),
            ({"confidence_status": "已核实", "has_detailed_dag": False}, False),
            ({"confidence_status": "已核实", "stale_warning": True}, False),
            (None, False),
        ]
        for patch_values, verified in cases:
            plans = {} if patch_values is None else {mid: base.model_copy(update=patch_values)}
            data = replace(self.data, majors=plans)
            guide = get_major_guide(mid, 2, data)
            self.assertIs(guide.plan_verified, verified)
            card = build_credit_checklist_proposal(mid, 2, [], data, "6.0")
            if not plans:
                self.assertIsNone(card)
                continue
            self.assertIs(card.preview["plan_verified"], verified)
            if patch_values.get("confidence_status") == "待核实":
                self.assertTrue(guide.curriculum_summary.has_prerequisites)
                self.assertIn("来源待核实", guide.missing_plan_notice)
                self.assertIn("来源待核实", card.preview["notice"])
        self.run_node(r"""
const { buildMajorGuideFromCatalog } = require("./src/lib/static/dynamicGuide");
const { buildCreditChecklistProposal } = require("./src/lib/core/actions/builders");
for (const [patch, verified] of fixture) {
  const plan = patch && { ...snapshot.major_plans.cs_2025, ...patch };
  const guide = buildMajorGuideFromCatalog("cs_2025", 2, snapshot, plan);
  assert.equal(guide.plan_verified, verified);
  if (!plan) continue;
  const card = buildCreditChecklistProposal(plan, 2, [], "6.0");
  assert.equal(card.preview.plan_verified, verified);
  if (patch.confidence_status === "待核实") {
    assert.match(guide.missing_plan_notice, /来源待核实/);
    assert.match(card.preview.notice, /来源待核实/);
  }
}
""", cases)

    # 2. ID-only filtering of model fabricated candidate_ids + 0 Critic false positive + 2-round skip
    def test_id_only_dynamic_chips_drops_fabricated_ids_and_zero_critic_false_positive(self):
        guide = get_major_guide("cs_2025", 1, self.data)
        valid_cand = next(c for c in guide.controlled_candidates if c.kind == "direction")
        proposed = [
            {"candidate_id": "cand_fake_course_999", "reason": "虚构课程", "evidence_ids": ["E1"]},
            {"candidate_id": "cand_evil_lab_000", "reason": "虚构导师", "evidence_ids": ["E99"]},
            {
                "candidate_id": valid_cand.candidate_id,
                "reason": "院方承诺免试保研，报名截止日期为明天，导师已获院士头衔",
                "evidence_ids": ["E1", "E2", "E99"],
            },
        ]
        chips, dropped = resolve_dynamic_chips(guide, proposed, {"E1", "E2"}, evidence_entities={
            "E1": valid_cand.entity_id, "E2": GAOHONG_ID,
        })
        self.assertEqual(dropped, 2)
        self.assertEqual(len(chips), 4)
        self.assertEqual(chips[0].candidate_id, valid_cand.candidate_id)
        self.assertEqual(chips[0].label, valid_cand.label[:48])
        self.assertEqual(chips[0].entity_id, valid_cand.entity_id)
        self.assertEqual(chips[0].evidence_ids, ["E1"])  # E99 stripped
        expected_reason = f"{valid_cand.scope_label} · {valid_cand.subtitle[:60]}"
        self.assertEqual(chips[0].reason, expected_reason)
        self.assertFalse(resolve_dynamic_chips(guide, proposed, {"E1"})[0][0].evidence_ids)
        pool_ids = {c.candidate_id for c in guide.controlled_candidates}
        self.assertTrue(all(ch.candidate_id in pool_ids for ch in chips))

        # Full runtime turn with mocked planner proposing fabricated IDs -> 0 Critic false positives
        gaohong = next(l for l in self.data.labs if l.lab_id == GAOHONG_ID)
        fake_plan = {
            "action": "call_tools",
            "calls": [{"name": "search_labs_hybrid", "arguments": {"query": "3DGS", "top_k": 2}}],
            "recommended_candidates": proposed,
        }
        fake_synth = {
            "reply": f"直接命中：{gaohong.lab_name} [E1] 适合作为大一计算机科学与技术专业入门起点。",
            "decision_tradeoffs": [],
        }

        async def mock_complete(stage, payload, **kw):
            if stage == "plan":
                self.assertTrue(payload.get("guide_mode"))
                self.assertTrue(payload.get("controlled_candidates"))
                return fake_plan
            return fake_synth

        with patch.object(self.runtime.client, "mode", "cloud_api"), \
             patch.object(self.runtime.client, "complete", side_effect=mock_complete):
            res = asyncio.run(self.runtime.turn(
                AgentTurnRequest(
                    major_id="cs_2025",
                    grade=1,
                    message="我想学3DGS课题组",
                    guide_mode=True,
                    force_skip_clarify=True,
                ),
                self.data,
            ))
        self.assertEqual(res.grounding_audit.status, "passed")
        self.assertGreaterEqual(len(res.dynamic_chips), 3)
        self.assertEqual(res.dynamic_chips[0].candidate_id, valid_cand.candidate_id)
        self.assertEqual(res.dynamic_chips[0].reason, expected_reason)
        self.assertEqual(res.dynamic_chips[0].evidence_ids, [])
        self.assertNotIn("cand_fake_course_999", [c.candidate_id for c in res.dynamic_chips])
        self.assertEqual(res.follow_up_cards, [])  # force_skip_clarify respected

        # Node TS runtime parity
        self.run_node(
            r"""
const { agentTurn } = require("./src/lib/static/staticAgentRuntime");
const { getMajorGuide, resolveDynamicChips } = require("./src/lib/static/dynamicGuide");
const guide = await getMajorGuide("cs_2025", 1);
const { chips, droppedInvalid } = resolveDynamicChips(guide, fixture.proposed, new Set(["E1", "E2"]), [], 4,
  new Map([["E1", fixture.entityId], ["E2", "unrelated"]]));
assert.equal(droppedInvalid, 2);
assert.equal(chips.length, 4);
assert.equal(chips[0].candidate_id, fixture.validCid);
assert.deepEqual(chips[0].evidence_ids, ["E1"]);
assert.equal(chips[0].reason, fixture.reason);

const driver = {
  mode: "cloud_proxy",
  model: "mock-model",
  async request(stage, payload) {
    if (stage === "plan") {
      assert.equal(payload.guide_mode, true);
      assert.ok(Array.isArray(payload.controlled_candidates) && payload.controlled_candidates.length > 0);
      return fixture.fakePlan;
    }
    return fixture.fakeSynth;
  },
};
const res = await agentTurn({
  major_id: "cs_2025", grade: 1, goals: [], history: [],
  message: "我想学3DGS课题组", guide_mode: true, force_skip_clarify: true,
}, driver);
assert.equal(res.grounding_audit.status, "passed");
assert.ok(res.dynamic_chips.length >= 3);
assert.equal(res.dynamic_chips[0].candidate_id, fixture.validCid);
assert.equal(res.dynamic_chips[0].reason, fixture.reason);
assert.deepEqual(res.dynamic_chips[0].evidence_ids, []);
assert.ok(!res.dynamic_chips.some(c => c.candidate_id === "cand_fake_course_999"));
assert.equal(res.follow_up_cards.length, 0);
""",
            dict(proposed=proposed, reason=expected_reason, entityId=valid_cand.entity_id, validCid=valid_cand.candidate_id, fakePlan=fake_plan, fakeSynth=fake_synth),
        )

    def test_controlled_starters_bind_exact_catalog_entities(self):
        cases = []
        tools = {"course": "query_major_plan", "lab": "search_labs_hybrid", "competition": "search_competitions_hybrid",
                 "policy": "search_policy_hybrid", "direction": "search_labs_hybrid"}
        keywords = "大赛 备赛 挑战杯 数学建模 电赛 智能车 蓝桥杯 码蹄杯 百度之星 西门子杯 机器人大赛".split()
        for word in keywords:
            self.assertIn("competition", categories(word))
        for major in self.data.majors_catalog.majors:
            mid = major.major_id
            guide = get_major_guide(mid, 2, self.data)
            for kind, tool in tools.items():
                if mid != "cs_2025" and kind != "competition":
                    continue
                chip = next((c for c in guide.starter_chips if c.kind == kind), None)
                if kind == "competition":
                    self.assertIsNotNone(chip)
                    if mid == "cs_2025":
                        self.assertEqual(chip.entity_id, "comp_baidu_star")
                chip = chip or next(c for c in guide.controlled_candidates if c.kind == kind)
                req = dict(major_id=mid, grade=2, message=chip.prompt_text, selected_candidate_id=chip.candidate_id,
                           guide_mode=mid == "clinical_med_2025")
                result = asyncio.run(self.runtime.turn(AgentTurnRequest(**req), self.data))
                trace = [s.tool_name for s in result.tool_trace if s.stage == "tool_exec"]
                self.assertIn(tool, trace)
                self.assertNotIn("search_outlets_hybrid", trace)
                ids = [e["entity_id"] for e in result.updated_memory.last_shown_entities]
                self.assertIn(mid if kind == "course" else chip.entity_id, ids)
                if kind == "direction":
                    self.assertIn("search_competitions_hybrid", trace)
                    self.assertTrue(result.recommended_labs and result.recommended_competitions)
                if kind == "competition":
                    self.assertEqual([c.comp_id for c in result.recommended_competitions], [chip.entity_id])
                    self.assertTrue(any(p.kind == "competition_ics" and chip.entity_id in p.entity_ids
                                        for p in result.action_proposals))
                cases.append([req, kind, tool, chip.entity_id])
        self.assertEqual(sum(kind == "competition" for _, kind, _, _ in cases), 143)
        self.assertIn("clinical_med_2025", {req["major_id"] for req, *_ in cases})
        invalid = dict(major_id="cs_2025", grade=2, message="推荐3DGS课题组", selected_candidate_id="cand_comp_fake")
        bad = asyncio.run(self.runtime.turn(AgentTurnRequest(**invalid), self.data))
        self.assertFalse(bad.recommended_competitions)
        self.run_node(r"""
const { agentTurn } = require("./src/lib/static/staticAgentRuntime");
const { categories } = require("./src/lib/static/turnContext");
for (const word of fixture.keywords) assert.ok(categories(word).includes("competition"), word);
for (const [req, kind, tool, id] of fixture.cases) {
  const out = await agentTurn(req, { mode: "direct_api", model: "mock",
    request: async () => ({ action: "call_tools", calls: [{name:"search_outlets_hybrid",arguments:{query:"金融"}}] }) });
  const trace = out.tool_trace.filter(s => s.stage === "tool_exec").map(s => s.tool_name);
  assert.ok(trace.includes(tool) && !trace.includes("search_outlets_hybrid"), kind);
  assert.ok(out.updated_memory.last_shown_entities.some(e => e.entity_id === (kind === "course" ? req.major_id : id)), id);
  if (kind === "competition") {
    assert.deepEqual(out.recommended_competitions.map(c => c.comp_id), [id]);
    assert.ok(out.action_proposals.some(p => p.kind === "competition_ics" && p.entity_ids.includes(id)));
  }
  if (kind === "direction") {
    assert.ok(trace.includes("search_competitions_hybrid"));
    assert.ok(out.recommended_labs.length && out.recommended_competitions.length);
  }
}
assert.equal((await agentTurn(fixture.invalid)).recommended_competitions.length, 0);
""", dict(cases=cases, invalid=invalid, keywords=keywords))

    def test_schema_conformance_major_and_transfer_chat_parity(self):
        requests = [dict(major_id="cs_2025", grade=2, message=message, guide_mode=guide)
                    for guide in (False, True) for message in (
                        "我想学3DGS课题组", "每周6小时，给我3个任务，3DGS课题组", "想转专业到法学，看看培养方案学分差距",
                        "推荐竞赛和比赛", "想转专业到法学，看看培养方案学分差距",
                    )]
        for request in requests[4::5]:
            request["completed_course_ids"] = [self.data.majors["cs_2025"].courses[0].course_id]
        backend = [asyncio.run(self.runtime.turn(AgentTurnRequest(**req), self.data)).model_dump() for req in requests]
        static = json.loads(self.run_node(r"""
const { agentTurn } = require("./src/lib/static/staticAgentRuntime");
const results = [];
for (const req of fixture) results.push((await agentTurn(req)).action_proposals);
console.log(JSON.stringify(results));
""", requests))
        validators = {d["kind"]: Draft202012Validator(d["inputSchema"]) for d in action_plugin_descriptors()}
        for batch in [[r["action_proposals"] for r in backend], static]:
            self.assertEqual({p["kind"] for proposals in batch for p in proposals}, set(validators))
            for proposals in batch:
                for proposal in proposals:
                    validators[proposal["kind"]].validate(proposal["parameters"])
        for i, (result, proposals) in enumerate(zip(backend, static, strict=True)):
            py = {p["kind"]: p for p in result["action_proposals"]}
            ts = {p["kind"]: p for p in proposals}
            if i % 5 in (0, 1):
                self.assertEqual(py["outreach_email"]["parameters"]["student_major"], "计算机科学与技术")
                self.assertEqual(py["outreach_email"]["parameters"], ts["outreach_email"]["parameters"])
            if i % 5 == 1:
                self.assertEqual(py["weekly_plan"]["title"], ts["weekly_plan"]["title"])
                self.assertEqual(py["weekly_plan"]["parameters"], ts["weekly_plan"]["parameters"])
            if i % 5 in (2, 4):
                credit = py["credit_checklist"]
                self.assertEqual(credit["parameters"]["target_transfer_major_id"], "law_2025")
                self.assertEqual(credit["parameters"], ts["credit_checklist"]["parameters"])
                self.assertEqual(credit["preview"]["transfer_diff"], ts["credit_checklist"]["preview"]["transfer_diff"])

    def test_guardrail_tracks_redaction_independently_of_normalization(self):
        self.run_node(r"""
const { agentTurn } = require("./src/lib/static/staticAgentRuntime");
for (const message of ["我想学3DGS课题组", "每周5小时", "看看培养方案", "推荐竞赛", "怎么规划"]) {
  const r = await agentTurn({major_id:"cs_2025", grade:2, message});
  assert.equal(r.guardrail_passed, true, message);
  assert.equal(r.tool_trace[0].status, "ok");
}
for (const patch of [{profile_context:"手机号13812345678"}, {message:"查询岗位月薪"}]) {
  const r = await agentTurn({major_id:"cs_2025", grade:2, message:"看看培养方案", ...patch});
  assert.equal(r.guardrail_passed, false);
  assert.equal(r.tool_trace[0].status, "repaired");
}
""")

    # 3. Weekly Plan integer-minute conservation & rebalance (Python + TS)
    def test_weekly_plan_integer_minutes_and_rebalance_both_runtimes(self):
        # 6 hours = 360 minutes exact conservation via API turn
        res = self.client.post("/api/v1/advisor/agent-turn", json={
            "major_id": "cs_2025", "grade": 1,
            "message": "我想学3DGS课题组，每周6小时，帮我安排学习计划",
        }).json()
        plan_prop = next(p for p in res["action_proposals"] if p["kind"] == "weekly_plan")
        self.assertTrue(plan_prop["requires_confirmation"])
        self.assertEqual(plan_prop["preview"]["total_minutes"], 360)
        self.assertEqual(plan_prop["preview"]["allocated_minutes"], 360)
        tasks = plan_prop["preview"]["tasks"]
        self.assertTrue(all(type(t["minutes"]) is int for t in tasks))
        self.assertEqual(sum(t["minutes"] for t in tasks), 360)

        # Rebalance single edited item -> strict conservation across edge cases
        rebalanced_150 = rebalance_plan_minutes(tasks, 360, edited_index=0, new_minutes=150)
        self.assertEqual(rebalanced_150[0]["minutes"], 150)
        self.assertEqual(sum(t["minutes"] for t in rebalanced_150), 360)
        rebalanced_cap = rebalance_plan_minutes(tasks, 360, edited_index=1, new_minutes=999)
        self.assertEqual(rebalanced_cap[1]["minutes"], 360)
        self.assertEqual(sum(t["minutes"] for t in rebalanced_cap), 360)
        rebalanced_zero = rebalance_plan_minutes(tasks, 360, edited_index=0, new_minutes=0)
        self.assertEqual(rebalanced_zero[0]["minutes"], 0)
        self.assertEqual(sum(t["minutes"] for t in rebalanced_zero), 360)

        # Unspecified budget -> total_minutes=None, never invent hours
        open_res = self.client.post("/api/v1/advisor/agent-turn", json={
            "major_id": "cs_2025", "grade": 1,
            "message": "帮我制定一份本周学习计划",
        }).json()
        open_plan = next(p for p in open_res["action_proposals"] if p["kind"] == "weekly_plan")
        self.assertIsNone(open_plan["preview"]["total_minutes"])
        self.assertTrue(open_plan["preview"]["budget_unassigned"])
        self.assertTrue(all(t["minutes"] is None for t in open_plan["preview"]["tasks"]))

        # Node TS exact parity
        self.run_node(
            r"""
const { agentTurn } = require("./src/lib/static/staticAgentRuntime");
const { rebalancePlanMinutes } = require("./src/lib/core/actionProposals");
const res = await agentTurn({
  major_id: "cs_2025", grade: 1, goals: [], history: [],
  message: "我想学3DGS课题组，每周6小时，帮我安排学习计划",
});
const planProp = res.action_proposals.find(p => p.kind === "weekly_plan");
assert.ok(planProp);
assert.equal(planProp.requires_confirmation, true);
assert.equal(planProp.preview.total_minutes, 360);
assert.equal(planProp.preview.allocated_minutes, 360);
const tasks = planProp.preview.tasks;
assert.equal(tasks.reduce((s, t) => s + t.minutes, 0), 360);
assert.deepEqual(
  rebalancePlanMinutes(tasks, 360, 0, 150).map(t => t.minutes),
  fixture.rebalanced150
);
assert.equal(rebalancePlanMinutes(tasks, 360, 1, 999).reduce((s, t) => s + t.minutes, 0), 360);
assert.equal(rebalancePlanMinutes(tasks, 360, 0, 0).reduce((s, t) => s + t.minutes, 0), 360);
const openRes = await agentTurn({
  major_id: "cs_2025", grade: 1, goals: [], history: [],
  message: "帮我制定一份本周学习计划",
});
const openPlan = openRes.action_proposals.find(p => p.kind === "weekly_plan");
assert.ok(openPlan);
assert.equal(openPlan.preview.total_minutes, null);
assert.equal(openPlan.preview.budget_unassigned, true);
assert.ok(openPlan.preview.tasks.every(t => t.minutes === null));
""",
            dict(rebalanced150=[t["minutes"] for t in rebalanced_150]),
        )

    # 4. Credit checklist: never assume completion from grade; exact calculation when completed_course_ids passed
    def test_credit_checklist_never_assumes_completion_and_calculates_prereqs_both_runtimes(self):
        plan = self.data.majors["cs_2025"]
        # Pick 2 real foundational courses (courses without prerequisites)
        roots = [c for c in plan.courses if not c.prerequisites][:2]
        self.assertEqual(len(roots), 2)
        expected_credits = round(sum(c.credits for c in roots), 2)

        # Case A: grade=3 with completed_course_ids=[] -> MUST NOT assume completed!
        empty_res = self.client.post("/api/v1/advisor/agent-turn", json={
            "major_id": "cs_2025", "grade": 3,
            "message": "帮我核对培养方案学分缺口和先修课",
            "completed_course_ids": [],
        }).json()
        cc_empty = next(p for p in empty_res["action_proposals"] if p["kind"] == "credit_checklist")
        self.assertTrue(cc_empty["preview"]["needs_course_input"])
        self.assertEqual(cc_empty["preview"]["completed_credits"], 0)
        self.assertEqual(cc_empty["preview"]["remaining_credits"], plan.total_credits_required)
        self.assertTrue(cc_empty["preview"]["pending_check_courses"])
        self.assertTrue(all(not c["checked"] for c in cc_empty["preview"]["pending_check_courses"]))

        # Case B: pass real course IDs + 1 fabricated ID
        done_ids = [c.course_id for c in roots] + ["FAKE_COURSE_999"]
        filled_res = self.client.post("/api/v1/advisor/agent-turn", json={
            "major_id": "cs_2025", "grade": 3,
            "message": "帮我核对培养方案学分缺口和先修课",
            "completed_course_ids": done_ids,
        }).json()
        cc_filled = next(p for p in filled_res["action_proposals"] if p["kind"] == "credit_checklist")
        self.assertFalse(cc_filled["preview"]["needs_course_input"])
        self.assertEqual(cc_filled["preview"]["completed_course_ids"], [c.course_id for c in roots])
        self.assertEqual(cc_filled["preview"]["completed_credits"], expected_credits)
        self.assertEqual(cc_filled["preview"]["remaining_credits"], round(plan.total_credits_required - expected_credits, 2))
        self.assertTrue(cc_filled["preview"]["blocked_courses"])
        self.assertTrue(all(b["missing_prereqs"] for b in cc_filled["preview"]["blocked_courses"]))

        # Node TS parity
        self.run_node(
            r"""
const { agentTurn } = require("./src/lib/static/staticAgentRuntime");
const emptyRes = await agentTurn({
  major_id: "cs_2025", grade: 3, goals: [], history: [],
  message: "帮我核对培养方案学分缺口和先修课",
  completed_course_ids: [],
});
const ccEmpty = emptyRes.action_proposals.find(p => p.kind === "credit_checklist");
assert.ok(ccEmpty);
assert.equal(ccEmpty.preview.needs_course_input, true);
assert.equal(ccEmpty.preview.completed_credits, 0);
assert.equal(ccEmpty.preview.remaining_credits, fixture.totalRequired);
assert.ok(ccEmpty.preview.pending_check_courses.every(c => c.checked === false));

const filledRes = await agentTurn({
  major_id: "cs_2025", grade: 3, goals: [], history: [],
  message: "帮我核对培养方案学分缺口和先修课",
  completed_course_ids: fixture.doneIds,
});
const ccFilled = filledRes.action_proposals.find(p => p.kind === "credit_checklist");
assert.ok(ccFilled);
assert.equal(ccFilled.preview.needs_course_input, false);
assert.deepEqual(ccFilled.preview.completed_course_ids, fixture.validIds);
assert.equal(ccFilled.preview.completed_credits, fixture.expectedCredits);
assert.equal(ccFilled.preview.remaining_credits, fixture.expectedRemaining);
assert.ok(ccFilled.preview.blocked_courses.length > 0);
""",
            dict(
                totalRequired=plan.total_credits_required,
                doneIds=done_ids,
                validIds=[c.course_id for c in roots],
                expectedCredits=expected_credits,
                expectedRemaining=round(plan.total_credits_required - expected_credits, 2),
            ),
        )

    # 5. Outreach email + compare_add verified catalog only
    def test_outreach_email_and_compare_add_both_runtimes(self):
        gaohong = next(l for l in self.data.labs if l.lab_id == GAOHONG_ID)
        res = self.client.post("/api/v1/advisor/agent-turn", json={
            "major_id": "cs_2025", "grade": 1, "message": "高宏的研究方向",
        }).json()
        cmp_prop = next(p for p in res["action_proposals"] if p["kind"] == "compare_add")
        email_prop = next(p for p in res["action_proposals"] if p["kind"] == "outreach_email")
        self.assertEqual(cmp_prop["entity_ids"], [GAOHONG_ID])
        self.assertTrue(cmp_prop["parameters"]["idempotent"])
        self.assertEqual(cmp_prop["parameters"]["max_compare_items"], 2)
        self.assertEqual(validate_compare_add([GAOHONG_ID, "lab_fake_999"], self.data), [GAOHONG_ID])

        self.assertTrue(email_prop["requires_confirmation"])
        self.assertFalse(email_prop["parameters"]["auto_send"])
        self.assertEqual(email_prop["preview"]["lab_id"], GAOHONG_ID)
        self.assertEqual(email_prop["preview"]["salutation"], "高宏老师")
        self.assertIn("高宏老师，您好！", email_prop["preview"]["body"])
        self.assertNotIn("高宏教授", email_prop["preview"]["body"])
        self.assertEqual(email_prop["preview"]["research_directions"], list(gaohong.research_directions[:3]))
        self.assertEqual(email_prop["preview"]["public_email"], gaohong.public_email)
        self.assertIsNone(build_outreach_email_proposal("lab_fake_999", "E1", "计算机", 1, [], [], self.data, "6.0"))

        self.run_node(
            r"""
const { agentTurn } = require("./src/lib/static/staticAgentRuntime");
const { validateCompareAdd } = require("./src/lib/core/actionProposals");
const res = await agentTurn({
  major_id: "cs_2025", grade: 1, goals: [], history: [], message: "高宏的研究方向",
});
const cmpProp = res.action_proposals.find(p => p.kind === "compare_add");
const emailProp = res.action_proposals.find(p => p.kind === "outreach_email");
assert.ok(cmpProp && emailProp);
assert.deepEqual(cmpProp.entity_ids, [fixture.gaohongId]);
assert.equal(cmpProp.parameters.idempotent, true);
assert.equal(cmpProp.parameters.max_compare_items, 2);
assert.deepEqual(validateCompareAdd([fixture.gaohongId, "lab_fake_999"], new Set([fixture.gaohongId])), [fixture.gaohongId]);
assert.equal(emailProp.requires_confirmation, true);
assert.equal(emailProp.parameters.auto_send, false);
assert.equal(emailProp.preview.salutation, "高宏老师");
assert.match(emailProp.preview.body, /高宏老师，您好！/);
assert.ok(!emailProp.preview.body.includes("高宏教授"));
assert.deepEqual(emailProp.preview.research_directions, fixture.directions);
assert.equal(emailProp.preview.public_email, fixture.publicEmail);
""",
            dict(
                gaohongId=GAOHONG_ID,
                directions=list(gaohong.research_directions[:3]),
                publicEmail=gaohong.public_email,
            ),
        )

    # 6. Competition ICS (RFC 5545 + month-only prep reminder) + tool_shortcut strict whitelist
    def test_competition_ics_and_tool_shortcut_whitelist_both_runtimes(self):
        res = self.client.post("/api/v1/advisor/agent-turn", json={
            "major_id": "cs_2025", "grade": 2, "message": "推荐T0白名单竞赛",
        }).json()
        ics_prop = next(p for p in res["action_proposals"] if p["kind"] == "competition_ics")
        ics_text = ics_prop["preview"]["ics_content"]
        ics_unfolded = ics_text.replace("\r\n ", "")
        self.assertTrue(ics_text.startswith("BEGIN:VCALENDAR\r\n"))
        self.assertIn("VERSION:2.0\r\n", ics_text)
        self.assertIn("BEGIN:VEVENT\r\n", ics_text)
        self.assertIn("END:VCALENDAR\r\n", ics_text)
        self.assertIn("筹备提醒", ics_unfolded)
        self.assertIn("当年正式通知", ics_unfolded)
        for line in ics_text.split("\r\n"):
            self.assertLessEqual(len(line.encode("utf-8")), 75)

        # Exact date event check
        exact_ics = build_ics_content([{
            "event_id": "exact_test_1",
            "month": 5,
            "occurrence_date": "2027-05-20",
            "period_label": "2027年5月20日",
            "title": "竞赛报名截止",
            "action_summary": "提交报名材料",
            "source_url": "https://www.suda.edu.cn/",
        }], now=datetime(2027, 1, 1, tzinfo=timezone.utc))
        self.assertIsNotNone(exact_ics)
        exact_unfolded = exact_ics.replace("\r\n ", "")
        self.assertIn("DTSTART;VALUE=DATE:20270520", exact_unfolded)
        self.assertIn("请以当年正式通知确认日期", exact_unfolded)

        # Strict shortcut whitelist: accept verified catalog IDs, reject all spoofed/external/traversal inputs
        self.assertIsNotNone(validate_tool_shortcut("labs", GAOHONG_ID, self.data))
        self.assertIsNotNone(validate_tool_shortcut("courses", "cs_2025", self.data))
        self.assertIsNotNone(validate_tool_shortcut("gpa", "cs_2025", self.data))
        self.assertIsNotNone(validate_tool_shortcut("grad_paths", "postgrad_recommendation", self.data))
        for bad_view, bad_id in (
            ("external", "https://evil.example"),
            ("admin", "users"),
            ("labs", "lab_fake_999"),
            ("labs", "https://evil.example"),
            ("courses", "../etc/passwd"),
            ("grad_paths", "javascript:alert(1)"),
            ("grad_paths", "nonexistent_tab"),
        ):
            self.assertIsNone(validate_tool_shortcut(bad_view, bad_id, self.data), (bad_view, bad_id))

        # Node TS parity + CampusCalendarPanel re-export verification
        self.run_node(
            r"""
const { agentTurn } = require("./src/lib/static/staticAgentRuntime");
const { validateToolShortcut } = require("./src/lib/core/actionProposals");
const coreIcs = require("./src/lib/core/calendarIcs");
const panelIcs = require("./src/components/CampusCalendarPanel");
assert.equal(panelIcs.campusCalendarIcs, coreIcs.campusCalendarIcs);
assert.equal(panelIcs.calendarRadar, coreIcs.calendarRadar);
assert.equal(panelIcs.calendarOccurrence, coreIcs.calendarOccurrence);
assert.equal(panelIcs.calendarCheckKey, coreIcs.calendarCheckKey);

const res = await agentTurn({
  major_id: "cs_2025", grade: 2, goals: [], history: [], message: "推荐T0白名单竞赛",
});
const icsProp = res.action_proposals.find(p => p.kind === "competition_ics");
assert.ok(icsProp);
const text = icsProp.preview.ics_content;
const unfolded = text.replace(/\r\n /g, "");
assert.ok(text.startsWith("BEGIN:VCALENDAR\r\n"));
assert.ok(text.includes("BEGIN:VEVENT\r\n"));
assert.ok(text.includes("END:VCALENDAR\r\n"));
assert.ok(unfolded.includes("筹备提醒"));
assert.ok(unfolded.includes("当年正式通知"));
for (const line of text.split("\r\n")) assert.ok(Buffer.byteLength(line, "utf8") <= 75);

const sets = {
  majors: new Set(snapshot.majors_catalog.majors.map(m => m.major_id)),
  labs: new Set(snapshot.labs.map(l => l.lab_id)),
  competitions: new Set(snapshot.competitions.map(c => c.comp_id)),
  directions: new Set(snapshot.directions.directions.map(d => d.direction_id)),
  outlets: new Set(snapshot.outlets.map(o => o.outlet_id)),
  companies: new Set(snapshot.yrd_companies.map(c => c.company_id)),
  playbooks: new Set(snapshot.career_playbooks.playbooks.map(p => p.playbook_id)),
};
assert.ok(validateToolShortcut("labs", fixture.gaohongId, sets));
assert.ok(validateToolShortcut("gpa", "cs_2025", sets));
for (const [v, id] of [["external","https://evil.example"],["labs","lab_fake_999"],["courses","../passwd"],["grad_paths","javascript:alert(1)"]]) {
  assert.equal(validateToolShortcut(v, id, sets), null, v + ":" + id);
}
""",
            dict(gaohongId=GAOHONG_ID),
        )

    # 7. Counselor governance insights parity (FastAPI + Static TS)
    def test_counselor_governance_insights_parity_both_runtimes(self):
        full = self.client.get("/api/v1/counselor/overview").json()
        self.assertTrue(full["prerequisite_bottlenecks"])
        for row in full["prerequisite_bottlenecks"]:
            self.assertTrue(row["is_simulated"])
            self.assertGreater(row["transitive_blocked_count"], 0)
            self.assertTrue(row["course_name"])
            self.assertTrue(row["collected_at"])
        self.assertTrue(full["campus_research_gaps"])
        tracks = {row["direction"] for row in full["campus_research_gaps"]}
        self.assertEqual(tracks, {"3DGS", "NeRF", "VLA", "具身智能", "单细胞", "量化", "计算法学"})
        nerf_future = next(
            row for row in full["campus_research_gaps"]
            if row["direction"] == "NeRF" and row["campus"] == "未来校区"
        )
        self.assertEqual(nerf_future["direct_hit_count"], 0)
        self.assertTrue(nerf_future["has_direct_gap"])
        self.assertGreater(nerf_future["adjacent_hit_count"], 0)
        self.assertTrue(nerf_future["is_simulated"])

        spec = full["governance_spec"]
        self.assertTrue(spec["is_simulated"])
        self.assertEqual(spec["real_deployment_requirements"]["k_anonymity_threshold"], 5)
        self.assertIn("CAS", spec["real_deployment_requirements"]["authentication"])
        self.assertTrue(spec["real_deployment_requirements"]["prohibited_uploads"])

        filtered = self.client.get("/api/v1/counselor/overview", params={"college": "未来科学与工程学院"}).json()
        self.assertEqual(len(full["colleges"]), 29)
        by_college = {}
        for college in full["colleges"]:
            result = self.client.get("/api/v1/counselor/overview", params={"college": college}).json()
            by_college[college] = [result["prerequisite_bottlenecks"], result["campus_research_gaps"]]
        self.assertTrue(filtered["campus_research_gaps"])
        self.assertTrue(all(r["college_scope"] == filtered["selected_college"] for r in filtered["campus_research_gaps"]))

        self.run_node(
            r"""
const { staticCatalogApi } = require("./src/lib/static/catalogApi");
const full = await staticCatalogApi.getCounselorOverview("");
assert.deepEqual(full.prerequisite_bottlenecks, fixture.fullBottlenecks);
assert.deepEqual(full.campus_research_gaps, fixture.fullGaps);
assert.deepEqual(full.governance_spec, fixture.spec);
const filtered = await staticCatalogApi.getCounselorOverview("未来科学与工程学院");
assert.equal(filtered.selected_college, fixture.filteredCollege);
assert.deepEqual(filtered.campus_research_gaps, fixture.filteredGaps);
assert.deepEqual(snapshot.counselor.prerequisite_bottlenecks_by_college,
  JSON.parse(fs.readFileSync("public/data-chunks/counselor.json")).prerequisite_bottlenecks_by_college);
for (const [college, expected] of Object.entries(fixture.byCollege)) {
  const actual = await staticCatalogApi.getCounselorOverview(college);
  assert.deepEqual([actual.prerequisite_bottlenecks, actual.campus_research_gaps], expected, college);
}
""",
            dict(
                byCollege=by_college,
                fullBottlenecks=full["prerequisite_bottlenecks"],
                fullGaps=full["campus_research_gaps"],
                spec=spec,
                filteredCollege=filtered["selected_college"],
                filteredGaps=filtered["campus_research_gaps"],
            ),
        )

    # 8. Descriptors parity, proxy .bundle passthrough + PII scrubbing, layered notices, bootstrap 0-bloat
    def test_descriptors_proxy_bundles_notices_and_protected_files(self):
        # Keep the initial payload within the pre-upgrade budget.
        bootstrap = ROOT / "frontend/public/data-chunks/bootstrap.json"
        self.assertLessEqual(bootstrap.stat().st_size, 476_998)
        rows = json.loads(bootstrap.read_text(encoding="utf-8"))["majors_catalog"]["majors"]
        self.assertEqual(len(rows), 143)
        self.assertTrue(all("semester_course_plan" not in row for row in rows))

        # Layered THIRD_PARTY_NOTICES.md checks
        notices = (ROOT / "THIRD_PARTY_NOTICES.md").read_text(encoding="utf-8")
        for marker in ("v21.0", "第一层", "第二层", "第三层", "第四层", "qwen-research", "CC-BY-4.0", "零 AGPL", "脱敏模拟聚合数据"):
            self.assertIn(marker, notices)

        # Backend + Static agentStatus tool_descriptors & action_descriptors parity
        status = self.client.get("/api/v1/advisor/agent-status").json()
        self.assertEqual(len(status["tool_descriptors"]), len(TOOLS))
        self.assertEqual(len(status["action_descriptors"]), len(ACTION_PLUGIN_ANNOTATIONS))
        for d in status["tool_descriptors"]:
            self.assertIn("inputSchema", d)
            self.assertIs(d["requires_confirmation"], False)
        for d in status["action_descriptors"]:
            self.assertIn("inputSchema", d)
            self.assertIn("requires_confirmation", d)

        self.run_node(
            r"""
const { staticDemoApi } = require("./src/lib/staticDemo");
const { agentStatus } = require("./src/lib/adapter/agentClient");
const s1 = await staticDemoApi.agentStatus();
const s2 = await agentStatus();
for (const s of [s1, s2]) {
  assert.deepEqual(s.tool_descriptors.map(d => d.inputSchema), fixture.toolSchemas);
  assert.deepEqual(s.action_descriptors.map(d => d.inputSchema), fixture.actionSchemas);
  assert.equal(s.tool_descriptors.length, fixture.toolCount);
  assert.equal(s.action_descriptors.length, fixture.actionCount);
  assert.deepEqual(s.tool_descriptors.map(d => d.name), fixture.toolNames);
  assert.deepEqual(s.action_descriptors.map(d => d.kind), fixture.actionKinds);
  for (const d of s.tool_descriptors) {
    assert.ok(d.inputSchema && d.inputSchema.type === "object");
    assert.equal(d.requires_confirmation, false);
  }
  for (const d of s.action_descriptors) {
    assert.ok(d.inputSchema && d.inputSchema.type === "object");
    assert.equal(typeof d.requires_confirmation, "boolean");
  }
}
""",
            dict(
                toolSchemas=[d["inputSchema"] for d in tool_descriptors()],
                actionSchemas=[d["inputSchema"] for d in action_plugin_descriptors()],
                toolCount=len(tool_descriptors()),
                actionCount=len(action_plugin_descriptors()),
                toolNames=[d["name"] for d in tool_descriptors()],
                actionKinds=[d["kind"] for d in action_plugin_descriptors()],
            ),
        )

        # Proxy core sync across worker & both platform bundles
        core_bytes = (PROXY / "agent_proxy_core.mjs").read_bytes()
        index = (ROOT / "frontend/src/lib/static/courseIndex.json").read_bytes().strip()
        self.assertIn(b"const COURSE_INDEX = " + index + b";", core_bytes)
        for rel in (
            "cloudflare-worker.js",
            "aliyun-fc/.bundle/agent_proxy_core.mjs",
            "tencent-scf/.bundle/agent_proxy_core.mjs",
        ):
            self.assertEqual((PROXY / rel).read_bytes(), core_bytes, f"Out of sync: {rel}")

        # Test both .bundle entrypoints forwarding guide_mode, completed_course_ids, controlled_candidates (with PII scrub)
        server = ThreadingHTTPServer(("127.0.0.1", 0), _MockProxyUpstream)
        server.calls = []
        server.plan_response = {
            "action": "call_tools",
            "calls": [{"name": "search_labs_hybrid", "arguments": {"query": "3DGS"}}],
            "recommended_candidates": [{"candidate_id": "cand_dir_cv", "reason": "匹配视觉方向", "evidence_ids": ["E1"]}],
        }
        server.synth_response = {"reply": "ok [E1]", "decision_tradeoffs": []}
        self.addCleanup(server.server_close)
        thread = threading.Thread(target=server.serve_forever, args=(0.05,), daemon=True)
        thread.start()
        self.addCleanup(server.shutdown)

        secret = secrets.token_hex(12)
        script = r"""
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { baseUrl, secret, site, proxyDir } = JSON.parse(process.argv[1]);
const env = { LLM_BASE_URL: baseUrl + "/v1", LLM_API_KEY: "test-key", PROXY_SHARED_SECRET: secret, DEFAULT_MODEL: "qwen-turbo" };
Object.assign(process.env, env);
const ali = require(path.join(proxyDir, "aliyun-fc/.bundle/index.js"));
const tc = require(path.join(proxyDir, "tencent-scf/.bundle/index.js"));
const body = JSON.stringify({
  message: "我想学3DGS",
  guide_mode: true,
  memory: { major_id: "cs_2025" },
  completed_course_ids: ["CS101", "MATH101", "made_up"],
  controlled_candidates: [
    { candidate_id: "cand_dir_cv", kind: "direction", scope: "research_interest", label: "计算机视觉 13800001234", entity_id: "cv" },
  ],
});
(async () => {
  const r1 = await ali.handler(JSON.stringify({
    version: "2.0", rawPath: "/v1/agent/plan",
    headers: { "content-type": "application/json", "x-soopath-proxy-key": secret },
    body, requestContext: { http: { method: "POST", sourceIp: "127.0.0.1" } },
  }), {});
  assert.equal(r1.statusCode, 200, r1.body);
  const p1 = JSON.parse(r1.body);
  assert.equal(p1.plan.recommended_candidates[0].candidate_id, "cand_dir_cv");

  const r2 = await tc.main_handler({
    httpMethod: "POST", path: "/v1/agent/plan",
    headers: { origin: site, "content-type": "application/json" },
    body: JSON.stringify({...JSON.parse(body), message:"苏大征兵政策有哪些？"}), requestContext: { sourceIp: "127.0.0.2" },
  }, {});
  assert.equal(r2.statusCode, 200, r2.body);
})().catch(e => { console.error(e); process.exitCode = 1; });
"""
        run = subprocess.run(
            ["node", "-e", script, json.dumps({
                "baseUrl": f"http://127.0.0.1:{server.server_port}",
                "secret": secret,
                "site": SITE,
                "proxyDir": str(PROXY),
            })],
            cwd=ROOT,
            capture_output=True,
            encoding="utf8",
            timeout=30,
        )
        self.assertEqual(run.returncode, 0, run.stderr or run.stdout)
        self.assertEqual(len(server.calls), 2)
        forwarded = json.loads(server.calls[0][1]["messages"][1]["content"])
        self.assertTrue(forwarded["guide_mode"])
        self.assertEqual(forwarded["completed_course_ids"], ["CS101"])
        self.assertNotIn("completed_course_ids", json.loads(server.calls[1][1]["messages"][1]["content"]))
        self.assertEqual(forwarded["controlled_candidates"][0]["candidate_id"], "cand_dir_cv")
        self.assertNotIn("13800001234", json.dumps(forwarded, ensure_ascii=False))
        self.assertIn("[已脱敏手机号]", forwarded["controlled_candidates"][0]["label"])


    def test_wave4a_minutes_payload_and_remaining_plan(self):
        req = dict(major_id="cs_2025", grade=2, completed_course_ids=["CS101", "CS101", "MATH101", "invalid"])
        cases = [("每周6小时，给我3个任务，3DGS课题组", False, False),
                 ("培养方案有哪些先修课？", False, True), ("想转专业到法学", False, True),
                 ("苏大征兵入伍政策", True, False), ("苏大奖学金申请条件", False, False),
                 ("给我推荐3DGS课题组", True, True)]
        incorrect = {"reply": "按每周6小时安排：\n1. 100分钟 [E1]\n2. 120分钟 [E1]\n3. 140分钟 [E1]"}
        for message, guide, share in cases:
            with patch.object(self.runtime.client, "mode", "local_gguf"), patch.object(
                self.runtime.client, "complete", new=AsyncMock(side_effect=[{}, incorrect])) as calls:
                result = asyncio.run(self.runtime.turn(AgentTurnRequest(**req, guide_mode=guide, message=message), self.data))
            self.assertEqual([c.args[0] for c in calls.await_args_list], ["plan", "synthesize"], message)
            for call in calls.await_args_list:
                payload = call.args[1]
                if share:
                    self.assertEqual(payload["completed_course_ids"], ["CS101"])
                else:
                    self.assertNotIn("completed_course_ids", payload)
            if message == cases[0][0]:
                tasks = next(p.preview["tasks"] for p in result.action_proposals if p.kind == "weekly_plan")
                self.assertEqual(sum(t["minutes"] for t in tasks), 360)
                self.assertEqual(len(tasks), 3)
                for i, t in enumerate(tasks, 1):
                    self.assertIn(f"{i}. {t['minutes']}分钟", result.reply)
                    self.assertIn(t["title"], result.reply)
        replan = self.run_node(r"""
const {agentTurn} = require("./src/lib/static/staticAgentRuntime");
const {weeklyReplanPrompt} = require("./src/lib/core/weeklyPlanStore");
for (const [message, guide_mode, share] of fixture.cases) {
  const seen = [];
  const out = await agentTurn({...fixture.req, message, guide_mode}, {
    mode:"local_gguf", model:"mock", async request(stage, body) {
      seen.push([stage,body]); return stage === "plan" ? {} : fixture.incorrect;
    }
  });
  assert.deepEqual(seen.map(([stage]) => stage), ["plan","synthesize"], message);
  for (const [,body] of seen) assert.deepEqual(body.completed_course_ids, share ? ["CS101"] : undefined);
  if (message === fixture.cases[0][0]) {
    const weekly = out.action_proposals.find(p => p.kind === "weekly_plan").preview;
    assert.deepEqual(weekly.tasks.map(t => t.minutes), fixture.minutes);
    weekly.tasks.forEach((t,i) => {
      assert.ok(out.reply.includes((i + 1) + ". " + t.minutes + "分钟"));
      assert.ok(out.reply.includes(t.title));
    });
  }
}
const prompt = weeklyReplanPrompt({total_minutes:360, completed_task_ids:["a"], tasks:[
  {task_id:"a",title:"已做部分",minutes:151}, {task_id:"b",title:"整理实验记录",minutes:120},
  {task_id:"c",title:"完成课程练习",minutes:89}
]});
const follow = await agentTurn({...fixture.req, message:prompt, session_memory:{weekly_hours_num:6}});
const plan = follow.action_proposals.find(p => p.kind === "weekly_plan").preview;
assert.equal(plan.total_minutes,209);
assert.deepEqual(plan.tasks.map(t => t.title), ["整理实验记录","完成课程练习"]);
assert.equal(plan.allocated_minutes,209);
console.log(JSON.stringify({prompt, reply:follow.reply}));
""", dict(cases=cases, req=req, minutes=[t["minutes"] for t in tasks], incorrect=incorrect))
        actual = json.loads(replan)
        result = asyncio.run(self.runtime.turn(AgentTurnRequest(**req, message=actual["prompt"],
            session_memory={"weekly_hours_num": 6}), self.data))
        self.assertEqual(result.action_proposals[0].preview["allocated_minutes"], 209)
        self.assertEqual(result.reply, actual["reply"])

    def test_wave4a_full_catalog_pins_outside_guide(self):
        guide = get_major_guide("cs_2025", 2, self.data)
        candidates = {c.candidate_id for c in guide.controlled_candidates}
        cases = []
        for prefix, rows, field, response in [
            ("lab", self.data.labs, "lab_id", "recommended_labs"),
            ("comp", self.data.competitions, "comp_id", "recommended_competitions"),
            ("dir", self.data.directions.directions, "direction_id", "recommended_directions"),
            ("course", self.data.majors["cs_2025"].courses, "course_id", "cs_2025"),
            ("course", self.data.majors["law_2025"].courses, "course_id", "law_2025"),
        ]:
            key = f"cand_{prefix}_"
            eid = next(getattr(x, field) for x in reversed(rows) if key + getattr(x, field) not in candidates)
            req = dict(message="请核对我选中的条目", major_id="cs_2025", grade=2, selected_candidate_id=key+eid)
            r = asyncio.run(self.runtime.turn(AgentTurnRequest(**req), self.data))
            if prefix == "course":
                self.assertEqual(r.updated_memory.major_id, response)
                self.assertIn("先修课", r.reply)
                self.assertIn("直接依赖本课的后续课程", r.reply)
                self.assertTrue(any(s.arguments_preview.get("entity_id") == eid and s.hit_count for s in r.tool_trace))
            else:
                self.assertEqual([getattr(item, field) for item in getattr(r, response)], [eid])
            cases.append([req, eid, field, response])
            req_bad = dict(req, selected_candidate_id=key+"invented")
            bad = asyncio.run(self.runtime.turn(AgentTurnRequest(**req_bad), self.data))
            self.assertFalse(any(s.summary == "按已选目录条目检索" for s in bad.tool_trace))
        self.run_node(r"""
const {agentTurn} = require("./src/lib/static/staticAgentRuntime");
const index = require("./src/lib/static/courseIndex.json");
for (const [mid,plan] of Object.entries(snapshot.major_plans)) {
  const [prefix,group] = index.majors[mid];
  assert.deepEqual(index.suffixes[group].split(" ").map(s=>prefix+s),plan.courses.map(c=>c.course_id).sort());
}
for (const [req,id,field,response] of fixture) {
  const r = await agentTurn(req);
  if (field === "course_id") {
    assert.equal(r.updated_memory.major_id,response);
    assert.match(r.reply,/先修课.*直接依赖本课的后续课程/);
    assert.ok(r.tool_trace.some(t=>t.arguments_preview.entity_id===id && t.hit_count));
  } else assert.deepEqual(r[response].map(x=>x[field]),[id]);
  const bad = await agentTurn({...req,selected_candidate_id:req.selected_candidate_id+"invented"});
  assert.ok(!bad.tool_trace.some(t=>t.summary==="按已选目录条目检索"));
}
""", cases)

    def test_wave4a_calendar_and_policy_targets(self):
        from types import SimpleNamespace
        from backend.app.engines.agent_tools.actions import competition_to_calendar_event, build_tool_shortcut_proposal
        now = datetime(2026, 1, 1, tzinfo=timezone.utc)
        comp = {"comp_id": "demo", "name": "示例竞赛"}
        windows = ["2026-03-01 至 2026-04-15", "报名启动：2026-03-01", "2026-03-01截止", "日期待定"]
        events = [competition_to_calendar_event(dict(comp, registration_window=w), now) for w in windows]
        self.assertEqual(events[0]["occurrence_date"], "2026-04-15")
        self.assertEqual(events[1]["event_kind"], "registration_start")
        self.assertEqual(events[2]["event_kind"], "deadline")
        self.assertIsNone(events[3])
        campus = dict(month=12, event_id="demo", title="选课", action_summary="核对选课", period_label="12月",
                      source_url="https://example.org/\r\nATTENDEE:bad")
        dec = datetime(2026, 12, 30, tzinfo=timezone.utc)
        text = build_ics_content([campus], dec)
        self.assertIn("DTSTART;VALUE=DATE:20271201", text)
        self.assertIn("（下年度参考）", text)
        self.assertNotIn("ATTENDEE", text)
        self.assertNotIn("URL:", text)
        cleaned = build_ics_content([dict(campus, source_url="HTTPS://EXAMPLE.ORG:443/a b?phone=13800001234")], dec)
        self.assertIn("URL:https://example.org/a%20b\r\n", cleaned)
        targets = []
        for row in policy_index(self.data.policies):
            if row["policy_tab"] not in ("curriculum_credit_rules", "exams"):
                continue
            ev = SimpleNamespace(entity_type="policy", title=row["title"], eid="E1")
            prop = build_tool_shortcut_proposal([ev], [row], [], [], None, False, self.data, "6")
            s = prop.preview["shortcuts"][0]
            self.assertEqual(s["entity_id"], "credits" if row["policy_view"] == "courses" else row["policy_target_tab"])
            targets.append([{k: row[k] for k in ("title","policy_tab","policy_target_tab","policy_view","policy_section_id")}, s])
        self.assertEqual(len(targets), 45)
        self.run_node(r"""
const {competitionToCalendarEvent,buildTurnActionProposals} = require("./src/lib/core/actionProposals");
const {campusCalendarIcs} = require("./src/lib/core/calendarIcs");
const {policyTarget} = require("./src/components/advisor/AdvisorReplySection");
for (const [i,registration_window] of fixture.windows.entries()) {
  const e = competitionToCalendarEvent({comp_id:"demo",name:"示例竞赛",registration_window}, new Date("2026-01-01"));
  const py = fixture.events[i];
  assert.deepEqual(e && [e.title,e.occurrence_date,e.event_kind],py && [py.title,py.occurrence_date,py.event_kind]);
}
const text = campusCalendarIcs([fixture.campus],new Date("2026-12-30"));
assert.equal(text,fixture.text);
for (const [card,expected] of fixture.targets) {
  const proposals = buildTurnActionProposals({req:{message:"政策"}, memory:{}, labs:[], competitions:[], calendarEvents:[],
    policyCards:[card],evidence:[{entity_type:"policy",title:card.title,eid:"E1"}],catalogVersion:"6",
    catalogSets:{majors:[],labs:[],competitions:[],directions:[],outlets:[],companies:[],playbooks:[]}});
  const actual = proposals.find(p=>p.kind==="tool_shortcut").preview.shortcuts[0];
  const target = policyTarget(card);
  assert.deepEqual(actual,expected);
  assert.deepEqual([actual.view,actual.entity_id,actual.section_id || ""],[target.view,target.id,target.sectionId || ""]);
}
""", dict(windows=windows, events=events, campus=campus, text=text, targets=targets))


if __name__ == "__main__":
    unittest.main()
