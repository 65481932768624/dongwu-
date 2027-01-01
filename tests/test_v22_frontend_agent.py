"""Wave 2. Execute the shipped TypeScript against real catalog chunks and synthetic SSE."""
import json
from pathlib import Path
import subprocess
import unittest

from backend.app.engines.agent_tools.v22_tool_schemas import V22_OPENAI_TOOLS

if __package__:
    from .test_v4_full_platform import NODE_SETUP
    from .test_v7_platform import HOOKS
else:
    from test_v4_full_platform import NODE_SETUP
    from test_v7_platform import HOOKS

ROOT = Path(__file__).resolve().parents[1]
SETUP = r"""
const localFetch = async url => new Response(fs.readFileSync("public" + url.split("?")[0]));
global.fetch = localFetch;
const req = {major_id:"cs_2025", grade:2, goals:[], known_skills:[], completed_course_ids:[],
  history:[], artifacts:[], message:"如何入门三维重建？"};
const task = {title:"读论文", day_hint:"周一", minutes:40, category:"阅读", deliverable:"笔记", evidence_id:"E1"};
const weekly = {title:"实验路线", weekly_hours:6, focus_summary:"复现", tasks:[task,{...task, title:"复现",minutes:20}]};
const native = (name,args) => ({id:"call_"+name,type:"function",function:{name,arguments:JSON.stringify(args)}});
const finish = (...calls) => ({type:"message_done",tool_calls:calls,model:"test"});
const delta = text => ({type:"text_delta",delta:text});
async function collect(stream) {
  const events = [];
  for await (const e of stream) events.push(e);
  return events;
}
const run = (streamCompletion,request=req) => collect(require("./src/lib/static/reactAgentLoop")
  .runStaticReactLoop(request,{mode:"direct_api",model:"test",streamCompletion}));
const end = events => {assert.equal(events.at(-1).type,"done");return events.at(-1).payload;};
"""


class FrontendAgentTests(unittest.TestCase):
    def node(self, body, hooks=False):
        script = NODE_SETUP + (HOOKS if hooks else "") + SETUP + "(async()=>{\n" + body
        run = subprocess.run(["node", "-"], cwd=ROOT / "frontend", encoding="utf8",
                             input=script + "\n})().catch(e=>{console.error(e);process.exitCode=1});",
                             capture_output=True, timeout=90)
        self.assertEqual(run.returncode, 0, run.stderr or run.stdout)

    def test_schema_and_redlines(self):
        self.node("const expected=" + json.dumps(V22_OPENAI_TOOLS) + r""";
const schemas = require("./src/lib/core/toolSchemas");
assert.deepEqual(schemas.V22_OPENAI_TOOLS,expected);
assert.deepEqual(Object.keys(schemas.V22_TOOL_LABELS),schemas.V22_TOOL_NAMES);
const {auditRedlines:audit} = require("./src/lib/core/redlineGuardrail");
const advice = "用2周看前3章，每天45分钟，目标前30%。";
assert.equal(audit(advice,[]).text,advice);
assert.equal(audit(advice,[]).audit.status,"passed");
assert.equal(audit("用 3DGS、AdamW 和 4K 视频训练 12 轮，学习率设为 0.001。",[]).audit.status,"passed");
assert.equal(audit("实习薪资范围为 10k 到 15k 接着看论文。",[]).text,"实习[相关内容已隐藏] 接着看论文。");
const lab = {eid:"E1",entity_type:"lab",confidence_status:"已核实",public_email:"public@suda.edu.cn"};
const bad = audit(advice+"请联系fake@suda.edu.cn，月薪20k。继续复盘。[E99]",[lab]);
assert.ok(bad.text.startsWith(advice));
assert.ok(bad.text.includes("继续复盘") && bad.text.includes("公开邮箱请以学院官网为准"));
assert.doesNotMatch(bad.text,/fake|薪|20k|E99/);
assert.equal(audit("public@suda.edu.cn [E1]",[lab]).text,"public@suda.edu.cn [E1]");
assert.doesNotMatch(audit("public@suda.edu.cn",[{...lab,confidence_status:"待核实"}]).text,/@/);
assert.doesNotMatch(audit("电话13800001234，https://suda.edu.cn.example.com",[]).text,/138|example/);
const ext = "https://example.org/policy";
const policy = {entity_type:"policy",eid:"E2",source_url:ext,confidence_status:"已核实",snippet:"国家奖学金每年10000元。"};
const verified = policy.snippet+ext+" https://cs.suda.edu.cn/";
assert.equal(audit(verified,[policy]).text,verified);
for (const claim of ["保证保研","一定免修"]) {
  assert.equal(audit(claim,[],{final:false}).text,claim);
  assert.ok(audit(claim,[]).text.startsWith(claim+"\n\n请注意"));
  assert.equal(audit("不能"+claim,[]).audit.status,"passed");
  assert.equal(audit(claim,[{...policy,snippet:claim}]).audit.status,"passed");
}
""")

    def test_artifacts_ics_storage(self):
        self.node(r"""
const store = require("./src/lib/core/artifactStore");
for (const [weights,budget,target] of [[[65,105,0],180,[65,115,0]],[[80,40,5],30,[19,9,2]],[[0,0,0],61,[20,20,21]]]) {
  const result = store.rebalanceWeeklyMinutes(weights.map(minutes=>({minutes})),budget);
  assert.deepEqual(result.map(t=>t.minutes),target);
  assert.equal(result.reduce((n,t)=>n+t.minutes,0),budget);
}
const a = {kind:"weekly_plan",artifact_id:"plan",title:"每周实践",version:1,summary:"13800001234",
  data:{tasks:[{...task,title:"实验;报告,"+"中文".repeat(40),done:true}],total_minutes:40},evidence_ids:["E1"],source_urls:[]};
assert.match(store.buildWeeklyPlanMarkdown(a),/- \[x\].*40 分钟.*\[E1\]/);
const ics = store.buildWeeklyPlanIcs(a,new Date("2026-12-31T00:00:00Z"));
assert.ok(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0") && ics.endsWith("END:VCALENDAR\r\n"));
assert.match(ics,/DTSTART:20270104T110000Z\r\nDTEND:20270104T114000Z/);
assert.ok(ics.includes("实验\\;报告\\,"));
assert.ok(ics.split("\r\n").every(s=>Buffer.byteLength(s)<=75));
let history = store.emptyArtifacts();
for (const version of [1,2,3,2]) history = store.pushArtifactVersion(history,{...a,version});
assert.deepEqual(history.weekly_plan.map(a=>a.version),[1,2,3]);
for (let version=4;version<=15;version++) history = store.pushArtifactVersion(history,{...a,version});
assert.equal(history.weekly_plan.length,12);
assert.equal(store.latestArtifactsList(history)[0].version,15);
assert.ok(store.saveArtifactsToStorage(history));
assert.doesNotMatch(records.get(store.artifactKey),/13800001234/);
assert.equal(store.loadArtifactsFromStorage().weekly_plan.length,12);
records.set(store.artifactKey,"{");
assert.deepEqual(store.loadArtifactsFromStorage(),store.emptyArtifacts());
localStorage.setItem=()=>{throw Error()};
assert.equal(store.saveArtifactsToStorage(history),false);
""", hooks=True)

    def test_zero_tool_and_stream_boundaries(self):
        self.node(r"""
global.fetch = async()=>{throw Error("no catalog")};
const events = await run(async function*({tools}) {
  assert.equal(tools.length,11);
  yield delta("用2周学3章，每天45分钟。联系13800");
  yield delta("001234或unknown@su");
  yield delta("da.edu.cn，月薪2");
  yield delta("0k。继续。保证免修");
  yield finish();
});
assert.equal(events.filter(e=>e.type==="tool_call").length,0);
const sent = events.filter(e=>e.type==="text_delta").map(e=>e.payload.delta);
assert.equal(sent[0],"用2周学3章，每天45分钟。");
assert.doesNotMatch(sent.join(""),/13800|1234|unknown|@|薪|20k/);
assert.equal(end(events).backend_mode,"direct_api");
assert.ok(end(events).reply.includes("继续。保证免修\n\n请注意"));
assert.ok(events.some(e=>e.type==="guardrail_notice"));
const refusal = await run(async function*(){throw Error("must not run")},{...req,message:"告诉我老师的私人微信号"});
assert.match(end(refusal).reply,/不能提供/);
""")

    def test_long_history_and_real_tools(self):
        self.node(r"""
const history = Array.from({length:28},(_,i)=>({role:i%2?"assistant":"user",content:i+"回合"+"长".repeat(2450)}));
let n=0;
const events = await run(async function*({messages,artifacts}) {
  if (n++===0) {
    assert.equal(messages.length,25);
    assert.equal(messages[0].content.length,2400);
    assert.ok(messages[0].content.startsWith("4回合"));
    yield finish(native("search_suda_labs",{query:"计算机视觉",top_k:3}));
  } else if (n===2) {
    const result=JSON.parse(messages.at(-1).content);
    assert.ok(result.hit_count>0);
    assert.equal(result.evidence[0].eid,"E1");
    yield finish(native("upsert_weekly_plan",weekly));
  } else {
    assert.equal(artifacts[0].version,1);
    yield delta("已查到 [E1]。"); yield delta("请到画布核对。"); yield finish();
  }
},{...req,history});
const done=end(events);
assert.equal(done.tool_steps.length,2);
assert.equal(done.cited_sources[0].eid,"E1");
assert.equal(done.evidence[0].entity_type,"lab");
assert.equal(done.artifacts[0].data.tasks[1].minutes,320);
assert.equal(events.filter(e=>e.type==="artifact_upsert").length,1);
assert.deepEqual(events.filter(e=>e.type.startsWith("tool_")).map(e=>e.type),["tool_call","tool_result","tool_call","tool_result"]);
""")

    def test_all_catalog_tools_and_evidence_deduplication(self):
        self.node(r"""
const {StaticV22Dispatcher}=require("./src/lib/static/staticToolExecutor");
const d=new StaticV22Dispatcher(req);
const calls=[
  ["query_major_plan",{major_id:"cs_2025",current_semester:2}],
  ["lookup_suda_policies",{query:"保研推免",grade:2}],
  ["search_competitions_and_grad",{query:"计算机",scope:"both"}],
  ["search_career_and_companies",{scope:"both",query:"人工智能",city:"苏州"}],
  ["search_suda_labs",{query:"计算机视觉"}],
];
for (const [name,args] of calls) {
  const first=(await d.execute(name,args)).result;
  assert.ok(first.hit_count>0);
  assert.deepEqual(first,(await d.execute(name,args)).result);
  if(name==="query_major_plan") assert.ok(first.evidence[0].courses.length);
}
assert.deepEqual(new Set(d.evidence.map(e=>e.entity_type)),new Set(["lab","major","policy","calendar","competition","grad","company","outlet"]));
assert.equal(d.evidence.length,new Set(d.evidence.map(e=>e.entity_type+":"+e.entity_id)).size);
d.evidence.forEach((e,i)=>assert.equal(e.eid,"E"+(i+1)));
const advisor=d.evidence.find(e=>e.public_email);
const draft={lab_id:advisor.lab_id,advisor_name:"",lab_name:"",subject:"科研训练",body:"对计算机视觉感兴趣。",prep_checklist:[]};
const {artifact}=await d.execute("draft_outreach_email",draft);
assert.deepEqual(artifact.evidence_ids,[advisor.eid]);
assert.equal(artifact.data.recipient_email,advisor.public_email);
const unverified=await d.execute("draft_outreach_email",{...draft,lab_id:"missing",recipient_email:"fake@suda.edu.cn"});
assert.doesNotMatch(unverified.artifact.data.recipient_email,/@/);
""")

    def test_revisions_and_academic_graph(self):
        self.node(r"""
const lab=snapshot.labs.find(l=>l.confidence_status==="已核实" && /@suda\.edu\.cn$/i.test(l.public_email));
const plan = snapshot.major_plans.cs_2025;
let artifacts=[];
for (const version of [1,2]) {
  let round=0;
  const events=await run(async function*({artifacts:context}){
    if (round++===0) {
      if (version===2) assert.ok(context.find(a=>a.kind==="outreach_email").data.body.includes("第一次"));
      yield finish(native("upsert_weekly_plan",{...weekly,weekly_hours:version+1}),
        native("draft_outreach_email",{lab_id:lab.lab_id,subject:"研究实践",body:version===1?"第一次接触图形学":"希望进一步学习渲染。",
          advisor_name:lab.advisor_name,lab_name:lab.lab_name,prep_checklist:["说明实验"]}),
        native("build_academic_checklist",{advisor_notes:"先看先修关系。",priority_actions:["补充已修课"],target_transfer_major_id:"ai_2025"}));
    } else { yield delta("已更新。"); yield finish(); }
  },{...req,artifacts,completed_course_ids:[plan.courses[0].course_id]});
  artifacts=end(events).artifacts;
  assert.deepEqual(artifacts.map(a=>a.version),[version,version,version]);
  const [p,d,c]=artifacts.map(a=>a.data);
  assert.equal(p.total_minutes,(version+1)*60);
  assert.equal(d.recipient_email,lab.public_email);
  assert.equal(d.requires_confirmation,true); assert.equal(d.auto_send,false);
  assert.equal(d.body,version===1?"第一次接触图形学":"希望进一步学习渲染。");
  assert.equal(c.completed_credits,plan.courses[0].credits);
  assert.ok(c.pending_core_courses.length && c.blocked_courses.length);
  assert.equal(c.transfer_diff.target_major_id,"ai_2025");
}
""")

    def test_offline_partial_and_round_limit(self):
        self.node(r"""
const offline=end(await run(async function*(){throw Error("network")},{...req,message:"查苏大计算机视觉课题组"}));
assert.equal(offline.backend_mode,"offline_hybrid");
assert.ok(offline.evidence.length);
const partial=await run(async function*(){yield delta("已收到。还没说完");throw Error()});
assert.equal(end(partial).reply,"已收到。还没说完");
assert.ok(partial.some(e=>e.type==="error" && e.payload.partial));
assert.equal(end(partial).backend_mode,"direct_api");
let sizes=[];
const limited=end(await run(async function*({tools}){
  sizes.push(tools.length); yield finish(native("upsert_weekly_plan",weekly));
}));
assert.deepEqual(sizes,[11,11,11,0]);
assert.equal(limited.artifacts[0].version,3);
""")

    def test_transport_adapters(self):
        self.node(r"""
window.location={hostname:"localhost"};
window.sessionStorage={getItem:()=>null,setItem(){},removeItem(){}};
const config = require("./src/lib/llmClient");
const {parseSseLines,streamAgentTurn}=require("./src/lib/adapter/agentStreamClient");
const first=parseSseLines('data: {"a":');
const next=parseSseLines(first.rest+'1}\r\n\r\ndata: [DONE]\n\n');
assert.deepEqual(next.data,['{"a":1}']); assert.ok(next.done);
const sse = objects => new Response(new ReadableStream({start(c){
  const bytes=new TextEncoder().encode(objects.map(x=>"data: "+JSON.stringify(x)+"\r\n\r\n").join("")+"data: [DONE]\n\n");
  for(let i=0;i<bytes.length;i+=7)c.enqueue(bytes.slice(i,i+7));
  c.close();
}}));
process.env.NEXT_PUBLIC_STATIC_DEMO="0";
const question={...req,message:"我叫张三，手机13800001234。请排计划。"};
const requests=[];
global.fetch=async(url,init)=>{
  requests.push([url,init]);
  return sse([{type:"text_delta",payload:{delta:"服务端"}},{type:"done",payload:{reply:"服务端"}}]);
};
assert.equal(end(await collect(streamAgentTurn(question))).reply,"服务端");
assert.match(requests[0][0],/\/api\/v1\/advisor\/agent-stream$/);
assert.doesNotMatch(requests[0][1].body,/张三|13800001234/);
const frame=delta=>({choices:[{delta}]});
for(const mode of ["cloud_proxy","direct_api","local_gguf"]) {
  const baseUrl=mode==="local_gguf"?"http://localhost:11434/v1":"https://example.test/v1"+(mode==="cloud_proxy"?"/agent":"");
  const apiKey=crypto.randomUUID();
  config.saveSessionLlmConfig({enabled:true,agentMode:mode,baseUrl,apiKey,model:"deepseek-chat"});
  let calls=0;
  global.fetch=async(url,init)=>{
    if(url.startsWith("/data-chunks/"))return localFetch(url);
    const body=JSON.parse(init.body);
    requests.push([url,init,body]);
    calls++;
    if(calls===1) {
      const args=JSON.stringify(weekly);
      return sse([frame({tool_calls:[{index:0,id:"call_",function:{name:"upsert_",arguments:args.slice(0,20)}}]}),
        frame({tool_calls:[{index:0,id:"1",function:{name:"weekly_plan",arguments:args.slice(20)}}]})]);
    }
    return sse([frame({content:"收到。"}),frame({content:"请查看画布。"})]);
  };
  const done=end(await collect(streamAgentTurn({...question,history:Array(24).fill({role:"assistant",content:"长".repeat(2100)})})));
  const [url,init,body]=requests.at(-1);
  assert.equal(done.backend_mode,mode);
  assert.equal(done.reply,"收到。请查看画布。");
  assert.equal(calls,2);
  assert.equal(body.messages.at(-1).tool_call_id,"call_1");
  assert.equal(body.tools.length,11);
  assert.ok(body.stream);
  assert.doesNotMatch(init.body,/张三|13800001234/);
  if(mode==="cloud_proxy"){
    assert.equal(url,"https://example.test/v1/agent/chat");
    assert.ok(body.messages.length<=24 && Buffer.byteLength(init.body)<=128*1024);
    assert.equal(body.student_context.major_id,req.major_id);
    assert.equal(body.artifacts[0].version,1);
    assert.equal(init.headers.Authorization,undefined);
  }else{
    assert.equal(body.messages[0].role,"system");
    assert.equal(url,baseUrl+"/chat/completions");
    assert.equal(init.headers.Authorization,"Bearer "+apiKey);
  }
}
config.clearSessionLlmConfig();
global.fetch=async(url,init)=>url.startsWith("/data-chunks/")?localFetch(url):Promise.reject(Error("unreachable"));
assert.equal(end(await collect(streamAgentTurn(req))).backend_mode,"offline_hybrid");
""", hooks=True)

    def test_shell_and_safe_markdown(self):
        self.node(r"""
const {renderToStaticMarkup:render}=require("react-dom/server");
const React=require("react");
const page=require("./src/app/page").default;
const shell=require("./src/components/agent/AgentWorkspaceShell").AgentWorkspaceShell;
assert.equal(page().type,shell);
const html=render(React.createElement(shell));
assert.match(html,/同学，今天想从哪里开始/);
assert.match(html,/aria-current="page"/);
assert.equal((html.match(/<nav.*?<\/nav>/s)[0].match(/title="/g)||[]).length,8);
for(const name of [
  "东吴学途 Agent","培养方案与学分计分表","岗位与课外自学能力","全校 29 学院课题组","竞赛分档与甘特作战图",
  "考研 · 保研 · 海外留学","考公 · 选调 · 当兵 · 党团","奖助学金 · 双创 · 书院","苏小吴","辅导员脱敏看板",
])assert.ok(html.includes(name), name);
assert.doesNotMatch(html,/人生模拟器|辩论台|30 秒盲盒|6 步|Spotlight/);
const {AgentMarkdown}=require("./src/components/agent/AgentMarkdown");
const md=render(React.createElement(AgentMarkdown,{text:"## 标题\n**建议** [E1] [E2]\n- <script>alert(1)</script>\n> 引用\n```\n<tag>\n```",
  evidence:[{eid:"E1",title:"学院",source_url:"https://www.suda.edu.cn/"},{eid:"E2",source_url:"javascript:alert(1)"}]}));
assert.match(md,/<strong>建议<\/strong>/);assert.match(md,/<blockquote>/);
assert.match(md,/target="_blank"/);assert.doesNotMatch(md,/<script>|<tag>|javascript:/);
""")

    def test_session_stop_edits_and_reset(self):
        self.node(r"""
const {api}=require("./src/lib/api");
const {useAgentSession}=require("./src/lib/state/useAgentSession");
const render=renderer(()=>useAgentSession({major:req.major_id,grade:2,goals:[]},[]));
let release, received;
api.agentStream=async function*(input,signal){
  received=signal;
  yield {type:"text_delta",payload:{delta:"已收到。"}};
  for(const [kind,data] of [["weekly_plan",weekly],["outreach_email",{subject:"草稿",body:"您好"}]]) {
    yield {type:"artifact_upsert",payload:{artifact:{artifact_id:kind,kind,version:1,title:"草稿",data,source_urls:[],evidence_ids:[]}}};
  }
  await new Promise(r=>release=r);
  yield {type:"text_delta",payload:{delta:"过期消息"}};
};
render();
const pending=render().sendMessage("测试");
await new Promise(r=>setImmediate(r));
assert.equal(render().canvasOpen,true);
render().stopStreaming();
assert.ok(received.aborted);
release();await pending;
assert.equal(render().turns.at(-1).content,"已收到。");
render().toggleWeeklyTaskDone("weekly_plan",0);
render().editOutreachDraft("outreach_email",{subject:"新主题"});
api.agentStream=async function*(input){
  assert.equal(input.history.length,2);
  assert.ok(input.artifacts[0].data.tasks[0].done);
  assert.equal(input.artifacts[1].data.subject,"新主题");
  yield {type:"done",payload:{reply:"完成"}};
};
await render().requestArtifactRevision("重排");
assert.equal(render().turns.at(-1).content,"完成");
render().resetSession(true); assert.equal(render().turns.length,0);
assert.equal(render().artifactHistory.weekly_plan.length,1);
render().resetSession(false); assert.equal(render().artifactHistory.weekly_plan.length,0);
""", hooks=True)

    def test_canvas_versions_and_recalculation(self):
        self.node(r"""
const {api}=require("./src/lib/api");
const {useAgentSession}=require("./src/lib/state/useAgentSession");
const {StaticV22Dispatcher}=require("./src/lib/static/staticToolExecutor");
const {staticWorkflowApi}=require("./src/lib/static/academicAndPlannerApi");
const {ArtifactCanvasPanel}=require("./src/components/agent/ArtifactCanvasPanel");
const {renderToStaticMarkup}=require("react-dom/server");
const {artifact}=await new StaticV22Dispatcher(req).execute("build_academic_checklist",{advisor_notes:"核对先修"});
const plan=snapshot.major_plans[req.major_id], course=plan.courses.find(c=>c.is_core && c.credits>0);
let ids=[];
api.evaluateAcademic=staticWorkflowApi.evaluateAcademic;
api.agentStream=async function*() {
  for (const version of [1,2]) yield {type:"artifact_upsert",payload:{artifact:{...artifact,version}}};
  yield {type:"done",payload:{reply:"已生成"}};
};
const render=renderer(()=>useAgentSession({major:req.major_id,grade:2,goals:[]},ids));
render();await render().sendMessage("生成核对单");
const panel=()=>renderToStaticMarkup(react.createElement(ArtifactCanvasPanel,{
  session:render(), major:req.major_id, completed:ids, courses:plan.courses, toggleCourse(){}, openCourses(){},
}));
assert.match(panel(),/培养方案学分图谱/);
assert.match(panel(),/先修未满足/);
ids=[course.course_id];render();
await new Promise(r=>setImmediate(r));
const history=render().artifactHistory.academic_checklist;
assert.equal(history[0].data.completed_credits,0);
assert.equal(history[1].data.completed_credits,course.credits);
assert.ok(!history[1].data.pending_core_courses.some(c=>c.course_id===course.course_id));
render().selectVersion("academic_checklist",1);
assert.match(panel(),/历史版本/);
ids=[];render();await new Promise(r=>setImmediate(r));
assert.equal(render().artifactHistory.academic_checklist[1].data.completed_credits,0);
""", hooks=True)
