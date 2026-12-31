import json
from dataclasses import replace
from pathlib import Path
from shutil import which
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.data_loader import DataLoader
from backend.app.engines.advisor import interview_policy_cards
from backend.app.llm.guardrail import Guardrail
from backend.app.main import create_app
from scripts.sync_static_data import validate_release


ROOT = Path(__file__).resolve().parents[1]
MATRIX_KEYS = {"must_have", "tools_and_frameworks", "bonus_skills", "campus_foundations"}
PRIVATE_PROBE = "我是张小明，学号 20251234，mock.student@example.edu，13800138000。月薪约 10k，待遇大概 8000，每小时约 100 元，年入十万。"
PRIVATE_VALUES = ("张小明", "20251234", "mock.student@example.edu", "13800138000", "10k", "8000", "100 元", "十万")
ACADEMIC_PROBE = "9月入学，12月入团。通识 10 学分，美育 2 学分。奖学金 1500 元/年。"

NODE_SETUP = r"""
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('./node_modules/typescript');
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  return resolve.call(this, request.startsWith('@/') ? path.resolve('src', request.slice(2)) : request, ...args);
};
for (const extension of ['.ts', '.tsx']) {
  Module._extensions[extension] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, file);
}
Module._extensions['.css'] = () => {};
const snapshot = JSON.parse(fs.readFileSync('public/demo-snapshot.json', 'utf8'));
"""


class FullPlatformTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        settings = Settings(_env_file=None, data_dir=ROOT / "data", app_llm_mode="offline", openai_api_key="")
        cls.correction_path = Path(cls.enterClassContext(TemporaryDirectory())) / "corrections.jsonl"
        cls.client = cls.enterClassContext(TestClient(create_app(settings, correction_log_path=cls.correction_path)))

    def get(self, path, params=None):
        response = self.client.get("/api/v1" + path, params=params)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def post(self, path, payload):
        response = self.client.post("/api/v1" + path, json=payload)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def run_frontend(self, script, fixture=None):
        if not which("node") or not (ROOT / "frontend/node_modules/typescript").is_dir():
            self.skipTest("Frontend regression requires Node and installed frontend dependencies")
        result = subprocess.run(
            ["node", "-"], cwd=ROOT / "frontend", capture_output=True, encoding="utf-8",
            input=f"const fixture = {json.dumps(fixture)};\n" + NODE_SETUP + script, timeout=45,
        )
        self.assertEqual(result.returncode, 0, result.stderr or result.stdout)

    def test_major_catalog_filters_and_all_plans(self):
        catalog = self.get("/majors/catalog")
        self.assertEqual(catalog["total"], 143)
        self.assertEqual(len(catalog["colleges"]), 29)
        self.assertEqual(len(catalog["discipline_categories"]), 12)
        self.assertEqual(len(self.get("/majors")), 143)
        detailed = self.get("/majors/catalog", {"has_detailed_dag": True})
        self.assertEqual(detailed["total"], 28)
        self.assertEqual(self.get("/majors/catalog", {"has_detailed_dag": False})["total"], 115)
        selected = self.get("/majors/catalog", {
            "q": "architecture_2025", "college": "金螳螂建筑学院", "discipline_category": "工学",
        })["majors"]
        self.assertEqual([row["major_id"] for row in selected], ["architecture_2025"])
        for row in catalog["majors"]:
            with self.subTest(major=row["major_id"]):
                plan = self.get(f"/majors/{row['major_id']}/plan")
                self.assertEqual(plan["has_detailed_dag"], row["has_detailed_dag"])
                self.assertTrue(plan["credits_note"])
                self.assertTrue(plan["curriculum_requirements"])
                self.assertTrue(plan["source_url"].startswith("https://"))
                self.assertTrue(plan["courses"])
                if row["has_detailed_dag"]:
                    self.assertGreaterEqual(len(plan["courses"]), 32)
                    if plan["confidence_status"] == "已核实":
                        self.assertEqual([c["course_id"] for c in plan["courses"]],
                                         [c["course_id"] for c in row["semester_course_plan"]])
                        self.assertEqual({m["module_name"]: m["required_credits"] for m in plan["modules"]},
                                         row["module_credits"])
                    else:
                        self.assertLessEqual(len(plan["courses"]), 42)
                    self.assertEqual(sum(module["required_credits"] for module in plan["modules"]),
                                     plan["total_credits_required"])
                else:
                    self.assertEqual({m["module_name"]: m["required_credits"] for m in plan["modules"]}, row["module_credits"])
                    self.assertEqual(len(plan["courses"]), len(row["semester_course_plan"]))
                    self.assertTrue(all(course["credits"] > 0 for course in plan["courses"]))
                    self.assertEqual(plan["core_courses_by_stage"], row["core_courses_by_stage"])
                    self.assertIn(row["transfer_notes"], plan["transfer_rules"]["tips"])

    def test_catalog_academic_evaluation_and_transfer_guidance(self):
        result = self.post("/academic/evaluate", {
            "major_id": "ds_bigdata_2025", "current_semester": 3, "target_transfer_major_id": "cs_2025",
        })
        plan = self.get("/majors/ds_bigdata_2025/plan")
        self.assertFalse(result["has_detailed_dag"])
        self.assertTrue(result["has_credit_table"])
        self.assertEqual(len(result["course_nodes"]), len(plan["courses"]))
        self.assertEqual(result["total_credits_required"], plan["total_credits_required"])
        self.assertEqual(result["provenance"]["source_url"], plan["source_url"])
        self.assertTrue(result["module_gaps"])
        self.assertIn("执行培养方案", result["transfer_diff"]["tips"][0])
        detailed = self.post("/academic/evaluate", {"major_id": "ai_2025"})
        self.assertTrue(detailed["has_detailed_dag"])
        self.assertEqual(len(detailed["course_nodes"]), len(self.get("/majors/ai_2025/plan")["courses"]))
        self.assertTrue(any(course["prerequisites"] for course in detailed["course_nodes"]))

    def test_deep_outlets_filters_and_chat(self):
        rows = self.get("/outlets")
        self.assertEqual(len({row["outlet_id"] for row in rows}), 306)
        for row in rows:
            self.assertEqual(set(row["hard_skills_matrix"]), MATRIX_KEYS)
            self.assertTrue(all(row["hard_skills_matrix"].values()))
            self.assertTrue(row["industry_sector"] and row["typical_employers"])
            self.assertTrue(6 <= len(row["jd_core_requirements"]) <= 7)
        query = {"q": "量化投研", "skill": "ClickHouse", "industry_sector": "金融投资与资管", "category": "金融与量化"}
        by_id = self.get("/outlets", {**query, "major_id": "finance_2025"})
        self.assertEqual([row["outlet_id"] for row in by_id], ["biz_quant_researcher"])
        self.assertEqual(by_id, self.get("/outlets", {**query, "major_id": "金融学"}))
        chat = self.post("/advisor/chat", {"major_id": "finance_2025", "message": "找量化投研实习，岗位需要哪些能力？"})
        self.assertIn("biz_quant_researcher", {row["outlet_id"] for row in chat["recommended_outlets"]})

    def test_credit_rules_and_scholarships(self):
        bundle = self.get("/policies")
        self.assertEqual(len(bundle["metadata"]), 12)
        rules = bundle["curriculum_credit_rules"]
        electives = rules["general_education_electives"]
        self.assertEqual(electives["total_credits_required"], 10)
        art = electives["mandatory_category_requirements"][0]
        self.assertEqual(art["min_credits"], 2)
        self.assertIn("《中国园林文化与艺术》", art["official_example_courses"])
        seminar = rules["freshman_seminar"]
        self.assertIn("≤4学分", seminar["credit_cap_and_placement"])
        self.assertIn("10 人", "".join(seminar["teaching_features"]))
        deferral = "".join(seminar["assessment_and_exam_rules"])
        self.assertIn("新生研讨课是否单独禁缓考待核实", deferral)
        self.assertIn("期末成绩按缓考成绩的90%计", deferral)
        politics = rules["general_education_required"]["ideological_and_political_courses"]["courses"]
        self.assertEqual(sum(c["reference_credits"] for c in politics), 18)
        self.assertTrue(any("四史" in c["name"] for c in politics))
        self.assertEqual(rules["innovation_and_practice"]["innovation_and_entrepreneurship_credits"]["maximum_convertible_credits"], 10)
        source = json.loads((ROOT / "data/policies/scholarships_suda.json").read_text(encoding="utf-8"))
        self.assertEqual(len(bundle["scholarships"]), len(source["items"]))
        for expected, actual in zip(source["items"], bundle["scholarships"]):
            value = expected.get("amount_reference")
            if isinstance(value, str):
                self.assertEqual(actual["amount_reference"], value)
            else:
                for key, amount in (value or {}).items():
                    self.assertEqual(actual["amount_reference"][key], amount)

    def test_four_step_interview_and_personalized_report(self):
        path = "/advisor/interview"
        first = self.post(path, {})
        self.assertEqual(first["intake"]["step"], 1)
        self.assertIn("大几", first["question"])
        self.assertEqual(len(first["quick_options"]["grade"]), 4)
        second = self.post(path, {"protocol_version": 4, "intake": first["intake"], "user_input": "大二建筑学"})
        self.assertEqual(second["intake"]["step"], 2)
        self.assertEqual(second["intake"]["major_id"], "architecture_2025")
        self.assertIn("建筑学", second["question"])
        third = self.post(path, {"protocol_version": 4, "intake": second["intake"], "user_input": "考虑工作、国内考研、考公选调和留学"})
        self.assertEqual(third["intake"]["step"], 3)
        self.assertEqual(set(third["intake"]["primary_goals"]), {
            "direct_employment", "postgrad_exam", "civil_service", "study_abroad",
        })
        fourth = self.post(path, {"protocol_version": 4, "intake": third["intake"], "user_input": "对 Unity 和图形学有兴趣，我是零基础"})
        self.assertEqual(fourth["intake"]["step"], 4)
        self.assertEqual(fourth["intake"]["skill_level"], "零基础")
        report = self.post(path, {"protocol_version": 4, "intake": fourth["intake"], "user_input": "我想了解大一入党、奖学金、大创和通识选课"})
        self.assertTrue(report["completed"])
        self.assertIn("大二建筑学", report["diagnosis_summary"])
        self.assertTrue(1 <= len(report["recommended_directions"]) <= 3)
        self.assertTrue(3 <= len(report["recommended_outlets"]) <= 6)
        self.assertGreaterEqual(len({row["college"] for row in report["recommended_labs"]}), 2)
        self.assertTrue(3 <= len(report["recommended_competitions"]) <= 5)
        self.assertTrue(2 <= len(report["follow_up_questions"]) <= 3)
        self.assertEqual({card["policy_tab"] for card in report["policy_cards"]}, {
            "curriculum_credit_rules", "domestic_kaoyan", "public_exams", "xuandiao", "study_abroad",
            "party_youth_league", "scholarships", "entrepreneurship",
        })
        self.assertTrue(all(card["source_url"].startswith(("https://", "http://")) for card in report["policy_cards"]))

    def test_generate_early_undecided_and_guardrails(self):
        sensitive = "我是张小明，学号 2025-1234-5678，mock@example.edu。时薪 250 元，年入 50 万。"
        report = self.post("/advisor/interview", {
            "intake": {"step": 2, "grade": 1, "major_id": "law_2025", "primary_goals": ["undecided"],
                       "extra_notes": "国家奖学金10000元。9月入学，12月入团。"},
            "user_input": sensitive,
            "generate_now": True,
        })
        self.assertTrue(report["completed"])
        self.assertFalse(report["guardrail_passed"])
        self.assertTrue(report["show_all_directions_picker"])
        self.assertEqual(len({row["domain_group"] for row in report["recommended_directions"]}), 17)
        body = json.dumps(report, ensure_ascii=False)
        for value in ("张小明", "2025-1234-5678", "mock@example.edu", "250 元", "50 万"):
            self.assertNotIn(value, body)
        self.assertIn("国家奖学金10000元", body)
        self.assertIn("9月入学", body)
        self.assertIn("12月入团", body)

    def test_deep_outlet_shape_failure_keeps_previous_snapshot(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            folder = root / "pathways"
            folder.mkdir()
            path = folder / "outlets_stem_med.json"
            path.write_text('{"outlets":[{"outlet_id":"role","title":"Example"}]}', encoding="utf-8")
            loader = DataLoader(root)
            previous = loader.reload()
            self.assertEqual([row.outlet_id for row in previous.outlets], ["role"])
            path.write_text('{"outlets":"invalid shape"}', encoding="utf-8")
            self.assertIs(loader.reload(), previous)

    def test_interview_privacy_and_major_names(self):
        guardrail = Guardrail()
        catalog = self.get("/majors/catalog")["majors"]
        names = {row["major_name"] for row in catalog}
        for major in names:
            self.assertEqual(guardrail.filter_fields({"major_name": major}, major_names=names), ({"major_name": major}, True))
        for major in ("新闻学", "会计学", "临床医学", "建筑学"):
            intro = f"我是{major}，大二"
            self.assertEqual(guardrail.filter_text(intro, major_names=names), (intro, True))
        self.assertEqual(guardrail.filter_text(ACADEMIC_PROBE), (ACADEMIC_PROBE, True))
        self.assertFalse(guardrail.filter_text("学号 2025 1234 5678")[1])
        self.assertFalse(guardrail.filter_text("学号 2025-1234-5678")[1])
        result = self.post("/advisor/interview", {"user_input": "我是新闻学，大二。" + PRIVATE_PROBE + ACADEMIC_PROBE})
        self.assertEqual(result["intake"]["major_id"], "journalism_2025")
        self.assertEqual(result["intake"]["step"], 2)
        self.assertFalse(result["guardrail_passed"])
        for value in PRIVATE_VALUES:
            self.assertNotIn(value, json.dumps(result, ensure_ascii=False))
        self.assertIn(ACADEMIC_PROBE.replace("，", ","), result["intake"]["extra_notes"])
        chat = self.post("/advisor/chat", {"message": "本学期如何安排？", "major_id": "journalism_2025",
                                           "profile_context": PRIVATE_PROBE})
        self.assertFalse(chat["guardrail_passed"])

    def test_correction_sanitizes_every_field_and_structured_source(self):
        url = "https://example.edu/notice?id=42&contact=mock.student%40example.edu"
        result = self.post("/feedback/correction", {"target_type": "outlet", "target_id": "我是张小明",
                                                   "issue_description": PRIVATE_PROBE, "suggested_source_url": url})
        self.assertFalse(result["guardrail_passed"])
        record = json.loads(self.correction_path.read_text(encoding="utf-8").splitlines()[-1])
        self.assertEqual(record["target_id"], "我是[已脱敏姓名]")
        self.assertEqual(record["suggested_source_url"], "https://example.edu/notice")
        for value in PRIVATE_VALUES:
            self.assertNotIn(value, json.dumps(record, ensure_ascii=False))
        self.assertEqual(Guardrail().filter_url("https://example.edu/mock.student%40example.edu"), ("", False))
        self.assertEqual(Guardrail().filter_url("https://example.edu/notice?id=42"), ("https://example.edu/notice?id=42", True))

    def test_outlet_import_and_full_snapshot_reload_validation(self):
        loader = DataLoader(ROOT / "data")
        previous = loader.reload()
        validate_release(previous)
        stem_path = ROOT / "data/pathways/outlets_stem_med.json"
        credit_path = ROOT / "data/policies/curriculum_credit_rules_suda.json"
        read_text = Path.read_text
        stem = json.loads(read_text(stem_path, encoding="utf-8"))
        for path, contents in (
            (stem_path, '{'),
            (stem_path, json.dumps({**stem, "outlets": [None] * 65})),
            (stem_path, json.dumps({**stem, "total": 64, "outlets": stem["outlets"][:-1]})),
            (credit_path, json.dumps({**json.loads(read_text(credit_path, encoding="utf-8")),
                                     "general_education_electives": {"mandatory_category_requirements": None}})),
        ):
            with self.subTest(path=path.name), patch.object(Path, "read_text", lambda current, *args, **kwargs:
                                                            contents if current == path else read_text(current, *args, **kwargs)):
                self.assertIs(loader.reload(), previous)
                with self.assertRaises(ValueError):
                    DataLoader(ROOT / "data").reload(strict=True)
        stem["outlets"][0]["jd_core_requirements"][0] = PRIVATE_PROBE
        stem["outlets"][0]["salary_range"] = "7000"
        with patch.object(Path, "read_text", lambda current, *args, **kwargs:
                          json.dumps(stem, ensure_ascii=False) if current == stem_path else read_text(current, *args, **kwargs)):
            updated = loader.reload()
        self.assertIsNot(updated, previous)
        self.assertEqual(len(updated.outlets), 306)
        for value in PRIVATE_VALUES + ("7000",):
            self.assertNotIn(value, updated.outlets[0].model_dump_json())
        self.assertEqual([row.public_email for row in previous.labs], [row.public_email for row in updated.labs])
        malformed = previous.policies.model_copy(update={"curriculum_credit_rules": {
            **previous.policies.curriculum_credit_rules,
            "general_education_electives": {"mandatory_category_requirements": None},
        }})
        self.assertIsInstance(interview_policy_cards(malformed), list)
        with self.assertRaises(ValueError):
            validate_release(replace(previous, outlets=previous.outlets[:55]))

    def test_interview_draft_length_revision_and_five_year_profiles(self):
        path = "/advisor/interview"
        waiting = self.post(path, {"user_input": "新闻学"})
        self.assertEqual(waiting["intake"]["step"], 1)
        self.assertEqual(waiting["intake"]["extra_notes"], "")
        long_notes = "我叫李雷。" * 480
        interests = self.post(path, {"protocol_version": 4, "intake": {"step": 3, "grade": 2, "major_id": "journalism_2025",
            "primary_goals": ["undecided"], "skill_level": "有一些基础", "extra_notes": long_notes},
            "user_input": "钟表修复"})
        self.assertEqual(interests["intake"]["interest_areas"], ["钟表修复"])
        self.assertFalse(interests["guardrail_passed"])
        self.assertLessEqual(len(interests["intake"]["extra_notes"]), 2400)
        for answer, expected in (("我决定直接找工作", "direct_employment"), ("我决定留学", "study_abroad"),
                                 ("我决定考研", "postgrad_exam"), ("我决定保研", "postgrad_recommend"),
                                 ("我决定考公", "civil_service")):
            report = self.post(path, {"protocol_version": 4, "intake": {**interests["intake"], "extra_notes": "我之前很迷茫"}, "user_input": answer})
            self.assertTrue(report["completed"])
            self.assertEqual(report["intake"]["primary_goals"], [expected])
            self.assertFalse(report["show_all_directions_picker"])
        for major in ("architecture_2025", "clinical_med_2025", "clinical_med_5plus3_2025"):
            with self.subTest(major=major):
                opening = self.post(path, {"intake": {"major_id": major}})
                self.assertEqual(opening["quick_options"]["grade"][-1], {"value": "5", "label": "大五"})
                report = self.post(path, {"intake": opening["intake"], "user_input": "大五", "generate_now": True})
                self.assertTrue(report["completed"])
                self.assertIn("大五", report["reply"])
                for semester in (9, 10):
                    self.assertEqual(self.post("/academic/evaluate", {"major_id": major, "current_semester": semester})["current_semester"], semester)
        short = self.post(path, {"intake": {"major_id": "journalism_2025", "grade": 5}, "generate_now": True})
        self.assertFalse(short["completed"])
        self.assertEqual(len(short["quick_options"]["grade"]), 4)

    def test_joint_master_and_hk_macau_tw_policy_destinations(self):
        for question in ("中外合作办学与联合培养硕士通道", "港澳台读研通道"):
            result = self.post("/advisor/chat", {"major_id": "architecture_2025", "message": question})
            cards = [row for row in result["policy_cards"] if row["policy_section_id"] == "hk_macau_tw_and_joint_master"]
            self.assertTrue(cards)
            self.assertTrue(all((row["policy_tab"], row["policy_view"], row["policy_target_tab"]) ==
                                ("study_abroad", "grad_paths", "study_abroad") for row in cards))

    def test_static_opening_and_independent_chunks(self):
        self.run_frontend(r"""
const { staticDemoApi, CHUNK_VERSION } = require('./src/lib/staticDemo');
const { interviewFromSnapshot } = require('./src/lib/staticAdvisor');
const requests = [];
global.fetch = async (url) => {
  requests.push(url);
  const chunk = JSON.parse(fs.readFileSync('public' + url.split('?')[0], 'utf8'));
  return { ok: true, json: async () => chunk };
};
(async () => {
  const opening = interviewFromSnapshot(snapshot, {});
  assert.deepEqual(await staticDemoApi.advisorInterview(), opening);
  const intake = { ...opening.intake, major_id: 'architecture_2025' };
  assert.deepEqual(await staticDemoApi.advisorInterview({ intake }), interviewFromSnapshot(snapshot, { intake }));
  assert.deepEqual(requests, []);

  let releaseBootstrap;
  const bootstrapGate = new Promise((resolve) => { releaseBootstrap = resolve; });
  const baseFetch = global.fetch;
  global.fetch = async (url) => {
    requests.push(url);
    if (url.includes('bootstrap.json')) await bootstrapGate;
    const chunk = JSON.parse(fs.readFileSync('public' + url.split('?')[0], 'utf8'));
    return { ok: true, json: async () => chunk };
  };
  const pending = staticDemoApi.listOutlets();
  for (let i = 0; i < 10 && requests.length < 2; i++) await Promise.resolve();
  assert.deepEqual(requests, [`/data-chunks/bootstrap.json?v=${CHUNK_VERSION}`, `/data-chunks/outlets.json?v=${CHUNK_VERSION}`]);
  releaseBootstrap();
  await pending;
  global.fetch = baseFetch;
  const majors = await staticDemoApi.listMajors();
  assert.equal(majors.length, snapshot.majors_catalog.majors.length);
  for (const major of majors) {
    assert.equal(major.course_count, snapshot.major_plans[major.major_id].courses.length);
  }
  assert.equal((await staticDemoApi.listCompanies()).length, 235);
})().catch((error) => { console.error(error); process.exitCode = 1; });
""")

    def test_static_transfer_and_snapshot_gate(self):
        payload = {"major_id": "ai_2025", "current_semester": 1, "target_transfer_major_id": "cs_2025"}
        plan = self.get("/majors/ai_2025/plan")
        samples = [[], [row["course_id"] for row in plan["courses"] if row["recommended_semester"] == 1],
                   [row["course_id"] for row in plan["courses"]]]
        queries = [{**payload, "completed_course_ids": sample} for sample in samples]
        expected = [self.post("/academic/evaluate", query)["transfer_diff"] for query in queries]
        self.assertEqual((len(expected[0]["required_makeup_courses"]), expected[0]["makeup_credits"]), (13, 27.0))
        self.run_frontend(r"""
const { staticDemoApi } = require('./src/lib/staticDemo');
(async () => {
  for (const key of ['majors_catalog', 'outlets', 'directions', 'advisor', 'policies', 'transfer_candidates', 'yrd_companies']) {
    const incomplete = { ...snapshot, [key]: key === "yrd_companies" ? snapshot.yrd_companies.slice(0, 234) : undefined };
    global.fetch = async () => ({ ok: true, json: async () => incomplete });
    await assert.rejects(staticDemoApi.health(), /版本不完整/);
  }
  global.fetch = async () => ({ ok: true, json: async () => snapshot });
  for (const [index, payload] of fixture.queries.entries()) {
    assert.deepEqual((await staticDemoApi.evaluateAcademic(payload)).transfer_diff, fixture.expected[index]);
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
""", {"queries": queries, "expected": expected})

    def test_policy_and_curriculum_rendering_from_snapshot(self):
        self.run_frontend(r"""
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { ScholarshipList } = require('./src/components/PoliciesHubView');
const { CurriculumCreditSections } = require('./src/components/CourseDagView');
const { undergraduateYears } = require('./src/lib/workspace');
const { policyTarget } = require('./src/components/ConversationalHubView');
const { chatFromSnapshot } = require('./src/lib/staticAdvisor');
const amounts = JSON.parse(fs.readFileSync('../data/policies/scholarships_suda.json', 'utf8')).items;
assert.equal(amounts.length, 8);
const html = renderToStaticMarkup(React.createElement(ScholarshipList, { items: fixture.scholarships }));
for (const item of amounts) {
  assert.ok(html.includes(item.name), item.name);
  for (const amount of Object.values(typeof item.amount_reference === 'object' ? item.amount_reference : { amount: item.amount_reference })) {
    assert.ok(html.includes(amount), amount);
  }
}
const credit = renderToStaticMarkup(React.createElement(CurriculumCreditSections, { bundle: snapshot.policies, expanded: true }));
const rules = snapshot.policies.curriculum_credit_rules;
for (const [key, section] of Object.entries(rules).filter(([, section]) => section?.section_title)) {
  assert.ok(credit.includes(`id="${key}"`));
  assert.ok(credit.includes(section.section_title));
}
for (const text of [rules.general_education_required.labor_education.hours_structure,
    rules.freshman_seminar.assessment_and_exam_rules[0], rules.innovation_and_practice.innovation_and_entrepreneurship_credits.credit_conversion_rules[0],
    rules.graduation_and_credit_system.semester_credit_load_rules[0], rules.graduation_and_credit_system.retake_and_conflict_waiver[0],
    rules.graduation_and_credit_system.degree_awarding_reference].flat()) {
  assert.ok(credit.includes(text.replaceAll('>', '&gt;').replaceAll('<', '&lt;')), text);
}
for (const message of ['中外合作办学与联合培养硕士通道', '港澳台读研通道']) {
  const result = chatFromSnapshot(snapshot, { major_id: 'architecture_2025', grade: 5, goals: ['study_abroad'], history: [], message });
  const card = result.policy_cards.find((row) => row.policy_section_id === 'hk_macau_tw_and_joint_master');
  assert.ok(card);
  assert.deepEqual(policyTarget(card), { view: 'grad_paths', id: 'study_abroad', sectionId: 'hk_macau_tw_and_joint_master' });
}
assert.equal(undergraduateYears(snapshot.major_plans.clinical_med_5plus3_2025.duration_years) * 2, 10);
assert.equal(undergraduateYears(snapshot.major_plans.journalism_2025.duration_years) * 2, 8);
""", {"scholarships": self.get("/policies")["scholarships"]})

    def test_static_interview_guardrails_and_correction_storage(self):
        self.run_frontend(r"""
const { safeStudentText } = require('./src/lib/privacy');
const { staticDemoApi } = require('./src/lib/staticDemo');
const { interviewFromSnapshot, chatFromSnapshot } = require('./src/lib/staticAdvisor');
const run = (payload) => interviewFromSnapshot(snapshot, { protocol_version: 4, ...payload });
const names = new Set(snapshot.majors_catalog.majors.map((row) => row.major_name));
for (const name of ['新闻学', '会计学', '临床医学', '建筑学']) assert.equal(safeStudentText(`我是${name}，大二`, names), `我是${name}，大二`);
assert.match(safeStudentText('我是经济法', new Set(['经济法'])), /已脱敏姓名/);
assert.equal(safeStudentText(fixture.academic), fixture.academic);
const first = run({ user_input: '我是新闻学，大二。' + fixture.private });
assert.equal(first.intake.major_id, 'journalism_2025');
assert.equal(first.intake.step, 2);
assert.equal(first.guardrail_passed, false);
for (const value of fixture.values) assert.ok(!JSON.stringify(first).includes(value), value);
const unsure = run({ intake: first.intake, user_input: '我还没想好，很迷茫' });
const interests = run({ intake: { ...unsure.intake, skill_level: '有一些基础' }, user_input: '钟表修复' });
assert.deepEqual(interests.intake.interest_areas, ['钟表修复']);
const report = run({ intake: interests.intake, user_input: '我决定直接找工作，也在考虑留学' });
assert.deepEqual(report.intake.primary_goals, ['direct_employment', 'study_abroad']);
assert.equal(report.show_all_directions_picker, false);
const waiting = run({ intake: { ...first.intake, step: 1, grade: null }, user_input: '仍在确认' });
assert.equal(waiting.intake.extra_notes, first.intake.extra_notes);
const fifth = run({ intake: { ...report.intake, step: 1, major_id: 'clinical_med_5plus3_2025', grade: null } });
assert.equal(fifth.quick_options.grade.at(-1).label, '大五');
assert.ok(run({ intake: fifth.intake, user_input: '大五', generate_now: true }).reply.includes('大五'));
assert.equal(chatFromSnapshot(snapshot, { major_id: 'journalism_2025', grade: 2, goals: ['study_abroad'],
  message: '从哪里开始？', profile_context: fixture.private, history: [] }).guardrail_passed, false);

const records = new Map([['soopath_static_corrections', JSON.stringify([
  { target_type: 'outlet', target_id: '我是张小明', issue_description: fixture.private,
    suggested_source_url: 'https://example.edu/notice?email=mock.student%40example.edu', ignored: fixture.private },
])]]);
global.fetch = async () => ({ ok: true, json: async () => snapshot });
global.window = { localStorage: { getItem: (key) => records.get(key) ?? null, setItem: (key, value) => records.set(key, value) } };
(async () => {
  await staticDemoApi.health();
  const payload = { target_type: 'outlet', target_id: '我是张小明', issue_description: fixture.private,
    suggested_source_url: 'https://example.edu/notice?contact=mock.student%40example.edu' };
  const result = await staticDemoApi.submitCorrection(payload);
  assert.equal(result.status, 'recorded');
  assert.equal(result.guardrail_passed, false);
  const saved = records.get('soopath_static_corrections');
  const rows = JSON.parse(saved);
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.equal(row.suggested_source_url, 'https://example.edu/notice');
    assert.equal(row.target_id, '我是[已脱敏姓名]');
    assert.ok(!Object.hasOwn(row, 'ignored'));
  }
  for (const value of fixture.values) assert.ok(!saved.includes(value), value);
  window.localStorage.setItem = () => { throw new Error('quota'); };
  const failed = await staticDemoApi.submitCorrection(payload);
  assert.equal(failed.status, 'storage_failed');
  assert.equal(failed.ticket_id, '');
  assert.match(failed.message, /未能保存/);
})().catch((error) => { console.error(error); process.exitCode = 1; });
""", {"academic": ACADEMIC_PROBE, "private": PRIVATE_PROBE, "values": PRIVATE_VALUES})

    def test_interview_ui_preserves_draft_and_discards_restarted_chat(self):
        self.run_frontend(r"""
const react = require('react');
const { api } = require('./src/lib/api');
const workspace = require('./src/lib/workspace');
const { interviewFromSnapshot } = require('./src/lib/staticAdvisor');
// Run the component's handlers with persistent hook state and controlled API promises.
const hooks = [];
let cursor = 0;
react.useState = (initial) => {
  const index = cursor++;
  if (!Object.hasOwn(hooks, index)) hooks[index] = initial;
  return [hooks[index], (value) => { hooks[index] = typeof value === 'function' ? value(hooks[index]) : value; }];
};
react.useRef = (initial) => {
  const index = cursor++;
  return hooks[index] ?? (hooks[index] = { current: initial });
};
react.useEffect = () => {};
react.useLayoutEffect = (effect) => effect();
workspace.useRemote = (key) => ({ data: key === 'interview-majors' ? snapshot.majors_catalog : interviewFromSnapshot(snapshot, {}) });
api.advisorInterview = async (input) => interviewFromSnapshot(snapshot, input);
const { ConversationalHubView } = require('./src/components/ConversationalHubView');
let profile = { major: 'ai_2025', grade: 1, goals: [], competition: false };
const render = () => {
  cursor = 0;
  return ConversationalHubView({ profile, active: true, onProfile: (next) => { profile = next; }, onOpen: () => {} });
};
function find(element, predicate) {
  if (Array.isArray(element)) return element.map((child) => find(child, predicate)).find(Boolean);
  if (!element?.props) return undefined;
  return predicate(element) ? element : find(element.props.children, predicate);
}
const input = (id) => find(render(), (element) => element.type === 'textarea' && element.props.id === id);
const type = (text, id) => input(id).props.onChange({ target: { value: text } });
const button = (title) => find(render(), (element) => element.type === 'button' && element.props.children === title);
const flush = () => new Promise((resolve) => setImmediate(resolve));
(async () => {
  const submit = async () => {
    find(render(), (element) => element.type === 'form').props.onSubmit({ preventDefault() {} });
    await flush();
  };
  type('新闻学');
  await submit();
  assert.equal(input().props.value, '新闻学');
  type('我是新闻学，大二');
  await submit();
  assert.equal(input().props.value, '');
  type('我考虑留学');
  await submit();
  type('钟表修复');
  await submit();
  type('我是张小明，想核对通识选课');
  await submit();
  assert.deepEqual(profile.goals, ['study_abroad']);
  assert.match(profile.interviewContext, /钟表修复/);
  assert.doesNotMatch(profile.interviewContext, /张小明/);
  const pending = [];
  api.advisorChat = (payload) => new Promise((resolve) => pending.push({ payload, resolve }));
  button('自由多轮对话').props.onClick();
  type('下一步怎么做？', 'advisor-message');
  const sending = submit();
  assert.equal(pending.length, 1);
  assert.match(pending[0].payload.profile_context, /海外留学/);
  assert.match(pending[0].payload.profile_context, /钟表修复/);
  button('引导式诊断访谈（推荐）').props.onClick();
  button('重新开始访谈').props.onClick();
  button('自由多轮对话').props.onClick();
  type('新问题', 'advisor-message');
  const newSending = submit();
  assert.equal(pending.length, 2);
  pending[0].resolve({ reply: '迟到的旧回复' });
  await sending;
  assert.equal(find(render(), (element) => element.props.className === 'advisor-question')?.props.children.at(-1), '新问题');
  pending[1].resolve({ reply: '新回复' });
  await newSending;
  assert.equal(find(render(), (element) => element.props.answer?.reply === '新回复')?.props.answer.reply, '新回复');
})().catch((error) => { console.error(error); process.exitCode = 1; });
""")


if __name__ == "__main__":
    unittest.main()
