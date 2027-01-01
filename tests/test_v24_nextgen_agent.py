"""Wave 4B. Exercise both event loops, emitted Worker contracts and actual static chunks."""
import asyncio
import json
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from pydantic import ValidationError

from backend.app.config import Settings
from backend.app.core.agent_schemas import AgentStreamRequest, LocalAttachmentSummary
from backend.app.engines.agent_tools.crisis_guardrail import detect_crisis_level
from backend.app.engines.agent_tools.gpa_eligibility import evaluate_gpa_and_eligibility
from backend.app.engines.agent_tools.v22_tool_dispatcher import V22ToolDispatcher
from backend.app.engines.agent_tools.v22_tool_schemas import (
    V22_ARTIFACT_TOOLS, V22_OPENAI_TOOLS, V22_READ_TOOLS, V22_TOOL_NAMES,
)
from backend.app.llm.agent_prompts_v22 import SKILL_INSTRUCTIONS
from backend.app.llm.multi_agent_orchestrator import INCOMPLETE
from backend.app.main import create_app

if __package__:
    from .test_v22_frontend_agent import SETUP, NODE_SETUP
else:
    from test_v22_frontend_agent import SETUP, NODE_SETUP

ROOT = Path(__file__).resolve().parents[1]
ROUTE = "/api/v1/advisor/agent-stream"
CARD = {"title": "确认时间", "reason": "分配课外任务", "questions": [
    {"id": "weekly_hours", "question": "每周能投入多久？", "multi_select": False, "options": ["4 小时", "6 小时"]},
    {"id": "target_track", "question": "优先准备哪个方向？", "multi_select": True, "options": ["考研", "留学"]},
]}
MATRIX = {"title": "方向比较", "decision_question": "先准备哪一项？",
          "criteria": [{"key": "time", "label": "时间", "weight": 3}, {"key": "fit", "label": "兴趣", "weight": 1}],
          "options": [dict(name=name, tagline="备选路径", fit_for="有准备时间", scores=dict(time=t, fit=f),
                           pros=["方向明确"], cons=[], risks=[], evidence_ids=["E1", "E99", "E1", "E0"])
                      for name, t, f in (("考研", 2, 5), ("留学", 4, 2))],
          "recommendation_summary": "先核对时间成本。"}
ATTACHMENT = dict(doc_type="transcript", course_count=1, matched_course_ids=["CS101"], estimated_credits=3,
                  estimated_gpa=3.5, skills=[], project_domains=[], redacted_count=2, confirmed_by_user=True)
LINES = ["0512-" + n for n in "65880000 65880110 65880902 67165400 65880249 69395877 65886120".split()]
PRIVATE = "13800001234 2024123456 320501200101012345 月薪20k"


class ScriptedModel:
    mode = "cloud_api"

    def __init__(self, *responses):
        self.responses, self.calls = iter(responses), []

    async def stream_chat(self, messages, tools, **kwargs):
        self.calls.append({"tools": tools, **kwargs})
        value = next(self.responses)
        if value == "timeout":
            await asyncio.sleep(1)
        if isinstance(value, list):
            yield {"type": "message_done", "content": "", "tool_calls": [
                {"id": f"call_{i}", "function": {"name": name, "arguments": json.dumps(args)}}
                for i, (name, args) in enumerate(value)]}
        else:
            yield {"type": "text_delta", "delta": value}
            yield {"type": "message_done", "content": value}


class NextgenAgentTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        app = create_app(Settings(_env_file=None, agent_backend="offline_hybrid"))
        cls.http = cls.enterClassContext(TestClient(app))
        cls.data = app.state.loader.reload(force=False)
        cls.runtime = app.state.react_runtime
        cls.guard = app.state.guardrail

    def turn(self, model, **fields):
        with patch.object(self.runtime, "client", model):
            r = self.http.post(ROUTE, json={"major_id": "cs_2025", "message": "帮我安排学习", **fields})
        self.assertEqual(r.status_code, 200, r.text[:300])
        self.assertTrue(r.text.endswith("data: [DONE]\n\n"))
        result = [json.loads(line[6:]) for line in r.text.splitlines() if line.startswith("data: {")]
        self.assertEqual(result[-1]["type"], "done")
        return result

    def test_legacy_and_new_contracts(self):
        self.assertEqual(V22_TOOL_NAMES, ("search_suda_labs", "query_major_plan", "lookup_suda_policies",
            "search_competitions_and_grad", "search_career_and_companies", "upsert_weekly_plan",
            "draft_outreach_email", "build_academic_checklist", "evaluate_gpa_and_eligibility",
            "request_student_clarification", "build_decision_matrix"))
        self.assertEqual((len(V22_READ_TOOLS), len(V22_ARTIFACT_TOOLS)), (5, 5))
        self.assertNotIn("request_student_clarification", V22_ARTIFACT_TOOLS)
        req = AgentStreamRequest(message="测试")
        self.assertEqual((req.collaboration_mode, req.clarification_round, req.pinned_entities), ("fast", 0, []))
        for field in (dict(clarification_round=3), dict(resolved_clarification_fields=["x"] * 17),
                      dict(active_skill_id="other"), dict(pinned_entities=[dict(entity_type="lab", entity_id="x", title="x")] * 6)):
            with self.assertRaises(ValidationError):
                AgentStreamRequest(message="测试", **field)
        tracks = evaluate_gpa_and_eligibility({}, 2)["tracks"]
        for track in tracks[:3]:
            self.assertRegex(track["note"], "首修.*2.3")
        self.assertRegex(tracks[0]["note"], "2025.*50号.*500.*400.*80%.*100.*20%.*破格")

    def test_clarification_interrupt_and_limits(self):
        model = ScriptedModel([("request_student_clarification", CARD), ("build_decision_matrix", MATRIX)])
        events = self.turn(model, resolved_clarification_fields=["target_track"], clarification_round=1)
        self.assertEqual([e["type"] for e in events[-2:]], ["clarification_request", "done"])
        self.assertEqual(len(model.calls), 1)
        self.assertEqual(events[-2]["payload"]["round"], 2)
        self.assertTrue(events[-1]["payload"]["waiting_for_input"])
        self.assertEqual(events[-2]["payload"]["questions"], [dict(CARD["questions"][0], allow_skip=True)])
        for kwargs in (dict(clarification_round=2), dict(resolved_clarification_fields=["weekly_hours", "target_track"])):
            model = ScriptedModel([("request_student_clarification", CARD)], "按每周四小时估算。")
            events = self.turn(model, **kwargs)
            self.assertFalse(events[-1]["payload"]["waiting_for_input"])
            self.assertIn("已达到澄清上限", next(e for e in events if e["type"] == "tool_result")["payload"]["result"]["error"])
        malicious = dict(CARD, questions=[dict(CARD["questions"][0], question="请输入密码")])
        events = self.turn(ScriptedModel([("request_student_clarification", malicious)], "按常规估算。"))
        self.assertNotIn("请输入密码", str(events))
        dispatcher = V22ToolDispatcher(AgentStreamRequest(message="测试"), self.data, self.guard)
        for word in ("学号", "姓 名", "手机号", "身份证", "密码", "薪资", "student_id", "微信"):
            for args in (dict(CARD, title=word), dict(CARD, reason=word),
                         dict(CARD, questions=[dict(CARD["questions"][0], options=[word, "跳过"])])):
                self.assertIn("error", dispatcher.execute("request_student_clarification", args)[0])

    def test_matrix_and_skill(self):
        model = ScriptedModel([("query_major_plan", {}), ("build_decision_matrix", MATRIX)],
                              [("build_decision_matrix", dict(MATRIX, revision_note="再次确认"))], "请核对。")
        events = self.turn(model, active_skill_id="decision_compare")
        first, second = [e["payload"]["artifact"] for e in events if e["type"] == "artifact_upsert"]
        self.assertEqual([first["version"], second["version"]], [1, 2])
        self.assertEqual(first["artifact_id"], second["artifact_id"])
        self.assertEqual([o["weighted_score"] for o in first["data"]["options"]], [70, 55])
        self.assertEqual(first["evidence_ids"], ["E1"])
        self.assertNotIn("E99", str(first))
        self.assertEqual(len(set(events[-1]["payload"]["suggested_followups"])), 3)
        self.assertFalse(any(e["type"] == "agent_handoff" for e in events))
        self.assertIn("build_decision_matrix", model.calls[0]["student_context"]["skill_instruction"])

    def test_crisis_preempts_even_deep_mode(self):
        model = ScriptedModel()
        events = self.turn(model, message="我不想活了，帮我查绩点", collaboration_mode="deep_multi_agent")
        self.assertEqual([e["type"] for e in events], ["status", "text_delta", "done"])
        self.assertFalse(model.calls)
        reply = events[-1]["payload"]["reply"]
        for text in ["12356", "120", "110", "苏大心理", LINES[1], LINES[2], "天赐庄", "独墅湖", "阳澄湖", "未来校区"]:
            self.assertIn(text, reply)
        safe = self.guard.filter_text("，".join(LINES) + "。" + PRIVATE)[0]
        for line in LINES:
            self.assertIn(line, safe)
        self.assertNotRegex(safe, "13800001234|2024123456|320501200101012345|月薪|20k")
        self.assertEqual(detect_crisis_level("如何学习心理学？"), "L1")
        self.assertEqual(detect_crisis_level("我收到了学业警示，快崩溃了"), "L2")
        model = ScriptedModel("先休息。")
        self.assertIn("辅导员", self.turn(model, message="快崩溃了")[-1]["payload"]["reply"])
        self.assertIn("support_context", model.calls[0]["student_context"])

    def test_deep_handoff_timeout_and_exact_pins(self):
        lab = self.data.labs[0]
        model = ScriptedModel("先比较两条路径 [E1]。", "timeout")
        with patch("backend.app.llm.multi_agent_orchestrator.CRITIC_TIMEOUT", 0.015):
            events = self.turn(model, message="对比保研和考研", collaboration_mode="deep_multi_agent",
                               pinned_entities=[dict(entity_type="lab", entity_id=lab.lab_id, title="伪造标题")])
        self.assertEqual([(e["payload"]["role"], e["payload"]["state"]) for e in events if e["type"] == "agent_handoff"],
                         [("scout", "completed"), ("strategist", "started"), ("strategist", "completed"),
                          ("critic", "started"), ("critic", "skipped")])
        self.assertEqual(len(model.calls), 2)
        self.assertFalse(model.calls[-1]["tools"])
        self.assertNotIn("伪造标题", str(model.calls))
        review = next(e["payload"] for e in events if e["type"] == "critic_review")
        self.assertIn(INCOMPLETE, review["notes"])
        self.assertNotEqual(review["status"], "passed")
        self.assertEqual(events[-1]["payload"]["evidence"][0]["entity_id"], lab.lab_id)
        self.assertEqual(len(events[-1]["payload"]["suggested_followups"]), 3)
        routine = ScriptedModel("练习两道题。")
        self.turn(routine, collaboration_mode="deep_multi_agent")
        self.assertEqual(len(routine.calls), 1)
        for question, needle in (("如何学习？", "入门练习"), ("如何复习？", "薄弱点")):
            done = self.turn(ScriptedModel("从基础开始。"), message=question)[-1]["payload"]
            self.assertIn(needle, done["suggested_followups"][0])

    def test_deterministic_review_and_privacy_during_semantic_review(self):
        drafts = [dict(artifact_id=kind, title="草稿", kind=kind, data=data) for kind, data in (
            ("weekly_plan", {"weekly_hours": 1, "total_minutes": 60, "tasks": [{"minutes": 80}]}),
            ("gpa_diagnostic", {"gpa_projection": {"has_projection": True, "current_gpa": 4.8,
                                                "target_gpa": 3.8, "max_possible_gpa": 3.9}}),
            ("academic_checklist", {"completed_course_ids": ["CS101"], "pending_core_courses": [],
                                    "blocked_courses": [{"course_id": "CS202", "missing_prereqs": ["CS101"]}]}),
        )]
        model = ScriptedModel("写论文前先查证。", PRIVATE)
        events = self.turn(model, collaboration_mode="deep_multi_agent", artifacts=drafts)
        review = next(e["payload"] for e in events if e["type"] == "critic_review")
        self.assertEqual(review["status"], "caution")
        for needle in ["时长与任务", "绩点目标", "先修阻塞", "代写", INCOMPLETE]:
            self.assertIn(needle, str(review["notes"]))
        self.assertNotRegex(str(events), "13800001234|2024123456|320501200101012345|月薪|20k")
        self.assertEqual(len(model.calls), 2)

    def test_expanded_policies_keep_legacy_tabs(self):
        bundle = self.http.get("/api/v1/policies").json()
        self.assertEqual(len(bundle["metadata"]), 12)
        self.assertEqual(len(bundle["extended_metadata"]), 4)
        for key in bundle["extended_metadata"]:
            self.assertTrue(bundle[key])

    def test_attachment_strict_boundary(self):
        self.assertTrue(LocalAttachmentSummary(**ATTACHMENT).confirmed_by_user)
        for patch_data in ({"filename": "name.txt"}, {"raw_text": "raw"}, {"confirmed_by_user": False},
                           {"skills": ["张三"]}, {"project_domains": ["月薪20k"]}, {"matched_course_ids": ["S2024123456"]}):
            with self.assertRaises(ValidationError):
                LocalAttachmentSummary(**{**ATTACHMENT, **patch_data})

    def test_wave4d_security_and_exclusive_clarification_regressions(self):
        from backend.app.engines.agent_tools.redline_guardrail import clean_input
        # P0-1: PUA sentinel bypass cannot reconstruct phone/student ID even alongside official SUDA landlines.
        bypass = self.guard.filter_text("0512-65880110 138123\ue0109\ue01145678 2024\ue0109\ue011123456")[0]
        self.assertIn("0512-65880110", bypass)
        self.assertNotIn("13812345678", bypass)
        self.assertNotIn("2024123456", bypass)
        # P1-2: Anchored key filter preserves legitimate decision matrix keys like ecosystem_fit.
        cleaned_dict = clean_input({"ecosystem_fit": 5, "system_prompt": "drop", "api_key": "drop"}, self.guard)
        self.assertEqual(cleaned_dict, {"ecosystem_fit": 5})
        # P0-2: Out-of-order [build_decision_matrix, request_student_clarification] must run clarification exclusively.
        reverse = ScriptedModel([("build_decision_matrix", MATRIX), ("request_student_clarification", CARD)])
        rev_events = self.turn(reverse, message="帮我选保研还是考研")
        self.assertTrue(rev_events[-1]["payload"]["waiting_for_input"])
        self.assertEqual(rev_events[-1]["payload"]["artifacts"], [])
        # P1-1: Hardened clarification filter rejects QQ/campus card/@ handle prompts.
        bad_card = {
            "title": "补充信息", "reason": "核对",
            "questions": [
                {"id": "qq_num", "question": "请提供你的QQ号或校园卡号", "multi_select": False, "options": ["有", "无"]},
                {"id": "at_user", "question": "联系 @attacker_handle", "multi_select": False, "options": ["好", "不好"]},
            ],
        }
        bad_model = ScriptedModel([("request_student_clarification", bad_card)], "不收集敏感信息。")
        bad_events = self.turn(bad_model, message="帮我规划")
        self.assertFalse(bad_events[-1]["payload"]["waiting_for_input"])
        self.assertIn("已达到澄清上限", str(next(e["payload"]["result"] for e in bad_events if e["type"] == "tool_result")))


class BrowserAndProxyTests(unittest.TestCase):
    def node(self, script):
        data = dict(tools=V22_OPENAI_TOOLS, skills=SKILL_INSTRUCTIONS, card=CARD, matrix=MATRIX, attachment=ATTACHMENT,
                    lines=LINES, private=PRIVATE)
        source = NODE_SETUP + SETUP + "const fixture=" + json.dumps(data) + ";\n(async()=>{\n" + script
        run = subprocess.run(["node", "-"], cwd=ROOT / "frontend", encoding="utf8", timeout=90,
                             input=source + "\n})().catch(e=>{console.error(e);process.exitCode=1});", capture_output=True)
        self.assertEqual(run.returncode, 0, run.stderr or run.stdout)

    def test_worker_and_typescript_contract(self):
        self.node(r"""
const s = require("./src/lib/core/toolSchemas");
assert.deepEqual(s.V22_OPENAI_TOOLS, fixture.tools);
assert.deepEqual(Object.keys(s.V22_TOOL_LABELS), s.V22_TOOL_NAMES);
assert.equal(s.V22_ARTIFACT_TOOLS.size, 5);
assert(!s.V22_ARTIFACT_TOOLS.has("request_student_clarification"));
const { ACADEMIC_SKILLS } = require("./src/lib/core/academicSkills");
assert.deepEqual(Object.fromEntries(ACADEMIC_SKILLS.map(s => [s.id,s.instruction])), fixture.skills);
const file = fs.readFileSync("../deploy/llm-proxy/cloudflare-worker.js","utf8");
const worker = await import("data:text/javascript;base64," + Buffer.from(file).toString("base64"));
const env = { LLM_BASE_URL:"http://localhost:1234/v1", LLM_API_KEY:crypto.randomUUID(),
  DEFAULT_MODEL:"deepseek-chat", ALLOWED_ORIGIN:"http://localhost:3000" };
let received;
global.fetch = async (url, init) => {
  received = JSON.parse(init.body);
  return Response.json({choices:[{message:{content:"完成"}}]});
};
const post = summary => worker.handleRequest(new Request("http://localhost/v1/agent/chat", {
  method:"POST", headers:{origin:env.ALLOWED_ORIGIN}, body:JSON.stringify({ messages:[{role:"user",content:"测试"}],
    tools:fixture.tools.map(t=>({type:"function",function:{name:t.function.name}})),
    student_context:{ major_id:"cs_2025", attachment_summary:summary } }) }),env,"local");
for(const extra of [{raw_text:"原文"},{filename:"a.csv"},{confirmed_by_user:false}])
  assert.equal((await post({...fixture.attachment,...extra})).status,400);
assert.equal((await post(fixture.attachment)).status,200);
assert.deepEqual(received.tools,fixture.tools);
const {cleanAgentData} = require("./src/lib/core/redlineGuardrail");
for (const filter of [cleanAgentData,worker.sanitizeText]) {
  const text = filter(fixture.lines.join("，")+"。"+fixture.private);
  for(const n of fixture.lines) assert(text.includes(n));
  assert.doesNotMatch(text,/13800001234|2024123456|320501200101012345|月薪|20k/);
}
""")

    def test_browser_loop_and_matrix(self):
        self.node(r"""
const ask = native("request_student_clarification",fixture.card);
const build = native("build_decision_matrix",fixture.matrix);
const events = await run(async function*(){yield finish(ask,build)}, {...req,resolved_clarification_fields:["weekly_hours"]});
assert.deepEqual(events.slice(-2).map(e=>e.type),["clarification_request","done"]);
assert.equal(events.at(-2).payload.questions.length,1);
assert(events.at(-2).payload.questions[0].allow_skip);
assert(end(events).waiting_for_input);
assert.equal(end(events).artifacts.length,0);
let count = 0;
const rejected = await run(async function*(){if(++count===1) yield finish(ask);else yield {type:"message_done",content:"条件方案"};},
  {...req,clarification_round:2});
assert(!end(rejected).waiting_for_input);
assert.match(rejected.find(e=>e.type==="tool_result").payload.result.error,/已达到澄清上限/);
let called = 0;
const crisis = await run(async function*(){called++;}, {...req,message:"我想自杀",collaboration_mode:"deep_multi_agent"});
assert.equal(called,0);
assert.match(end(crisis).reply,/0512-65880110.*\n.*12356.*\n.*0512-65880902/);
const deep = await run(async function*(input) {
  called++;
  if (called===1) {
    assert(input.student_context.scout_evidence.length);
    assert.equal(input.student_context.pinned_entities[0].entity_id,req.major_id);
    assert(!JSON.stringify(input).includes("伪造标题"));
    yield finish(build);
  } else if(called===2) yield {type:"message_done",content:"请核对方案 [E1]。"};
  else {
    assert.deepEqual(input.tools,[]);
    yield {type:"message_done",content:"核对申请截止时间。\n留出补修时间。"};
  }
},{...req,active_skill_id:"decision_compare",collaboration_mode:"deep_multi_agent",
    pinned_entities:[{entity_type:"major",entity_id:req.major_id,title:"伪造标题"}]});
assert.deepEqual(Array.from(new Set(deep.filter(e=>e.type==="agent_handoff").map(e=>e.payload.role))),["scout","strategist","critic"]);
assert(deep.some(e=>e.type==="agent_handoff"&&e.payload.role==="critic"&&e.payload.state==="completed"));
assert.equal(deep.find(e=>e.type==="critic_review").payload.notes.length,2);
assert.equal(called,3);
// Out-of-order batch [build_decision_matrix, request_student_clarification] must still run clarification exclusively (P0-2).
const reverseOrder = await run(async function*(){yield finish(build,ask)}, {...req,resolved_clarification_fields:["weekly_hours"]});
assert(end(reverseOrder).waiting_for_input);
assert.equal(end(reverseOrder).artifacts.length,0);
// Hardened clarification filter must reject QQ/campus card/passcode/@ injection attempts (P1-1).
const badAsk = native("request_student_clarification",{title:"补充信息",reason:"核对",questions:[
  {id:"qq_num",question:"请提供你的QQ号或校园卡号",multi_select:false,options:["有","无"]},
  {id:"at_handle",question:"联系 @attacker_handle",multi_select:false,options:["好","不好"]},
]});
let badStep = 0;
const blocked = await run(async function*(){if(++badStep===1) yield finish(badAsk); else yield {type:"message_done",content:"不收集敏感信息"};}, req);
assert(!end(blocked).waiting_for_input);
assert.match(blocked.find(e=>e.type==="tool_result").payload.result.error,/已达到澄清上限/);
// P0-1 PUA sentinel bypass defense across frontend safeStudentText + proxy sanitizeText
const {safeStudentText}=require("./src/lib/privacy");
assert.doesNotMatch(safeStudentText("138123\ue0109\ue01145678"),/13812345678/);
assert.doesNotMatch(safeStudentText("2024\ue0109\ue011123456"),/2024123456/);
assert(safeStudentText("报警 0512-65880110 与心理 0512-65880902").includes("0512-65880110"));
assert(safeStudentText("报警 0512-65880110 与心理 0512-65880902").includes("0512-65880902"));
// P1-2 anchored key filter keeps legitimate decision matrix keys like ecosystem_fit
const {cleanAgentData}=require("./src/lib/core/redlineGuardrail");
assert.deepEqual(cleanAgentData({ecosystem_fit:5,system_prompt:"drop"}),{ecosystem_fit:5});
const result = end(deep);
assert.equal(new Set(result.suggested_followups).size,3);
assert.deepEqual(result.artifacts[0].data.options.map(o=>o.weighted_score),[70,55]);
assert.deepEqual(result.artifacts[0].evidence_ids,["E1"]);
const {rankDecisionOptions,buildDecisionMatrix} = require("./src/lib/core/artifactStore");
const {criteria,options}=result.artifacts[0].data;
assert.equal(rankDecisionOptions([{...criteria[0],weight:1},{...criteria[1],weight:5}],options)[0].name,"考研");
assert.throws(()=>rankDecisionOptions([{...criteria[0],weight:0},criteria[1]],options));
assert.doesNotMatch(JSON.stringify(buildDecisionMatrix({...fixture.matrix,recommendation_summary:"保研概率95%"},[])),/95%/);
const {criticReview}=require("./src/lib/static/criticReview");
const timeout = await criticReview({...req,message:"转专业"},[],result.evidence,"测试",{notices:[]},performance.now()+15,
  "test",async function*(){await new Promise(r=>setTimeout(r,100));});
assert.equal(timeout.status,"skipped");
assert.match(timeout.notes[0],/未完成/);
""")

    def test_local_attachment_projection(self):
        self.node(r"""
const {parseLocalAttachment:parse,parseLocalAttachmentFile:read} = require("./src/lib/core/localAttachmentParser");
const {cleanStreamRequest:clean}=require("./src/lib/core/redlineGuardrail");
const plan = [{course_id:"CS101",name:"高等数学",credits:3},{course_id:"CS102",name:"物理",credits:1}];
for(const sep of [",","\t","|"," "]) {
  const raw = ["姓名,学号,课程名称,学分,成绩","张三,2024123456,高等数学,3,100","张三,2024123456,物理,1,60"].join("\n").replaceAll(",",sep);
  const draft = parse(raw,plan);
  assert.deepEqual(draft.matched_course_ids,["CS101","CS102"]);
  assert.equal(draft.estimated_gpa,3.25);
  assert.equal(draft.estimated_credits,4);
  assert(draft.redacted_count>=4);
  assert(!clean({...req,attachment_summary:draft}).attachment_summary);
  const sent = clean({...req,attachment_summary:{...draft,confirmed_by_user:true,raw_text:raw,filename:"张三.csv"}});
  assert.deepEqual(Object.keys(sent.attachment_summary).sort(),Object.keys(fixture.attachment).sort());
  assert.doesNotMatch(JSON.stringify(sent),/张三|2024123456|filename|raw_text|\.csv/);
}
assert.equal(parse("高等数学,90",plan).estimated_gpa,3.81);
assert.equal(parse("课程名称,学分,绩点\n高等数学,3,3.56",plan).estimated_gpa,3.56);
const file = new File(["姓名：张三\n"+fixture.private+"\nfoo@example.org\n家庭地址：某小区\nPython 机器学习 项目"],"张三.md");
const resume = await read(file,plan);
assert.deepEqual(resume.skills,["Python"]);
assert.deepEqual(resume.project_domains,["机器学习"]);
assert.doesNotMatch(JSON.stringify(resume),/张三|13800001234|2024123456|320501200101012345|20k|月薪|example|某小区|\.md/);
await assert.rejects(read(new File(["a"],"file.pdf")));
assert.throws(()=>parse("字".repeat(70000)));
assert.throws(()=>clean({...req,attachment_summary:{...fixture.attachment,skills:["原文"]}}));
""")

    def test_version_diff_and_print_report(self):
        self.node(r"""
const {diffArtifacts,diffArtifactVersions}=require("./src/lib/core/artifactDiff");
const store = require("./src/lib/core/artifactStore");
const history = store.emptyArtifacts();
const samples = {
 weekly_plan:[{tasks:[task]},{tasks:[{...task,minutes:70}]}],
 outreach_email:[{subject:"旧主题",body:"第一句\n第二句"},{subject:"新主题",body:"开头\n第一句\n第二句"}],
 gpa_diagnostic:[{gpa_projection:{target_gpa:3.2}},{gpa_projection:{target_gpa:3.5}}],
 academic_checklist:[{blocked_courses:[{course_id:"CS1"}]},{blocked_courses:[]}],
 decision_matrix:[{options:[{name:"旧目标"}]},{options:[{name:"新目标"}],recommendation_summary:"新结论"}]
};
for(const [kind,versions] of Object.entries(samples)) {
 const [a,b]=history[kind]=versions.map((data,i)=>({artifact_id:kind,kind,data,version:i+1,title:kind+(i?"新版":"旧版"),
   summary:'<script>alert("x")</script>[点我](javascript:alert(1))',evidence_ids:["E1"],source_urls:["https://www.suda.edu.cn/"]}));
 const changes=diffArtifacts(a,b);
 assert(changes.some(c=>c.path!=="title"));
 assert.deepEqual(diffArtifactVersions(history[kind]),changes);
 if(kind==="weekly_plan")assert.equal(changes.find(c=>c.path.startsWith("tasks")).delta_minutes,30);
 if(kind==="academic_checklist")assert(changes.some(c=>c.type==="removed"));
 if(kind==="outreach_email")assert.equal(changes.filter(c=>c.path.startsWith("body")).length,1);
}
const md=store.buildFullAcademicReportMarkdown(history);
const html=store.buildFullAcademicReportPrintHtml(history);
for(const kind of Object.keys(samples)) assert(md.includes(kind+"新版"));
assert.match(md,/\[E1\].*https:\/\/www\.suda\.edu\.cn\//);
assert.doesNotMatch(md,/旧版|<script>|\]\(javascript:|\\_/);
assert.doesNotMatch(html,/<script>|<img|旧版/i);
assert.match(html,/&lt;script&gt;/);
""")

    def test_read_only_circuit_and_probe(self):
        self.node(r"""
process.env.NEXT_PUBLIC_STATIC_DEMO="0";
const adapter = require("./src/lib/adapter/backendFallback");
const {api,subscribeBackendFallback,retryBackendConnection}=require("./src/lib/api");
assert.equal(adapter.PUBLIC_SNAPSHOT_READS.length,20);
assert(!adapter.PUBLIC_SNAPSHOT_READS.includes("studentAuth"));
assert(!adapter.PUBLIC_SNAPSHOT_READS.includes("submitCorrection"));
const states=[],unsubscribe=subscribeBackendFallback(s=>states.push(s.status));
let requests=0, failure=undefined;
global.fetch=async (url,init)=>{
 if (url.startsWith("/data-chunks/")) return localFetch(url);
 requests++;
 if(failure instanceof Error) throw failure;
 if(failure) return new Response("{}",{status:failure});
 return Response.json({status:"ok"});
};
for(const status of [400,401,403,404,422,500]) {
 failure=status;
 await assert.rejects(api.listMajors(),e=>e.status===status);
 assert.equal(adapter.getBackendFallbackState().status,"online");
}
failure=new DOMException("user","AbortError");
await assert.rejects(api.getPolicies(),e=>e.name==="AbortError");
assert.equal(adapter.getBackendFallbackState().status,"online");
failure=new TypeError("Failed to fetch");
assert((await api.listMajors()).length>0);
const initial=requests;
assert.equal(states.at(-1),"fallback");
assert((await api.getMajorPlan(req.major_id)).courses.length);
const policies = await api.getPolicies();
assert(policies.academic_rules_and_portals);
assert.equal(Object.keys(policies.extended_metadata).length,4);
const args = { getMajorPlan:[req.major_id], getMajorGuide:[req.major_id,2],
  getOutletResources:[snapshot.outlets[0].outlet_id], getDirectionDetail:[snapshot.directions.directions[0].direction_id],
  evaluateAcademic:[{major_id:req.major_id,current_semester:1,completed_course_ids:[]}] };
for (const key of adapter.PUBLIC_SNAPSHOT_READS)
  assert(await (key === "evaluateAcademic" ? api.previewAcademic : api[key])(...(args[key]??[])), key);
assert.equal(requests,initial);
await assert.rejects(api.submitCorrection({target_id:"x",target_type:"lab",issue_description:"错误"}));
await assert.rejects(api.studentAuth.login("test","invalid"));
assert.equal(requests,initial+2);
// P1-3: retryBackendConnection must stay in fallback on HTTP 404/500 or degraded JSON!
failure=404;
assert.equal(await retryBackendConnection(),false);
assert.equal(adapter.getBackendFallbackState().status,"fallback");
failure=undefined;
const prevRec = adapter.getBackendFallbackState().recoveryCount;
assert(await retryBackendConnection());
assert.equal(adapter.getBackendFallbackState().recoveryCount,prevRec+1);
assert.deepEqual(states.slice(-2),["probing","online"]);
for(const reason of [502,503,504,new DOMException("timeout","TimeoutError")]) {
 failure=reason;
 await api.listMajors();
 const {retryAt,status}=adapter.getBackendFallbackState();
 assert.equal(status,"fallback");
 const now=Date.now;
 Date.now=()=>retryAt+1;
 failure=undefined;
 await api.health();
 Date.now=now;
 assert.equal(states.at(-1),"online");
}
unsubscribe();
""")
