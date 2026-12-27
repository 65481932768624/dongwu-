import json
from collections import Counter
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.data_loader import load_lab
from backend.app.engines.advisor import policy_index
from backend.app.engines.intent_nlu import discipline_skill_bucket, understand_query
from backend.app.llm.guardrail import Guardrail
from backend.app.main import create_app
if __package__:
    from .test_v4_full_platform import NODE_SETUP
else:
    from test_v4_full_platform import NODE_SETUP


ROOT = Path(__file__).resolve().parents[1]
LAB_DIMENSIONS = {"core_tech", "programming_and_tools", "math_and_theory", "research_and_soft_skills", "nice_to_have"}


class V5PlatformTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        settings = Settings(_env_file=None, data_dir=ROOT / "data", app_llm_mode="offline", openai_api_key="")
        cls.correction_path = Path(cls.enterClassContext(TemporaryDirectory())) / "corrections.jsonl"
        app = create_app(settings, correction_log_path=cls.correction_path)
        cls.client = cls.enterClassContext(TestClient(app))
        cls.data = app.state.loader.reload(force=False)

    def get(self, path, **params):
        response = self.client.get(f"/api/v1{path}", params=params)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def post(self, path, **payload):
        response = self.client.post(f"/api/v1{path}", json=payload)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def run_frontend(self, script, fixture=None):
        result = subprocess.run(
            ["node", "-"], cwd=ROOT / "frontend", capture_output=True, encoding="utf-8",
            input=f"const fixture = {json.dumps(fixture)};\n" + NODE_SETUP + script, timeout=45,
        )
        self.assertEqual(result.returncode, 0, result.stderr or result.stdout)

    def test_taxonomy_colloquialisms_and_constraints(self):
        taxonomy = self.get("/nlu/taxonomy")
        self.assertGreaterEqual(len(taxonomy["colloquial_synonyms"]), 500)
        self.assertEqual(len(taxonomy["negative_constraints"]), 11)
        buckets = {discipline_skill_bucket(row) for row in self.data.majors_catalog.majors}
        self.assertEqual(buckets, taxonomy["known_skills_by_discipline"]["groups"].keys())
        for major_id, expected in {
            "ds_bigdata_2025": "工学-计算机软件", "rail_signal_2025": "工学-硬件机械制造",
            "architecture_2025": "工学-化工材料建筑纺织", "nursing_2025": "医学",
            "history_norm_2025": "历史哲学", "pe_norm_2025": "教育学与体育",
        }.items():
            major = next(row for row in self.data.majors_catalog.majors if row.major_id == major_id)
            self.assertEqual(discipline_skill_bucket(major), expected)
        for row in taxonomy["negative_constraints"]:
            with self.subTest(constraint=row["constraint_id"]):
                self.assertIn(row["constraint_id"], understand_query(row["trigger_phrases"][0], self.data)["excluded_tags"])
                result = understand_query("", self.data, excluded_preferences=[row["constraint_id"]])
                self.assertIn(row["gentle_note"], result["gentle_notes"])
                self.assertEqual(result["downweight_direction_ids"], row["downweight_direction_ids"])
        message = "家里条件一般，数学不好不想写代码，大一能干啥"
        signals = understand_query(message, self.data)
        self.assertIn("financial_aid", signals["policy_tabs"])
        self.assertIn("exploration", signals["intents"])
        self.assertIn("cpp_systems_perf", signals["downweight_direction_ids"])
        self.assertIn("ai_office_nocode_coze_dify", signals["recommended_direction_ids"])
        report = self.post("/advisor/chat", major_id="cs_2025", message=message)
        self.assertIn("识别到资助/贫困助学金需求", report["understood_signals"])
        self.assertIn("识别到负向偏好：不想高强度写代码", report["understood_signals"])
        self.assertTrue(report["excluded_notes"])
        self.assertTrue(report["recommended_directions"])
        self.assertFalse({row["direction_id"] for row in report["recommended_directions"]}
                         & set(signals["downweight_direction_ids"]))
        self.assertIn(("financial_aid", "awards_academies"),
                      {(row["policy_target_tab"], row["policy_view"]) for row in report["policy_cards"]})

    def test_competition_search_chat_and_direction_switch(self):
        expected_ids = {"码蹄杯": "comp_matibei", "百度之星": "comp_baidu_star",
                        "CCF CSP": "comp_ccf_csp", "天梯赛": "comp_c4_gplt", "田家炳": "comp_tianjiabing"}
        for query, expected in expected_ids.items():
            with self.subTest(query=query):
                matches = self.get("/competitions", q=query)
                self.assertIn(expected, {row["comp_id"] for row in matches})
                answer = self.post("/advisor/chat", major_id="cs_2025", message=f"想了解{query}，应该怎么准备？")
                self.assertEqual(answer["recommended_competitions"][0]["comp_id"], expected)
                self.assertIn(query, answer["reply"])
        matches = self.get("/competitions", major_id="cs_2025", q="码蹄杯")
        self.assertEqual(matches[0]["comp_id"], "comp_matibei")
        self.assertTrue(matches[0]["prep_strategy"] and matches[0]["schedule"] and matches[0]["official_url"])
        switched = self.post("/advisor/chat", major_id="cs_2025", message="我目前想改学 STM32",
                             history=[{"role": "user", "content": "我想学 Unity"}])
        self.assertEqual(switched["recommended_directions"][0]["direction_id"], "mcu_embedded_hardware")

    def test_six_step_adaptive_interview(self):
        path = "/advisor/interview"
        first = self.post(path)
        self.assertEqual(len(first["quick_options"]["major_id"]), 143)
        second = self.post(path, intake={**first["intake"], "grade": 1, "major_id": "cs_2025"})
        self.assertEqual(second["intake"]["step"], 2)
        self.assertEqual(len(second["quick_options"]["excluded_preferences"]), 11)
        third = self.post(path, intake={**second["intake"], "primary_goals": ["research_lab"],
                                       "excluded_preferences": ["no_study_abroad"]})
        self.assertEqual(third["intake"]["step"], 3)
        skills = [row["value"] for row in third["quick_options"]["known_skills"]]
        self.assertIn("Python 编程与脚本", skills)
        achievement = third["quick_options"]["prior_achievements"][0]["value"]
        fourth = self.post(path, intake={**third["intake"], "known_skills": ["Python 编程与脚本"],
                                        "prior_achievements": [achievement]})
        self.assertEqual(fourth["intake"]["step"], 4)
        self.assertEqual(len(fourth["quick_options"]["work_styles"]), 7)
        self.assertEqual(len(fourth["quick_options"]["interest_areas"]), 60)
        fifth = self.post(path, intake={**fourth["intake"], "work_styles": ["build_code_tools"],
                                       "interest_areas": ["deep_learning_multimodal"]})
        self.assertEqual(fifth["intake"]["step"], 5)
        self.assertTrue(fifth["quick_options"]["academic_pace"])
        self.assertIn("贫困助学金与资助", [row["value"] for row in fifth["quick_options"]["special_concerns"]])
        sixth = self.post(path, intake={**fifth["intake"], "academic_pace": "按部就班", "weekly_hours": "3–6 小时",
                                       "special_concerns": ["贫困助学金与资助"]})
        self.assertEqual(sixth["intake"]["step"], 6)
        self.assertGreaterEqual(len(sixth["quick_options"]["interview_scenarios"]), 10)
        report = self.post(path, intake=sixth["intake"], user_input="也想了解百度之星")
        self.assertTrue(report["completed"])
        self.assertEqual(report["skill_gap_summary"]["known_skills"], ["Python 编程与脚本"])
        self.assertEqual(report["skill_gap_summary"]["prior_achievements"], [achievement])
        for field in ("top_matched_skills", "priority_gap_skills", "starting_stage_advice"):
            self.assertTrue(report["skill_gap_summary"][field], field)
        self.assertTrue(report["excluded_notes"])
        self.assertTrue(report["recommended_outlets"])
        self.assertIn("comp_baidu_star", {row["comp_id"] for row in report["recommended_competitions"]})
        self.assertIn("financial_aid", {row["policy_tab"] for row in report["policy_cards"]})
        self.assertGreaterEqual(len({row["college"] for row in report["recommended_labs"]}), 3)
        self.assertTrue(all(row["match_mode"] == "skill_match" for row in report["recommended_labs"]))
        early = self.post(path, intake={**second["intake"], "primary_goals": ["undecided"]}, generate_now=True)
        self.assertTrue(early["show_all_directions_picker"])
        self.assertTrue(all(row["match_mode"] == "undecided_major_infer" for row in early["recommended_labs"]))

    def test_dual_mode_labs_and_all_skill_dimensions(self):
        skill = self.get("/labs", mode="skill_match", major_id="cs_2025", known_skills="Python,SQL",
                         completed_skills="概率统计", interests="深度学习")
        inferred = self.get("/labs", mode="undecided_major_infer", major_id="architecture_2025")
        for mode, rows in (("skill_match", skill), ("undecided_major_infer", inferred)):
            self.assertGreaterEqual(len(rows), 385)
            self.assertEqual(len({row["college"] for row in rows}), 29)
            self.assertEqual([row["match_score"] for row in rows], sorted((row["match_score"] for row in rows), reverse=True))
            self.assertTrue(any(row["matched_skills"] for row in rows[:10]))
            for row in rows:
                self.assertEqual(row["match_mode"], mode)
                self.assertTrue(all(row["required_skills"][field] for field in LAB_DIMENSIONS))
                self.assertTrue(0 <= row["match_score"] <= 100 and row["match_reason"])
                self.assertLessEqual(len(row["matched_skills"]), 6)
                self.assertLessEqual(len(row["missing_skills"]), 6)
                self.assertFalse(set(row["matched_skills"]) & set(row["missing_skills"]))
        self.assertTrue(any("跨学院" in row["match_reason"] and row["matched_skills"] for row in inferred))
        original = self.get("/labs")
        self.assertTrue(any(row["department"] for row in original))
        target = next(row for row in original if row["required_skills"]["research_and_soft_skills"])
        term = target["required_skills"]["research_and_soft_skills"][0]
        matching = self.get("/labs", q=term, known_skills=term)
        self.assertEqual({row["lab_id"] for row in matching}, {row["lab_id"] for row in self.get("/labs", q=term)})
        self.assertIn(term, next(row for row in matching if row["lab_id"] == target["lab_id"])["matched_skills"])

    def test_credit_tables_and_outlet_coverage_for_every_major(self):
        self.assertEqual(len(self.data.majors), 143)
        for major_id, plan in self.data.majors.items():
            with self.subTest(major=major_id):
                expected_by_module = Counter()
                for course in plan.courses:
                    expected_by_module[course.module] += course.credits
                result = self.post("/academic/evaluate", major_id=major_id, current_semester=min(10, plan.duration_years * 2),
                                   completed_course_ids=[course.course_id for course in plan.courses])
                self.assertTrue(result["has_credit_table"])
                self.assertGreater(result["completion_pct"], 0)
                self.assertTrue(result["acquired_skills"] and result["major_core_skills"] and result["curriculum_highlights"])
                self.assertAlmostEqual(result["completed_credits"], sum(gap["completed_credits"] for gap in result["module_gaps"]))
                self.assertGreaterEqual(len(self.get("/outlets", major_id=major_id)), 3)
                if not plan.has_detailed_dag:
                    self.assertEqual({gap["module_name"]: gap["completed_credits"] for gap in result["module_gaps"]},
                                     {name: round(earned, 2) for name, earned in expected_by_module.items()})
        plan = self.get("/majors/architecture_2025/plan")
        self.assertTrue(plan["has_detailed_dag"])
        self.assertEqual(plan["duration_years"], 5)
        catalog = self.get("/majors/ds_bigdata_2025/plan")
        self.assertFalse(catalog["has_detailed_dag"])
        course = next(row for row in catalog["courses"] if row["module"] == "通识教育必修")
        result = self.post("/academic/evaluate", major_id="ds_bigdata_2025", completed_course_ids=[course["course_id"]] * 2)
        credits = {gap["module_name"]: gap["completed_credits"] for gap in result["module_gaps"]}
        self.assertEqual(credits["通识教育必修"], course["credits"])
        self.assertEqual(credits["通识教育选修（含文化与艺术≥2学分）"], 0)

    def test_financial_aid_amounts_and_privacy_boundaries(self):
        bundle = self.get("/policies")
        aid = bundle["financial_aid"]
        self.assertEqual(len(aid["detailed_summary"]), 10)
        self.assertIn("3700元/生/年", aid["detailed_summary"]["national_grants"]["amount_or_standard"])
        self.assertIn("20000元", aid["detailed_summary"]["student_loans"]["amount_or_standard"])
        self.assertEqual(len(bundle["campus_calendar"]["events"]), 100)
        summary = bundle["scholarships_meta"]["detailed_summary"]["national_standard_update_2024_2026"]
        self.assertIn("10000", json.dumps(summary, ensure_ascii=False))
        for field in aid["detailed_summary"]:
            self.assertTrue(any(row["policy_section_id"] == field and row["policy_tab"] == "financial_aid"
                                for row in policy_index(self.data.policies)))
        answer = self.post("/advisor/chat", major_id="cs_2025", message="国家助学金的申请和资助标准是多少？")
        self.assertIn("3700", answer["reply"])
        scholarship = self.post("/advisor/chat", major_id="cs_2025", message="国家奖学金金额和申请条件")
        self.assertIn("10000", scholarship["reply"])
        guardrail = Guardrail()
        for official in ("助学贷款上限20000元/年", "国家奖学金10000元/年", "学费补偿20000元/年"):
            self.assertEqual(guardrail.filter_text(official), (official, True))
        for commercial in ("助学金岗位月薪9000元", "奖学金对标实习8000元/年", "奖学金 base pay 9500",
                           "岗位每小时260元", "8k–12k"):
            self.assertFalse(guardrail.filter_text(commercial)[1])
        cleaned = guardrail.clean_data({"financial_aid": {"amount_or_standard": "3700元/年；手机号１３８００１３８０００；岗位每小时90元"}})
        self.assertEqual(cleaned["financial_aid"]["amount_or_standard"].split(";")[0], "3700元/年")
        self.assertNotIn("13800138000", str(cleaned))
        lab = load_lab({"lab_id": "test", "source_url": "https://www.suda.edu.cn",
                        "confidence_status": "已核实", "public_email": "private@example.edu"})
        self.assertEqual(lab.public_email, "未检索到公开信息")
        answer = self.post("/advisor/chat", major_id="cs_2025",
                           message="我叫示例学生，学号是202512345678，student@example.edu，138-0013-8000，岗位月薪25k。想申请助学金。")
        self.assertFalse(answer["guardrail_passed"])
        for secret in ("示例学生", "202512345678", "student@example.edu", "138-0013-8000", "25k"):
            self.assertNotIn(secret, json.dumps(answer, ensure_ascii=False))

    def test_p1_privacy_persistence_and_post_matching(self):
        sensitive = "计算机绘图 20251234，联系人 张三，学号20244027001，本人李四"
        clean, passed = Guardrail().filter_text(sensitive + "，2026-12-20")
        self.assertFalse(passed)
        self.assertIn("2026-12-20", clean)
        self.assertEqual(Guardrail().filter_text("2026-12-20"), ("2026-12-20", True))
        saved = self.post("/feedback/correction", target_type="other", target_id="example", issue_description=sensitive)
        self.assertFalse(saved["guardrail_passed"])
        with patch("backend.app.routers.catalog.filter_labs", return_value=[]) as matching:
            self.post("/labs/match", mode="skill_match", q=sensitive, skill=sensitive,
                      known_skills=[sensitive], completed_skills=[sensitive], interests=[sensitive])
            fields = json.dumps(matching.call_args.kwargs, ensure_ascii=False)
        for value in ("20251234", "张三", "20244027001", "李四"):
            self.assertNotIn(value, clean)
            self.assertNotIn(value, fields)
            self.assertNotIn(value, self.correction_path.read_text(encoding="utf-8"))
        public = self.get("/labs", college="计算机科学与技术学院")
        self.assertTrue(public)
        self.assertEqual(public, self.post("/labs/match", college="计算机科学与技术学院"))
        self.run_frontend(r"""
const { api } = require('./src/lib/api');
const { safeStudentText } = require('./src/lib/privacy');
const { buildStudyPlanMarkdown, sanitizeBookmarks } = require('./src/lib/workspace');
const calls = [];
global.fetch = async (url, init) => { calls.push({ url, init }); return { ok: true, json: async () => [] }; };
(async () => {
  const sensitive = fixture;
  const bookmarks = [{ type: 'lab', id: 'catalog_id', title: sensitive, subtitle: sensitive }];
  const report = buildStudyPlanMarkdown({
    major: 'cs_2025', grade: 2, goals: [], knownSkills: [sensitive], priorAchievements: [sensitive], interviewContext: sensitive,
  }, '计算机科学与技术', bookmarks, 0, 0);
  assert.equal(safeStudentText('2026-12-20'), '2026-12-20');
  assert.equal(sanitizeBookmarks(bookmarks)[0].id, 'catalog_id');
  await api.listLabs({ q: sensitive, known_skills: [sensitive] });
  await api.listLabs({ mode: 'undecided_major_infer' });
  await api.listLabs({ college: '计算机科学与技术学院' });
  assert.match(calls[0].url, /\/labs\/match$/);
  assert.equal(calls[0].init.method, 'POST');
  assert.match(calls[1].url, /\/labs\/match$/);
  assert.match(calls[2].url, /\/labs\?college=/);
  assert.equal(calls[2].init.method, undefined);
  for (const secret of ['张三', '20251234', '20244027001', '李四']) {
    for (const output of [report, safeStudentText(sensitive), JSON.stringify(sanitizeBookmarks(bookmarks)), calls[0].init.body]) {
      assert.ok(!output.includes(secret), output);
    }
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
""", sensitive)

    def test_p1_recruitment_pay_and_official_aid_in_both_advisors(self):
        commercial = ["招聘给 8 千到 1 万", "招聘 8千-1万", "月给 8000", "开价 15k", "offer 20w"]
        for value in commercial:
            self.assertEqual(Guardrail().filter_text(value)[0], "[相关内容已隐藏]")
        mixed = "国家助学金按档资助，高校在2500—5000元范围内分2—3档；退役士兵享受3700元/年，招聘 8千-1万"
        filtered = Guardrail().filter_text(mixed)[0]
        self.assertIn("2500—5000元", filtered)
        self.assertIn("3700元/年", filtered)
        self.assertIn("[相关内容已隐藏]", filtered)
        question = "国家助学金的申请和资助标准是多少？"
        answer = self.post("/advisor/chat", major_id="cs_2025", message=question)
        interview = self.post("/advisor/interview", protocol_version=5, intake={"step": 6, "grade": 2, "major_id": "cs_2025"},
                              user_input=question)
        for output in [answer["reply"], *[next(card for card in row["policy_cards"]
                        if card["policy_section_id"] == "national_grants")["summary"] for row in (answer, interview)]]:
            self.assertIn("3700元/年", output)
            self.assertIn("2500—5000元", output)
            self.assertNotIn("[相关内容已隐藏]", output)
        self.run_frontend(r"""
const { safeStudentText } = require('./src/lib/privacy');
const { chatFromSnapshot, interviewFromSnapshot } = require('./src/lib/staticAdvisor');
for (const text of fixture.commercial) assert.equal(safeStudentText(text), '[相关内容已隐藏]');
const mixed = safeStudentText(fixture.mixed);
assert.match(mixed, /2500—5000元.*3700元\/年.*相关内容已隐藏/);
const chat = chatFromSnapshot(snapshot, { major_id: 'cs_2025', grade: 2, goals: [], history: [], message: fixture.question });
const interview = interviewFromSnapshot(snapshot, { protocol_version: 5, user_input: fixture.question,
  intake: { step: 6, grade: 2, major_id: 'cs_2025', primary_goals: [], interest_areas: [], extra_notes: '', skill_level: '' } });
for (const text of [chat.reply, ...[chat, interview].map((answer) => answer.policy_cards.find(
  (card) => card.policy_section_id === 'national_grants').summary)]) {
  assert.match(text, /2500—5000元/);
  assert.match(text, /3700元\/年/);
  assert.doesNotMatch(text, /相关内容已隐藏/);
}
""", {"commercial": commercial, "mixed": mixed, "question": question})

    def test_p1_quadratic_gpa_and_grade_only_credits(self):
        self.run_frontend(r"""
const { calculateGpa } = require('./src/components/GrowthToolboxView');
for (const [score, expected] of [[100, '4.00'], [90, '3.81'], [85, '3.58'], [75, '2.83'], [64, '1.57'], [60, '1.00'], [59, '0.00'], [150, '4.00'], [-1, '0.00']]) {
  assert.equal(calculateGpa([{ score: String(score), credits: '3' }]).gpa.toFixed(2), expected);
}
const rows = [{ score: '90', credits: '3' }, { score: '60', credits: '1' }, { gradeOnly: true, score: '', credits: '8' },
  { score: '100', credits: 'Infinity' }, { score: '100', credits: '-1' }, { score: '100', credits: 'NaN' }];
const result = calculateGpa(rows);
assert.equal(result.credits, 12);
assert.equal(result.gpa.toFixed(2), '3.11');
assert.equal(result.average, 82.5);
for (const score of ['Infinity', 'NaN', '']) assert.equal(calculateGpa([{ score, credits: '3' }]).gpa, null);
""")

    def test_p1_credit_caps_art_subsets_and_innovation_allocation(self):
        self.run_frontend(r"""
const { accounting, safeCredit } = require('./src/lib/academicCredits');
const plan = snapshot.major_plans.ds_bigdata_2025;
const history = plan.courses.find((row) => row.module.startsWith('通识教育选修') && !/文学与艺术|美育/.test(row.name));
assert.ok(history);
const partial = accounting(plan, [history.course_id, history.course_id], { cultureArt: 2 });
assert.equal(partial.general, history.credits);
assert.equal(partial.culture, 0);
assert.equal(partial.total, history.credits);
assert.equal(safeCredit(Infinity, 10), 0);
assert.equal(safeCredit(NaN, 10), 0);
assert.equal(safeCredit('9', 10), 0);
const counted = accounting(plan, plan.courses.map((row) => row.course_id), { generalElective: 30, cultureArt: 2 });
assert.equal(counted.total, plan.total_credits_required);
assert.equal(counted.progress, 100);
assert.equal(counted.manualCredits, 30);
assert.ok(counted.rows.some((row) => row.excess > 0));
assert.ok(counted.rows.every((row) => row.counted <= row.required_credits));
const geCap = plan.modules.find((row) => row.module_name.startsWith('通识教育选修')).required_credits;
const innovation = accounting(plan, [], { generalElective: Math.max(0, geCap - 2), innovation: 100 });
assert.equal(innovation.rows.find((row) => row.module_name.startsWith('通识教育选修')).innovation, 2);
assert.equal(innovation.rows.find((row) => row.module_name.includes('专业方向选修')).innovation, 8);
assert.equal(innovation.rows.find((row) => /实践/.test(row.module_name)).innovation, 0);
""")

    def test_p1_coverage_reconciles_for_all_28_detailed_plans(self):
        detailed = [plan for plan in self.data.majors.values() if plan.has_detailed_dag]
        self.assertEqual(len(detailed), 28)
        for plan in detailed:
            with self.subTest(plan=plan.major_id):
                result = self.post("/academic/evaluate", major_id=plan.major_id,
                                   completed_course_ids=[row.course_id for row in plan.courses])
                self.assertEqual([row.listed_credits for row in plan.modules],
                                 [row["completed_credits"] for row in result["module_gaps"]])
                self.assertAlmostEqual(sum(row.listed_credits for row in plan.modules), result["completed_credits"])
        self.run_frontend(r"""
const { accounting } = require('./src/lib/academicCredits');
const plan = snapshot.major_plans.architecture_2025;
const completed = plan.courses.map((row) => row.course_id);
const partial = accounting(plan, completed, {});
assert.equal(partial.listedCredits, 145);
assert.equal(partial.unlistedCredits, 45);
assert.equal(partial.partialLedger, true);
const supplements = Object.fromEntries(partial.rows.map((row, i) => [plan.modules[i].module_id, row.supplementLimit]));
const complete = accounting(plan, completed, { moduleSupplements: supplements });
assert.equal(complete.total, 190);
assert.ok(complete.rows.every((row) => row.remaining === 0));
assert.equal(complete.partialLedger, true);
for (const plan of Object.values(snapshot.major_plans).filter((row) => !row.has_detailed_dag)) {
  assert.ok(plan.modules.every(({ module_id }) => module_id));
  assert.equal(new Set(plan.modules.map(({ module_id }) => module_id)).size, plan.modules.length);
}
""")

    def test_p1_v5_freetext_steps_and_stale_profile_response(self):
        intake = {"step": 3, "grade": 2, "major_id": "cs_2025", "primary_goals": ["direct_employment"],
                  "skill_level": "有一些基础", "interest_areas": [], "extra_notes": ""}
        answer = "平面排版、Python爬虫、已过英语四级"
        fourth = self.post("/advisor/interview", protocol_version=5, intake=intake, user_input=answer)
        self.assertEqual(fourth["intake"]["known_skills"], ["平面排版", "Python爬虫"])
        self.assertEqual(fourth["intake"]["prior_achievements"], ["已过英语四级"])
        fifth = self.post("/advisor/interview", protocol_version=5, intake=fourth["intake"])
        self.assertFalse(fifth["completed"])
        self.assertEqual(fifth["intake"]["step"], 5)
        sixth = self.post("/advisor/interview", protocol_version=5, intake=fifth["intake"])
        self.assertFalse(sixth["completed"])
        self.assertEqual(sixth["intake"]["step"], 6)
        self.assertTrue(self.post("/advisor/interview", protocol_version=4, intake=fourth["intake"])["completed"])
        self.assertTrue(self.post("/advisor/interview", intake={**intake, "step": 4})["completed"])
        self.assertFalse(self.post("/advisor/interview", protocol_version=5, intake={**intake, "step": 4})["completed"])
        self.run_frontend(r"""
const react = require('react');
const { api } = require('./src/lib/api');
const workspace = require('./src/lib/workspace');
const { interviewFromSnapshot } = require('./src/lib/staticAdvisor');
const fourth = interviewFromSnapshot(snapshot, { protocol_version: 5, intake: fixture.intake, user_input: fixture.answer });
assert.deepEqual(fourth.intake.known_skills, ['平面排版', 'Python爬虫']);
assert.deepEqual(fourth.intake.prior_achievements, ['已过英语四级']);
const fifth = interviewFromSnapshot(snapshot, { protocol_version: 5, intake: fourth.intake });
assert.equal(fifth.completed, false);
assert.equal(fifth.intake.step, 5);
assert.equal(interviewFromSnapshot(snapshot, { protocol_version: 5, intake: fifth.intake }).intake.step, 6);
assert.equal(interviewFromSnapshot(snapshot, { protocol_version: 4, intake: fourth.intake }).completed, true);

const state = [];
let cursor = 0;
react.useState = (initial) => {
  const index = cursor++;
  if (!(index in state)) state[index] = initial;
  return [state[index], (value) => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
};
react.useRef = (initial) => state[cursor++] ?? (state[cursor - 1] = { current: initial });
react.useEffect = () => {};
react.useLayoutEffect = (effect) => effect();
workspace.useRemote = () => ({});
const { ConversationalHubView } = require('./src/components/ConversationalHubView');
const session = { current: 0 };
let profile = { major: 'cs_2025', grade: 2, goals: [], competition: false };
const render = () => {
  cursor = 0;
  return ConversationalHubView({ profile, profileSession: session, active: true, onProfile: (value) => { profile = value; }, onOpen: () => {} });
};
function find(node, type) {
  if (Array.isArray(node)) return node.map((child) => find(child, type)).find(Boolean);
  if (!node?.props) return undefined;
  return node.type === type ? node : find(node.props.children, type);
}
let finish;
api.advisorInterview = (payload) => new Promise((resolve) => {
  assert.equal(payload.protocol_version, 5);
  finish = () => resolve(interviewFromSnapshot(snapshot, payload));
});
(async () => {
  find(render(), 'textarea').props.onChange({ target: { value: '大二计算机科学与技术' } });
  find(render(), 'form').props.onSubmit({ preventDefault() {} });
  session.current += 1;
  const switched = profile = { ...profile, major: 'law_2025', grade: 1 };
  render();
  finish();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(profile, switched);
})().catch((error) => { console.error(error); process.exitCode = 1; });
""", {"intake": intake, "answer": answer})

    def test_p1_eligibility_distinguishes_unknowns_and_failed_requirements(self):
        self.run_frontend(r"""
const { evaluateEligibility } = require('./src/components/GrowthToolboxView');
const selected = (input, prefix, grade = 2) => evaluateEligibility(input, grade, 4).find((row) => row.title.startsWith(prefix));
const national = { rank: '10', comprehensive: '10', enrolled: '是', noFailures: '是', cleanRecord: '是', national: '是', credits: '30', moral: 'B', hours: '36', fitness: '达标（含已办免测）' };
assert.equal(selected(national, '国家奖学金').status, '高度匹配');
assert.equal(selected({ ...national, comprehensive: '31' }, '国家奖学金').status, '暂不满足');
assert.equal(selected({ ...national, comprehensive: '' }, '国家奖学金').status, '待核实前提');
assert.deepEqual(selected({ ...national, comprehensive: '' }, '国家奖学金').unknown, ['综合测评排名前30%以内']);
assert.equal(selected({ ...national, comprehensive: '21' }, '国家奖学金').status, '待核实前提');
const school = { ...national, onSchedule: '是', gradeMinimums: '是', credits: '30', moral: 'B',
  hours: '36', fitness: '达标（含已办免测）', study: '是' };
assert.equal(selected(school, '苏大学习优秀奖').status, '高度匹配');
for (const [field, value] of [['credits', '29'], ['moral', 'C及以下'], ['fitness', '未达标或免测未办'], ['hours', '35']]) {
  assert.equal(selected({ ...school, [field]: value }, '苏大学习优秀奖').status, '暂不满足');
  assert.equal(selected({ ...school, [field]: '' }, '苏大学习优秀奖').status, '待核实前提');
}
const postgrad = { enrolled: '是', cleanRecord: '是', allPassed: '是', progress: '75', requiredCourses: '是', postgradLanguage: '是', regular: '是' };
assert.equal(selected(postgrad, '普通推免', 4).status, '高度匹配');
assert.equal(selected({ ...postgrad, progress: '74' }, '普通推免', 4).status, '暂不满足');
assert.equal(selected({ ...postgrad, postgradLanguage: '', cet4: '425' }, '普通推免', 4).status, '待核实前提');
""")

    def test_p1_policy_index_matches_rendered_sections_and_expands_ancestors(self):
        # The v6 military routes are asserted through the backend in test_v6_platform.
        destinations = sorted({(row["policy_view"], row["policy_target_tab"], row["policy_section_id"])
                               for row in policy_index(self.data.policies)
                               if row["policy_section_id"] and row["policy_target_tab"] != "military_service"})
        self.assertIn(("awards_academies", "scholarships", "base_thresholds_and_gpa"), destinations)
        self.assertIn(("awards_academies", "scholarships", "required_materials"), destinations)
        self.run_frontend(r"""
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const workspace = require('./src/lib/workspace');
workspace.useRemote = (key) => ({ data: key === 'policies' ? snapshot.policies : snapshot.majors_catalog });
const { PoliciesHubView, openPolicySection } = require('./src/components/PoliciesHubView');
const { CurriculumCreditSections } = require('./src/components/CourseDagView');
const pages = new Map();
for (const [section, tab, id] of fixture) {
  if (!pages.has(tab)) {
    const element = section === 'courses' ? React.createElement(CurriculumCreditSections, { bundle: snapshot.policies })
      : React.createElement(PoliciesHubView, { section, initialTab: tab, onContext: () => {} });
    pages.set(tab, renderToStaticMarkup(element));
  }
  assert.ok(pages.get(tab).includes('id="policy-' + id + '"'), tab + '/' + id);
}
const financial = pages.get('financial_aid');
assert.equal((financial.split('<details')[0].match(/class="policy-highlight"/g) || []).length, 8);
assert.match(financial.split('<details')[1], /policy-highlight/);
class Details { open = false; }
global.HTMLDetailsElement = Details;
const outer = new Details();
const inner = Object.assign(new Details(), { parentElement: outer });
let scrolled = false;
const target = { parentElement: inner, scrollIntoView() {
  assert.equal(outer.open, true);
  assert.equal(inner.open, true);
  scrolled = true;
} };
global.document = { getElementById(id) { assert.equal(id, 'policy-required_materials'); return target; } };
openPolicySection('required_materials');
assert.equal(scrolled, true);
""", destinations)

    def test_release_scripts(self):
        with TemporaryDirectory() as temporary:
            output = Path(temporary) / "snapshot.json"
            for command in (
                ["scripts/validate_data.py"], ["scripts/security_scan.py"],
                ["scripts/sync_static_data.py", "--output", str(output)],
            ):
                with self.subTest(script=command[0]):
                    result = subprocess.run([sys.executable, "-X", "utf8", *command], cwd=ROOT,
                                            capture_output=True, encoding="utf-8", timeout=60)
                    self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            snapshot = json.loads(output.read_text(encoding="utf-8"))
            self.assertEqual(snapshot["version"], "9.0")
            self.assertEqual(len(snapshot["major_plans"]), 143)
            self.assertEqual(len(snapshot["outlets"]), 306)
            self.assertGreaterEqual(len(snapshot["labs"]), 385)
            self.assertEqual(len(snapshot["directions"]["directions"]), 60)
            self.assertEqual(len(snapshot["competitions"]), 175)
            self.assertEqual(len(snapshot["advisor"]["interview"]["questions"]), 6)
            self.assertEqual(snapshot["intent_taxonomy"], self.get("/nlu/taxonomy"))


if __name__ == "__main__":
    unittest.main()
