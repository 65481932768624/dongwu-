"""Wave 3A tests: SUDA 4.0 parabolic GPA solver, four-track eligibility, 9th native tool & sessionMemory."""
import json
from pathlib import Path
import subprocess
import unittest

from backend.app.config import Settings
from backend.app.core.agent_schemas import AgentStreamRequest
from backend.app.core.guardrail import Guardrail
from backend.app.data_loader import DataLoader
from backend.app.engines.agent_tools.gpa_eligibility import (
    evaluate_gpa_and_eligibility,
    suda_gpa_from_score,
    suda_score_from_gpa,
)
from backend.app.engines.agent_tools.v22_tool_dispatcher import V22ToolDispatcher
from backend.app.engines.agent_tools.v22_tool_schemas import V22_ARTIFACT_TOOLS, V22_OPENAI_TOOLS, V22_TOOL_NAMES

if __package__:
    from .test_v4_full_platform import NODE_SETUP
    from .test_v7_platform import HOOKS
else:
    from test_v4_full_platform import NODE_SETUP
    from test_v7_platform import HOOKS

ROOT = Path(__file__).resolve().parents[1]


class GpaEligibilityBackendTests(unittest.TestCase):
    def test_suda_parabolic_gpa_and_inverse(self):
        self.assertEqual(suda_gpa_from_score(59.9), 0.0)
        self.assertAlmostEqual(suda_gpa_from_score(60.0), 1.0, places=4)
        self.assertAlmostEqual(suda_gpa_from_score(100.0), 4.0, places=4)
        self.assertAlmostEqual(suda_score_from_gpa(4.0), 100.0, places=2)
        self.assertAlmostEqual(suda_score_from_gpa(3.7), 87.35, places=2)
        self.assertAlmostEqual(suda_score_from_gpa(3.0), 76.91, places=2)
        self.assertAlmostEqual(suda_score_from_gpa(1.0), 60.0, places=2)
        self.assertIsNone(suda_score_from_gpa(4.05))

    def test_projection_and_four_tracks(self):
        self.assertEqual(len(V22_OPENAI_TOOLS), 11)
        self.assertIn("evaluate_gpa_and_eligibility", V22_TOOL_NAMES)
        self.assertIn("evaluate_gpa_and_eligibility", V22_ARTIFACT_TOOLS)

        result = evaluate_gpa_and_eligibility(
            {
                "current_gpa": 3.35,
                "completed_gpa_credits": 45,
                "remaining_gpa_credits": 35,
                "target_gpa": 3.60,
                "rank_pct": 14,
                "comprehensive_rank_pct": 12,
                "cet6_score": 512,
                "has_failed_course": False,
                "volunteer_hours": 42,
            },
            grade=2,
            duration_years=4,
        )
        proj = result["gpa_projection"]
        self.assertTrue(proj["has_projection"])
        self.assertTrue(proj["achievable"])
        self.assertGreater(proj["required_future_gpa"], 3.9)
        self.assertEqual(proj["difficulty"], "高难度冲刺")
        self.assertEqual(len(proj["scenarios"]), 3)
        self.assertEqual(len(result["tracks"]), 4)
        by_id = {t["track_id"]: t for t in result["tracks"]}
        self.assertEqual(by_id["postgrad"]["status"], "高度匹配")
        self.assertEqual(by_id["scholarship"]["status"], "冲刺边缘")

        impossible = evaluate_gpa_and_eligibility(
            {
                "current_gpa": 2.4,
                "completed_gpa_credits": 90,
                "remaining_gpa_credits": 20,
                "target_gpa": 3.8,
            },
            grade=3,
        )
        self.assertFalse(impossible["gpa_projection"]["achievable"])
        self.assertIsNone(impossible["gpa_projection"]["required_future_score"])
        self.assertIn("重修", impossible["gpa_projection"]["difficulty"])

    def test_dispatcher_versioning_and_guardrail_clean(self):
        data = DataLoader(Settings().data_dir).reload()
        req = AgentStreamRequest(
            major_id="ai_2025",
            grade=2,
            goals=["postgrad"],
            known_skills=["Python"],
            completed_course_ids=[],
            message="帮我反推冲到 3.7 保研需要的分数",
        )
        dispatcher = V22ToolDispatcher(req, data, Guardrail())
        res1, art1 = dispatcher.execute(
            "evaluate_gpa_and_eligibility",
            {
                "current_gpa": 3.4,
                "completed_gpa_credits": 40,
                "remaining_gpa_credits": 40,
                "target_gpa": 3.7,
                "rank_pct": 12,
                "has_failed_course": False,
                "advisor_notes": "国家奖学金与保研均需稳住核心专业课成绩，具体以学院当年通知为准。",
                "priority_actions": ["重点攻克高学分专业核心课", "大三前通过六级并积累科研成果"],
                "revision_note": "初版测算",
            },
        )
        self.assertIsNotNone(art1)
        assert art1 is not None
        self.assertEqual(art1.kind, "gpa_diagnostic")
        self.assertEqual(art1.version, 1)
        self.assertIn("国家奖学金", art1.data["advisor_notes"])
        self.assertNotIn("相关内容已隐藏", art1.data["advisor_notes"])
        self.assertEqual(res1["kind"], "gpa_diagnostic")

        res2, art2 = dispatcher.execute(
            "evaluate_gpa_and_eligibility",
            {
                "current_gpa": 3.4,
                "completed_gpa_credits": 40,
                "remaining_gpa_credits": 40,
                "target_gpa": 3.6,
                "advisor_notes": "调整目标至 3.6 后压力更均衡。",
                "priority_actions": ["保持均分 90 以上"],
                "revision_note": "调整目标为 3.6",
            },
        )
        assert art2 is not None
        self.assertEqual(art2.version, 2)
        self.assertEqual(res2["version"], 2)


class GpaAndSessionMemoryFrontendTests(unittest.TestCase):
    def test_frontend_gpa_isomorphism_and_session_memory(self):
        script = NODE_SETUP + HOOKS + "const expected=" + json.dumps(V22_OPENAI_TOOLS) + r"""
;(async () => {
const schemas = require("./src/lib/core/toolSchemas");
assert.deepEqual(schemas.V22_OPENAI_TOOLS, expected);
const gpa = require("./src/lib/core/gpaEligibility");
assert.equal(gpa.sudaGpaFromScore(59), 0);
assert.equal(gpa.sudaGpaFromScore(60), 1);
assert.equal(gpa.sudaGpaFromScore(100), 4);
assert.equal(gpa.sudaScoreFromGpa(3.7), 87.35);
assert.equal(gpa.sudaScoreFromGpa(4.2), null);
const evalRes = gpa.evaluateGpaAndEligibility({
  current_gpa: 3.4, completed_gpa_credits: 40, remaining_gpa_credits: 40, target_gpa: 3.7,
  rank_pct: 9, comprehensive_rank_pct: 8, cet6_score: 520, has_failed_course: false, volunteer_hours: 40,
}, 2, 4);
assert.equal(evalRes.gpa_projection.has_projection, true);
assert.equal(evalRes.gpa_projection.required_future_gpa, 4);
assert.equal(evalRes.gpa_projection.required_future_score, 100);
assert.equal(evalRes.tracks.find(t => t.track_id === "scholarship").status, "高度匹配");

const mem = require("./src/lib/core/sessionMemory");
const redaction = mem.inspectOutboundRedaction("我叫张三，手机13800001234，月薪20k", "我叫[已脱敏姓名]，手机[已脱敏手机号]，[相关内容已隐藏]");
assert.equal(redaction.redacted, true);
assert.ok(redaction.categories.includes("手机号"));
assert.ok(redaction.categories.includes("商业薪资词"));
assert.equal(mem.inspectOutboundRedaction("普通问题", "普通问题").redacted, false);

const { emptyArtifacts } = require("./src/lib/core/artifactStore");
const chips = mem.extractMemoryConstraints(
  { major: "ai_2025", grade: 2, competition: false, goals: ["postgrad"] },
  "人工智能",
  12,
  [{ id: 1, role: "user", content: "我想保研，每周8小时学习3DGS，在未来校区，不想卷纯硬件，目标GPA 3.7", steps: [], sources: [], evidence: [], notices: [], suggestions: [] }],
  emptyArtifacts(),
  ["mem:campus"],
);
assert.ok(chips.some(c => c.id === "mem:hours" && c.label.includes("8")));
assert.ok(chips.some(c => c.id === "mem:gpa" && c.label.includes("3.7")));
assert.ok(chips.some(c => c.category === "exclude" && c.label.includes("纯硬件")));
assert.ok(!chips.some(c => c.id === "mem:campus"));

const saved = mem.saveSessionsToStorage([{
  id: "s1", title: "测试会话13800001234", updatedAt: "2027-01-01T00:00:00Z", majorId: "ai_2025", grade: 2,
  turns: [{ id: 1, role: "user", content: "联系13800001234", steps: [], sources: [], evidence: [], notices: [], suggestions: [] }],
  dismissedChips: [], artifacts: emptyArtifacts(),
}]);
assert.equal(saved, true);
const loaded = mem.loadSessionsFromStorage();
assert.equal(loaded.length, 1);
assert.doesNotMatch(loaded[0].title, /13800001234/);
assert.doesNotMatch(loaded[0].turns[0].content, /13800001234/);
})().catch(e => { console.error(e); process.exitCode = 1; });
"""
        run = subprocess.run(["node", "-"], cwd=ROOT / "frontend", encoding="utf8", input=script,
                             capture_output=True, timeout=60)
        self.assertEqual(run.returncode, 0, run.stderr or run.stdout)


if __name__ == "__main__":
    unittest.main()
