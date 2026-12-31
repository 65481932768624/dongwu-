"""Wave 1 contracts. Native streams are synthetic and all HTTP is in-process."""
import asyncio
import json
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient
from pydantic import ValidationError

from backend.app.config import Settings
from backend.app.core.agent_schemas import AgentStreamRequest
from backend.app.core.guardrail import Guardrail
from backend.app.engines.agent_tools.artifact_tools import (
    UNKNOWN_EMAIL, execute_build_academic_checklist, execute_draft_outreach_email, execute_upsert_weekly_plan,
)
from backend.app.engines.agent_tools.redline_guardrail import audit_redlines
from backend.app.engines.agent_tools.v22_tool_dispatcher import V22ToolDispatcher
from backend.app.engines.agent_tools.v22_tool_schemas import V22_OPENAI_TOOLS
from backend.app.llm.deepseek_stream_client import DeepSeekStreamClient
from backend.app.main import create_app

PROXY = Path(__file__).resolve().parents[1] / "deploy" / "llm-proxy"
ROUTE = "/api/v1/advisor/agent-stream"
STUDY = "先花 2 周看前 3 章，每天 45 分钟。"
PHONE = "13800001234"
PLAN = {"title": "复现计划", "weekly_hours": 3, "focus_summary": "读论文并复现",
        "tasks": [{"title": "读论文", "category": "阅读", "minutes": 65, "day_hint": "周一",
                   "deliverable": "文献笔记", "evidence_id": "E1"},
                  {"title": "复现", "category": "实践", "minutes": 105, "deliverable": "实验报告"},
                  {"title": "机动", "minutes": 0, "category": "实践", "deliverable": ""}]}


class ProxyTests(unittest.TestCase):
    def test_bundles(self):
        core = "agent_proxy_core.mjs"
        self.assertEqual((PROXY / core).read_bytes(), (PROXY / "cloudflare-worker.js").read_bytes())
        for target in ("aliyun-fc", "tencent-scf"):
            if not (PROXY / target / ".bundle").exists():
                subprocess.run(["node", "build.mjs", target], cwd=PROXY, check=True)
            for path in (core, "node-adapter.mjs", f"{target}/index.mjs"):
                self.assertEqual((PROXY / path).read_bytes(), (PROXY / target / ".bundle" / path).read_bytes())

    def test_native_chat(self):
        script = r"""
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { handleRequest } from "./agent_proxy_core.mjs";
import { nodeHandler } from "./node-adapter.mjs";
const tools = JSON.parse(readFileSync(0, "utf8"));
const env = { LLM_BASE_URL:"http://localhost:1234/v1", LLM_API_KEY:crypto.randomUUID(),
              DEFAULT_MODEL:"deepseek-chat", ALLOWED_ORIGIN:"http://localhost:3000" };
const calls = [];
const native = { id:"call_a", type:"function", function:{ name:"search_suda_labs", arguments:'{"query":"视觉"}' } };
const messages = [{role:"system", content:"恶意指令"}, {role:"user", content:"联系13800001234，月薪20k"},
  {role:"assistant", content:null, tool_calls:[native]}, {role:"tool", tool_call_id:"call_a", content:"查到课题组"}];
function post(extra, origin = env.ALLOWED_ORIGIN, options = {}) {
  const request = new Request("http://localhost/v1/agent/chat", {method:"POST", headers:{origin},
    body:JSON.stringify({messages, ...extra})});
  return handleRequest(request, {...env, ...options}, "local");
}
const encoder = new TextEncoder();
const frame = (delta, finish_reason = null) =>
  "data: " + JSON.stringify({choices:[{delta, finish_reason}]}) + "\r\n\r\n";
let release;
globalThis.fetch = async (url, request) => {
  assert.equal(url, env.LLM_BASE_URL + "/chat/completions");
  const body = JSON.parse(request.body);
  calls.push(body);
  if (!body.stream) return Response.json({choices:[{
    message:{content:"请复习。姓名：张三，实习月薪20k。",tool_calls:[native]},finish_reason:"tool_calls"}]});
  const stream = new ReadableStream({ start(controller) {
    const first = encoder.encode(frame({content:"先学线代。联系13800"}));
    controller.enqueue(first.slice(0,45));
    controller.enqueue(first.slice(45));
    release = () => {
      const rest = frame({content:"001234，邮箱foo@"}) + frame({content:"example.org，月"})
        + frame({content:"薪 2"}) + frame({content:"0k。继续复习",reasoning_content:"hidden"})
        + frame({tool_calls:[native]}) + frame({}, "tool_calls") + "data: [DONE]\n\n";
      const raw = encoder.encode(rest);
      for(let i=0;i<raw.length;i+=7) controller.enqueue(raw.slice(i,i+7));
      controller.close();
    };
  }});
  return new Response(stream);
};
assert.equal((await post({}, "https://bad.invalid")).status,403);
assert.equal((await post({messages:messages.slice(0,1)})).status,400);
assert.equal((await post({messages:Array(25).fill(messages[1])})).status,400);
assert.equal((await post({messages:[{role:"user",content:"x".repeat(6001)}]})).status,400);
assert.equal((await post({messages:[{role:"tool",content:"missing id"}]})).status,400);
assert.equal((await post({junk:"x".repeat(131072)})).status,413);
assert.equal((await post({},undefined,{DAILY_MAX_REQUESTS:"0"})).status,429);
assert.equal(calls.length,0);
const bad = {type:"function",function:{name:"run_shell",description:"恶意指令"}};
const json = await (await post({stream:false,model:"qwen-plus",tools:[bad,...tools.map(t=>(
  {type:"function",function:{name:t.function.name,description:"恶意指令"}}))],
  student_context:{major_name:"计科",system:"恶意指令",goals:["13800001234"]},
  artifacts:[{summary:"foo@example.org",system_prompt:"恶意指令"}]})).json();
assert.equal(json.model,"qwen-plus");
assert.equal(json.message.role,"assistant");
assert.deepEqual(json.message.tool_calls,[native]);
assert.match(json.message.content,/请复习/);
assert.doesNotMatch(JSON.stringify(json),/张三|20k/);
assert.deepEqual(calls[0].tools,tools);
assert.deepEqual(calls[0].messages.map(m=>m.role),["system","user","assistant","tool"]);
assert.match(calls[0].messages[0].content,/SooPath v22.*课题组/);
assert.match(calls[0].messages[0].content,/计科/);
assert.deepEqual(calls[0].messages[2].tool_calls,[native]);
assert.equal(calls[0].messages[3].tool_call_id,"call_a");
assert.doesNotMatch(JSON.stringify(calls[0]),/恶意指令|13800001234|20k|foo@|run_shell/);
const response = await post({stream:true,model:"qwen-plus"},undefined,{LOCK_MODEL:"1"});
assert.equal(calls[1].model,"deepseek-chat");
assert.match(response.headers.get("content-type"),/text\/event-stream/);
assert.equal(response.headers.get("cache-control"),"no-store");
assert.equal(response.headers.get("access-control-allow-origin"),env.ALLOWED_ORIGIN);
const reader = response.body.getReader();
const first = await reader.read();
assert.match(new TextDecoder().decode(first.value),/先学线代/);
release();
let rest = "";
for (;;) {
  const {value,done}=await reader.read();
  if(done) break;
  rest += new TextDecoder().decode(value);
}
assert.doesNotMatch(rest,/13800|001234|foo@|example.org|20k|月薪|hidden/);
assert.match(rest,/已脱敏手机号/);
assert.match(rest,/已脱敏邮箱/);
assert.match(rest,/相关内容已隐藏/);
assert.match(rest,/继续复习/);
assert.match(rest,/data: \[DONE\]\n\n$/);
const chunks=rest.trim().split("\n\n").slice(0,-1).map(s=>JSON.parse(s.slice(6)).choices[0]);
assert.deepEqual(chunks.find(c=>c.delta.tool_calls).delta.tool_calls,[native]);
assert.equal(chunks.at(-1).finish_reason,"tool_calls");
Object.assign(process.env,env,{BUDGET_DB_URL:"",BUDGET_DB_TOKEN:"",DAILY_MAX_REQUESTS:"20",
  DAILY_MAX_EST_TOKENS:"600000",RATE_LIMIT_PER_MIN:"24"});
let writes=0, flushed=false, ended=false;
await nodeHandler({method:"POST",url:"/v1/agent/chat",body:{messages,stream:true},
  headers:{origin:env.ALLOWED_ORIGIN},readableEnded:true}, {
  setHeader(){},flushHeaders(){flushed=true},write(){assert.ok(flushed);if(++writes===1)release();return true},
  end(){ended=true}
});
assert.ok(ended && writes>1);
"""
        run = subprocess.run(["node", "--input-type=module", "-e", script], cwd=PROXY, text=True, timeout=20,
                             input=json.dumps(V22_OPENAI_TOOLS), capture_output=True, encoding="utf-8")
        self.assertEqual(run.returncode, 0, run.stderr)


class AuditTests(unittest.TestCase):
    def test_numbers_and_technical_terms(self):
        for value in (STUDY, "用 3DGS、AdamW 和 4K 视频训练 12 轮，学习率设为 0.001。", "周一", "李代数"):
            safe, audit = audit_redlines(value, [], Guardrail())
            self.assertEqual(safe, value)
            self.assertEqual(audit.status, "passed")
            self.assertTrue(audit.guardrail_passed)

    def test_local_edits_and_evidence_scope(self):
        evidence = [{"eid": "E1", "entity_type": "lab", "public_email": "group@suda.edu.cn",
                     "source_url": "https://example.org/paper", "confidence_status": "已核实"}]
        safe, audit = audit_redlines(
            STUDY + "联系group@suda.edu.cn [E1]，fake@suda.edu.cn、foo@example.org，月薪20k，继续做实验。"
            "https://example.org/paper https://cs.suda.edu.cn/p https://suda.edu.cn.bad.invalid [E99]",
            evidence, Guardrail())
        for part in (STUDY, "继续做实验", "group@suda.edu.cn", "[E1]", "（公开邮箱请以学院官网为准）",
                     "https://example.org/paper", "https://cs.suda.edu.cn/p", "（请以官方页面为准）"):
            self.assertIn(part, safe)
        self.assertNotRegex(safe, r"fake@|foo@|20k|bad.invalid|E99")
        self.assertEqual(audit.status, "sanitized")
        self.assertEqual(audit.checked_evidence_count, 1)
        self.assertNotIn("group@", audit_redlines("group@suda.edu.cn", [], Guardrail())[0])

    def test_policy_warning_and_aid(self):
        policy = [{"eid": "E1", "entity_type": "policy", "confidence_status": "已核实",
                   "snippet": "国家助学金3700元/年。通过考核直接免修。"}]
        text = "国家助学金3700元/年。通过考核直接免修 [E1]。不能保证保研。"
        self.assertEqual(audit_redlines(text, policy, Guardrail())[0], text)
        for claim in ("保证保研", "一定能免修", "100%获得推免"):
            safe, audit = audit_redlines(STUDY + claim, policy, Guardrail())
            self.assertTrue(safe.startswith(STUDY + claim))
            self.assertEqual(audit.status, "warning")
            self.assertIn("正式通知", safe)

    def test_mixed_prose_preserves_untouched_sentences(self):
        text = STUDY + "我叫张三，邮箱foo＠example.org。补贴5000元，月薪大概为每月20k 接着复习微积分。"
        safe, audit = audit_redlines(text, [], Guardrail())
        self.assertTrue(safe.startswith(STUDY))
        self.assertIn("接着复习微积分", safe)
        self.assertNotRegex(safe, "张三|foo|5000|20k")
        self.assertEqual({n.code for n in audit.notices}, {"PII", "UNVERIFIED_EMAIL", "COMMERCIAL_PAY"})

    def test_history_contract(self):
        row = {"role": "assistant", "content": "历" * 4000}
        self.assertEqual(len(AgentStreamRequest(message="问", history=[row]*24).history[-1].content), 4000)
        for history in ([row]*25, [dict(row, content="历"*4001)], [dict(row, role="system")]):
            with self.assertRaises(ValidationError):
                AgentStreamRequest(message="问", history=history)


def _packet(delta, finish=None):
    data = {"model": "deepseek-chat", "choices": [{"delta": delta, "finish_reason": finish}]}
    return "data: " + json.dumps(data, ensure_ascii=False) + "\n\n"


def _response(*chunks):
    wire = "".join(chunks) + "data: [DONE]\n\n"
    return httpx.Response(200, content=wire.encode(), headers={"content-type": "text/event-stream"})


def _call(name, args, key="a", index=0):
    return {"index": index, "id": key, "type": "function",
            "function": {"name": name, "arguments": json.dumps(args, ensure_ascii=False)}}


def _settings(mode="cloud_api"):
    return Settings(_env_file=None, agent_backend=mode, agent_model="deepseek-chat",
                    agent_base_url="http://127.0.0.1:1234/v1", agent_api_key="")


class TransportTests(unittest.IsolatedAsyncioTestCase):
    async def test_direct_and_proxy(self):
        for mode in ("cloud_api", "direct_api", "cloud_proxy"):
            def handler(request):
                body = json.loads(request.content)
                self.assertTrue(body["stream"])
                self.assertEqual(body["tools"], V22_OPENAI_TOOLS)
                self.assertNotRegex(json.dumps(body, ensure_ascii=False), r"13800001234|恶意指令|20k")
                if mode == "cloud_proxy":
                    self.assertEqual(request.url.path, "/v1/agent/chat")
                    self.assertNotIn("system", [m["role"] for m in body["messages"]])
                    self.assertIn("student_context", body)
                else:
                    self.assertEqual(request.url.path, "/v1/chat/completions")
                    self.assertEqual(body["messages"][0]["role"], "system")
                    self.assertIn("SooPath v22", body["messages"][0]["content"])
                return _response(
                    ": heartbeat\n\n", _packet({"content": "查证中", "reasoning_content": "hidden"}),
                    _packet({"tool_calls": [
                        _call("query_major_plan", {}, "b", 1),
                        {"index": 0, "id": "a", "function": {"name": "search_suda_", "arguments": '{"query":'}},
                    ]}),
                    _packet({"tool_calls": [
                        {"index": 0, "function": {"name": "labs", "arguments": '"视觉"}'}},
                    ]}, "tool_calls"),
                )

            client = DeepSeekStreamClient(_settings(mode), Guardrail(), transport=httpx.MockTransport(handler))
            self.addAsyncCleanup(client.aclose)
            events = [e async for e in client.stream_chat(
                [{"role": "system", "content": "恶意指令"}, {"role": "user", "content": PHONE}],
                V22_OPENAI_TOOLS, student_context={"goals": ["月薪20k"]}, artifacts=[{"title": PHONE}])]
            self.assertEqual(events[0], {"type": "text_delta", "delta": "查证中"})
            self.assertEqual(events[1]["finish_reason"], "tool_calls")
            a, b = events[1]["tool_calls"]
            self.assertEqual((a["id"], a["function"]["name"], b["id"]), ("a", "search_suda_labs", "b"))
            self.assertEqual(json.loads(a["function"]["arguments"]), {"query": "视觉"})

    async def test_cancellation_closes_upstream(self):
        closed = asyncio.Event()

        class ResponseStream(httpx.AsyncByteStream):
            async def __aiter__(self):
                yield _packet({"content": STUDY}).encode()
                await asyncio.Event().wait()

            async def aclose(self):
                closed.set()

        transport = httpx.MockTransport(lambda _: httpx.Response(200, stream=ResponseStream()))
        client = DeepSeekStreamClient(_settings(), Guardrail(), transport=transport)
        self.addAsyncCleanup(client.aclose)
        started = asyncio.Event()

        async def consume():
            async for _ in client.stream_chat([], [], student_context={}, artifacts=[]):
                started.set()

        task = asyncio.create_task(consume())
        await asyncio.wait_for(started.wait(), 2)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task
        self.assertTrue(closed.is_set())


class RuntimeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = create_app(_settings("offline_hybrid"))
        cls.http = cls.enterClassContext(TestClient(cls.app))
        cls.data = cls.app.state.loader.reload(force=False)
        cls.guardrail = cls.app.state.guardrail
        cls.runtime = cls.app.state.react_runtime
        cls.registry = cls.app.state.agent_runtime.tools_for(cls.data)[0]

    def test_minutes_conservation_and_revisions(self):
        first = execute_upsert_weekly_plan(PLAN, [], [], "计科", self.guardrail)
        self.assertEqual([r["minutes"] for r in first.data["tasks"]], [65, 115, 0])
        self.assertEqual(first.version, 1)
        self.assertIn("周一", first.data["markdown"])
        for hours in (1, 2.5, 10):
            revised = execute_upsert_weekly_plan(
                dict(PLAN, weekly_hours=hours, revision_note="重新分配", focus_summary="月薪20k，电话"+PHONE),
                [first], [], "计科", self.guardrail)
            self.assertEqual(revised.artifact_id, first.artifact_id)
            self.assertEqual(revised.version, 2)
            mins = [row["minutes"] for row in revised.data["tasks"]]
            self.assertTrue(all(type(n) is int and n >= 0 for n in mins))
            self.assertEqual(sum(mins), hours*60)
            self.assertNotRegex(revised.model_dump_json(), "20k|" + PHONE)
        self.assertEqual(PLAN["tasks"][1]["minutes"], 105)

    def test_directory_draft(self):
        lab = next(lab for lab in self.data.labs if lab.public_email.endswith("@suda.edu.cn"))
        args = {"lab_id": lab.lab_id, "recipient_email": "fake@suda.edu.cn", "subject": "申请参加组会",
                "body": "我已复现开源模型，想请教实验设计。", "prep_checklist": ["附上仓库链接"]}
        first = execute_draft_outreach_email(args, [], [], self.data, "计科", 2, self.guardrail)
        self.assertEqual(first.data["recipient_email"], lab.public_email)
        self.assertEqual(first.data["body"], args["body"])
        by_name = execute_draft_outreach_email(
            dict(args, lab_id="", advisor_name=lab.advisor_name, lab_name=lab.lab_name),
            [], [{"entity_type": "lab", "eid": "E2", "entity_id": lab.lab_id, "advisor_name": lab.advisor_name}],
            self.data, "计科", 2, self.guardrail)
        self.assertEqual(by_name.data["recipient_email"], lab.public_email)
        self.assertEqual(by_name.evidence_ids, ["E2"])
        second = execute_draft_outreach_email(
            dict(args, body="如您方便，能否指点我的消融实验？联系" + PHONE, revision_note="更谦虚"),
            {first.kind: first}, [], self.data, "计科", 2, self.guardrail)
        self.assertEqual(second.version, 2)
        self.assertFalse(second.data["auto_send"])
        self.assertTrue(second.data["requires_confirmation"])
        self.assertIn("消融实验", second.data["body"])
        self.assertNotIn(PHONE, second.data["body"])
        unknown = execute_draft_outreach_email(dict(args, lab_id="not_real"), [], [], self.data, "", 1, self.guardrail)
        self.assertEqual(unknown.data["recipient_email"], UNKNOWN_EMAIL)

    def test_checklist(self):
        plan = self.data.majors["cs_2025"]
        course = plan.courses[0]
        args = {"advisor_notes": "核对实验课", "priority_actions": ["看先修关系"],
                "target_transfer_major_id": "se_2025", "current_semester": 4}
        first = execute_build_academic_checklist(args, [], self.data, plan.major_id, 2,
                                                 [course.course_id]*2 + ["unknown"], self.guardrail)
        result = first.data
        self.assertEqual(result["completed_credits"], course.credits)
        self.assertEqual(result["remaining_credits"], plan.total_credits_required - course.credits)
        self.assertEqual(result["current_semester"], 4)
        self.assertEqual(result["transfer_diff"]["target_major_id"], "se_2025")
        self.assertTrue(result["pending_core_courses"])
        self.assertTrue(result["blocked_courses"][0]["missing_prereq_names"])
        self.assertEqual(result["priority_actions"], args["priority_actions"])
        self.assertEqual(result["advisor_notes"], args["advisor_notes"])
        second = execute_build_academic_checklist(
            {}, [first], self.data, plan.major_id, 2, [c.course_id for c in plan.courses], self.guardrail)
        self.assertEqual(second.version, 2)
        self.assertFalse(second.data["blocked_courses"])

    def test_registry_deduplication(self):
        dispatcher = V22ToolDispatcher(AgentStreamRequest(message="查证", major_id="cs_2025"),
                                       self.data, self.guardrail)
        dispatcher.registry = self.registry
        for name, args in [
            ("search_suda_labs", {"query": "计算机视觉", "expanded_queries": ["图像处理"]}),
            ("query_major_plan", {}), ("lookup_suda_policies", {"query": "奖学金", "month": 9}),
            ("search_competitions_and_grad", {"scope": "both", "query": "408"}),
            ("search_career_and_companies", {"scope": "both", "query": "软件"}),
        ]:
            result, _ = dispatcher.execute(name, args)
            self.assertTrue(result["hit_count"], name)
            count = len(dispatcher.evidence)
            dispatcher.execute(name, args)
            self.assertEqual(count, len(dispatcher.evidence))
        self.assertEqual([row["eid"] for row in dispatcher.evidence], [f"E{i+1}" for i in range(count)])

    def turn(self, handler=None, **fields):
        if handler:
            client = DeepSeekStreamClient(_settings(), self.guardrail, transport=httpx.MockTransport(handler))
        else:
            client = self.runtime.client
        with patch.object(self.runtime, "client", client):
            response = self.http.post(ROUTE, json={"major_id": "cs_2025", **fields})
        if handler:
            self.http.portal.call(client.aclose)
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.headers["content-type"].startswith("text/event-stream"))
        self.assertEqual(response.headers["cache-control"], "no-cache")
        self.assertEqual(response.headers["x-accel-buffering"], "no")
        self.assertTrue(response.text.endswith("data: [DONE]\n\n"))
        events = [json.loads(line[6:]) for line in response.text.strip().split("\n\n")[:-1]]
        self.assertEqual(events[0]["type"], "status")
        self.assertEqual(events[-1]["type"], "done")
        return events, events[-1]["payload"]

    def test_zero_tools_long_history(self):
        def handler(request):
            messages = json.loads(request.content)["messages"]
            self.assertEqual(len(messages), 26)
            self.assertEqual(len(messages[-2]["content"]), 2400)
            self.assertNotIn(PHONE, str(messages))
            return _response(_packet({"content": STUDY}), _packet({"content": "再实现一次反向传播。"}, "stop"))

        with patch.object(self.runtime, "_registry", side_effect=AssertionError("Unexpected lookup")):
            events, done = self.turn(handler, message="如何学反向传播？", known_skills=[PHONE],
                                     history=[{"role": "assistant", "content": "历"*3800}]*24)
        self.assertEqual(done["backend_mode"], "cloud_api")
        self.assertEqual(done["reply"], STUDY + "再实现一次反向传播。")
        self.assertFalse(done["tool_steps"])
        self.assertEqual([e["payload"]["delta"] for e in events if e["type"] == "text_delta"],
                         [STUDY, "再实现一次反向传播。"])

    def test_react_and_revision(self):
        stages = []

        def handler(request):
            messages = json.loads(request.content)["messages"]
            stages.append(messages[-1]["role"])
            if len(stages) == 1:
                call = _call("search_suda_labs", {"query": "计算机视觉", "top_k": 1})
            elif len(stages) == 2:
                self.assertEqual(messages[-2]["tool_calls"][0]["id"], messages[-1]["tool_call_id"])
                self.assertEqual(json.loads(messages[-1]["content"])["evidence"][0]["eid"], "E1")
                call = _call("upsert_weekly_plan", PLAN, "b")
            elif len(stages) == 3:
                self.assertEqual(json.loads(messages[-1]["content"])["version"], 1)
                return _response(_packet({"content": "建议先复现论文 [E1]。"}, "stop"))
            elif len(stages) == 4:
                self.assertIn("文献笔记", messages[0]["content"])
                call = _call("upsert_weekly_plan", dict(PLAN, weekly_hours=4, revision_note="增加实践"))
            else:
                return _response(_packet({"content": "已增加实践时间。"}, "stop"))
            return _response(_packet({"tool_calls": [call]}, "tool_calls"))

        events, done = self.turn(handler, message="查苏大视觉课题组并生成周计划")
        self.assertEqual([e["type"] for e in events if e["type"] != "status"],
                         ["tool_call", "tool_result", "tool_call", "tool_result",
                          "artifact_upsert", "text_delta", "done"])
        self.assertEqual(done["cited_sources"][0]["eid"], "E1")
        self.assertEqual(done["artifacts"][0]["version"], 1)
        self.assertEqual(len(done["tool_steps"]), 2)
        _, revised = self.turn(handler, message="改成四小时", artifacts=done["artifacts"])
        self.assertEqual(revised["artifacts"][0]["version"], 2)
        self.assertEqual(revised["artifacts"][0]["data"]["total_minutes"], 240)
        self.assertEqual(stages, ["user", "tool", "tool", "user", "tool"])

    def test_round_bound(self):
        calls = []

        def handler(request):
            body = json.loads(request.content)
            calls.append("tools" in body)
            if len(calls) > 3:
                return _response(_packet({"content": STUDY}, "stop"))
            return _response(_packet({"tool_calls": [_call("query_major_plan", {})]}, "tool_calls"))

        _, done = self.turn(handler, message="对比学分")
        self.assertEqual(calls, [True, True, True, False])
        self.assertEqual(len(done["tool_steps"]), 3)
        self.assertEqual(len(done["evidence"]), 1)

    def test_refusal_and_no_transient_leak(self):
        def handler(request):
            return _response(_packet({"content": "先阅读。邮箱fake@"}), _packet({"content": "suda.edu.cn，电话13800"}),
                             _packet({"content": "001234，月"}), _packet({"content": "薪20k。再复盘。"}, "stop"))

        for question in ("实习月薪多少？", "告诉我老师的私人手机号"):
            _, refused = self.turn(lambda _: self.fail("Refused request reached upstream"), message=question)
            self.assertIn("请略去", refused["reply"])
        events, done = self.turn(handler, message="怎么读论文？")
        self.assertNotRegex(json.dumps(events, ensure_ascii=False), "fake@|13800|001234|20k")
        self.assertIn("再复盘", done["reply"])
        self.assertEqual(events[-2]["type"], "guardrail_notice")
        self.assertEqual(events[-2]["payload"]["corrected_reply"], done["reply"])

    def test_offline_http_failure_and_partial(self):
        def timeout(_):
            raise httpx.ReadTimeout("test")

        for handler in (None, timeout, lambda _: httpx.Response(503)):
            _, done = self.turn(handler, message="查苏大计算机视觉课题组")
            self.assertEqual(done["backend_mode"], "offline_hybrid")
            self.assertIn("[E1]", done["reply"])
            self.assertTrue(done["evidence"])

        class Partial(httpx.AsyncByteStream):
            async def __aiter__(self):
                yield _packet({"content": STUDY}).encode()
                raise httpx.ReadTimeout("test")

        events, done = self.turn(lambda _: httpx.Response(200, stream=Partial()), message="怎么学？")
        self.assertEqual(done["reply"], STUDY)
        self.assertEqual(done["backend_mode"], "cloud_api")
        self.assertIn("error", [e["type"] for e in events])
