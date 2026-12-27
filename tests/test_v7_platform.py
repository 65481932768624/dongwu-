import json
import subprocess
from copy import deepcopy
from dataclasses import replace
from pathlib import Path
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.data_loader import load_outlet
from backend.app.engines.intent_nlu import understand_query
from backend.app.engines.recommender import match_outlet_resources
from backend.app.llm.guardrail import Guardrail, SALARY_REDACTION
from backend.app.main import create_app
from backend.app.experience_validation import complete_experiences
from scripts.sync_static_data import validate_release
from scripts.validate_data import scan_text_compliance
if __package__:
    from .test_v4_full_platform import NODE_SETUP
else:
    from test_v4_full_platform import NODE_SETUP


ROOT = Path(__file__).resolve().parents[1]
OUTLET_SHARDS = ("stem_med", "eng_med_specialized", "biz_law_arts", "edu_lang_social_arts")
CAREER_FIELDS = {
    "degree_preference", "degree_note", "cross_major_difficulty", "cross_major_bridge", "suzhou_ecosystem_fit",
    "suzhou_cluster_note", "daily_workflow", "interview_rounds", "resume_star_examples", "career_ladder",
    "reality_check_pitfalls", "portfolio_checklist",
}
HARD_TECH_TRACKS = {
    "算法与程序设计", "硬件电路与智能车", "机器人与智能制造", "芯片与网络安全",
    "科研双创与数理建模", "医学人文艺体与专业技能",
}
T0_IDS = {
    "comp_cisc", "comp_tzb_xue", "comp_icpc", "comp_cumcm", "comp_nuedc", "comp_nuedc_even_ti",
    "comp_robomaster", "comp_ccpc", "comp_ccf_ccsp", "comp_med_skills", "comp_art_showcase", "comp_yau_math",
    "comp_qiangwang", "comp_siemens", "comp_smartcar", "comp_smartcar_outdoor", "comp_robocup", "comp_robocon",
    "comp_matibei", "comp_baidu_star", "comp_embedded", "comp_cic", "comp_ciscn", "comp_gcxl", "comp_ccf_csp",
    "comp_sw_cup",
}
FILTERS = {
    "degree_preference": "本科直通",
    "cross_major_difficulty": "跨专业友好",
    "suzhou_ecosystem_fit": "苏州优势集群",
}


HOOKS = r"""
const react = require('react');
const records = new Map();
let writes = 0;
global.window = new EventTarget();
window.scrollTo = () => {};
window.localStorage = {
  getItem: key => records.get(key) ?? null,
  setItem: (key, value) => { writes++; records.set(key, value); },
};
global.localStorage = window.localStorage;
let active, cursor, effects;
react.useState = initial => {
  const component = active, index = cursor++;
  if (!(index in component)) component[index] = typeof initial === 'function' ? initial() : initial;
  return [component[index], next => {
    component[index] = typeof next === 'function' ? next(component[index]) : next;
  }];
};
react.useRef = initial => react.useState(() => ({ current: initial }))[0];
react.useContext = context => context._currentValue;
react.useCallback = callback => callback;
react.useMemo = calculate => calculate();
react.useEffect = (effect, deps) => {
  const index = cursor++, state = active, previous = state[index];
  if (!previous || !deps || deps.some((value, i) => value !== previous.deps?.[i])) {
    effects.push(() => { previous?.cleanup?.(); state[index] = { deps, cleanup: effect() }; });
  }
};
function renderer(component, props = {}) {
  const state = [];
  const render = () => {
    active = state;
    cursor = 0;
    effects = [];
    const node = component(props);
    effects.forEach(effect => effect());
    return node;
  };
  render.state = state;
  return render;
}
function all(node, test) {
  if (Array.isArray(node)) return node.flatMap(child => all(child, test));
  if (!node?.props) return [];
  return [...(test(node) ? [node] : []), ...all(node.props.children, test)];
}
const find = (node, test) => all(node, test)[0];
"""


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


class V7PlatformTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        settings = Settings(_env_file=None, data_dir=ROOT / "data", app_llm_mode="offline", openai_api_key="")
        app = create_app(settings)
        cls.client = cls.enterClassContext(TestClient(app))
        cls.loader = app.state.loader
        cls.data = cls.loader.reload(strict=True)

    def get(self, path, **params):
        response = self.client.get(f"/api/v1{path}", params=params)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def chat(self, message):
        response = self.client.post("/api/v1/advisor/chat", json={"major_id": "cs_2025", "message": message})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def run_frontend(self, script, fixture=None):
        result = subprocess.run(
            ["node", "-"], cwd=ROOT / "frontend", capture_output=True, encoding="utf-8",
            input=f"const fixture = {json.dumps(fixture)};\n" + NODE_SETUP + script, timeout=60,
        )
        self.assertEqual(result.returncode, 0, result.stderr or result.stdout)

    def source_override(self, path, payload):
        read_text = Path.read_text
        return patch.object(Path, "read_text", lambda current, *args, **kwargs:
                            json.dumps(payload, ensure_ascii=False) if current == path else read_text(current, *args, **kwargs))

    def assert_clean(self, payload):
        guardrail = Guardrail()

        def check(value):
            if isinstance(value, dict):
                for child in value.values():
                    check(child)
            elif isinstance(value, list):
                for child in value:
                    check(child)
            elif isinstance(value, str):
                self.assertNotIn(SALARY_REDACTION, value)
                self.assertNotIn("[已脱敏", value)
                self.assertTrue(guardrail.filter_text(value, audit=False, free_text=False)[1], value)

        check(payload)

    def test_t0_competitions_and_search(self):
        rows = self.get("/competitions")
        self.assertEqual(len(rows), 175)
        self.assertEqual(len(self.get("/competitions", tier="T0")), 26)
        self.assertEqual({row["comp_id"] for row in rows if row["tier"] == "T0"}, T0_IDS)
        self.assertEqual({row["hard_tech_track"] for row in rows}, HARD_TECH_TRACKS)
        raw = read_json(ROOT / "data/competitions/core_competitions.json")["competitions"]
        by_id = {row["comp_id"]: row for row in rows}
        for original in raw:
            row = by_id[original["comp_id"]]
            self.assertEqual(row["hard_tech_track"], original["hard_tech_track"])
            self.assertEqual(row["tier_reason"], original["tier_reason"])
            self.assertTrue(row["tier_reason"].strip())
        for track in HARD_TECH_TRACKS:
            with self.subTest(track=track):
                self.assertEqual(self.get("/competitions", hard_tech_track=track),
                                 [row for row in rows if row["hard_tech_track"] == track])
        self.assertEqual(self.get("/competitions", hard_tech_track="未知赛道"), [])
        siemens = by_id["comp_siemens"]
        for query in (siemens["hard_tech_track"], siemens["tier_reason"], "CIMC"):
            self.assertIn(siemens, self.get("/competitions", tier="t0", hard_tech_track=siemens["hard_tech_track"], q=query))
        self.assert_clean(rows)

    def test_all_outlets_survive_guardrails_and_loading(self):
        rows = self.get("/outlets")
        self.assertEqual(len(rows), 306)
        loaded = {row.outlet_id: row.model_dump() for row in self.data.outlets}
        self.assertEqual(loaded, {row["outlet_id"]: row for row in rows})
        checked = set()
        for shard in OUTLET_SHARDS:
            path = ROOT / f"data/pathways/outlets_{shard}.json"
            raw = read_json(path)["outlets"]
            self.assertEqual(self.loader._read(path)["outlets"], raw, shard)
            for source in raw:
                outlet_id = source["outlet_id"]
                checked.add(outlet_id)
                with self.subTest(outlet=outlet_id):
                    self.assertTrue(all(source[field] for field in CAREER_FIELDS))
                    self.assertEqual({field: loaded[outlet_id][field] for field in CAREER_FIELDS},
                                     {field: source[field] for field in CAREER_FIELDS})
                    rounds = loaded[outlet_id]["interview_rounds"]
                    self.assertEqual(len(rounds), 3)
                    for stage in rounds:
                        self.assertTrue(stage["round"] and stage["focus"])
                        self.assertEqual(len(stage["sample_questions"]), 2)
                        self.assertTrue(all(q["q"] and q["tip"] for q in stage["sample_questions"]))
        self.assertEqual(checked, loaded.keys())
        self.assert_clean(rows)

    def test_outlet_loader_handles_legacy_rows_and_malformed_questions(self):
        old = load_outlet({"id": "example", "name": "示例岗位"})
        self.assertTrue(all(not getattr(old, field) for field in CAREER_FIELDS))
        partial = load_outlet({
            "id": "example", "name": "示例岗位", "daily_workflow": ["  整理文档 ", None, ""],
            "interview_rounds": [
                {"round": "一面", "focus": None, "sample_questions": [
                    {"q": "如何核验文档？", "tip": None}, {"q": []}, {"not_a_question": "示例"}, {"q": " "},
                ]},
                {"round": []}, None,
            ],
        })
        self.assertEqual(partial.daily_workflow, ["整理文档"])
        self.assertEqual(partial.model_dump()["interview_rounds"], [
            {"round": "一面", "focus": "", "sample_questions": [{"q": "如何核验文档？", "tip": ""}]},
        ])

    def test_outlet_filters_and_career_text_search(self):
        rows = self.get("/outlets")
        combinations = [{field: value} for field, value in FILTERS.items()] + [FILTERS]
        for params in combinations:
            with self.subTest(params=params):
                filtered = self.get("/outlets", **params)
                self.assertTrue(filtered)
                self.assertEqual(filtered, [row for row in rows if all(row[k] == v for k, v in params.items())])
        for field in FILTERS:
            self.assertEqual(self.get("/outlets", **{field: "未知"}), [])
        java = rows[0]
        for phrase in (java["degree_note"], java["suzhou_cluster_note"], java["daily_workflow"][0], java["career_ladder"][0]):
            self.assertIn(java, self.get("/outlets", q=phrase))

    def test_outlet_resources_and_competition_tiebreak(self):
        row = self.get("/outlets", q="stem_java_backend")[0]
        path = f"/outlets/{row['outlet_id']}/resources"
        detail = self.get(path)
        self.assertEqual(detail["outlet"], row)
        for field, id_field, catalog, limit in (
            ("matched_competitions", "comp_id", self.data.competitions, 6),
            ("matched_labs", "lab_id", self.data.labs, 6),
            ("matched_directions", "direction_id", self.data.directions.directions, 4),
        ):
            ids = {item[id_field] for item in detail[field]}
            self.assertEqual(len(detail[field]), limit)
            self.assertEqual(len(ids), limit)
            self.assertLessEqual(ids, {getattr(item, id_field) for item in catalog})
        self.assertEqual(detail["matched_directions"][0]["direction_id"], "java_enterprise_backend")
        self.assertIn("comp_ccf_csp", {item["comp_id"] for item in detail["matched_competitions"]})
        self.assertEqual(self.get(path), detail)
        self.assertEqual(self.client.get("/api/v1/outlets/unknown/resources").status_code, 404)

        sample = next(item for item in self.data.competitions if item.comp_id == "comp_ccf_csp")
        tied = [sample.model_copy(update={"comp_id": tier, "tier": tier}) for tier in ("T2", "T1", "T0")]
        stronger = tied[0].model_copy(update={"comp_id": "stronger", "name": row["title"]})
        irrelevant = sample.model_copy(update={"name": "无关活动", "aliases": [], "hard_tech_track": "",
                                               "suitable_majors": [], "related_majors": [], "required_skills": []})
        data = replace(self.data, competitions=[irrelevant, *tied, stronger])
        outlet = next(item for item in data.outlets if item.outlet_id == row["outlet_id"])
        self.assertEqual([item.comp_id for item in match_outlet_resources(outlet, data).matched_competitions],
                         ["stronger", "T0", "T1", "T2"])

    def test_experiences_contract(self):
        experience = self.get("/experiences")
        self.assertEqual(experience["version"], "7.0")
        simulator = experience["life_simulator"]
        stats = simulator["initial_stats"].keys()
        self.assertEqual([len(simulator[name]) for name in
                          ("origins", "talents", "semester_actions", "semester_decks", "endings")], [6, 12, 4, 40, 16])
        for origin in simulator["origins"]:
            self.assertTrue(all(origin[k] for k in ("origin_id", "campus", "badge", "starting_item", "passive_note")))
            self.assertEqual(origin["stat_bonus"].keys(), stats)
        for talent in simulator["talents"]:
            self.assertIn(talent["rarity"], {"SSR", "SR", "R"})
            self.assertTrue(talent["talent_id"] and talent["effect_type"] and talent["effect_payload"])
        for action in simulator["semester_actions"]:
            self.assertTrue(action["action_id"] and action["location"])
            self.assertEqual(action["deltas"].keys(), stats)
        events = simulator["semester_decks"]
        flags = {choice["unlocks_flag"] for event in events for choice in event["choices"] if choice.get("unlocks_flag")}
        checks, gated_events = [], []
        for event in events:
            self.assertTrue(event["campus_scene"])
            self.assertIn(event["discipline_group"], {"all", "stem_hard", "med_bio", "biz_law", "humanities_art"})
            for key in ("require_flag", "forbid_flag"):
                if event.get(key):
                    self.assertIn(event[key], flags)
                    gated_events.append(event)
            for choice in event["choices"]:
                if check := choice.get("skill_check"):
                    checks.append(check)
                    self.assertIn(check["stat"], stats)
                    self.assertIsInstance(check["threshold"], (int, float))
                    self.assertTrue(check["success_text"] and check["fail_text"])
                    self.assertEqual(check["success_deltas"].keys(), stats)
                    self.assertEqual(check["fail_deltas"].keys(), stats)
        self.assertTrue(checks and gated_events)
        self.assertTrue(any(choice.get("grants_item") for event in events for choice in event["choices"]))
        for ending in simulator["endings"]:
            self.assertIn(ending["rarity"], {"SSR", "SR", "R"})
            self.assertTrue(ending["unlock_hint"])

        quiz = experience["persona_quiz"]
        self.assertEqual(len(quiz["questions"]), 12)
        self.assertEqual([row["mode"] for row in quiz["questions"][:8]], ["quick"] * 8)
        self.assertTrue(all(q["scene_tag"] and all(opt["micro_reaction"] for opt in q["options"])
                            for q in quiz["questions"]))
        ids = {row["archetype_id"] for row in quiz["archetypes"]}
        self.assertEqual(len(ids), 16)
        for archetype in quiz["archetypes"]:
            self.assertTrue(all(archetype[k] for k in ("campus_landmark", "rarity_tag", "superpowers", "blind_spots",
                                                     "partner_synergy_note", "first_week_micro_actions", "career_fit_summary")))
            self.assertEqual(len(archetype["best_partner_ids"]), 2)
            self.assertLessEqual(set(archetype["best_partner_ids"]), ids)
        debates = experience["crossroads_debates"]
        self.assertEqual(len(debates), 14)
        for debate in debates:
            self.assertEqual([row["round_no"] for row in debate["rounds"]], [1, 2, 3])
            self.assertTrue(all(row["round_title"] and all(row[side]["claim"] and row[side]["evidence"]
                                for side in ("point_a", "point_b")) for row in debate["rounds"]))
            self.assertEqual(len(debate["weight_axes"]), 4)
            self.assertEqual(len(debate["experiment_checklist"]), 3)
            self.assertTrue(all(step["phase"] and step["task"] and step["criterion"]
                                for step in debate["experiment_checklist"]))
        badges = {row["badge_id"] for row in experience["achievement_badges"]}
        self.assertEqual(len(badges), 12)
        self.assertLessEqual({"t0_hunter", "career_ready", "ending_collector", "debate_master"}, badges)
        self.assert_clean(experience)

    def test_advisor_competition_queries(self):
        cases = {
            "西门子杯": {"comp_siemens"}, "智能车": {"comp_smartcar", "comp_smartcar_outdoor"},
            "电赛": {"comp_nuedc", "comp_nuedc_even_ti"}, "中国机器人大赛": {"comp_robocup"}, "CRC": {"comp_robocup"},
            "码蹄杯": {"comp_matibei"}, "百度之星": {"comp_baidu_star"}, "集创赛": {"comp_cic"},
            "嵌入式": {"comp_embedded"}, "工训赛": {"comp_gcxl"},
        }
        for query, expected in cases.items():
            with self.subTest(query=query):
                answer = self.chat(f"{query}怎么报名？")
                self.assertLessEqual(expected, {row["comp_id"] for row in answer["recommended_competitions"] if row["tier"] == "T0"})
                self.assertIn(answer["recommended_competitions"][0]["comp_id"], expected)
                self.assertIn("定级依据", answer["reply"])
                self.assert_clean(answer["reply"])
        for query in ("有哪些 T0 竞赛？", "硬核竞赛选哪些？", "推荐 T0 芯片与网络安全竞赛"):
            answer = self.chat(query)
            self.assertTrue(answer["recommended_competitions"])
            self.assertEqual({row["tier"] for row in answer["recommended_competitions"]}, {"T0"})
        overview = self.chat("有哪些 T0 硬核竞赛？")["recommended_competitions"]
        self.assertGreaterEqual(len({row["hard_tech_track"] for row in overview}), 4)
        for query, comp_id in (("智能车室外赛", "comp_smartcar_outdoor"), ("电赛偶数年", "comp_nuedc_even_ti")):
            self.assertEqual(self.chat(query)["recommended_competitions"][0]["comp_id"], comp_id)

    def test_advisor_career_queries(self):
        for query, params in (
            ("本科直通", {"degree_preference": "本科直通"}),
            ("苏州优势集群", {"suzhou_ecosystem_fit": "苏州优势集群"}),
            ("跨专业友好", {"cross_major_difficulty": "跨专业友好"}),
            ("本科直通 苏州园区 跨专业友好 校招面试", FILTERS),
        ):
            with self.subTest(query=query):
                answer = self.chat(query)
                outlets = answer["recommended_outlets"]
                self.assertTrue(outlets)
                self.assertTrue(all(row[field] == value for row in outlets for field, value in params.items()))
                for field, note in (("degree_preference", "degree_note"), ("suzhou_ecosystem_fit", "suzhou_cluster_note"),
                                    ("cross_major_difficulty", "cross_major_bridge")):
                    if field in params:
                        self.assertIn(outlets[0][note], answer["reply"])
                self.assert_clean([answer["reply"], outlets])
        for cue in ("面试真题", "校招面试"):
            answer = self.chat(f"Java 企业级后端开发的{cue}")
            lead = answer["recommended_outlets"][0]
            self.assertEqual(lead["outlet_id"], "stem_java_backend")
            self.assertTrue(answer["guardrail_passed"])
            for stage in lead["interview_rounds"]:
                question = stage["sample_questions"][0]
                self.assertIn(question["q"], answer["reply"])
                self.assertIn(question["tip"], answer["reply"])
            self.assert_clean(answer["reply"])
        blocked = self.chat("Java 企业级后端开发的校招面试。月薪 18k。")
        self.assertFalse(blocked["guardrail_passed"])
        self.assertNotIn("18k", json.dumps(blocked, ensure_ascii=False))
        self.assert_clean([blocked["reply"], blocked["recommended_outlets"]])
        for private in ("同学：张小明", "张小明同学", "姓名：张小明"):
            self.assertIn("[已脱敏姓名]", Guardrail().filter_text(private, audit=False)[0])

    def test_static_snapshot_matches_live_v7_catalogs(self):
        snapshot = read_json(ROOT / "frontend/public/demo-snapshot.json")
        self.assertEqual(snapshot["version"], "9.0")
        for section in ("competitions", "outlets", "experiences"):
            with self.subTest(section=section):
                self.assertEqual(snapshot[section], self.get(f"/{section}"))
                self.assert_clean(snapshot[section])


    def test_p0_1_compensation_and_custom_debate_privacy(self):
        rates = ["日给300", "300/天", "300元/天", "日薪300", "50/小时", "每天300元",
                 "200块一天", "day rate", "3000/月", "３００元／天", "助学金 300元/天", "日结300", "月结 8000元"]
        private = ["张伟", "白小明", "欧阳明", "姓名：李小明", "2026123456", "13800138000", "fixture@example.org"]
        for value in rates + private:
            with self.subTest(value=value):
                clean, passed = Guardrail().filter_text(value)
                self.assertFalse(passed)
                self.assertNotIn(value, clean)
                answer = self.chat(value)
                self.assertFalse(answer["guardrail_passed"])
                self.assertNotIn(value, json.dumps(answer, ensure_ascii=False))
        aid = "国家助学金3700元/年。每天 6:30 起床，每天 3 小时学习。"
        self.assertEqual(Guardrail().filter_text(aid), (aid, True))
        self.run_frontend("""
const { safeStudentText } = require('./src/lib/privacy');
const { validateCustomOptions } = require('./src/lib/customDebate');
const { chatFromSnapshot } = require('./src/lib/staticAdvisor');
for (const value of fixture.samples) {
  assert.notEqual(safeStudentText(value), value);
  assert.equal(chatFromSnapshot(snapshot, { major_id: 'cs_2025', message: value, history: [] }).guardrail_passed, false);
  for (const pair of [[value, '保研'], ['保研', value]]) {
    assert.match(validateCustomOptions(...pair).error, /商业报酬|疑似姓名/);
  }
}
assert.equal(safeStudentText(fixture.aid), fixture.aid);
assert.match(validateCustomOptions('Ｐｙｔｈｏｎ ', 'python').error, /相同/);
for (const placeholder of ['[相关内容已隐藏]', '[已脱敏姓名]', '待定', '---']) {
  assert.ok(validateCustomOptions('保研', placeholder).error);
}
assert.ok(validateCustomOptions('Python', '保研').confirm);
assert.deepEqual(validateCustomOptions('Ｐｙｔｈｏｎ ', '保研', undefined, true).options, ['Python', '保研']);
""", {"samples": rates + private, "aid": aid})

    def test_p0_2_catalog_privacy_blocks_release_and_load(self):
        variants = ["私邮 fixture@example.org", "学号 2026-1234-5678", "138-0013-8000", "兼职 300元/天"]
        probes = (
            ("competitions/core_competitions.json", "competitions", "name"),
            ("pathways/outlets_stem_med.json", "outlets", "role_summary"),
            ("interactive/v6_experiences.json", "crossroads_debates", "hook_question"),
        )
        for relative, section, field in probes:
            path = ROOT / "data" / relative
            raw = read_json(path)
            for probe in variants:
                with self.subTest(path=relative, probe=probe):
                    raw[section][0][field] = probe
                    errors = []
                    scan_text_compliance(path, raw, errors)
                    self.assertEqual(len(errors), 1, errors)
                    self.assertNotIn(probe, errors[0])
                    with self.source_override(path, raw):
                        with self.assertRaises(ValueError):
                            self.loader._read(path)
            with self.source_override(path, raw):
                with self.assertRaises(ValueError):
                    self.loader.reload(strict=True)
            raw[section][0][field] = "校方公开联系 help@SUDA.EDU.CN"
            raw[section][0]["source_url"] = "https://example.org/notice/2026"
            errors = []
            scan_text_compliance(path, raw, errors)
            self.assertEqual(len(errors), 1, errors)
            self.assertIn("疑似私人邮箱", errors[0])
            with self.source_override(path, raw):
                with self.assertRaisesRegex(ValueError, "PRIVACY"):
                    self.loader._read(path)
        for field, value in (
            ("competitions", [self.data.competitions[0].model_copy(update={"name": variants[0]}), *self.data.competitions[1:]]),
            ("outlets", [self.data.outlets[0].model_copy(update={"role_summary": variants[1]}), *self.data.outlets[1:]]),
        ):
            with self.assertRaisesRegex(ValueError, "疑似私人邮箱|疑似个人学号"):
                validate_release(replace(self.data, **{field: value}))

    def test_p1_1_simulator_decks_and_endings_are_reachable(self):
        self.run_frontend(r"""
const sim = snapshot.experiences.life_simulator;
const { pickEvents, apply, resolveDeltas, findEnding, semesterEnergy, resolveChoice } = require('./src/lib/lifeSimulator');
let state = 712345;
const random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296);
const sample = (rows) => rows[Math.floor(random() * rows.length)];
const gates = sim.semester_decks.filter((event) => event.require_flag).map((event) => event.event_id);

const actionIds = ['act_binglin_study', 'act_dushuhu_run', 'act_lab_coffee', 'act_campus_walk'];
function replayHumanities(originId, talentIds, semesters) {
  const origin = sim.origins.find(row => row.origin_id === originId);
  const talents = talentIds.map(id => sim.talents.find(row => row.talent_id === id));
  const flags = [];
  let stats = apply(sim.initial_stats, origin.stat_bonus);
  for (const talent of talents) if (talent.effect_type === 'flat_bonus') stats = apply(stats, talent.effect_payload);
  const tickets = Array.from({ length: 48 }, (_, i) => (i + 0.5) / 48);
  for (const [index, [first, second, action, firstRoll = 1, secondRoll = 1]] of semesters.entries()) {
    const semester = index + 1, ids = [first, second], rolls = [firstRoll, secondRoll];
    stats = apply(stats, { energy: semesterEnergy(talents) });
    let drawn;
    for (const a of tickets) {
      for (const b of tickets) {
        const pair = [a, b];
        const events = pickEvents(sim, semester, 2, 'humanities_art', flags, () => pair.shift());
        if (events.length === 2 && events.every((event, i) => event.choices.some(choice => choice.choice_id === ids[i]))) {
          drawn = events;
          break;
        }
      }
      if (drawn) break;
    }
    assert.ok(drawn, 'reachable Deep humanities deck S' + semester);
    drawn.forEach((event, i) => {
      const choice = event.choices.find(row => row.choice_id === ids[i]);
      const result = resolveChoice({ stats, origin, talents, semester }, sim, choice, 2, () => (rolls[i] - 0.5) / 100);
      if (result.success !== false && choice.unlocks_flag) flags.push(choice.unlocks_flag);
      stats = result.stats;
    });
    const campus = sim.semester_actions.find(row => row.action_id === actionIds[action]);
    stats = resolveDeltas({ stats, origin, talents, semester }, sim, campus.deltas).stats;
  }
  return findEnding(sim, stats, flags).ending_id;
}
// Replay two rare Deep humanities outcomes through the same deck and choice engine.
const rareEndings = [
  replayHumanities('tiancizhuang_scholar', ['t_r_lab_neighbor', 't_sr_exam_prophet'], [
    ['s1_e3_b', 's1_e1_c', 2], ['s2_e3_b', 's2_e2_b', 1], ['s3_d3_a', 's3_e2_b', 2], ['s4_e2_c', 's4_e3_b', 3],
    ['s5_d3_c', 's5_e1_c', 0], ['s6_e2_b', 's6_e1_b', 0], ['s7_c1_a', 's7_e1_b', 3, 98], ['s8_e2_a', 's8_e3_b', 3],
  ]),
  replayHumanities('yangcheng_engineer', ['t_r_early_riser', 't_sr_coffee_alchemist'], [
    ['s1_e2_b', 's1_e3_a', 0], ['s2_e1_c', 's2_e2_c', 1], ['s3_d3_b', 's3_e2_a', 1], ['s4_e3_c', 's4_e2_b', 0],
    ['s5_d3_b', 's5_c1_a', 2, 1, 72], ['s6_c1_a', 's6_e3_b', 0, 82],
    ['s7_c1_a', 's7_e1_b', 1, 2], ['s8_e1_b', 's8_e2_b', 2],
  ]),
];
assert.deepEqual(rareEndings, ['free_explorer', 'gold_medal_hunter']);
for (const mode of [1, 2]) {
  for (const discipline of ['stem_hard', 'med_bio', 'biz_law', 'humanities_art']) {
    const endings = new Set(mode === 2 && discipline === 'humanities_art' ? rareEndings : []);
    const triggered = new Set();
    for (let i = 0; i < 20000 && (endings.size < 16 || triggered.size < gates.length); i++) {
      const origin = sample(sim.origins);
      const first = sample(sim.talents);
      const talents = [first, sample(sim.talents.filter((item) => item !== first))];
      const flags = [];
      let stats = apply(sim.initial_stats, origin.stat_bonus);
      for (const talent of talents) if (talent.effect_type === 'flat_bonus') stats = apply(stats, talent.effect_payload);
      for (let semester = 1; semester <= 8; semester++) {
        stats = apply(stats, { energy: semesterEnergy(talents) });
        const drawn = pickEvents(sim, semester, mode, discipline, flags, random);
        assert.equal(drawn.length, mode);
        assert.equal(new Set(drawn).size, mode);
        for (const event of drawn) {
          if (event.require_flag) triggered.add(event.event_id);
          const choice = sample(event.choices);
          const outcome = resolveChoice({ stats, semester, origin, talents }, sim, choice, mode, random);
          if (outcome.success !== false && choice.unlocks_flag) flags.push(choice.unlocks_flag);
          stats = outcome.stats;
        }
        stats = resolveDeltas({ stats, semester, origin, talents }, sim, sample(sim.semester_actions).deltas).stats;
      }
      endings.add(findEnding(sim, stats, flags).ending_id);
    }
    assert.deepEqual(gates.filter(id => !triggered.has(id)), [], mode + '/' + discipline + ' gated cards');
    assert.deepEqual(sim.endings.filter(e => !endings.has(e.ending_id)).map(e => e.ending_id), [], mode + '/' + discipline + ' endings');
  }
}
""")

    def test_p1_2_simulator_waits_for_major_with_retry_and_explicit_fallback(self):
        self.run_frontend(HOOKS + """
const { LifeSimulator } = require('./src/components/LifeSimulatorView');
const { simulatorDiscipline } = require('./src/lib/lifeSimulator');
const workspace = require('./src/lib/workspace');
let retries = 0;
let catalog = { loading: true, retry: () => retries++ };
workspace.useRemote = (key, _load, enabled = true) => {
  assert.equal(key, 'majors-catalog');
  assert.equal(enabled, true);
  return catalog;
};
workspace.useUnlockedEndings = () => [[], () => {}, true];
const life = renderer(LifeSimulator, { data: snapshot.experiences.life_simulator, profile: { major: 'law_2025' }, onOpen() {} });
const start = (tree) => find(tree, (node) => node.type === 'button' && node.props.className === 'studio-primary');
assert.equal(start(life()).props.disabled, true);
start(life()).props.onClick();
assert.equal(start(life()).props.disabled, true);
catalog = { error: 'offline', retry: () => retries++ };
const failure = find(life(), (node) => node.props.retry === catalog.retry);
failure.props.retry();
assert.equal(retries, 1);
assert.equal(start(life()).props.disabled, true);
const options = all(life(), (node) => node.type === 'input' && node.props.name === 'life-discipline');
assert.equal(options.length, 4);
options[1].props.onChange();
assert.equal(start(life()).props.disabled, false);
catalog = { data: snapshot.majors_catalog };
assert.equal(simulatorDiscipline(snapshot.majors_catalog.majors.find(row => row.major_id === 'law_2025'), false, 'stem_hard'), 'biz_law');
start(life()).props.onClick();
assert.ok(life.state.find((value) => value?.events && value.discipline === 'biz_law'));
""")

    def test_p1_3_all_personas_reachable_in_both_quiz_modes(self):
        self.run_frontend("""
const { bestArchetype } = require('./src/lib/personaQuiz');
const quiz = snapshot.experiences.persona_quiz;
const ids = quiz.archetypes.map(row => row.archetype_id).sort();
const dimensions = Object.keys(quiz.dimensions);
assert.equal(new Set(quiz.archetypes.map(row => JSON.stringify(row.dimension_weights))).size, 16);
let seed = 735211;
const next = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
for (const mode of ['quick', 'deep']) {
  const questions = quiz.questions.filter(row => mode === 'deep' || row.mode === 'quick');
  assert.equal(questions.length, mode === 'quick' ? 8 : 12);
  const seen = new Set();
  for (let attempt = 0; attempt < 20000 && seen.size < ids.length; attempt++) {
    const options = questions.map(row => row.options[Math.floor(next() * row.options.length)]);
    const scores = Object.fromEntries(dimensions.map(key =>
      [key, options.reduce((sum, option) => sum + (option.weights[key] ?? 0), 0)]));
    seen.add(bestArchetype(quiz.archetypes, scores).archetype_id);
  }
  assert.deepEqual([...seen].sort(), ids, mode);
}
""")

    def test_p1_4_storage_updates_merge_and_read_only_subscribers_do_not_write(self):
        self.run_frontend(HOOKS + """
const { useStoredState, toggleStoredCheck } = require('./src/lib/workspace');
const jobs = [];
Object.defineProperty(window, 'navigator', { value: {
  locks: { request: (_key, task) => new Promise(resolve => jobs.push(() => { task(); resolve(); })) },
} });
const first = renderer(() => useStoredState('checks', {}));
const second = renderer(() => useStoredState('checks', {}));
const readOnly = renderer(() => useStoredState('checks', {}));
const [, setFirst] = first();
const [, setSecond] = second();
readOnly();
assert.equal(writes, 0);
setFirst(prior => toggleStoredCheck(prior, 'portfolio', 'a'));
setSecond(prior => toggleStoredCheck(prior, 'portfolio', 'b'));
assert.equal(jobs.length, 2);
jobs.forEach(run => run());
assert.deepEqual(first()[0], { portfolio: ['a', 'b'] });
assert.deepEqual(second()[0], first()[0]);
const external = new Event('storage');
Object.defineProperty(external, 'key', { value: 'checks' });
records.set('checks', JSON.stringify({ portfolio: ['a', 'b', 'c'] }));
window.dispatchEvent(external);
assert.deepEqual(readOnly()[0], { portfolio: ['a', 'b', 'c'] });
assert.equal(writes, 2);
""")

    def test_p1_5_debate_rounds_and_weights_required_for_same_debate(self):
        self.run_frontend(HOOKS + """
const { CrossroadsDebateView } = require('./src/components/CrossroadsDebateView');
const workspace = require('./src/lib/workspace');
const { AchievementContext } = require('./src/components/WorkspaceUI');
workspace.useRemote = () => ({});
workspace.useDebateExperiments = () => [{}, () => {}];
react.useContext = context => context === AchievementContext
  ? { unlockBadge: id => awards.add(id) } : context._currentValue;
const awards = new Set();
const debates = snapshot.experiences.crossroads_debates;
const outer = renderer(CrossroadsDebateView, {
  debates, profile: { grade: 1, major: 'cs_2025' }, active: true, onOpen() {}, onAsk() {}, navigationVersion: 0,
});
const theater = () => find(outer(), node => Boolean(node.props.debate));
const first = theater();
const debate = renderer(first.type, first.props);
assert.match(JSON.stringify(debate()), /倾向 A .*50/);
find(debate(), node => node.type === 'input' && node.props.type === 'range').props.onChange({ target: { value: '5' } });
debate();
assert.equal(awards.has('debate_master'), false);
find(outer(), node => node.type === 'button' && node.props.children === debates[1].title).props.onClick();
const second = theater();
assert.notEqual(second.key, first.key);
const other = renderer(second.type, second.props);
find(other(), node => node.type === 'button' && node.props.children === '一键看完全部 3 回合').props.onClick();
other();
assert.equal(awards.has('debate_master'), false);
find(other(), node => node.type === 'input' && node.props.type === 'range').props.onChange({ target: { value: '4' } });
other();
assert.equal(awards.has('debate_master'), true);
""")

    def test_p1_6_career_and_t0_badges_follow_published_milestones(self):
        self.run_frontend(HOOKS + """
const workspace = require('./src/lib/workspace');
const { WorkspaceShell } = require('./src/components/WorkspaceShell');
const { CareerRoadmapsView } = require('./src/components/CareerRoadmapsView');
const { BookmarkContext, AchievementContext } = require('./src/components/WorkspaceUI');
const awards = new Set();
const unlockBadge = id => awards.add(id);
workspace.useAchievements = () => ({ unlockBadge, visitPolicy() {}, unlocked: [] });
workspace.useDebounced = value => value;
workspace.useRemote = (key) => ({
  data: key === 'majors-catalog' ? snapshot.majors_catalog :
    key.startsWith('career-major:') || key === 'outlet-sectors' || key.startsWith('{') ? [snapshot.outlets[0]] : undefined,
});
react.useContext = context => context === AchievementContext ? { unlockBadge } : context._currentValue;
const shell = renderer(WorkspaceShell);
shell();
let bookmark = find(shell(), node => node.type === BookmarkContext.Provider);
bookmark.props.value.onToggleBookmark({ type: 'competition', id: 'regular', title: '示例赛事', tier: 'T1' });
shell();
assert.equal(awards.has('t0_hunter'), false);
bookmark = find(shell(), node => node.type === BookmarkContext.Provider);
bookmark.props.value.onToggleBookmark({ type: 'competition', id: 'top', title: '西门子杯', tier: 'T0', subtitle: 'T0' });
shell();
assert.equal(awards.has('t0_hunter'), true);
assert.equal(awards.has('contest_scout'), true);
for (const name of ['CompetitionsView', 'ConversationalHubView']) {
  assert.match(fs.readFileSync('src/components/' + name + '.tsx', 'utf8'),
    /type: "competition", id: (?:item|row).comp_id, title: (?:item|row).name, tier: (?:item|row).tier, subtitle:/);
}

const career = renderer(CareerRoadmapsView, {
  profile: { major: 'cs_2025' }, skills: [], onAsk() {}, onOpen() {}, onContext() {},
  compare: { items: [], toggle() {}, clear() {} },
});
career();
const initial = career();
const cockpit = find(initial, node => typeof node.props.onInterview === 'function');
const job = renderer(cockpit.type, cockpit.props);
find(job(), node => node.type === 'button' && node.props.children === '校招笔面试实战').props.onClick();
career();
assert.equal(awards.has('career_ready'), false);
const filter = find(career(), node => node.type === 'input' && /技能/.test(node.props.placeholder ?? ''));
assert.ok(filter);
filter.props.onChange({ target: { value: 'Java' } });
career();
career();
assert.equal(awards.has('career_ready'), true);
const badge = snapshot.experiences.achievement_badges.find(row => row.badge_id === 'career_ready');
assert.match(badge.subtitle, /匹配筛选.*模拟题/);
""")

    def test_p1_7_required_skills_and_aliases_across_surfaces(self):
        self.run_frontend("""
const { outletRequiredSkills, skillTokens } = require('./src/lib/matching');
const { outletCompare } = require('./src/components/CompareTray');
const outlet = snapshot.outlets.find(row => row.outlet_id === 'stem_frontend_eng');
const required = outletRequiredSkills(outlet);
assert.ok(outlet.must_have_skills.includes('TypeScript类型系统'));
assert.ok(outlet.must_have_skills.includes('JavaScript/ES6+'));
assert.deepEqual(required, outlet.must_have_skills);
assert.deepEqual(outletCompare(outlet).skills, required);
for (const [a, b] of [
  ['TS', 'TypeScript'], ['JS', 'JavaScript'], ['cpp', 'C/C++'], ['py', 'Python'],
  ['ML', '机器学习'], ['DL', '深度学习'], ['React.js', 'React'], ['Vue3', 'Vue'],
]) assert.ok(skillTokens(a).some(token => skillTokens(b).includes(token)), a);
for (const name of ['CareerRoadmapsView', 'CourseDagView']) {
  assert.ok(fs.readFileSync('src/components/' + name + '.tsx', 'utf8').includes('explainOutletSkillMatches(row,'), name);
}
""")

    def test_p1_8_competition_families_and_strict_tracks_match_in_live_and_static(self):
        prompts = [
            "T0 硬核竞赛怎么选？想对比西门子杯、电赛、智能车、中国机器人大赛、码蹄杯和百度之星。",
            "推荐T0芯片与网络安全竞赛", "有哪些 T0 硬核竞赛？",
        ]
        live = [self.chat(prompt) for prompt in prompts]
        expected = {"comp_siemens", "comp_nuedc", "comp_nuedc_even_ti", "comp_smartcar",
                    "comp_smartcar_outdoor", "comp_robocup", "comp_matibei", "comp_baidu_star"}
        self.assertLessEqual(expected, {row["comp_id"] for row in live[0]["recommended_competitions"]})
        self.assertEqual(len(live[1]["recommended_competitions"]), 4)
        self.assertEqual({row["hard_tech_track"] for row in live[1]["recommended_competitions"]}, {"芯片与网络安全"})
        intake = {"step": 6, "grade": 2, "major_id": "cs_2025"}
        request = {"intake": intake, "user_input": prompts[1]}
        live_interview = self.client.post("/api/v1/advisor/interview", json=request).json()
        self.assertTrue(live_interview["completed"])
        self.assertEqual([row["comp_id"] for row in live_interview["recommended_competitions"]],
                         [row["comp_id"] for row in live[1]["recommended_competitions"]])
        self.assertEqual(len(live_interview["cited_sources"]), 4)
        self.run_frontend("""
const { chatFromSnapshot, interviewFromSnapshot } = require('./src/lib/staticAdvisor');
for (const [query, ids] of fixture.cases) {
  const response = chatFromSnapshot(snapshot, { major_id: 'cs_2025', message: query, history: [] });
  assert.deepEqual(response.recommended_competitions.map(row => row.comp_id), ids, query);
  for (const row of response.recommended_competitions) {
    assert.ok(response.reply.includes('「' + row.name + '」'));
    assert.ok(response.cited_sources.some(source => source.title === row.name && source.url === (row.official_url || row.source_url)));
  }
}
const interview = interviewFromSnapshot(snapshot, fixture.request);
assert.equal(interview.completed, true);
assert.deepEqual(interview.recommended_competitions.map(row => row.comp_id), fixture.cases[1][1]);
for (const row of interview.recommended_competitions) {
  assert.ok(interview.reply.includes('「' + row.name + '」'));
  assert.ok(interview.cited_sources.some(source => source.title === row.name));
}
""", {"request": request, "cases": [(prompt, [row["comp_id"] for row in answer["recommended_competitions"]])
                                   for prompt, answer in zip(prompts, live)]})
        for answer in live:
            cited = {(source["title"], source["url"]) for source in answer["cited_sources"]}
            for row in answer["recommended_competitions"]:
                self.assertIn(f"「{row['name']}」", answer["reply"])
                self.assertIn((row["name"], row["official_url"] or row["source_url"]), cited)

    def test_p1_9_career_negation_and_conflicts_match_in_both_engines(self):
        cases = [
            ("不考虑跨专业友好岗位", {"cross_major_difficulty": ["跨专业友好"]}, {}),
            ("推荐本科直通岗位，但不要本科直通", {"degree_preference": ["本科直通"]}, {}),
            ("避开建议读研、苏州优势集群，推荐本科直通岗位",
             {"degree_preference": ["建议读研深造"], "suzhou_ecosystem_fit": ["苏州优势集群"]}, {"degree_preference": "本科直通"}),
            ("不想要本科直通，想看本硕兼收岗位",
             {"degree_preference": ["本科直通"]}, {"degree_preference": "本硕兼收（本科可冲）"}),
            ("排除跨专业友好和本科直通",
             {"cross_major_difficulty": ["跨专业友好"], "degree_preference": ["本科直通"]}, {}),
        ]
        fixtures = []
        for prompt, denied, allowed in cases:
            signals = understand_query(prompt, self.data)
            self.assertEqual(signals["excluded_career_filters"], denied)
            self.assertEqual(signals["career_filters"], allowed)
            rows = self.chat(prompt)["recommended_outlets"]
            self.assertTrue(rows)
            self.assertTrue(all(row[field] not in values for row in rows for field, values in denied.items()))
            self.assertTrue(all(row[field] == value for row in rows for field, value in allowed.items()))
            fixtures.append([prompt, denied, allowed, [row["outlet_id"] for row in rows]])
        self.run_frontend("""
const { chatFromSnapshot } = require('./src/lib/staticAdvisor');
const { understandQuery } = require('./src/lib/staticIntent');
for (const [message, denied, allowed, ids] of fixture) {
  const signals = understandQuery(message, snapshot);
  assert.deepEqual(signals.excludedCareerFilters, denied);
  assert.deepEqual(signals.careerFilters, allowed);
  const answer = chatFromSnapshot(snapshot, { major_id: 'cs_2025', message, history: [] });
  assert.deepEqual(answer.recommended_outlets.map(row => row.outlet_id), ids);
}
""", fixtures)

    def test_p1_10_mixed_policy_and_career_sections_have_exact_reply_parity(self):
        prompts = ["征兵报名需要什么材料？再说说本科直通岗位。", "国家助学金怎么申请？再说说本科直通岗位。"]
        fixtures = []
        for query in prompts:
            answer = self.chat(query)
            policy = answer["policy_cards"][0]["summary"]
            career = answer["recommended_outlets"][0]
            self.assertIn(policy, answer["reply"])
            self.assertIn(career["degree_note"], answer["reply"])
            self.assertLess(answer["reply"].index(policy), answer["reply"].index(career["degree_note"]))
            fixtures.append([query, answer["reply"]])
        self.run_frontend("""
const { chatFromSnapshot } = require('./src/lib/staticAdvisor');
for (const [message, expected] of fixture) {
  assert.equal(chatFromSnapshot(snapshot, { major_id: 'cs_2025', message, history: [] }).reply, expected);
}
""", fixtures)

    def test_p1_11_nested_experience_gate_and_reload_recovery(self):
        path = ROOT / "data/interactive/v6_experiences.json"
        invalid_paths = [
            ["version"], ["life_simulator", "origins", 0, "stat_bonus"],
            ["life_simulator", "talents", 0, "effect_payload"], ["life_simulator", "semester_actions", 0, "deltas"],
            ["life_simulator", "semester_decks", 0, "choices", 0, "deltas"],
            ["life_simulator", "semester_decks", 16, "choices", 0, "skill_check", "fail_text"],
            ["life_simulator", "endings", 0, "conditions"], ["persona_quiz", "questions", 0, "options"],
            ["persona_quiz", "archetypes", 0, "best_partner_ids"],
            ["crossroads_debates", 0, "rounds", 0, "point_a"],
            ["crossroads_debates", 0, "senior_stories"], ["crossroads_debates", 0, "weight_axes", 0, "favors_when_high"],
            ["crossroads_debates", 0, "experiment_checklist", 0, "criterion"], ["achievement_badges", 0, "subtitle"],
        ]
        skill_event = next((event_index, choice_index)
                           for event_index, event in enumerate(self.data.experiences["life_simulator"]["semester_decks"])
                           for choice_index, choice in enumerate(event["choices"]) if "skill_check" in choice)
        invalid_paths[5][2], invalid_paths[5][4] = skill_event
        for keys in invalid_paths:
            with self.subTest(keys=keys):
                broken = deepcopy(self.data.experiences)
                parent = broken
                for key in keys[:-1]:
                    parent = parent[key]
                del parent[keys[-1]]
                self.assertFalse(complete_experiences(broken))
                with self.assertRaisesRegex(ValueError, "experiences"):
                    validate_release(replace(self.data, experiences=broken))
        broken = deepcopy(self.data.experiences)
        del broken["life_simulator"]["origins"][0]["stat_bonus"]
        with self.source_override(path, broken):
            self.assertIs(self.loader.reload(), self.data)
            with self.assertRaises(ValueError):
                self.loader.reload(strict=True)
        self.assertEqual(self.loader.reload(strict=True).experiences, self.data.experiences)
        self.run_frontend(HOOKS + """
const { completeExperiences } = require('./src/lib/experienceValidation');
const { staticDemoApi } = require('./src/lib/staticDemo');
const { LifeSimulator } = require('./src/components/LifeSimulatorView');
const workspace = require('./src/lib/workspace');
workspace.useRemote = () => ({});
workspace.useUnlockedEndings = () => [[], () => {}, true];
assert.ok(completeExperiences(snapshot.experiences));
for (const keys of fixture) {
  const value = structuredClone(snapshot.experiences);
  const parent = keys.slice(0, -1).reduce((record, key) => record[key], value);
  delete parent[keys.at(-1)];
  assert.equal(completeExperiences(value), false, keys.join('.'));
}
const malformed = structuredClone(snapshot.experiences);
delete malformed.life_simulator.origins[0].stat_bonus;
const retry = () => {};
const life = renderer(LifeSimulator, { data: malformed.life_simulator, profile: { major: 'law_2025' }, retry });
assert.match(find(life(), node => node.props.retry === retry).props.message, /数据不完整/);
(async () => {
  global.fetch = async () => ({ ok: true, json: async () => ({ ...snapshot, experiences: malformed }) });
  await assert.rejects(staticDemoApi.getExperiences(), /快照版本不完整/);
  global.fetch = async () => ({ ok: true, json: async () => snapshot });
  assert.equal((await staticDemoApi.getExperiences()).version, '7.0');
})().catch(err => { console.error(err); process.exitCode = 1; });
""", invalid_paths)


if __name__ == "__main__":
    unittest.main()
