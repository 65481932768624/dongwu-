import json
import subprocess
import sys
import unittest
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.data_loader import DataLoader
from backend.app.engines.advisor import policy_index
from backend.app.llm.guardrail import SALARY_REDACTION, Guardrail
from backend.app.main import create_app
from backend.app.routers.api import get_data
from scripts.validate_data import scan_text_compliance
if __package__:
    from .test_v4_full_platform import NODE_SETUP
else:
    from test_v4_full_platform import NODE_SETUP

ROOT = Path(__file__).resolve().parents[1]
POLICY_TABS = {
    "domestic_kaoyan", "postgrad_recommendation", "study_abroad", "public_exams", "xuandiao", "grassroots",
    "military_service", "party_youth_league", "student_work_and_volunteer_strategy", "financial_aid",
    "scholarships", "entrepreneurship", "all_advancement", "opc_startup",
}
EXPERIENCE_MODULES = {
    "life_simulator", "persona_quiz", "crossroads_debates", "college_directory_and_campuses",
    "lab_outreach_coach", "achievement_badges",
}
MILITARY_SECTIONS = {
    "registration_and_schedule", "academic_and_transfer_benefits", "postgrad_and_baoyan_benefits",
    "financial_and_tuition_benefits", "career_and_civil_service_benefits", "student_vs_graduate_routes",
    "female_student_enlistment", "official_portals",
}
AMOUNTS = ("20000元/年", "3700元/年", "4500元/年")


class V6PlatformTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = create_app(Settings(app_llm_mode="offline", data_dir=ROOT / "data"))
        cls.client = cls.enterClassContext(TestClient(cls.app))
        cls.data = cls.app.state.loader.reload(strict=True, force=False)

    def get(self, path, **params):
        response = self.client.get(f"/api/v1{path}", params=params)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def post(self, path, **payload):
        response = self.client.post(f"/api/v1{path}", json=payload)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def assert_three_actions(self, response):
        actions = response["top_three_actions"]
        self.assertEqual(len(actions), 3)
        for item, prefix in zip(actions, ("本周行动：", "本学期主攻：", "重点盯防：")):
            self.assertTrue(item.startswith(prefix), actions)
            self.assertTrue(item[len(prefix):].strip(), actions)

    def run_frontend(self, script, fixture=None):
        result = subprocess.run(
            ["node", "-"], cwd=ROOT / "frontend", capture_output=True, encoding="utf-8",
            input=f"const fixture = {json.dumps(fixture)};\n" + NODE_SETUP + script, timeout=45,
        )
        self.assertEqual(result.returncode, 0, result.stderr or result.stdout)

    def test_p1_aid_exemption_stops_at_clause_boundary(self):
        mixed = "退役金4500元/年，另外 8 千到 1 万元/月"
        statutory = "国家助学金3700元/年，高校在2500—5000元范围内分2—3档；退役士兵享受3700元/年"
        guardrail = Guardrail()
        for official in (False, True):
            safe, passed = guardrail.filter_text(mixed, preserve_scholarship=official)
            self.assertFalse(passed)
            self.assertIn("退役金4500元/年", safe)
            self.assertIn(SALARY_REDACTION, safe)
            self.assertNotIn("8 千到 1 万", safe)
        self.assertEqual(guardrail.filter_text(statutory), (statutory, True))
        errors = []
        scan_text_compliance(ROOT / "data/policies/military_service_suda.json", {"amount_or_standard": mixed}, errors)
        self.assertEqual(len(errors), 1)
        self.assertIn("[SALARY]", errors[0])
        self.run_frontend("""
const { safeText, safeStudentText } = require('./src/lib/privacy');
for (const clean of [safeText, (text, official) => safeStudentText(text, undefined, official)]) {
  for (const official of [false, true]) {
    const safe = clean(fixture.mixed, official);
    assert.ok(safe.includes('退役金4500元/年') && safe.includes('[相关内容已隐藏]'));
    assert.ok(!safe.includes('8 千到 1 万'));
  }
  assert.equal(clean(fixture.statutory, true), fixture.statutory);
}
""", {"mixed": mixed, "statutory": statutory})

    def test_p1_student_ids_and_classmate_names_are_removed_from_profiles(self):
        sensitive = ["林晓明同学 2026-1234", "张伟同学 2025 1234", "2025-012345", "2026-12-3456"]
        public = ["2026-12-20", "2024-2026", "2025-2026", "各位同学", "所有同学", "全体同学", "本科同学",
                  "大一同学", "大二同学", "大三同学", "大四同学", "新生同学", "本校同学", "在校同学", "参军同学",
                  "迷茫同学", "优秀同学", "困难同学", "退役同学", "转专业同学"]
        guardrail = Guardrail()
        for sample in sensitive:
            safe, passed = guardrail.filter_text(sample)
            self.assertFalse(passed)
            self.assertIn("[已脱敏学号]", safe)
            if "同学" in sample:
                self.assertEqual(safe, "[已脱敏姓名]同学 [已脱敏学号]")
        for sample in public:
            self.assertEqual(guardrail.filter_text(sample), (sample, True))
        report = self.post("/advisor/interview", intake={"step": 6, "grade": 2, "major_id": "cs_2025",
                                                        "known_skills": [sensitive[0]]})
        self.assertNotIn("2026-1234", json.dumps(report, ensure_ascii=False))
        self.assertNotIn("林晓明", json.dumps(report, ensure_ascii=False))
        self.run_frontend("""
const { safeStudentText } = require('./src/lib/privacy');
const { sanitizeProfile, buildStudyPlanMarkdown } = require('./src/lib/workspace');
for (const sample of fixture.public) assert.equal(safeStudentText(sample), sample);
for (const sample of fixture.sensitive) {
  const safe = safeStudentText(sample);
  assert.ok(safe.includes('[已脱敏学号]'));
  if (sample.includes('同学')) assert.equal(safe, '[已脱敏姓名]同学 [已脱敏学号]');
}
const [skill, achievement, direction, context] = fixture.sensitive;
const profile = { major: 'cs_2025', grade: 2, goals: [], competition: false,
  knownSkills: [skill], priorAchievements: [achievement], direction, interviewContext: context };
for (const safe of [JSON.stringify(sanitizeProfile(profile)), buildStudyPlanMarkdown(profile, '计算机科学与技术', [], 0, 0)]) {
  for (const secret of ['林晓明', '张伟', '2026-1234', '2025 1234', direction, context]) assert.ok(!safe.includes(secret), safe);
  assert.equal((safe.match(/已脱敏学号/g) ?? []).length, 4);
}
""", {"sensitive": sensitive, "public": public})

    def test_p1_direct_aid_answers_and_completed_interviews(self):
        queries = [
            ("国励多少钱？", ["sch_national_励志"], ["6000元/年"]),
            ("国奖与国励各多少钱？", ["sch_national", "sch_national_励志"], ["10000元/年", "6000元/年"]),
            ("当兵的学费补偿有多少钱？", ["financial_and_tuition_benefits"], list(AMOUNTS)),
        ]
        for message, sections, amounts in queries:
            with self.subTest(message=message):
                answer = self.post("/advisor/chat", major_id="cs_2025", message=message)
                self.assertEqual(answer["intent_mode"], "policy_guidance")
                self.assertEqual([card["policy_section_id"] for card in answer["policy_cards"]], sections)
                for amount in amounts:
                    self.assertIn(amount, answer["reply"])
                    self.assertTrue(any(amount in card["summary"] for card in answer["policy_cards"]))
                if sections[0] == "financial_and_tuition_benefits":
                    card = answer["policy_cards"][0]
                    self.assertEqual((card["policy_view"], card["policy_target_tab"]), ("public_party", "military_service"))

        interviews = [
            ("大学生征兵入伍与退役优待", list(AMOUNTS)),
            ("奖学金", ["10000元/年", "6000元/年"]),
            ("家庭经济困难与助学金", ["3700元/年"]),
        ]
        for concern, amounts in interviews:
            intake = {"step": 6, "grade": 2, "major_id": "cs_2025", "special_concerns": [concern]}
            report = self.post("/advisor/interview", intake=intake)
            self.assertTrue(report["completed"])
            for amount in amounts:
                self.assertIn(amount, report["reply"])
                self.assertIn(amount, report["diagnosis_summary"])
        self.run_frontend("""
const { chatFromSnapshot, interviewFromSnapshot } = require('./src/lib/staticAdvisor');
for (const [message, sections, amounts] of fixture.queries) {
  const answer = chatFromSnapshot(snapshot, { major_id: 'cs_2025', grade: 2, goals: [], history: [], message });
  assert.equal(answer.intent_mode, 'policy_guidance');
  assert.deepEqual(answer.policy_cards.map((card) => card.policy_section_id), sections);
  for (const amount of amounts) {
    assert.ok(answer.reply.includes(amount), answer.reply);
    assert.ok(answer.policy_cards.some((card) => card.summary.includes(amount)));
  }
  if (sections[0] === 'financial_and_tuition_benefits') {
    assert.equal(answer.policy_cards[0].policy_view, 'public_party');
    assert.equal(answer.policy_cards[0].policy_target_tab, 'military_service');
  }
}
for (const [concern, amounts] of fixture.interviews) {
  const report = interviewFromSnapshot(snapshot, { intake: { step: 6, grade: 2, major_id: 'cs_2025', special_concerns: [concern] } });
  assert.equal(report.completed, true);
  for (const amount of amounts) {
    assert.ok(report.reply.includes(amount), report.reply);
    assert.ok(report.diagnosis_summary.includes(amount));
  }
}
""", {"queries": queries, "interviews": interviews})

    def test_p1_gantt_registration_uses_target_year(self):
        self.run_frontend("""
const { upcomingRegistrations } = require('./src/components/CompetitionsView');
const nuedc = snapshot.competitions.find((row) => row.comp_id === 'comp_nuedc');
const smartcar = snapshot.competitions.find((row) => row.comp_id === 'comp_smartcar');
assert.deepEqual(smartcar.timeline_months.reg, [10, 11, 12, 3, 4, 5]);
const upcoming = (row, iso) => upcomingRegistrations([row], new Date(iso)).upcoming;
for (const month of ['04', '05']) {
  assert.deepEqual(upcoming(nuedc, '2026-' + month + '-10T00:00:00Z'), []);
  assert.equal(upcoming(nuedc, '2027-' + month + '-10T00:00:00Z')[0].targetYear, 2027);
}
const january = { ...nuedc, timeline_months: { reg: [12, 1] } };
const [registration] = upcoming(january, '2026-12-20T00:00:00Z');
assert.equal(registration.targetMonth, 1);
assert.equal(registration.targetYear, 2027);
assert.equal(registration.days, 12);
assert.equal(upcoming({ ...january, frequency: '偶数年', timeline_months: { reg: [1] } }, '2026-12-20T00:00:00Z').length, 0);
assert.equal(upcoming(smartcar, '2026-09-20T00:00:00Z')[0].targetMonth, 10);
""")

    def test_p1_simulator_keeps_active_run_across_policy_navigation(self):
        self.run_frontend("""
const react = require('react');
const workspace = require('./src/lib/workspace');
const { WorkspaceShell } = require('./src/components/WorkspaceShell');
const { InteractivePlayHubView } = require('./src/components/InteractivePlayHubView');
const { ConversationalHubView } = require('./src/components/ConversationalHubView');
global.window = { scrollTo() {} };
react.useEffect = () => {};
react.useContext = (context) => context._currentValue;
react.useCallback = (callback) => callback;
let slots, cursor;
react.useState = (initial) => {
  const index = cursor++;
  if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
  const state = slots;
  return [slots[index], (next) => { state[index] = typeof next === 'function' ? next(state[index]) : next; }];
};
react.useRef = (initial) => react.useState(() => ({ current: initial }))[0];
const shellState = [], hubState = [], runState = [];
const render = (component, state, props) => {
  slots = state;
  cursor = 0;
  return component(props);
};
let loaded = false;
workspace.useRemote = (key, _load, enabled = true) => {
  if (key === 'majors-catalog') return { data: snapshot.majors_catalog };
  if (key !== 'experiences') return {};
  loaded ||= enabled;
  return { data: enabled ? snapshot.experiences : undefined, previous: loaded ? snapshot.experiences : undefined };
};
function locate(node, test, path = []) {
  if (Array.isArray(node)) return node.map((child, index) => locate(child, test, [...path, index])).find(Boolean);
  if (!node?.props) return;
  if (test(node)) return { node, path };
  return locate(node.props.children, test, [...path, node.key]);
}
const shell = () => render(WorkspaceShell, shellState);
const chat = () => locate(shell(), (node) => node.type === ConversationalHubView).node;
const play = () => locate(shell(), (node) => node.props.onPersona && node.type !== ConversationalHubView);
assert.equal(play().node.props.active, false);
chat().props.onOpen({ view: 'play', id: 'simulator' });
const before = play();
assert.equal(before.node.props.active, true);
const hub = (entry) => render(InteractivePlayHubView, hubState, entry.node.props);
const life = (entry) => locate(hub(entry), (node) => node.props.data === snapshot.experiences.life_simulator);
const simulate = (entry) => render(entry.node.type, runState, entry.node.props);
const start = locate(simulate(life(before)), (node) => node.type === 'button' && node.props.className === 'studio-primary');
start.node.props.onClick();
locate(simulate(life(before)), (node) => node.type === 'button' && node.props.className === 'preset-option').node.props.onClick();
const feedback = simulate(life(before));
const progress = runState.find((value) => value?.events);
assert.ok(progress.feedback);
const jump = locate(feedback, (node) => node.props.tab === progress.events[0].policy_hook).node;
jump.type(jump.props).props.onClick();
const hidden = play();
assert.equal(hidden.node.props.active, false);
assert.equal(hub(hidden).props.hidden, true);
assert.deepEqual(life(hidden).path, life(before).path);
chat().props.onOpen({ view: 'play', id: 'simulator' });
const after = play();
assert.equal(after.node.props.active, true);
assert.deepEqual(after.path, before.path);
assert.equal(after.node.key, before.node.key);
assert.equal(after.node.type, before.node.type);
assert.equal(life(after).node.type, life(before).node.type);
assert.ok(locate(simulate(life(after)), (node) => node.props.children === progress.feedback.text));
assert.equal(runState.find((value) => value?.events), progress);
""")

    def test_competition_windows_and_alias_search(self):
        competitions = self.get("/competitions")
        self.assertEqual(len(competitions), 175)
        self.assertEqual(len({row["comp_id"] for row in competitions}), 175)
        for row in competitions:
            with self.subTest(competition=row["comp_id"]):
                for field in ("registration_window", "school_selection_window", "preliminary_window", "final_window",
                              "frequency", "aliases", "cross_major_team_blueprint"):
                    self.assertTrue(row[field], field)
                self.assertEqual(set(row["timeline_months"]), {"reg", "prep", "prelim", "final"})
                for months in row["timeline_months"].values():
                    self.assertTrue(months)
                    self.assertTrue(all(type(month) is int and 1 <= month <= 12 for month in months), months)

        cases = {
            "智能车": "comp_smartcar", "恩智浦": "comp_smartcar", "飞思卡尔": "comp_smartcar",
            "中国机器人大赛": "comp_robocup", "CRC": "comp_robocup", "西门子杯": "comp_siemens",
            "电赛": "comp_nuedc", "工训": "comp_gcxl", "工训赛": "comp_gcxl", "无人机": "comp_cuadc_uav",
            "天宫杯": "comp_suda_tiangong", "东吴杯": "comp_suda_dongwu_cisc", "码蹄杯": "comp_matibei",
            "百度之星": "comp_baidu_star",
        }
        by_id = {row["comp_id"]: row for row in competitions}
        for alias, comp_id in cases.items():
            with self.subTest(alias=alias):
                self.assertIn(comp_id, {row["comp_id"] for row in self.get("/competitions", q=alias)})
                answer = self.post("/advisor/chat", major_id="cs_2025", message=f"{alias}什么时候报名和决赛？")
                self.assertEqual(answer["recommended_competitions"][0]["comp_id"], comp_id)
                self.assertIn(by_id[comp_id]["registration_window"], answer["reply"])
                self.assertIn(by_id[comp_id]["final_window"], answer["reply"])
                self.assert_three_actions(answer)
        for field in ("registration_window", "preliminary_window", "final_window", "frequency"):
            self.assertIn("comp_smartcar", {row["comp_id"] for row in self.get("/competitions", q=by_id["comp_smartcar"][field])})

    def test_military_policy_index_and_statutory_amounts(self):
        bundle = self.get("/policies")
        self.assertTrue({"military_service", "policy_decoders"} <= bundle["metadata"].keys())
        policy = bundle["military_service"]
        self.assertEqual(len(policy["policy_highlights"]), 9)
        self.assertEqual(set(policy["detailed_summary"]), MILITARY_SECTIONS)
        indexed = [row for row in policy_index(self.data.policies) if row["policy_tab"] == "military_service"]
        self.assertEqual(len(indexed), 8)
        self.assertEqual({row["policy_section_id"] for row in indexed}, MILITARY_SECTIONS)
        self.assertTrue(all(row["policy_view"] == "public_party" and row["policy_target_tab"] == "military_service"
                            and row["source_url"].startswith("https://") and row["summary"] for row in indexed))
        question = "大二想当兵入伍有什么优待政策？"
        answer = self.post("/advisor/chat", major_id="cs_2025", grade=2, message=question)
        self.assertEqual(answer["intent_mode"], "policy_guidance")
        self.assertTrue(answer["guardrail_passed"])
        card = next(row for row in answer["policy_cards"] if row["policy_section_id"] == "financial_and_tuition_benefits")
        self.assertEqual((card["policy_view"], card["policy_target_tab"]), ("public_party", "military_service"))
        for amount in AMOUNTS:
            self.assertIn(amount, json.dumps(policy, ensure_ascii=False))
            self.assertIn(amount, card["summary"])
            self.assertIn(amount, answer["reply"])
        mixed = self.post("/advisor/chat", major_id="cs_2025", grade=2, message=question + "另有岗位招聘给 8 千到 1 万。")
        self.assertFalse(mixed["guardrail_passed"])
        self.assertIn(AMOUNTS[0], mixed["reply"])
        self.assertNotIn("8 千到 1 万", json.dumps(mixed, ensure_ascii=False))

    def test_guardrail_preserves_aid_without_exempting_salary_or_pii(self):
        guardrail = Guardrail()
        for topic in ("退役金", "一次性退役金", "学费补偿", "学费代偿", "贷款代偿", "补偿代偿", "国奖", "国励", "国助",
                      "生源地贷款", "校园地贷款", "助学贷款", "家庭优待金", "入伍奖励金", "奖学金", "助学金",
                      "困难补助", "学费减免"):
            with self.subTest(topic=topic):
                self.assertEqual(guardrail.filter_text(f"{topic}4500元/年"), (f"{topic}4500元/年", True))
                self.assertEqual(guardrail.filter_text(f"{topic}岗位招聘给 8 千到 1 万")[0], SALARY_REDACTION)

        data = {"military_service": {"amount_or_standard": "20000元/年；电话138-0013-8000；招聘给 8 千到 1 万"},
                "policy_decoders": {"plain_meaning": "3700元/年；岗位每小时200元", "gatekeeper": "4500元/年；8k–12k"}}
        cleaned = json.dumps(guardrail.clean_data(data), ensure_ascii=False)
        for amount in AMOUNTS:
            self.assertIn(amount, cleaned)
        for secret in ("138-0013-8000", "8 千到 1 万", "每小时200元", "8k", "12k"):
            self.assertNotIn(secret, cleaned)
        personal = ("林晓明", "20261234", "202612345678", "student@example.edu", "138-0013-8000")
        safe, passed = guardrail.filter_text(f"我叫{personal[0]}，学号{personal[1]}，{personal[2]}，{personal[3]}，{personal[4]}。退役金4500元/年。")
        self.assertFalse(passed)
        for secret in personal:
            self.assertNotIn(secret, safe)
        self.assertIn("4500元/年", safe)

    def test_decoder_layers(self):
        guides = self.get("/policies")["policy_decoders"]["guides"]
        self.assertEqual(set(guides), POLICY_TABS)
        for tab, guide in guides.items():
            with self.subTest(tab=tab):
                self.assertEqual(guide["tab_id"], tab)
                self.assertTrue(guide["headline"])
                self.assertTrue(all(guide["plain_tldr"][key] for key in (
                    "what_is_it", "who_should_aim", "three_hard_lines", "latest_start_time",
                )))
                self.assertTrue(all(row["top_3_actions"] for row in guide["by_persona"]))
                self.assertTrue(all(row["gatekeeper"] and row["deliverables"] for row in guide["journey_steps"]))
                self.assertEqual(len(guide["top_five_pitfalls"]), 5)
                self.assertTrue(all(row["term"] and row["plain_meaning"] for row in guide["jargon_buster"]))
                self.assertNotIn(SALARY_REDACTION, json.dumps(guide, ensure_ascii=False))

    def test_experiences_and_cross_references(self):
        experiences = self.get("/experiences")
        self.assertEqual(experiences["version"], "7.0")
        self.assertTrue(all(experiences[key] for key in EXPERIENCE_MODULES))
        simulator = experiences["life_simulator"]
        events = simulator["semester_decks"]
        self.assertEqual({event["semester"] for event in events}, set(range(1, 9)))
        self.assertEqual(len({event["event_id"] for event in events}), len(events))
        flags = set()
        for event in events:
            self.assertIn(event["policy_hook"], POLICY_TABS)
            for choice in event["choices"]:
                self.assertEqual(set(choice["deltas"]), set(simulator["initial_stats"]))
                if flag := choice.get("unlocks_flag"):
                    flags.add(flag)
        for ending in simulator["endings"]:
            condition = ending["conditions"].get("required_flag")
            if condition:
                self.assertIn(condition, flags)
        quiz = experiences["persona_quiz"]
        direction_ids = {row.direction_id for row in self.data.directions.directions}
        comp_ids = {row.comp_id for row in self.data.competitions}
        for archetype in quiz["archetypes"]:
            self.assertTrue(set(archetype["recommended_direction_ids"]) <= direction_ids)
            self.assertTrue(set(archetype["recommended_comp_ids"]) <= comp_ids)
            self.assertIn(archetype["primary_dimension"], quiz["dimensions"])
            self.assertIn(archetype["secondary_dimension"], quiz["dimensions"])
        for debate in experiences["crossroads_debates"]:
            self.assertTrue(set(debate["related_policy_tabs"]) <= POLICY_TABS)
        self.assertEqual(len({row["college"] for row in experiences["college_directory_and_campuses"]}), 29)

    def test_campus_filters_on_both_lab_routes(self):
        labs = self.get("/labs")
        self.assertTrue(all(row["campus"] for row in labs))
        campus = "天赐庄校区"
        filtered = self.get("/labs", campus=campus)
        expected = [row for row in labs if campus in (row["campus"], *row["secondary_campuses"])]
        self.assertEqual(filtered, expected)
        self.assertTrue(any(row["campus"] != campus and campus in row["secondary_campuses"] for row in filtered))
        matched = self.post("/labs/match", campus=campus, mode="skill_match", known_skills=["Python"])
        self.assertEqual({row["lab_id"] for row in matched}, {row["lab_id"] for row in expected})
        self.assertTrue(all(row["match_mode"] == "skill_match" for row in matched))
        self.assertEqual(self.get("/labs", campus="不存在的校区"), [])

    def test_three_actions_for_chat_fallbacks_and_completed_interview(self):
        for message, mode in (("我还没想好", "undecided_explore_all"), ("绩点怎么算", "general_guidance")):
            with self.subTest(message=message):
                result = self.post("/advisor/chat", message=message, major_id="cs_2025")
                self.assertEqual(result["intent_mode"], mode)
                self.assert_three_actions(result)
        report = self.post("/advisor/interview", intake={"step": 6, "grade": 2, "major_id": "cs_2025",
                                                        "special_concerns": ["大学生征兵入伍与退役优待"]})
        self.assertTrue(report["completed"])
        self.assert_three_actions(report)
        self.assertIn("人武部", report["top_three_actions"][0])
        self.assertTrue(any(card["policy_target_tab"] == "military_service" and card["policy_view"] == "public_party"
                            for card in report["policy_cards"]))

    def test_counselor_college_filter_and_review_timing(self):
        class ReviewDate(date):
            @classmethod
            def today(cls):
                return cls(2027, 3, 20)

        with patch("backend.app.data.repository.date", ReviewDate):
            snapshot = DataLoader(ROOT / "data").reload(strict=True)
        self.app.dependency_overrides[get_data] = lambda: snapshot
        try:
            full = self.get("/counselor/overview")
            selected = self.get("/counselor/overview", college="苏州医学院")
        finally:
            del self.app.dependency_overrides[get_data]
        self.assertEqual(len(full["colleges"]), 29)
        self.assertEqual(selected["colleges"], full["colleges"])
        self.assertEqual(selected["selected_college"], "苏州医学院")
        expected = [row for row in full["major_distribution"] if row["college"].startswith("苏州医学院")]
        self.assertTrue(expected)
        self.assertEqual(selected["major_distribution"], expected)
        self.assertEqual(selected["total_simulated_students"], sum(row["count"] for row in expected))
        review = selected["stale_review_items"]
        self.assertEqual(review, full["stale_review_items"])
        self.assertTrue(any("due_soon" in item["reasons"] and 75 <= item["age_days"] <= 90 for item in review))
        self.assertTrue(any("stale" in item["reasons"] and item["age_days"] > 90 for item in review))
        self.assertTrue(any("pending_verification" in item["reasons"] and item["confidence_status"] == "待核实" for item in review))

    def test_release_scripts_and_export(self):
        def run(*args):
            result = subprocess.run([sys.executable, "-X", "utf8", *args], cwd=ROOT, capture_output=True,
                                    text=True, encoding="utf-8", timeout=120)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            return result.stdout

        # The v14 Hope Corner catalog is part of the full release as well.
        expected = len(list((ROOT / "data").rglob("*.json")))
        self.assertGreaterEqual(expected, 55)
        self.assertIn(f"共校验 {expected} 个 JSON 文件，0 个错误", run("scripts/validate_data.py"))
        self.assertIn("SECURITY SCAN PASSED", run("scripts/security_scan.py"))
        with TemporaryDirectory() as tmp:
            output = Path(tmp) / "v6-snapshot.json"
            run("scripts/sync_static_data.py", "--output", str(output))
            snapshot = json.loads(output.read_text(encoding="utf-8"))
        self.assertEqual(snapshot["version"], "9.0")
        self.assertEqual(len(snapshot["competitions"]), 175)
        self.assertTrue(all(row["campus"] for row in snapshot["labs"]))
        self.assertTrue(EXPERIENCE_MODULES <= snapshot["experiences"].keys())
        self.assertEqual(set(snapshot["policies"]["policy_decoders"]["guides"]), POLICY_TABS)
        self.assertEqual(set(snapshot["policies"]["military_service"]["detailed_summary"]), MILITARY_SECTIONS)
