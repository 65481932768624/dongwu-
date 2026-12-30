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
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import secrets
import subprocess
import threading
import unittest
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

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

        verified_count = 0
        unverified_count = 0
        py_sample_signatures: dict[str, dict] = {}

        for row in majors:
            plan = self.data.majors[row.major_id]
            course_ids = {c.course_id for c in plan.courses}
            has_prereqs = any(bool(c.prerequisites) for c in plan.courses)
            expected_verified = bool(
                plan.has_detailed_dag
                and has_prereqs
                and bool(plan.courses)
                and bool(plan.modules)
                and plan.confidence_status != "未检索到"
                and not plan.stale_warning
            )
            if expected_verified:
                verified_count += 1
            else:
                unverified_count += 1

            for grade in range(1, 6):
                guide = get_major_guide(row.major_id, grade, self.data)
                self.assertEqual(guide.major_id, row.major_id)
                self.assertEqual(guide.grade, grade)
                self.assertEqual(guide.plan_verified, expected_verified, (row.major_id, grade))
                if not expected_verified:
                    self.assertIn("待核对", guide.missing_plan_notice, row.major_id)
                    self.assertIn("目录", guide.missing_plan_notice, row.major_id)
                else:
                    self.assertEqual(guide.missing_plan_notice, "", row.major_id)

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

                if grade in (1, 3) and row.major_id in ("cs_2025", "clinical_med_2025", "physics_norm_2025", "law_2025"):
                    py_sample_signatures[f"{row.major_id}_g{grade}"] = {
                        "plan_verified": guide.plan_verified,
                        "candidate_ids": [c.candidate_id for c in guide.controlled_candidates],
                        "starter_entity_ids": [s.entity_id for s in guide.starter_chips],
                    }

        self.assertEqual(verified_count, 28)
        self.assertEqual(unverified_count, 115)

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
let verified = 0, unverified = 0;
for (const row of snapshot.majors_catalog.majors) {
  const plan = snapshot.major_plans[row.major_id];
  const courseIds = new Set(plan.courses.map(c => c.course_id));
  const hasPrereqs = plan.courses.some(c => c.prerequisites.length > 0);
  const expectedVerified = Boolean(plan.has_detailed_dag && hasPrereqs && plan.courses.length > 0 && plan.modules.length > 0 && plan.confidence_status !== "未检索到" && !plan.stale_warning);
  if (expectedVerified) verified++; else unverified++;
  for (let grade = 1; grade <= 5; grade++) {
    const guide = buildMajorGuideFromCatalog(row.major_id, grade, snapshot, plan);
    assert.equal(guide.major_id, row.major_id);
    assert.equal(guide.plan_verified, expectedVerified, row.major_id);
    if (!expectedVerified) assert.match(guide.missing_plan_notice, /待核对/, row.major_id);
    else assert.equal(guide.missing_plan_notice, "", row.major_id);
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
    if (fixture.signatures[sigKey]) {
      assert.equal(guide.plan_verified, fixture.signatures[sigKey].plan_verified, sigKey);
      assert.deepEqual(guide.controlled_candidates.map(c => c.candidate_id), fixture.signatures[sigKey].candidate_ids, sigKey);
      assert.deepEqual(guide.starter_chips.map(s => s.entity_id), fixture.signatures[sigKey].starter_entity_ids, sigKey);
    }
  }
}
assert.equal(verified, 28);
assert.equal(unverified, 115);
const asyncGuide = await getMajorGuide("cs_2025", 1);
assert.equal(asyncGuide.major_id, "cs_2025");
assert.equal(asyncGuide.plan_verified, true);
const badGuide = await getMajorGuide("nonexistent_major_999", 2);
assert.equal(badGuide.plan_verified, false);
assert.match(badGuide.missing_plan_notice, /待核对/);
""",
            dict(signatures=py_sample_signatures),
        )

    # 2. ID-only filtering of model fabricated candidate_ids + 0 Critic false positive + 2-round skip
    def test_id_only_dynamic_chips_drops_fabricated_ids_and_zero_critic_false_positive(self):
        guide = get_major_guide("cs_2025", 1, self.data)
        valid_cand = next(c for c in guide.controlled_candidates if c.kind == "direction")
        proposed = [
            {"candidate_id": "cand_fake_course_999", "reason": "虚构课程", "evidence_ids": ["E1"]},
            {"candidate_id": "cand_evil_lab_000", "reason": "虚构导师", "evidence_ids": ["E99"]},
            {
                "candidate_id": valid_cand.candidate_id,
                "reason": "必须修满999学分并联系fake@evil.com",  # unsafe reason must be replaced deterministically
                "evidence_ids": ["E1", "E99"],
            },
        ]
        chips, dropped = resolve_dynamic_chips(guide, proposed, frozenset({"E1"}), max_chips=4)
        self.assertEqual(dropped, 2)
        self.assertEqual(len(chips), 4)
        self.assertEqual(chips[0].candidate_id, valid_cand.candidate_id)
        self.assertEqual(chips[0].label, valid_cand.label[:48])
        self.assertEqual(chips[0].entity_id, valid_cand.entity_id)
        self.assertEqual(chips[0].evidence_ids, ["E1"])  # E99 stripped
        self.assertNotIn("999学分", chips[0].reason)
        self.assertNotIn("fake@evil.com", chips[0].reason)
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
        self.assertNotIn("cand_fake_course_999", [c.candidate_id for c in res.dynamic_chips])
        self.assertEqual(res.follow_up_cards, [])  # force_skip_clarify respected

        # Node TS runtime parity
        self.run_node(
            r"""
const { agentTurn } = require("./src/lib/static/staticAgentRuntime");
const { getMajorGuide, resolveDynamicChips } = require("./src/lib/static/dynamicGuide");
const guide = await getMajorGuide("cs_2025", 1);
const { chips, droppedInvalid } = resolveDynamicChips(guide, fixture.proposed, new Set(["E1"]), [], 4);
assert.equal(droppedInvalid, 2);
assert.equal(chips.length, 4);
assert.equal(chips[0].candidate_id, fixture.validCid);
assert.deepEqual(chips[0].evidence_ids, ["E1"]);
assert.ok(!chips[0].reason.includes("999学分"));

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
assert.ok(!res.dynamic_chips.some(c => c.candidate_id === "cand_fake_course_999"));
assert.equal(res.follow_up_cards.length, 0);
""",
            dict(proposed=proposed, validCid=valid_cand.candidate_id, fakePlan=fake_plan, fakeSynth=fake_synth),
        )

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
""",
            dict(
                fullBottlenecks=full["prerequisite_bottlenecks"],
                fullGaps=full["campus_research_gaps"],
                spec=spec,
                filteredCollege=filtered["selected_college"],
                filteredGaps=filtered["campus_research_gaps"],
            ),
        )

    # 8. Descriptors parity, proxy .bundle passthrough + PII scrubbing, layered notices, bootstrap 0-bloat
    def test_descriptors_proxy_bundles_notices_and_protected_files(self):
        # Protected bootstrap.json must remain strictly 476,998 bytes (0 bloat)
        self.assertEqual((ROOT / "frontend/public/data-chunks/bootstrap.json").stat().st_size, 476998)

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
                toolCount=len(tool_descriptors()),
                actionCount=len(action_plugin_descriptors()),
                toolNames=[d["name"] for d in tool_descriptors()],
                actionKinds=[d["kind"] for d in action_plugin_descriptors()],
            ),
        )

        # Proxy core sync across worker & both platform bundles
        core_bytes = (PROXY / "agent_proxy_core.mjs").read_bytes()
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
  completed_course_ids: ["CS101", "MATH101"],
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
    body, requestContext: { sourceIp: "127.0.0.2" },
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
        self.assertEqual(forwarded["completed_course_ids"], ["CS101", "MATH101"])
        self.assertEqual(forwarded["controlled_candidates"][0]["candidate_id"], "cand_dir_cv")
        self.assertNotIn("13800001234", json.dumps(forwarded, ensure_ascii=False))
        self.assertIn("[已脱敏手机号]", forwarded["controlled_candidates"][0]["label"])


if __name__ == "__main__":
    unittest.main()
