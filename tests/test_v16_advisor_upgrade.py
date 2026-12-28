"""End-to-end advisor contracts. Compare JSON as received by the two clients."""
import json
from pathlib import Path
import subprocess
import unittest
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.engines.intent_nlu import stated_major, weekly_budget
from backend.app.main import create_app
if __package__:
    from .test_v4_full_platform import NODE_SETUP
else:
    from test_v4_full_platform import NODE_SETUP

ROOT = Path(__file__).resolve().parents[1]
PROFILE = {"grade": 2, "major_id": "cs_2025"}
ANSWERS = [
    "大二计科，想保研或者进组，会 Python，不想卷纯硬件",
    "我想做产品经理，不想写代码，家里预算有限，怕做湿实验",
    "懂点 SQL 和 Excel + PowerPoint，平面排版、Python爬虫、已过英语四级，想学大模型",
    "想做独立游戏剧情策划，喜欢做数据分析看财报，喜欢拍剪视频做视觉排版，有一些基础",
    "先稳住绩点，每天1小时，想了解贫困助学金、当兵、入党",
    "挂科了，预算有限，想去苏州工业园区实习，纠结考研还是找工作",
]
MIXED = "我是大二计科，想看苏大考408的研究生专业目录，顺便推荐苏州工业园区实习公司和T0硬核竞赛"
PRIVATE = "我叫张小明，手机号13800138000，学号2025123456，想了解年薪30万和月薪20k。"
HOURS = {"每周2小时": "3 小时以内", "每周只有5小时": "3–6 小时", "每天1小时": "7–12 小时",
         "一周 8 h": "7–12 小时", "7–12 小时": "7–12 小时", "周末抽一天": "7–12 小时",
         "每天2小时": "12 小时以上", "每周十五小时": "12 小时以上"}


def frontend(script, fixture):
    run = subprocess.run(["node", "-"], cwd=ROOT / "frontend", capture_output=True, encoding="utf-8",
                         input=f"const fixture = {json.dumps(fixture)};\n" + NODE_SETUP + script, timeout=100)
    if run.returncode:
        raise AssertionError(run.stderr[:2000])
    return json.loads(run.stdout)


def difference(left, right, path=""):
    """Report the first differing leaf, even for a multi-megabyte catalog."""
    if left == right:
        return ""
    if isinstance(left, dict) and isinstance(right, dict):
        if left.keys() != right.keys():
            return f"{path} keys: {left.keys() ^ right.keys()}"
        return next(difference(value, right[k], f"{path}.{k}") for k, value in left.items() if value != right[k])
    if isinstance(left, list) and isinstance(right, list):
        if len(left) != len(right):
            return f"{path} length: {len(left)} vs {len(right)}"
        return next(difference(a, b, f"{path}[{i}]") for i, (a, b) in enumerate(zip(left, right)) if a != b)
    return f"{path}: {str(left)[:160]!r} vs {str(right)[:160]!r}"


class AdvisorUpgradeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        settings = Settings(_env_file=None, data_dir=ROOT / "data", app_llm_mode="offline", openai_api_key="")
        app = create_app(settings)
        cls.client = cls.enterClassContext(TestClient(app))
        cls.runtime = app.state.agent_runtime
        cls.data = app.state.loader.reload(force=False)
        cls.plays = cls.data.intent_taxonomy["supplement_situation_playbooks"]

    def ask(self, endpoint, payload):
        res = self.client.post("/api/v1/advisor/" + endpoint, json=payload)
        self.assertEqual(res.status_code, 200, res.text[:500])
        return res.json()

    def interview(self, intake, text, **options):
        return self.ask("interview", dict(intake=intake, user_input=text, protocol_version=5, **options))

    def chat(self, message, **fields):
        return self.ask("chat", {"major_id": "cs_2025", "message": message, **fields})

    def test_aliases_budget_and_numeric_grades(self):
        aliases = self.data.intent_taxonomy["major_aliases"]
        self.assertEqual(len(aliases), 143)
        self.assertGreaterEqual(sum(map(len, aliases.values())), 506)
        for major_id, words in aliases.items():
            for alias in words:
                self.assertEqual(stated_major("大二" + alias, self.data, enrollment=True).major_id, major_id, alias)
        for text, expected in HOURS.items():
            self.assertEqual(weekly_budget(text, self.data.intent_taxonomy), expected, text)
        self.assertTrue(frontend(r"""
const { statedMajor, weeklyBudget } = require('./src/lib/staticIntent.ts');
for (const [id, words] of Object.entries(snapshot.intent_taxonomy.major_aliases)) {
  for (const alias of words) assert.equal(statedMajor("大二" + alias, snapshot, true).major_id, id, alias);
}
for (const [text, expected] of Object.entries(fixture)) assert.equal(weeklyBudget(text, snapshot), expected, text);
process.stdout.write("true");
""", HOURS))
        for text, grade in [("刚入学软工", 1), ("3年级新传", 3), ("毕业班视传", 4), ("大五临医", 5)]:
            profile = self.interview({"step": 1}, text)["intake"]
            self.assertEqual((profile["step"], profile["grade"]), (2, grade), text)

    def test_interview_final_synthesis_and_unchanged_fallback(self):
        intake = {"step": 1}
        with patch.object(self.runtime.client, "mode", "local_gguf"), patch.object(
                self.runtime.client, "complete", new=AsyncMock(return_value={"reply": "先试这个方向 [E1]。"})) as complete:
            for message in ANSWERS[:5]:
                step = self.interview(intake, message)
                self.assertTrue(any(message[:64] in item for item in step["extracted_updates"]))
                intake = step["intake"]
                complete.assert_not_awaited()
            text = "每周12小时，想了解推免和国家奖学金条件"
            enhanced = self.interview(intake, text)
            self.assertEqual(enhanced["model_used"], self.runtime.client.synth_model)
            self.assertEqual(enhanced["reply"], enhanced["diagnosis_summary"])
            self.assertIn("先试这个方向", enhanced["reply"])
            stage, payload = complete.await_args.args
            self.assertEqual(stage, "interview_synthesize")
            self.assertEqual(payload["profile"]["weekly_hours_num"], 12)
            self.assertIn("no_hardware", payload["profile"]["excluded_preferences"])
            self.assertEqual([e["eid"] for e in payload["evidence"]], [f"E{i}" for i in range(1,9)])
            self.assertIn("policy", {e["entity_type"] for e in payload["evidence"]})
            complete.side_effect = TimeoutError()
            timeout = self.interview(intake, text)
            complete.side_effect = None
            complete.return_value = {"reply": "请联系齐虚构教授 [E99]"}
            fallback = self.interview(intake, text)
        original = self.interview(intake, text)
        self.assertEqual(timeout, original)
        self.assertEqual(fallback, original)
        self.assertTrue(any(c.get("official_policy_text") for c in original["policy_cards"]))
        for k in ("policy_cards","recommended_labs","recommended_directions","action_roadmap"):
            self.assertEqual(enhanced[k], original[k])

    def test_interview_keeps_locally_patched_citations_only(self):
        intake = {"step": 1}
        for message in ANSWERS[:5]:
            intake = self.interview(intake, message)["intake"]
        original = self.interview(intake, ANSWERS[5])
        with patch.object(self.runtime.client, "mode", "cloud_api"), patch.object(
                self.runtime.client, "complete", new=AsyncMock()) as complete:
            # One extra citation is a minor repair. Only the cleaned prose may survive.
            complete.return_value = {"reply": "先试这个方向 [E1][E99]。"}
            patched = self.interview(intake, ANSWERS[5])
            self.assertEqual(patched["reply"].splitlines()[0], "先试这个方向 [E1]。")
            self.assertNotIn("[E99]", patched["reply"])
            for card in original["policy_cards"]:
                self.assertIn(card["title"] + "：" + card["summary"], patched["reply"])
            self.assertEqual(patched["diagnosis_summary"], patched["reply"])
            self.assertEqual(patched["model_used"], self.runtime.client.synth_model)
            for reply in ("请联系齐虚构教授 [E1]。", "先试这个方向 [E99]。", "校赛获奖就能自动保研 [E1]。"):
                complete.return_value = {"reply": reply}
                self.assertEqual(self.interview(intake, ANSWERS[5]), original)

    def test_six_steps_and_replacement(self):
        intake = {"step": 1}
        for i, text in enumerate(ANSWERS, 1):
            answer = self.interview(intake, text)
            intake = answer["intake"]
            self.assertEqual(intake["step_notes"][str(i)], text)
            self.assertEqual(intake["extra_notes"], "。".join(ANSWERS[:i]))
            self.assertTrue(answer["extracted_updates"])
            if i < 6:
                self.assertEqual(intake["step"], i + 1)
                self.assertIn("已记下", answer["question"])
            if i == 1:
                self.assertEqual(intake["major_id"], "cs_2025")
                self.assertIn("postgrad_recommend", intake["primary_goals"])
                self.assertIn("research_lab", intake["primary_goals"])
                self.assertIn("Python", intake["known_skills"])
                self.assertIn("no_hardware", intake["excluded_preferences"])
            if i == 2:
                self.assertIn("direct_employment", intake["primary_goals"])
                self.assertTrue({"low_budget", "no_heavy_coding", "no_wet_lab_or_nightshift"} <= set(intake["excluded_preferences"]))
            if i == 3:
                self.assertEqual(intake["known_skills"], ["Python", "SQL", "Excel", "PowerPoint", "平面排版", "Python爬虫"])
                self.assertEqual(intake["prior_achievements"], ["已过英语四级"])
                self.assertIn("大模型", str(intake["interest_areas"]))
            if i == 4:
                self.assertIn("独立游戏剧情策划", intake["interest_areas"])
                self.assertIn("analyze_data_biz", intake["work_styles"])
                self.assertIn("create_content_visual", intake["work_styles"])
                self.assertEqual(intake["skill_level"], "有一些基础")
            if i == 5:
                self.assertEqual(intake["weekly_hours"], "7–12 小时")
                self.assertEqual(intake["academic_pace"], "先稳住课程与绩点")
                self.assertTrue({"贫困助学金与资助", "大学生征兵入伍与退役优待", "入团入党"} <= set(intake["special_concerns"]))
        self.assertTrue(answer["completed"])
        self.assertEqual(len(answer["action_roadmap"]), 4)
        self.assertEqual(len(answer["supplement_responses"]), 3)
        self.assertIn("7–12 小时", answer["diagnosis_summary"])
        self.assertTrue(answer["matched_playbook"] and answer["reasoning_trace"])
        self.assertEqual({row["city"] for row in answer["matched_companies"]}, {"苏州"})
        self.assertEqual(len(answer["matched_graduate_programs"]), 3)
        self.assertIn("play_debates", {link["module"] for link in answer["module_links"]})
        for _ in range(2):
            intake = self.interview({**intake, "step": 5}, "每周5小时")["intake"]
            self.assertEqual(intake["weekly_hours"], "3–6 小时")
            self.assertEqual(intake["extra_notes"].count("每周5小时"), 1)
            self.assertNotIn("每天1小时", intake["extra_notes"])
            self.assertEqual(intake["step_notes"]["6"], ANSWERS[5])

    def test_goals_and_skill_boundaries(self):
        for text, goal in [("我想做算法工程师", "direct_employment"), ("上海实习", "direct_employment"),
                           ("想参加挑战杯", "research_lab"), ("还没想好", "undecided")]:
            answer = self.interview({**PROFILE, "step": 2}, text)
            self.assertEqual(answer["intake"]["step"], 3)
            self.assertIn(goal, answer["intake"]["primary_goals"])
        for phrase in ["想学", "准备学", "打算学", "想做", "希望往"]:
            intake = self.interview({**PROFILE, "step": 3}, f"我会一点 C++ 以及 Java，还有一项专利，{phrase}大模型")["intake"]
            self.assertEqual(intake["known_skills"], ["C++", "Java"])
            self.assertIn("大模型", str(intake["interest_areas"]))
        result = self.interview({**PROFILE, "step": 4}, "零基础，喜欢动手焊板子调电路")
        self.assertIn("build_hardware_lab", result["intake"]["work_styles"])
        self.assertEqual(result["intake"]["skill_level"], "零基础")

    def test_chunk_route_and_exports(self):
        result = frontend(r"""
const { staticDemoApi } = require('./src/lib/staticDemo');
const { reportMarkdown } = require('./src/lib/advisorPresentation');
const calls = [];
global.fetch = async (url) => {
  const file = 'public' + url.split('?')[0];
  calls.push(file);
  return { ok: true, json: async () => JSON.parse(fs.readFileSync(file, 'utf8')) };
};
(async () => {
  const intro = await staticDemoApi.advisorInterview({ protocol_version: 5 });
  assert.deepEqual(calls, []);
  const one = await staticDemoApi.advisorInterview({ protocol_version: 5, intake: intro.intake, user_input: '我是软工，大二，想考408' });
  assert.equal(one.intake.major_name, '软件工程');
  assert.ok(calls.some((path) => path.endsWith('/advisor.json')));
  const report = await staticDemoApi.advisorInterview({ protocol_version: 5, intake: one.intake,
    generate_now: true, user_input: '想去南京实习。' + fixture });
  assert.ok(report.matched_companies.every((row) => row.city === '南京'));
  assert.ok(report.matched_companies.length && report.matched_graduate_programs.length && report.matched_playbook);
  const markdown = reportMarkdown(report);
  for (const phrase of ['本周起步', '关键红线盯防', '南京', '408', '软件工程', '针对你的自由补充', '参考来源']) assert.ok(markdown.includes(phrase));
  assert.doesNotMatch(markdown, /年薪|月薪|张小明|13800138000|2025123456|30万|20k/);
  const mixed = await staticDemoApi.advisorChat({ major_id: '', message: '大二计科，推荐上海实习企业和考408的硕士专业以及T0竞赛', history: [] });
  assert.ok(mixed.recommended_competitions.length && mixed.matched_graduate_programs.length && mixed.matched_companies.length);
  assert.ok(!calls.some((path) => path.endsWith('demo-snapshot.json')));
  process.stdout.write("true");
})().catch((error) => { console.error(error); process.exitCode = 1; });
""", PRIVATE)
        self.assertTrue(result)

    def test_situations_custom_and_guardrail(self):
        self.assertEqual(len(self.plays), 14)
        for play in self.plays:
            with self.subTest(play=play["playbook_id"]):
                answer = self.interview({**PROFILE, "step": 6}, play["trigger_phrases"][0])
                self.assertIn(play["playbook_id"], [item["playbook_id"] for item in answer["supplement_responses"]])
        private = self.interview({**PROFILE, "step": 6}, "张小明，学号2025123456，想每周5小时练习")
        self.assertNotRegex(json.dumps(private, ensure_ascii=False), "张小明|2025123456")
        for answer in (self.interview({**PROFILE, "step": 6}, PRIVATE + "想修复古籍"),
                       self.chat(PRIVATE + "想修复古籍")):
            self.assertFalse(answer["guardrail_passed"])
            self.assertEqual(answer["supplement_responses"][0]["playbook_id"], "custom_note_synthesis")
            self.assertIn("古籍", answer["supplement_responses"][0]["user_cue"])
            self.assertNotRegex(json.dumps(answer, ensure_ascii=False), "张小明|13800138000|2025123456|年薪|月薪|20k|30万")

    def test_composite_and_follow_ups(self):
        answer = self.chat(MIXED, major_id="")
        self.assertTrue(answer["recommended_competitions"])
        self.assertEqual({c["tier"] for c in answer["recommended_competitions"]}, {"T0"})
        self.assertEqual({c["city"] for c in answer["matched_companies"]}, {"苏州"})
        self.assertEqual([p["uses_national_408"] for p in answer["matched_graduate_programs"]], [True] * 3)
        self.assertTrue(answer["follow_up_questions"] and answer["reasoning_trace"])
        self.assertEqual(len(answer["top_three_actions"]), 3)
        directions = self.data.directions.directions[:2]
        history = [{"role": "user", "content": "我是大二计科，想了解学习方向"},
                   {"role": "assistant", "content": "、".join(f"「{d.name}」" for d in directions)}]
        for i, ordinal in enumerate(("第一", "第二")):
            follow = self.chat(ordinal + "个方向怎么零基础起步", history=history)
            self.assertEqual(follow["recommended_directions"][0]["name"], directions[i].name)
            self.assertIn(directions[i].name, follow["reply"])
        plan = self.chat("每周只有 5 小时怎么排", history=history)
        self.assertEqual(len(plan["action_roadmap"]), 4)
        self.assertIn("3–6 小时", plan["action_roadmap"][0]["time_budget"])
        history = [{"role": "user", "content": "推荐适合我的开发岗位"}]
        changed = self.chat("换成不写代码的", history=history)
        self.assertTrue(changed["excluded_notes"] and changed["recommended_outlets"])
        for job in changed["recommended_outlets"]:
            self.assertNotRegex(job["title"], "开发|程序员|前端|后端")

    def test_static_api_parity(self):
        payloads, expected = [], []

        def record(endpoint, payload):
            payloads.append([endpoint, payload])
            result = self.ask(endpoint, payload)
            expected.append(result)
            return result

        intake = {"step": 1}
        for text in ANSWERS:
            intake = record("interview", {"protocol_version": 5, "intake": intake, "user_input": text})["intake"]
        record("interview", {"protocol_version": 5, "intake": {**intake, "step": 5}, "user_input": "每周5小时"})
        for text in ["推荐T0芯片与网络安全竞赛", PRIVATE + "想修复古籍", "当兵学费补偿", "AI冲击和杭州实习", "考研408"]:
            record("interview", {"protocol_version": 5, "intake": {**PROFILE, "step": 6}, "user_input": text})
        messages = [MIXED, "我还没想好，帮我看看所有方向", "上海有哪些实习公司", "看看我的求职攻略",
                    "我会Python，想进组", "每周只有 5 小时怎么排", "国家奖学金和本科直通岗位", PRIVATE + "想修复古籍",
                    "低冲击高壁垒岗位", "我想休学创业", "如何安排课程", "张小明，学号2025123456，想每周5小时练习",
                    "想了解苏州实习和学习方向与课题组", "大一软工，想做产品经理，不喜欢硬件"] + [play["trigger_phrases"][0] for play in self.plays]
        for text in messages:
            record("chat", {**PROFILE, "message": text})
        for group, name, rows, attr in [("方向", "学习方向", self.data.directions.directions, "name"),
                                        ("岗位", "工作岗位", self.data.outlets, "title"),
                                        ("课题组", "进组", self.data.labs, "lab_name"),
                                        ("比赛", "竞赛", self.data.competitions, "name")]:
            history = [{"role": "user", "content": "我想了解" + name},
                       {"role": "assistant", "content": "".join(f"「{getattr(row, attr)}」" for row in rows[:2])}]
            follow = record("chat", {**PROFILE, "message": "第二个" + group + "怎么准备", "history": history})
            self.assertIn("承接上轮：" + getattr(rows[1], attr), follow["understood_signals"])
        history = [{"role": "user", "content": "推荐我的嵌入式硬件开发岗位"}]
        for follow in ["避开硬件", "换成不写代码的", "不考虑高冲击岗位", "给我排个本周计划"]:
            answer = record("chat", {**PROFILE, "message": follow, "history": history})
            if follow == "避开硬件":
                self.assertNotIn("嵌入式", answer["reply"])
            if follow == "不考虑高冲击岗位":
                self.assertTrue(answer["recommended_outlets"])
                self.assertNotIn("高冲击预警", [row["ai_impact_warning"]["risk_level"] for row in answer["recommended_outlets"]])
            history = [*history, {"role": "user", "content": follow}, {"role": "assistant", "content": answer["reply"]}]
        actual = frontend(r"""
const { interviewFromSnapshot, chatFromSnapshot } = require('./src/lib/staticAdvisor.ts');
const { yrd_companies, graduate_programs, career_playbooks, ...basic } = snapshot;
assert.ok(chatFromSnapshot(basic, { major_id: "cs_2025", message: "推荐实验室" }).reply);
assert.ok(interviewFromSnapshot(basic, { intake: { ...fixture[5][1].intake, step: 6 } }).completed);
process.stdout.write(JSON.stringify(fixture.map(([endpoint, payload]) =>
  (endpoint === 'chat' ? chatFromSnapshot : interviewFromSnapshot)(snapshot, payload))));
""", payloads)
        self.assertEqual(len(expected), len(actual))
        for (_, payload), online, offline in zip(payloads, expected, actual):
            with self.subTest(text=payload.get("message", payload.get("user_input"))):
                error = difference(online, offline)
                self.assertFalse(error, error)

    def test_stale_advisor_chunk_cache_self_heal(self):
        result = frontend(r"""
const src = fs.readFileSync('./src/lib/staticDemo.ts', 'utf8');
assert.doesNotMatch(src, /cache:\s*["']force-cache["']/);
const { staticDemoApi, CHUNK_VERSION } = require('./src/lib/staticDemo');
const { requestError } = require('./src/lib/workspace');
assert.ok(typeof CHUNK_VERSION === 'string' && CHUNK_VERSION !== '11.0', 'CHUNK_VERSION must bust v11.0 cache');

const freshAdvisor = JSON.parse(fs.readFileSync('public/data-chunks/advisor.json', 'utf8'));
const staleAdvisor = {
  advisor: { ...freshAdvisor.advisor },
  intent_taxonomy: { ...freshAdvisor.intent_taxonomy },
};
delete staleAdvisor.advisor.supplement_rules;
delete staleAdvisor.advisor.module_patterns;
delete staleAdvisor.advisor.startup_cards;
delete staleAdvisor.intent_taxonomy.major_aliases;
delete staleAdvisor.intent_taxonomy.supplement_situation_playbooks;

const advisorCalls = [];
global.fetch = async (url, init) => {
  const clean = url.split('?')[0];
  if (clean.endsWith('/advisor.json')) {
    advisorCalls.push({ url, cache: init?.cache });
    if (advisorCalls.length === 1) {
      return { ok: true, json: async () => staleAdvisor };
    }
    return { ok: true, json: async () => freshAdvisor };
  }
  const chunk = JSON.parse(fs.readFileSync('public' + clean, 'utf8'));
  return { ok: true, json: async () => chunk };
};

(async () => {
  const step1 = await staticDemoApi.advisorInterview({
    protocol_version: 5,
    intake: { step: 1, primary_goals: [], interest_areas: [], skill_level: '', extra_notes: '' },
    user_input: '大二计科，想保研',
  });
  assert.equal(step1.intake.major_id, 'cs_2025');
  assert.equal(step1.intake.step, 2);
  assert.equal(advisorCalls.length, 2);
  assert.equal(advisorCalls[1].cache, 'reload');

  const chat = await staticDemoApi.advisorChat({
    major_id: 'cs_2025', grade: 2, goals: [], message: '大二想了解当兵入伍政策', history: [],
  });
  assert.ok(chat.reply.length > 0);

  const prevMode = process.env.NEXT_PUBLIC_STATIC_DEMO;
  process.env.NEXT_PUBLIC_STATIC_DEMO = '1';
  try {
    assert.equal(requestError(new Error('静态演示快照版本不完整，请刷新重试')), '静态演示快照版本不完整，请刷新重试');
    assert.doesNotMatch(requestError(new TypeError('unexpected')), /确认后端已启动/);
  } finally {
    if (prevMode === undefined) delete process.env.NEXT_PUBLIC_STATIC_DEMO;
    else process.env.NEXT_PUBLIC_STATIC_DEMO = prevMode;
  }
  process.stdout.write("true");
})().catch((error) => { console.error(error); process.exitCode = 1; });
""", None)
        self.assertTrue(result)

    def test_v17_dynamic_major_options_dl_agent_precision_and_fast_steps(self):
        # 1. Knowledge base expansion verified
        self.assertGreaterEqual(len(self.data.labs), 385)
        verified_emails = sum(1 for lab in self.data.labs if "@suda.edu.cn" in lab.public_email.lower())
        self.assertGreaterEqual(verified_emails, 250)
        self.assertTrue(all(d.suitable_majors and d.suitable_disciplines for d in self.data.directions.directions))

        # 2. Dynamic per-major options differ dramatically between CS, Clinical Medicine, and Law
        cs_s3 = self.interview({"step": 2, "grade": 2, "major_id": "cs_2025", "primary_goals": ["direct_employment"]}, "")
        med_s3 = self.interview({"step": 2, "grade": 2, "major_id": "clinical_med_2025", "primary_goals": ["postgrad_recommend"]}, "")
        cs_skills = [x["label"] for x in cs_s3["quick_options"]["known_skills"]]
        med_skills = [x["label"] for x in med_s3["quick_options"]["known_skills"]]
        self.assertGreaterEqual(len(cs_skills), 28)
        self.assertGreaterEqual(len(med_skills), 28)
        self.assertNotEqual(cs_skills[:10], med_skills[:10])

        cs_s4 = self.interview({"step": 3, "grade": 2, "major_id": "cs_2025", "primary_goals": ["direct_employment"], "skill_level": "有一些基础"}, "")
        med_s4 = self.interview({"step": 3, "grade": 2, "major_id": "clinical_med_2025", "primary_goals": ["postgrad_recommend"], "skill_level": "有一些基础"}, "")
        cs_dirs = [x["label"] for x in cs_s4["quick_options"]["interest_areas"][:6]]
        med_dirs = [x["label"] for x in med_s4["quick_options"]["interest_areas"][:6]]
        self.assertFalse(any("纺织" in d or "建筑" in d or "轨道交通" in d for d in cs_dirs), cs_dirs)
        self.assertEqual(cs_s4["quick_options"]["work_styles"][0]["value"], "build_code_tools")
        self.assertEqual(med_s4["quick_options"]["work_styles"][0]["value"], "help_teach_med_law")
        self.assertTrue(any("临床" in d or "生物医药" in d for d in med_dirs), med_dirs)

        # 3. Precision matching: Deep Learning + Agent recommends genuine SUDA LLM/Agent/DL labs & outlets even cross-major
        for mid, known in [("cs_2025", ["Python", "PyTorch"]), ("textile_eng_2025", ["Python"])]:
            rep = self.interview({
                "step": 6, "grade": 2, "major_id": mid, "primary_goals": ["direct_employment", "research_lab"],
                "known_skills": known, "interest_areas": ["深度学习与多模态算法研究", "大模型应用与 AI Agent 开发"],
                "skill_level": "有一些基础", "extra_notes": "想做深度学习和大模型 Agent 开发",
            }, "想做深度学习和大模型 Agent 开发", generate_now=True)
            outlets = [o["title"] for o in rep["recommended_outlets"][:3]]
            labs = [l["lab_name"] for l in rep["recommended_labs"]]
            self.assertTrue(any("Agent" in o or "深度学习" in o or "大模型" in o for o in outlets), outlets)
            self.assertTrue(any("Agent" in l or "大模型" in l or "自然语言" in l or "多模态" in l or "智能体" in l for l in labs), labs)
            self.assertFalse(any("纺织" in l or "数字政府" in l for l in labs), labs)

        # 4. Fast Steps 1-5 static isolation: never downloads outlets.json or labs.json during steps 1-5!
        fast_ok = frontend(r"""
const { staticDemoApi } = require('./src/lib/staticDemo');
const calls = [];
global.fetch = async (url) => {
  const file = 'public' + url.split('?')[0];
  calls.push(file);
  return { ok: true, json: async () => JSON.parse(fs.readFileSync(file, 'utf8')) };
};
(async () => {
  const s1 = await staticDemoApi.advisorInterview({ protocol_version: 5 });
  assert.deepEqual(calls, []);
  const s2 = await staticDemoApi.advisorInterview({ protocol_version: 5, intake: s1.intake, user_input: '大二计科' });
  assert.equal(s2.intake.step, 2);
  const s3 = await staticDemoApi.advisorInterview({ protocol_version: 5, intake: { ...s2.intake, primary_goals: ['direct_employment'] }, user_input: '' });
  assert.equal(s3.intake.step, 3);
  assert.ok(s3.quick_options.known_skills.length >= 28);
  assert.ok(!calls.some((p) => p.endsWith('/outlets.json') || p.endsWith('/labs.json') || p.endsWith('/yrd_companies.json')),
    'Steps 1-5 must not block on heavy report chunks: ' + calls.join(', '));
  process.stdout.write("true");
})().catch((error) => { console.error(error); process.exitCode = 1; });
""", None)
        self.assertTrue(fast_ok)



