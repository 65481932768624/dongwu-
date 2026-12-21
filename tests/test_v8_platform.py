import json
import subprocess
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.app.career_sources import recruitment_source_links
from backend.app.catalog_privacy import catalog_privacy_issues
from backend.app.config import Settings
from backend.app.data_loader import DataLoader, load_outlet
from backend.app.engines.recommender import (
    GENERIC_SKILL_STOP, SKILL_ALIASES, major_match, match_outlet_resources, outlet_required_skills, skill_matches, skill_tokens,
)
from backend.app.llm.guardrail import Guardrail, SALARY_REDACTION
from backend.app.main import create_app
from scripts.sync_static_data import validate_release
from scripts.validate_data import (
    OUTLET_SHARDS, scan_text_compliance, validate_campus_calendar, validate_outlet_rows, validate_policy_decoders,
)

from test_v4_full_platform import NODE_SETUP
from test_v7_platform import HOOKS


ROOT = Path(__file__).resolve().parents[1]
FRESH_GRAD_FIELDS = {
    "target_grad_profile", "campus_exam_format", "must_pass_core", "resume_plus_points",
    "not_required_for_fresh_grad", "recruitment_sources",
}
CALENDAR_CATEGORIES = {
    "选课学业", "保研", "考研", "竞赛大创", "就业实习", "考公选调", "党团奖助", "征兵入伍", "国际留学",
}


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


class V8PlatformTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        app = create_app(Settings(app_llm_mode="offline", data_dir=ROOT / "data"))
        cls.client = TestClient(app)
        cls.client.__enter__()
        cls.addClassCleanup(cls.client.__exit__, None, None, None)
        cls.data = app.state.loader.reload(force=False)
        cls.outlets = {outlet.outlet_id: outlet for outlet in cls.data.outlets}

    def get(self, path, **params):
        response = self.client.get(f"/api/v1{path}", params=params)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def chat(self, message, major_id="cs_2025"):
        response = self.client.post("/api/v1/advisor/chat", json={"message": message, "grade": 3, "major_id": major_id})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def run_frontend(self, script, fixture=None, *, hooks=False):
        result = subprocess.run(
            ["node", "-"], cwd=ROOT / "frontend", capture_output=True, encoding="utf-8",
            input=f"const fixture = {json.dumps(fixture)};\n" + NODE_SETUP + (HOOKS if hooks else "") + script, timeout=60,
        )
        self.assertEqual(result.returncode, 0, result.stderr or result.stdout)

    def test_p0_1_strict_privacy_scopes_email_and_academic_allowlists(self):
        data = ROOT / "data"
        loader = DataLoader(data)
        guard = Guardrail()
        address = "student.fixture@suda.edu.cn"
        for field in ("related_majors", "suitable_majors", "major_name", "campus_foundations", "recommended_majors"):
            self.assertEqual(catalog_privacy_issues({field: ["经济法"]}, major_names={"经济法"}), [])
        for prose in ("我是经济法", "经济法", "金融同学负责", address):
            payload = {"related_majors": ["经济法"], "role_summary": prose}
            self.assertEqual(len(catalog_privacy_issues(payload, major_names={"经济法"})), 1)
            path = data / "pathways/outlets.json"
            with patch.object(Path, "read_text", return_value=json.dumps(payload)):
                with self.assertRaisesRegex(ValueError, "PRIVACY"):
                    loader._read(path, major_names={"经济法"})
                self.assertIn("[已脱敏", loader._read(path, strict=False, major_names={"经济法"})["role_summary"])
        self.assertFalse(guard.filter_text("我是经济法", major_names={"经济法"})[1])

        probe = f"我叫张三，邮箱{address}，手机号" + "138" + "0013" + "8000，学号20251234"
        fields = ("period_label", "title", "action_summary", "checklist_items", "story")
        path = data / "policies/campus_calendar_suda.json"
        for field in fields:
            payload = {"events": [{field: [probe] if field == "checklist_items" else probe}]}
            with self.subTest(field=field), patch.object(Path, "read_text", return_value=json.dumps(payload)):
                with self.assertRaisesRegex(ValueError, field):
                    loader._read(path)
                errors = []
                scan_text_compliance(path, payload, errors)
                self.assertGreaterEqual(len(errors), 3)
                recovered = json.dumps(loader._read(path, strict=False), ensure_ascii=False)
                for marker in ("姓名", "邮箱", "手机号", "学号"):
                    self.assertIn(f"[已脱敏{marker}]", recovered)
        lab = {"lab_id": "fixture", "confidence_status": "已核实", "source_url": "https://www.suda.edu.cn/",
               "public_email": "lab.fixture@suda.edu.cn", "story": address}
        path = data / "labs/labs_suda.json"
        with patch.object(Path, "read_text", return_value=json.dumps({"labs": [lab, {**lab, "confidence_status": "待核实"}]})):
            public, pending = loader._read(path)["labs"]
        self.assertEqual(public["public_email"], lab["public_email"])
        self.assertEqual(public["story"], "[已脱敏邮箱]")
        self.assertEqual(pending["public_email"], "[已脱敏邮箱]")
        self.run_frontend(r"""
const workspace = require('./src/lib/workspace');
workspace.useRemote = () => ({data: {campus_calendar: { events: [{ ...snapshot.policies.campus_calendar.events[0],
  month: 1, occurrence_date: '2027-01-01', period_label: fixture, title: fixture, action_summary: fixture,
  target_grades: [fixture], checklist_items: [fixture] }] }}});
const OriginalDate = Date;
global.Date = class extends OriginalDate { constructor(...args) { super(...(args.length ? args : ['2026-12-31T04:00:00Z'])); } };
const { CampusCalendarPanel } = require('./src/components/CampusCalendarPanel');
const { renderToStaticMarkup } = require('react-dom/server');
const html = renderToStaticMarkup(require('react').createElement(CampusCalendarPanel, { profile: { grade: 2 } }));
for (const item of ['张三', 'student.fixture', '20251234']) assert.ok(!html.includes(item));
assert.match(html, /已脱敏邮箱/);
assert.match(html, /已脱敏姓名/);
""", probe)

    def test_p0_2_commercial_pay_terms_and_statutory_amounts(self):
        for source in (ROOT / "data").rglob("*.json"):
            self.assertNotRegex(source.read_text(encoding="utf-8-sig"), "带薪|授薪")
        paid = ["授薪助理", "不算带薪玩游戏", "国奖之外还可带薪实习"]
        aid = ["国家励志奖学金6,000元/年", "国家助学金2,800元/年", "国家助学贷款20,000元/年"]
        guard = Guardrail()
        for value in paid:
            self.assertIn(SALARY_REDACTION, guard.filter_text(value)[0])
        for value in aid:
            self.assertEqual(guard.filter_text(value), (value, True))
        self.run_frontend(r"""
const { safeStudentText } = require('./src/lib/privacy');
for (const value of fixture.paid) assert.match(safeStudentText(value), /相关内容已隐藏/);
for (const value of fixture.aid) assert.equal(safeStudentText(value), value);
""", {"paid": paid, "aid": aid})

    def test_p1_1_aid_evaluator_requires_every_gate_and_reports_known_failure(self):
        self.run_frontend(r"""
const { evaluateEligibility, aidCombination } = require('./src/components/EligibilityStudioPanel');
const allGates = { enrolled: '是', noFailures: '是', cleanRecord: '是', rank: '5', comprehensive: '5',
  hours: '36', credits: '30', moral: 'B', fitness: '达标（含已办免测）', national: '是', study: '是', gradeMinimums: '是', onSchedule: '是' };
for (const key of ['enrolled','noFailures','cleanRecord','rank','comprehensive','hours','credits','moral','fitness','national']) {
  const incomplete = { ...allGates, [key]: '' };
  assert.equal(evaluateEligibility(incomplete, 2)[0].status, '待核实前提', key);
  assert.equal(aidCombination(incomplete, 2).awardAmount, 0, key);
}
assert.equal(aidCombination(allGates, 1).awardAmount, 0);
assert.equal(aidCombination(allGates, 2).awardAmount, 10000);
assert.equal(evaluateEligibility(allGates, 2)[3].status, '高度匹配');
for (const index of [0, 3]) assert.equal(evaluateEligibility({hours: '0'}, 2)[index].status, '暂不满足');
assert.deepEqual(Object.keys(evaluateEligibility(allGates, 2)[0]), ['title','target','unknown','unmet','note','status']);
""")

    def test_p1_2_suda_grant_tiers_and_separate_loan_box(self):
        self.run_frontend(r"""
const { aidCombination, EligibilityStudioPanel } = require('./src/components/EligibilityStudioPanel');
const { renderToStaticMarkup } = require('react-dom/server');
for (const [hardship, amount] of [['一般困难', 2800], ['困难', 3600], ['特别困难', 4500]]) {
  assert.equal(aidCombination({ enrolled: '是', hardship }, 2).grantAmount, amount);
  assert.equal(aidCombination({ enrolled: '是', service: '是', hardship }, 2).grantAmount, hardship === '特别困难' ? 4500 : 3700);
}
assert.equal(aidCombination({ enrolled: '是', service: '是' }, 2).grantAmount, 3700);
assert.equal(aidCombination({ hardship: '特别困难' }, 2).grantAmount, 0);
const html = renderToStaticMarkup(require('react').createElement(EligibilityStudioPanel, { profile: { grade: 2 }, majorName: '法学' }));
assert.match(html, /全国平均标准示例为 9,700元/);
assert.match(html, /需按合同还本付息 · 助学贷款额度<\/h3><p>.*20,000元\/年/);
assert.match(html, /可叠加组合<\/h3><strong[^>]*>0 元 \/ 年/);
""")

    def test_p1_3_copy_uses_selected_combo_and_single_military_route(self):
        self.run_frontend(r"""
const { EligibilityStudioPanel } = require('./src/components/EligibilityStudioPanel');
let output;
Object.defineProperty(global, 'navigator', { value: { clipboard: { writeText: async (text) => { output = text; } } }, configurable: true });
const render = renderer(EligibilityStudioPanel, { profile: { grade: 2 }, majorName: '法学' });
render();
render.state[1] = { enrolled: '是', noFailures: '是', cleanRecord: '是', rank: '5', comprehensive: '5',
  hours: '36', credits: '30', moral: 'B', fitness: '达标（含已办免测）', national: '是', encouragement: '是', hardship: '一般困难' };
find(render(), (node) => node.type === 'button' && node.key === 'service').props.onClick();
const route = find(render(), (node) => node.props.label === '首选考研路径');
route.props.onChange('士兵专项考研');
route.props.onChange('普通考研加10分');
find(render(), (node) => node.type === 'button' && node.props.children.startsWith?.('复制')).props.onClick();
assert.match(output, /国家奖学金（10,000元\/年）与国家励志奖学金（6,000元\/年）同学年互斥不可兼得/);
assert.match(output, /退役大学生士兵专项硕士计划与普通计划初试加 10 分互斥，报考时只能二选一/);
assert.match(output, /国家奖学金 \+ 国家助学金.*12,800 元\/年/);
assert.match(output, /首选考研路径 · 普通考研加10分/);
assert.doesNotMatch(output, /已满足 · 国家励志奖学金|首选考研路径 · 士兵专项考研/);
""", hooks=True)

    def test_p1_4_postgrad_verdict_and_teaching_require_shared_hard_gates(self):
        self.run_frontend(r"""
const { evaluateEligibility, postgraduateVerdict } = require('./src/components/EligibilityStudioPanel');
const complete = { enrolled: '是', cleanRecord: '是', allPassed: '是', progress: '75',
  requiredCourses: '是', postgradLanguage: '是', regular: '是', teaching: '是' };
assert.equal(postgraduateVerdict(4, 4, 10, {met: true}), '稳冲推免与夏令营');
assert.doesNotMatch(postgraduateVerdict(4, 5, 10, {met: true}), /稳冲/);
for (const key of ['enrolled', 'cleanRecord', 'allPassed', 'requiredCourses', 'postgradLanguage']) {
  for (const value of ['', '否']) {
    const [regular, teaching] = evaluateEligibility({...complete, [key]: value}, 5, 5).slice(-2);
    assert.equal(regular.status, value ? '暂不满足' : '待核实前提');
    assert.equal(teaching.status, regular.status);
    assert.doesNotMatch(postgraduateVerdict(5, 5, 10, {met: value ? false : undefined}), /稳冲/);
  }
}
assert.equal(evaluateEligibility({...complete, teaching: ''}, 4, 4).at(-1).status, '待核实前提');
assert.equal(evaluateEligibility(complete, 4, 4).at(-1).status, '高度匹配');
""")

    def test_p1_5_clinical_dag_imports_distinct_terms_with_legacy_migration(self):
        plan = self.get("/majors/clinical_med_2025/plan")
        self.assertEqual(plan["duration_years"], 5)
        courses = {course["course_id"]: course for course in plan["courses"]}
        for course in courses.values():
            for prerequisite in course["prerequisites"]:
                self.assertLessEqual(courses[prerequisite]["recommended_semester"], course["recommended_semester"])
        self.run_frontend(r"""
const { updateGpaTerm } = require('./src/lib/workspace');
const { importGpaTerm } = require('./src/components/GpaStudioPanel');
const major = 'clinical_med_2025';
let stored = { [major]: { rows: [{ id: 3, name: '旧草稿', credits: '2', score: '88' }], historicalCredits: '20', historicalGpa: '3' } };
stored = updateGpaTerm(stored, major, 9);
assert.equal(stored[major], undefined);
assert.equal(stored[major + ':9'].rows[0].score, '88');
const imported = (term) => (state) => ({...state, rows: importGpaTerm(state.rows, fixture.courses, term)});
stored = updateGpaTerm(stored, major, 9, imported(9));
stored[major + ':9'].rows[1].name = '修改后的课程名';
stored = updateGpaTerm(stored, major, 9, imported(9));
stored = updateGpaTerm(stored, major, 10, imported(10));
assert.deepEqual(stored[major + ':9'].rows.filter(row => row.courseId).map(row => row.courseId), ['MED407']);
assert.deepEqual(stored[major + ':10'].rows.map(row => row.courseId), ['MED407B']);
assert.match(stored[major + ':10'].rows[0].name, /OSCE.*毕业论文/);
""", plan)

    def test_p1_6_gpa_scaled_weight_and_confirmed_target_sync(self):
        self.run_frontend(r"""
const { cumulativeGpa, confirmedRemainingCredits, GpaTarget } = require('./src/components/GpaStudioPanel');
const result = cumulativeGpa([{ credits: 1e308, score: 60 }], 1e308, 4);
assert.equal(result.gpa.toFixed(2), '2.50');
assert.equal(result.gains[0].toFixed(4), '0.3516');
const later = { recommended_semester: 3, module: '专业必修', gpa_bearing: true };
const courses = [{...later, name: '编程', credits: 3}, {...later, name: '军训', credits: 2},
  {...later, name: '体育', credits: 2}, {...later, name: '劳育', credits: 2}, {...later, name: '集中实践', credits: 2},
  {...later, name: '选修课', credits: 2, gpa_bearing: undefined}];
assert.equal(confirmedRemainingCredits(courses, 2), 3);
assert.equal(confirmedRemainingCredits(courses, 3), undefined);
const button = (node) => find(node, item => item.type === 'button' && /一键同步/.test(item.props.children));
for (const value of [Infinity, 0, -1]) assert.equal(button(renderer(GpaTarget, { combined: 2.5, credits: value })()).props.disabled, true);
const render = renderer(GpaTarget, { combined: 2.5, credits: 10, confirmedRemaining: 3 });
button(render()).props.onClick();
assert.equal(render.state[0].remaining, '3');
""", hooks=True)

    def test_p1_7_shanghai_radar_calendar_dates_and_absolute_alarms(self):
        self.run_frontend(r"""
const { campusCalendarIcs, calendarRadar } = require('./src/components/CampusCalendarPanel');
const jan = {...snapshot.policies.campus_calendar.events[0], month: 1, prep_lead_days: 3};
const feb = {...jan, month: 2};
const dec31 = new Date('2026-12-31T15:59:00Z');
assert.deepEqual(calendarRadar([jan, feb, {...feb, month: 4}], dec31), [jan, feb]);
const early = campusCalendarIcs([jan], new Date('2027-01-01T02:00:00Z'));
const late = campusCalendarIcs([jan], new Date('2027-01-20T02:00:00Z'));
for (const regex of [/^UID:.+$/m, /^DTSTART;VALUE=DATE:.+$/m]) assert.equal(early.match(regex)[0], late.match(regex)[0]);
assert.match(early, /DTSTART;VALUE=DATE:20270101/);
assert.doesNotMatch(late, /BEGIN:VALARM/);
assert.match(campusCalendarIcs([feb], dec31), /TRIGGER;VALUE=DATE-TIME:20270129T010000Z/);
const dated = {...feb, occurrence_date: '2027-02-09'};
assert.match(campusCalendarIcs([dated], dec31), /DTSTART;VALUE=DATE:20270209/);
""")

    def test_p1_8_checklists_follow_content_and_occurrence_across_tabs(self):
        self.run_frontend(r"""
const { checklistItemKey, writeStoredCheck } = require('./src/lib/workspace');
const { calendarCheckKey } = require('./src/components/CampusCalendarPanel');
const event = {...snapshot.policies.campus_calendar.events[0], month: 1};
const key26 = calendarCheckKey(event, new Date('2026-01-01T00:00:00Z'));
const key27 = calendarCheckKey(event, new Date('2027-01-01T00:00:00Z'));
assert.notEqual(key26, key27);
const values = new Map();
const tab = () => ({ getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value),
  removeItem: key => values.delete(key) });
const first = tab(), second = tab();
const policyKeys = ['申请表', '成绩单'].map(checklistItemKey);
writeStoredCheck(first, policyKeys[0], true);
writeStoredCheck(second, key26, true);
writeStoredCheck(second, policyKeys[0], true);
assert.equal(first.getItem(policyKeys.reverse()[1]), '1');
assert.equal(first.getItem(policyKeys[0]), null);
assert.equal(first.getItem(key26), '1');
assert.equal(first.getItem(key27), null);
writeStoredCheck(first, key26 + ':' + checklistItemKey('办理'), true);
writeStoredCheck(second, key26, false);
assert.equal(first.getItem(key26), null);
assert.equal(first.getItem(key26 + ':' + checklistItemKey('办理')), '1');
""")

    def test_p1_9_discipline_radar_and_qualified_major_names(self):
        for suffix in ("（五年制）", "(师范)", "（中外合作办学）"):
            self.assertTrue(major_match(["临床医学"], "clinical_med_2025", "临床医学" + suffix))
        self.assertIn("med_clinical_physician", self.ids(major_id="clinical_med_2025"))
        self.run_frontend(r"""
const { careerRadar } = require('./src/components/CareerRoadmapsView');
const { matchesMajor } = require('./src/lib/matching');
assert.equal(matchesMajor(['临床医学'], 'clinical_med_2025', '临床医学（五年制）'), true);
const law = careerRadar(snapshot.outlets, 'law_2025', '法学', () => 0).map(row => row.title).join(' ');
for (const word of ['律所', '企业法务', '公务员']) assert.match(law, new RegExp(word));
const med = careerRadar(snapshot.outlets, 'clinical_med_2025', '临床医学（五年制）', () => 0);
assert.equal(med.length, 3);
assert.ok(med.every(row => /医师|医院/.test(row.title)));
""")

    def ids(self, **params):
        return [row["outlet_id"] for row in self.get("/outlets", **params)]

    def test_p1_10_canonical_skill_filters_and_scoring(self):
        pairs = [["Go", "Go后端"], ["Go", "Go/Java"], ["UI", "UI设计"], ["UX", "交互设计"], ["C++17", "C++"],
                 ["python3", "Python"], ["es6", "JavaScript"], ["html5", "HTML"], ["css3", "CSS"]]
        for skill, source in pairs:
            self.assertTrue(skill_matches(skill, [source]), (skill, source))
        self.assertTrue({"ai", "illustrator"} <= skill_tokens("人工智能与平面设计"))
        self.assertNotIn("ai", skill_tokens("Photoshop与AI"))
        self.assertFalse(skill_matches("Java", ["JavaScript"]))
        frontend_only = [row.outlet_id for row in self.data.outlets if "frontend" in row.outlet_id and
                         not skill_matches("Java", [*row.must_have_skills, *row.bonus_skills,
                                                    *(value for group in row.hard_skills_matrix.values() for value in group)])]
        self.assertTrue(frontend_only)
        self.assertTrue(set(frontend_only).isdisjoint(self.ids(skill="Java")))
        self.run_frontend(r"""
const { skillTokens, skillMatches } = require('./src/lib/matching');
const { staticDemoApi } = require('./src/lib/staticDemo');
global.fetch = async () => ({ ok: true, json: async () => snapshot });
for (const [skill, source] of fixture.pairs) assert.ok(skillMatches(skill, [source]), skill);
assert.ok(skillTokens('人工智能与平面设计').includes('ai'));
assert.ok(skillTokens('人工智能与平面设计').includes('illustrator'));
assert.equal(skillMatches('Java', ['JavaScript']), false);
(async () => assert.deepEqual((await staticDemoApi.listOutlets({skill: 'Java'})).map(row => row.outlet_id), fixture.ids))()
  .catch(error => { console.error(error); process.exitCode = 1; });
""", {"pairs": pairs, "ids": self.ids(skill="Java")})

    def test_p1_11_fresh_grad_queries_and_index_have_live_static_parity(self):
        queries = [("Python后端应届生要求", "cs_2025"), ("应届生需要什么技能", "law_2025"),
                   ("江苏省公务员校招要求", "cs_2025"), ("Python后端机考", "cs_2025")]
        answers = [self.chat(message, major) for message, major in queries]
        leaders = [answer["recommended_outlets"][0]["outlet_id"] for answer in answers]
        self.assertEqual(leaders[0], "stem_python_eng")
        self.assertIn("岗位名称", answers[1]["reply"])
        self.assertEqual(leaders[2], "gov_jiangsu_civil_servant")
        self.assertEqual(leaders[3], "stem_python_eng")
        java = self.outlets["stem_java_backend"].fresh_grad_requirements
        fields = [java.target_grad_profile, java.campus_exam_format, java.must_pass_core[0],
                  java.resume_plus_points[0], java.not_required_for_fresh_grad[0], java.recruitment_sources[0]]
        self.run_frontend(r"""
const { chatFromSnapshot } = require('./src/lib/staticAdvisor');
const { staticDemoApi } = require('./src/lib/staticDemo');
global.fetch = async () => ({ ok: true, json: async () => snapshot });
for (const [[message, major_id], index] of fixture.queries.map((pair, index) => [pair, index])) {
  const response = chatFromSnapshot(snapshot, { message, major_id, grade: 3, history: [] });
  assert.equal(response.recommended_outlets[0].outlet_id, fixture.leaders[index], message);
  assert.match(response.reply, /应届生校招核心备考参考/);
  if (index === 1) assert.match(response.reply, /岗位名称/);
}
(async () => {
  for (const [q, ids] of fixture.search) assert.deepEqual((await staticDemoApi.listOutlets({q})).map(row => row.outlet_id), ids);
})().catch(error => { console.error(error); process.exitCode = 1; });
""", {"queries": queries, "leaders": leaders, "search": [(q, self.ids(q=q)) for q in fields]})

    def test_p1_12_portal_citations_and_generic_preparation_framing(self):
        answer = self.chat("Java后端校招笔试")
        self.assertIn("具体届别与笔面试形式请以目标单位当届官网公告为准", answer["reply"])
        self.assertIn("https://career.huawei.com/", [row["url"] for row in answer["cited_sources"]])
        self.run_frontend(r"""
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { FreshGradCard } = require('./src/components/CareerRoadmapsView');
for (const row of snapshot.outlets) {
  const requirements = row.fresh_grad_requirements;
  const html = renderToStaticMarkup(React.createElement(FreshGradCard, { requirements }));
  assert.ok(requirements.recruitment_source_links.length);
  for (const {url} of requirements.recruitment_source_links) assert.ok(html.includes('href="' + url + '"'), row.outlet_id);
  assert.match(html, /具体届别与笔面试形式请以目标单位当届官网公告为准/);
  assert.doesNotMatch(html, /2026 届应届生校招真实要求档案/);
}
""")

    def test_p2_1_calendar_empty_inputs_unique_uids_and_release_validation(self):
        calendar = read_json(ROOT / "data/policies/campus_calendar_suda.json")
        calendar["events"][0].update(month=13, event_id=calendar["events"][1]["event_id"], occurrence_date="2027-02-30")
        errors = []
        validate_campus_calendar(calendar, errors)
        self.assertTrue(all(any(field in error for error in errors) for field in ("month", "event_id", "occurrence_date")))
        self.run_frontend(r"""
const { campusCalendarIcs } = require('./src/components/CampusCalendarPanel');
const event = snapshot.policies.campus_calendar.events[0];
assert.equal(campusCalendarIcs([]), null);
assert.equal(campusCalendarIcs([{...event, month: 13}]), null);
assert.equal(campusCalendarIcs([event, event]), null);
const output = campusCalendarIcs([{...event, event_id: 'a:b'}, {...event, event_id: 'ab'}]);
assert.equal(new Set(output.match(/^UID:.+$/gm)).size, 2);
assert.ok(output.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
""")

    def test_p2_2_all_thirteen_policy_tabs_render_without_privacy_placeholders(self):
        self.run_frontend(r"""
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { PolicyDecoder } = require('./src/components/PolicyDecoder');
const guides = Object.values(snapshot.policies.policy_decoders.guides);
assert.equal(guides.length, 13);
for (const guide of guides) for (const grade of [1, 2, 3, 4, 5]) {
  for (const {term} of guide.jargon_buster) {
    const html = renderToStaticMarkup(React.createElement(PolicyDecoder, { guide, grade, initialTerm: term }));
    assert.doesNotMatch(html, /\[已脱敏姓名\]|\[相关内容已隐藏\]/, guide.tab_id + ' ' + term);
  }
}
""")

    def test_p2_3_transfer_compares_target_rule_and_validates_gpa(self):
        self.run_frontend(r"""
const { evaluateTransfer } = require('./src/components/EligibilityStudioPanel');
const rule = {gpa_requirement:'平均绩点≥3.2', assessment_method:'考核包括笔试和面试'};
assert.match(evaluateTransfer('0.10', '是', '是', 2, rule).error, /低于.*3.20/);
assert.match(evaluateTransfer('4.10', '是', '是', 2, rule).error, /0.00–4.00/);
assert.equal(evaluateTransfer('3.5', '是', '是', 2, rule).met, true);
assert.equal(evaluateTransfer('3.5', '是', '待核实', 2, rule).met, undefined);
assert.equal(evaluateTransfer('3.5', '是', '是', 3, rule).met, false);
assert.equal(evaluateTransfer('3.5', '是', '是', 2, {...rule, gpa_requirement: 'GPA≥3.8'}).met, false);
assert.match(evaluateTransfer('3.5', '是', '是', 2, snapshot.major_plans.clinical_med_2025.transfer_rules).detail, /苏州医学院/);
""")

    def test_p2_4_gpa_presets_explain_relative_ranking(self):
        self.run_frontend(r"""
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { GpaTarget } = require('./src/components/GpaStudioPanel');
const html = renderToStaticMarkup(React.createElement(GpaTarget, { credits: 0, combined: null }));
for (const label of ['3.85 冲刺高绩点目标', '3.65 优秀学业参考', '3.45 稳健进阶参考', '3.00 良好学业基线']) assert.ok(html.includes(label));
assert.match(html, /同专业同年级排名百分位/);
assert.doesNotMatch(html, /稳选调|稳三等奖/);
""")


    def test_policy_decoders_and_calendar(self):
        policies = self.get("/policies")
        decoders = policies["policy_decoders"]
        self.assertEqual(len(decoders["guides"]), 13)
        errors = []
        validate_policy_decoders(decoders, errors)
        for tab, guide in decoders["guides"].items():
            with self.subTest(tab=tab):
                self.assertEqual(len(guide["kpi_cards"]), 4)
                self.assertTrue(all(len(row) == len(guide["comparison_table"]["columns"])
                                    for row in guide["comparison_table"]["rows"]))
                self.assertIn(len(guide["required_materials_checklist"]), (5, 6))
                self.assertEqual(len(guide["deep_faq"]), 5)
                self.assertIn(len(guide["jargon_buster"]), (7, 8))

        calendar = policies["campus_calendar"]
        self.assertEqual(len(calendar["events"]), 100)
        self.assertEqual({event["category"] for event in calendar["events"]}, CALENDAR_CATEGORIES)
        validate_campus_calendar(calendar, errors)
        self.assertEqual(errors, [])

    def test_all_outlets_keep_fresh_grad_data_and_academic_labels(self):
        rows = self.get("/outlets")
        self.assertEqual(len(rows), 260)
        by_id = {row["outlet_id"]: row for row in rows}
        raw_rows = [row for shard in OUTLET_SHARDS
                    for row in read_json(ROOT / "data/pathways" / shard)["outlets"]]
        self.assertEqual(set(by_id), {row["outlet_id"] for row in raw_rows})
        for raw in raw_rows:
            with self.subTest(outlet=raw["outlet_id"]):
                row = by_id[raw["outlet_id"]]
                requirements = row["fresh_grad_requirements"]
                self.assertEqual(requirements.keys(), FRESH_GRAD_FIELDS | {"recruitment_source_links"})
                self.assertTrue(all(requirements.values()))
                self.assertEqual({key: requirements[key] for key in FRESH_GRAD_FIELDS}, raw["fresh_grad_requirements"])
                self.assertEqual(requirements["recruitment_source_links"], recruitment_source_links(requirements["recruitment_sources"]))
                for field in ("related_majors", "must_have_skills", "hard_skills_matrix"):
                    self.assertEqual(row[field], raw[field])
                self.assertNotRegex(json.dumps(row, ensure_ascii=False), r"\[相关内容已隐藏\]|\[已脱敏")

    def test_outlet_normalization_and_legacy_privacy_recovery(self):
        self.assertIsNone(load_outlet({"id": "legacy", "name": "旧岗位"}).fresh_grad_requirements)
        row = load_outlet({"id": "legacy", "name": "旧岗位", "fresh_grad_requirements": {
            "target_grad_profile": " 应届生 ", "campus_exam_format": ["格式无效"],
            "must_pass_core": [" 笔试 ", 12, None, ""], "recruitment_sources": " 校园招聘官网 ",
        }})
        self.assertEqual(row.fresh_grad_requirements.target_grad_profile, "应届生")
        self.assertEqual(row.fresh_grad_requirements.campus_exam_format, "")
        self.assertEqual(row.fresh_grad_requirements.must_pass_core, ["笔试"])
        self.assertEqual(row.fresh_grad_requirements.recruitment_sources, ["校园招聘官网"])

        names = ["金融学", "经济学", "经济法", "麻醉学"]
        with tempfile.TemporaryDirectory() as temp_dir:
            path = Path(temp_dir) / "pathways" / "legacy.json"
            path.parent.mkdir()
            path.write_text(json.dumps({"outlets": [{"related_majors": names, "role_summary": "我叫张三"}]},
                                       ensure_ascii=False), encoding="utf-8")
            loader = DataLoader(ROOT / "data")
            with self.assertRaises(ValueError):
                loader._read(path, strict=True)
            recovered = loader._read(path, strict=False)["outlets"][0]
        self.assertEqual(recovered["related_majors"], names)
        self.assertIn("[已脱敏姓名]", recovered["role_summary"])

    def test_fresh_grad_search(self):
        row = self.outlets["stem_java_backend"]
        requirements = row.fresh_grad_requirements
        for phrase in (requirements.target_grad_profile, requirements.campus_exam_format, requirements.must_pass_core[0],
                       requirements.resume_plus_points[0], requirements.not_required_for_fresh_grad[0], requirements.recruitment_sources[0]):
            with self.subTest(phrase=phrase):
                self.assertIn(row.outlet_id, {match["outlet_id"] for match in self.get("/outlets", q=phrase)})

    def test_precision_skill_tokens(self):
        self.assertEqual(skill_tokens("A/B/C/R/D/E/F/S/V/X"), frozenset())
        self.assertEqual(skill_tokens("C/C++编程"), {"c_lang", "cpp"})
        for skill in ("C语言", "C++", "cpp"):
            self.assertTrue(skill_matches(skill, ["C/C++编程"]), skill)
        self.assertFalse(skill_matches("申论（A/B/C类）", ["C/C++编程"]))
        self.assertFalse(skill_matches("Illustrator/Photoshop/InDesign", ["AI伦理"]))
        self.assertEqual(skill_tokens("平面 AI/PS/ID精通") & {"ai", "illustrator"}, {"illustrator"})
        self.assertEqual(skill_tokens("计算机视觉 AI") & {"ai", "illustrator", "cv"}, {"ai", "cv"})
        for phrase, expected in (("PR 剪辑", "premiere"), ("品牌公关 PR", "public_relations"),
                                 ("GitHub 开源 PR", "pull_request")):
            self.assertEqual(skill_tokens(phrase) & {"pr", "premiere", "public_relations", "pull_request"}, {expected})
        self.assertEqual(skill_tokens("PR"), frozenset())
        for required, owned in (("TypeScript", "TS"), ("R语言", "R语言统计"),
                                ("Golang", "Go语言"), ("机器学习", "ML"), ("SQL", "PostgreSQL"),
                                ("计量经济学", "Econometrics"), ("行政职业能力测验", "江苏行测"),
                                ("After Effects", "AE动效"), ("护理", "Nursing")):
            with self.subTest(required=required, owned=owned):
                self.assertTrue(skill_matches(required, [owned]))
        for label in ("职业伦理", "政治素养", "数据处理", "并行测试", "算法考试"):
            self.assertFalse(skill_tokens(label) & {"职业伦", "治素养", "据处理", "行测", "法考"})

    def test_outlet_required_skills_are_counted_once_and_remain_precise(self):
        java = self.outlets["stem_java_backend"]
        self.assertEqual(outlet_required_skills(java), java.must_have_skills)
        synthetic = java.model_copy(update={
            "must_have_skills": ["TypeScript", "ts", " PYTHON ", "Python"],
            "hard_skills_matrix": {"must_have": ["无关技能"], "tools_and_frameworks": ["Redis"]},
        })
        self.assertEqual(outlet_required_skills(synthetic), ["TypeScript", "PYTHON"])
        self.assertEqual(outlet_required_skills(synthetic.model_copy(update={"must_have_skills": []})), ["无关技能"])

        current = ["C/C++编程", "AI伦理", "模拟/数字电路", "传感器接口", "职业伦理", "理论素养", "NumPy/Pandas"]
        for outlet_id in ("gov_jiangsu_civil_servant", "des_graphic_brand", "des_digital_media_motion",
                          "gov_jiangsu_selected_grad", "pub_ngo_social_policy"):
            with self.subTest(outlet=outlet_id):
                self.assertEqual([skill for skill in outlet_required_skills(self.outlets[outlet_id])
                                  if skill_matches(skill, current)], [])

    def test_outlet_resources_have_discipline_evidence(self):
        translation = match_outlet_resources(self.outlets["lang_translation_l10n"], self.data)
        self.assertEqual(translation.matched_directions[0].direction_id, "translation_catti_trados_intl_comm")
        self.assertNotIn("cpp_systems_perf", {row.direction_id for row in translation.matched_directions})
        self.assertIn("comp_hansuyin", {row.comp_id for row in translation.matched_competitions})
        self.assertTrue(any(row.college == "外国语学院" for row in translation.matched_labs))

        recsys = match_outlet_resources(self.outlets["stem_recsys_search_ads"], self.data)
        self.assertIn("deep_learning_multimodal", {row.direction_id for row in recsys.matched_directions})
        self.assertFalse(any("bioinformatics" in row.direction_id for row in recsys.matched_directions))
        self.assertFalse(any("医学院" in row.college for row in recsys.matched_labs))

        public = self.get("/outlets/gov_jiangsu_civil_servant/resources")
        self.assertEqual(public["matched_directions"][0]["direction_id"], "civil_service_jiangsu_xuandiao")
        self.assertIn("comp_mpa_case", {row["comp_id"] for row in public["matched_competitions"]})
        self.assertTrue(any(row["college"] == "政治与公共管理学院" for row in public["matched_labs"]))
        self.assertFalse(any(row["lab_id"].startswith(("lab_scst_", "lab_future_", "lab_dzxx_"))
                             for row in public["matched_labs"]))

        design = match_outlet_resources(self.outlets["des_graphic_brand"], self.data)
        self.assertIn("visual_brand_aigc_blender_c4d", {row.direction_id for row in design.matched_directions})
        self.assertTrue(any(row.college == "艺术学院" for row in design.matched_labs))
        self.assertFalse(any(row.lab_id.startswith(("lab_scst_", "lab_future_")) for row in design.matched_labs))

    def test_advisor_grounds_fresh_grad_replies_in_outlet_exams(self):
        examples = (
            ("Java 企业级后端开发的应届生要求是什么？", "stem_java_backend"),
            ("江苏省公务员校招笔试考什么？", "gov_jiangsu_civil_servant"),
            ("笔译本地化机考怎么准备？", "lang_translation_l10n"),
            ("Java后端机考怎么准备？薪资每月20k", "stem_java_backend"),
        )
        for message, outlet_id in examples:
            with self.subTest(message=message):
                response = self.client.post("/api/v1/advisor/chat", json={"message": message, "grade": 3, "major_id": "cs_2025"})
                self.assertEqual(response.status_code, 200, response.text)
                answer = response.json()
                self.assertEqual(answer["recommended_outlets"][0]["outlet_id"], outlet_id)
                requirements = self.outlets[outlet_id].fresh_grad_requirements
                self.assertIn(requirements.campus_exam_format, answer["reply"])
                self.assertIn(requirements.must_pass_core[0], answer["reply"])
                self.assertIn(self.outlets[outlet_id].source_url, {source["url"] for source in answer["cited_sources"]})
                self.assertTrue(Guardrail().filter_text(answer["reply"], audit=False)[1])
                self.assertNotRegex(answer["reply"], r"薪资|20k|\[相关内容已隐藏\]")

    def test_static_release_snapshot_and_invalid_records(self):
        snapshot = read_json(ROOT / "frontend/public/demo-snapshot.json")
        self.assertEqual(snapshot["version"], "8.0")
        for section in ("policy_decoders", "campus_calendar"):
            self.assertEqual(snapshot["policies"][section], self.get("/policies")[section])
        self.assertEqual(snapshot["outlets"], self.get("/outlets"))
        self.assertEqual(snapshot["advisor"]["skill_aliases"], {key: list(values) for key, values in SKILL_ALIASES.items()})
        self.assertEqual(snapshot["advisor"]["generic_skill_stop"], sorted(GENERIC_SKILL_STOP))
        validate_release(self.data)

        decoders = snapshot["policies"]["policy_decoders"]
        guide = decoders["guides"]["study_abroad"]
        guide["kpi_cards"][0]["tone"] = "invalid"
        guide["comparison_table"]["rows"].append(["错列"])
        guide["jargon_buster"] = guide["jargon_buster"][:6]
        errors = []
        validate_policy_decoders(decoders, errors)
        self.assertEqual(len(errors), 3)

        calendar = snapshot["policies"]["campus_calendar"]
        calendar["events"][0].update(urgency="invalid", prep_lead_days=True, policy_view="courses", checklist_items=[])
        errors = []
        validate_campus_calendar(calendar, errors)
        self.assertEqual(len(errors), 4)

        row = self.data.outlets[0].model_copy(update={"fresh_grad_requirements": None})
        errors = []
        validate_outlet_rows([row.model_dump()], "outlets", errors)
        self.assertTrue(any("fresh_grad_requirements" in error for error in errors))
        with self.assertRaisesRegex(ValueError, "fresh_grad_requirements"):
            validate_release(replace(self.data, outlets=[row, *self.data.outlets[1:]]))


if __name__ == "__main__":
    unittest.main()
