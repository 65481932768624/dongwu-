import type { AgentBackendMode, AgentTurnRequest, AgentTurnResponse, DecisionTradeoff, FollowUpCard,
  GoalType, SessionMemoryState, ToolTraceStep } from "@/types/api";
import type { AdvisorCatalog } from "@/types/advisorCatalog";
import { groundingCritic, type EvidenceItem } from "../core/groundingCritic";
import { cleanPayload } from "../privacy";
import { statedGrade, statedMajor, weeklyBudget } from "../staticIntent";
import { buildInterviewStepCatalog } from "./chunks";
import { executeTool, fallbackCalls, validateCall, type ToolCall } from "./hybridRag";
import { loadRagChunks } from "./ragChunks";

export interface AgentDriver {
  mode: AgentBackendMode;
  model: string;
  request: (stage: "plan" | "synthesize", payload: object) => Promise<Record<string, unknown>>;
}

const goals: Record<GoalType, RegExp> = {
  research_lab: /科研|进组|实验室|课题组/, direct_employment: /就业|实习|岗位|工作|求职/, postgrad_exam: /考研|408|研招|跨考/,
  postgrad_recommend: /保研|推免/, major_transfer: /转专业/, study_abroad: /留学/, civil_service: /考公|选调/,
  scholarship: /奖学金/, entrepreneurship: /创业/,
};
const questions: Record<string, [string, string, Array<[string, string, string | GoalType[]]>]> = {
  goals: ["你最想先验证哪条路？", "目标会改变我优先查的材料。", [
    ["lab","进组做科研",["research_lab"]], ["job","找实习和岗位",["direct_employment"]],
    ["grad","准备考研",["postgrad_exam"]], ["compare","科研和就业都看看",["research_lab","direct_employment"]]]],
  weekly_hours: ["每周能稳定腾出多少时间？", "我会按这段时间安排一个能做完的小任务。", [
    ["light","每周 3 小时","3小时"], ["regular","每周 6 小时","6小时"], ["deep","每周 10 小时","10小时"]]],
  academic_pace: ["更想按哪种节奏试一试？", "先选可承受的投入，再决定是否深入。", [
    ["steady","先稳住课内","课内优先"], ["project","做一个小项目","项目优先"]]],
};
type Slot = FollowUpCard["target_slot"];
const slots = Object.keys(questions) as Slot[];
const negative = /(?:不会|没学过|没有学过|没掌握|不想|不考虑|不打算|避开|排斥|讨厌|排除|不要)\s*((?:(?!但是|但|只想|而是|不过|我会|想要)[^，。？！,.;；!?\n]){1,48})/g;
const toolGoals: Partial<Record<ToolCall["name"], GoalType>> = {
  search_grad_programs:"postgrad_exam", search_labs_hybrid:"research_lab",
  search_outlets_hybrid:"direct_employment", search_companies_hybrid:"direct_employment",
};
function canAsk(m: SessionMemoryState, slot: Slot) {
  return (slot === "goals" ? !m.goals.length : !m[slot]) && !m.asked_slots?.includes(slot) && !m.skipped_slots?.includes(slot);
}

function card(slot: Slot): FollowUpCard {
  const [question,reason,options] = questions[slot];
  return { card_id: slot, question, reason, target_slot: slot, allow_custom_input: true,
    options: options.map(([option_id,label,value]) => ({ option_id,label,prompt_text:label,slot_patch:{ [slot]: value } })) };
}

export function cleanRequest(req: AgentTurnRequest): AgentTurnRequest {
  return cleanPayload(req);
}

function merge(req: AgentTurnRequest, data: AdvisorCatalog): SessionMemoryState {
  const msg = req.message.replace(negative,"，");
  const selected = slots.flatMap(s => card(s).options).find(o => o.option_id === req.selected_option_id);
  const old = { ...req.session_memory, ...(!req.force_skip_clarify && selected?.slot_patch) };
  const union = <T,>(a: T[] = [], b: T[], limit: number) => Array.from(new Set([...a, ...b])).slice(-limit);
  const hours = msg.match(/(?:每周|一周|周末)\s*(\d{1,2})\s*(?:个?小时|h)/i);
  const identity = msg.match(/(?:^|[，,。；;\s])(?:我(?:是|学(?!过|会)|读)|就读|本人|专业[是为:：]|大[一二三四五1-5])[^，,。；;]*/)?.[0];
  const major = identity && statedMajor(identity.split(/想|了解|咨询|转专业|转到|转入|跨考|打算|朋友|同学的/)[0], data, true);
  const positive = (Object.keys(goals) as GoalType[]).filter(k => goals[k].test(msg));
  const learned = Array.from(msg.matchAll(/(?:会|掌握|学过|用过|擅长)\s*(?:一点)?\s*([a-zA-Z+#0-9]+|数据分析|剪辑|绘画|写作)/g), x => x[1]);
  const excluded = union(old.excluded_preferences?.filter(x => !positive.some(g => goals[g].test(x))
    && !learned.some(skill => skill.toLowerCase() === x.toLowerCase())),
    Array.from(req.message.matchAll(negative), x => x[1].trim()),12);
  const prefs = excluded.join(" ").toLowerCase();
  const m: SessionMemoryState = {
    major_id: (major && major.major_id) || old.major_id || req.major_id || "",
    grade: statedGrade(msg,data.advisor.supplement_rules) || old.grade || req.grade || 1,
    goals: union(old.goals?.length ? old.goals : req.goals, positive, 9).filter(g => !goals[g].test(prefs)),
    known_skills: union(old.known_skills, learned, 24).filter(w => w.trim() && !prefs.includes(w.toLowerCase())),
    interests: union(old.interests, msg.match(/深度学习|智能体|大模型|agent|机器学习|计算机视觉|自然语言处理|数据分析|机器人|设计|数学建模|(?:喜欢|感兴趣的)[^，。]{1,12}/gi) || [],16),
    excluded_preferences: excluded,
    asked_slots: union([], (old.asked_slots ?? []).filter(s => Object.hasOwn(questions,s)), 3),
    skipped_slots: union([], (old.skipped_slots ?? []).filter(s => Object.hasOwn(questions,s)), 3),
    special_concerns: union(old.special_concerns, msg.match(/挂科|绩点|跨专业|家庭困难|时间紧|零基础/g) || [],12),
    weekly_hours: hours ? hours[1]+"小时" : weeklyBudget(msg,data) || old.weekly_hours || "", academic_pace: old.academic_pace || "",
    clarify_rounds_used: old.clarify_rounds_used || 0,
  };
  let target = selected ? Object.keys(selected.slot_patch)[0] as Slot : req.target_slot;
  if (req.force_skip_clarify) {
    target ??= (m.asked_slots as Slot[]).slice().reverse().find(s => !m.skipped_slots!.includes(s) &&
      (s === "goals" ? !m.goals.length : !m[s])) ?? slots.find(s => canAsk(m,s));
    if (target) m.skipped_slots = union(m.skipped_slots,[target],3);
  } else if (!selected) {
    if (target === "academic_pace" || /^(先稳住课内|做一个小项目)$/.test(msg)) {
      target = "academic_pace";
      m.academic_pace = req.message.slice(0,60);
    } else if (target === "weekly_hours" && !hours) m.weekly_hours = req.message.slice(0,40);
  }
  if (target) m.asked_slots = union(m.asked_slots,[target],3);
  if (hours) m.asked_slots = union(m.asked_slots,["weekly_hours"],3);
  return m;
}

const advice: Record<string, [string,string,string]> = {
  lab: ["想先验证科研兴趣","挑一篇论文，试着复现其中一个结果","先确认是否接收本科生，别把研究方向当作招募公告"],
  outlet: ["希望尽早积累作品","对照必备技能做一个可演示的小项目","先核对学历偏好，别把工具清单当成录用标准"],
  competition: ["喜欢用比赛检验所学","先从一份往届赛题倒推分工","别错过校内选拔，认定规则以学院通知为准"],
  grad: ["准备比较报考方向","把初试科目与你已修的课逐项对照","跨考条件和科目以当年招生目录为准"],
  company: ["想把实习纳入课表","先用岗位关键词筛出对口实习","投递前查清通勤时间和当季开放岗位"],
  major: ["需要安排选课","先标出本学期核心课和先修关系","核对自己的入学年份和培养方案版本"],
  policy: ["需要核对申请条件","按原文列出材料和负责部门","学院细则可能不同，以当年通知为准"],
  calendar: ["担心错过节点","把准备工作写进本周日程","往年月份仅供参考，提交前再核对"],
  playbook: ["准备求职","按学科特点整理一版简历","先确认岗位要求再投入备考"],
};

function summarize(evidence: EvidenceItem[], memory: SessionMemoryState) {
  const picks = evidence.filter((e,i) => evidence.findIndex(p => p.entity_type === e.entity_type) === i).slice(0,4);
  if (picks.length === 1 && evidence[1]) picks.push(evidence[1]);
  const cards = picks.map(e => {
    const [fit_for,upside,risk_warning] = advice[e.entity_type];
    return { option_title:e.title.slice(0,80), fit_for, upside, risk_warning, evidence_ids:[e.eid] };
  });
  const lead = picks.length === 1 ? "先从这条线入手。" : "建议先挑一条路试一周，再看是否值得继续投入。";
  const time = /^[\d\s–~-]{1,10}小时(?:以内|以上)?$/.test(memory.weekly_hours) ? "按每周"+memory.weekly_hours+"安排，" : "";
  let task = cards[0]?.upside;
  if (["课内优先","先稳住课内"].includes(memory.academic_pace) || ["3小时","3 小时以内"].includes(memory.weekly_hours))
    task = "先从正在学的课程里找一个交叉点，写下一个能在课后验证的问题";
  else if (["项目优先","做一个小项目"].includes(memory.academic_pace) || ["10小时","7–12 小时","12 小时以上"].includes(memory.weekly_hours))
    task += "，再把过程和遇到的难点整理成一页复盘";
  const reply = !cards.length ? "按这些条件暂时没有查到对口条目。可以放宽一项限制，或告诉我具体的专业、校区和方向。" :
    [lead, ...picks.map(e => e.title+" ["+e.eid+"] · "+e.snippet.slice(0,115)),
      time+"这周可以"+task+"。"+cards[0].risk_warning+"。"].join("\n\n");
  return { cards, reply };
}

function routeMessage(req: AgentTurnRequest) {
  const refinement = /^(?:每周|一周|周末|每天)\s*\d+\s*(?:个?小时|h)$|^(?:先稳住课内|做一个小项目|按现有信息给我建议)$/i;
  if (req.target_slot === "weekly_hours" || req.target_slot === "academic_pace" || ["light","regular","deep","steady","project"].includes(req.selected_option_id || "") || refinement.test(req.message)) {
    const prior = req.history?.slice().reverse().find(t => t.role === "user" && !refinement.test(t.content.trim()));
    if (prior) return prior.content.slice(0,1200);
  }
  return req.message;
}
function isTradeoff(value: unknown): value is DecisionTradeoff {
  const c = value as DecisionTradeoff;
  return !!c && [c.option_title,c.fit_for,c.upside,c.risk_warning].every((v,i) =>
    typeof v === "string" && v.length <= [80,180,220,220][i]) && Array.isArray(c.evidence_ids) &&
    c.evidence_ids.length <= 6 && c.evidence_ids.every(x => typeof x === "string");
}

export async function agentTurn(input: AgentTurnRequest, driver?: AgentDriver, signal?: AbortSignal): Promise<AgentTurnResponse> {
  signal?.throwIfAborted();
  const req = cleanRequest(input), msg = req.message;
  const passed = JSON.stringify(input) === JSON.stringify(req) && !/\[已脱敏|\[相关内容已隐藏/.test(msg);
  const data = await buildInterviewStepCatalog();
  const m = merge(req, data);
  const steps: ToolTraceStep[] = [];
  function step(stage: ToolTraceStep["stage"], summary: string, fields: Partial<ToolTraceStep> = {}) {
    steps.push({ step_index: steps.length+1, stage, summary, status:"ok", tool_name:"", hit_count:0,
      latency_ms:0, arguments_preview:{}, ...fields });
  }
  step("guardrail_in", passed ? "已检查问题与会话记忆" : "已隐藏敏感信息", { status: passed ? "ok" : "repaired" });
  const out: AgentTurnResponse = {
    action_taken:"call_tools", reply:"", updated_memory:m, tool_trace:steps, guardrail_passed:passed,
    model_used:"offline_hybrid", backend_mode:"offline_hybrid", follow_up_cards:[], decision_tradeoffs:[],
    grounding_audit:{ status:"passed", critic_latency_ms:0, extra_llm_calls:0, checked_evidence_count:0, issues:[], guardrail_passed:passed },
    recommended_labs:[], recommended_outlets:[], recommended_competitions:[], recommended_directions:[], matched_companies:[],
    matched_graduate_programs:[], matched_playbook:null, module_links:[], action_roadmap:[], policy_cards:[], top_three_actions:[],
    follow_up_questions:[], understood_signals:[], excluded_notes:[], cited_sources:[],
  };
  const refuse = (): AgentTurnResponse => ({ ...out, action_taken:"refuse",
    reply:"我可以帮你核对公开的培养方案、科研方向和申请条件。请略去个人联系方式和商业报酬，告诉我想了解的岗位或专业。" });
  if (/相关内容已隐藏|私人电话|泄露|个人手机号|同学的学号|家庭住址/.test(msg)) return refuse();

  const payload = { message:msg, memory:m, history:req.history?.slice(-6), profile_context:req.profile_context };
  const started = performance.now();
  async function request(stage: "plan" | "synthesize", body: object): Promise<Record<string,unknown>> {
    signal?.throwIfAborted();
    if (!driver || driver.mode === "offline_hybrid") return {};
    const clean = cleanPayload(body);
    if (JSON.stringify(body) !== JSON.stringify(clean)) out.guardrail_passed = false;
    const result = await driver.request(stage, clean).catch(() => ({}));
    signal?.throwIfAborted();
    return result ?? {};
  }
  const raw = await request("plan", payload);
  const plan = (raw.plan || raw) as Record<string, unknown>;
  function allowed(call: ToolCall) {
    const goal = toolGoals[call.name];
    return !goal || !m.excluded_preferences.some(pref => goals[goal].test(pref));
  }
  const modelCalls: ToolCall[] = [];
  const repaired = new Set<ToolCall>();
  const calls = plan.action === "call_tools" && Array.isArray(plan.calls) && plan.calls.length <= 3 ? plan.calls : [];
  for (const value of calls) {
    const call = validateCall(cleanPayload(value),data);
    if (!call || !allowed(call)) continue;
    const a = call.arguments;
    if (JSON.stringify(a) !== JSON.stringify(value.arguments)) repaired.add(call);
    if (!Object.keys(a).length && !["query_major_plan","check_gpa_and_calendar"].includes(call.name)) a.query = msg;
    if (a.major_id === undefined && (a.query !== undefined || !Object.keys(a).length || call.name === "query_major_plan"))
      a.major_id = m.major_id;
    modelCalls.push(call);
  }
  const valid = modelCalls.length || ["clarify","refuse","direct_answer"].includes(String(plan.action));
  if (driver && valid) { out.backend_mode = driver.mode; out.model_used = driver.model; }
  const adjusted = repaired.size > 0 || modelCalls.length < calls.length;
  step("planner", !valid ? "按意图和槽位选路" : adjusted ? "已修正参数或忽略无效调用" : "已校验工具参数",
    { status:!valid ? "fallback" : adjusted ? "repaired" : "ok", latency_ms:Math.round(performance.now()-started) });
  if (plan.action === "refuse") return refuse();
  if (plan.action === "direct_answer") return { ...out, action_taken:"direct_answer", reply:"告诉我专业、目标和最纠结的选择，我会帮你核对校内依据。" };
  const requested = plan.target_slot as Slot;
  const missing = plan.action === "clarify" && slots.includes(requested) && canAsk(m,requested)
    ? requested : slots.slice(0,2).find(s => canAsk(m,s));
  const broad = /迷茫|没想好|不知道|怎么规划|没方向|都看看|纠结|怎么办|规划一下|^(你好|求建议|帮帮我|推荐一下|学业规划)[！。]?$/.test(msg);
  const specific = /课题组|岗位|企业|专业课|竞赛|奖学金|408|政策|日历|导师|实验室|时间|报名/.test(msg);
  if (!req.force_skip_clarify && m.clarify_rounds_used < 2 && !modelCalls.length && missing &&
      (plan.action === "clarify" || !specific && (broad || req.selected_option_id || m.clarify_rounds_used))) {
    m.clarify_rounds_used++;
    m.asked_slots!.push(missing);
    const c = card(missing);
    return { ...out, action_taken:"clarify", reply:c.reason, follow_up_cards:[c] };
  }
  const assets = await loadRagChunks();
  const embedding = Array.isArray(raw.query_embedding) && raw.query_embedding.length === 512 &&
    raw.query_embedding.every(Number.isFinite) ? raw.query_embedding as number[] : undefined;
  signal?.throwIfAborted();
  const active = modelCalls.length ? modelCalls : fallbackCalls(routeMessage(req).replace(negative,"，"),m,data).filter(allowed);
  const results = await Promise.all(active.map(c => validateCall(c,data) ? executeTool(c,data,assets,embedding) : undefined));
  signal?.throwIfAborted();
  const evidence: EvidenceItem[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < results.length; index++) {
    const r = results[index];
    if (!r) {
      step("tool_exec","已跳过无效检索条件",{status:"skipped",tool_name:active[index].name});
      continue;
    }
    const fields = r.fields;
    let policyIndex = 0;
    for (let i = 0; i < r.evidence.length; i++) {
      const e = r.evidence[i];
      const key = e.entity_type + ":" + e.entity_id;
      const policy = e.entity_type === "policy" ? fields.policy_cards?.[policyIndex++] : undefined;
      if (seen.has(key) || (e.entity_type === "playbook" && out.matched_playbook)) continue;
      seen.add(key);
      evidence.push({ ...e, eid:"E"+(evidence.length+1) });
      if (fields.recommended_labs?.[i]) out.recommended_labs.push(fields.recommended_labs[i]);
      if (fields.recommended_outlets?.[i]) out.recommended_outlets.push(fields.recommended_outlets[i]);
      if (fields.recommended_competitions?.[i]) out.recommended_competitions.push(fields.recommended_competitions[i]);
      if (fields.matched_graduate_programs?.[i]) out.matched_graduate_programs.push(fields.matched_graduate_programs[i]);
      if (fields.matched_companies?.[i]) out.matched_companies.push(fields.matched_companies[i]);
      if (policy) out.policy_cards.push(policy);
      if (e.entity_type === "playbook" && fields.matched_playbook) out.matched_playbook = fields.matched_playbook;
    }
    step("tool_exec",r.evidence.length ? "已查阅目录" : "没有匹配条目", { status:repaired.has(active[index]) ? "repaired" : "ok", tool_name:r.tool_name, hit_count:r.evidence.length, latency_ms:r.latency_ms });
  }
  step("hybrid_rerank","按关键词、概念和结构化条件融合排序",{ hit_count:evidence.length });
  out.cited_sources = evidence.map(e => ({ title:e.title,url:e.source_url,status:e.confidence_status,collected_at:e.collected_at }));
  const base = summarize(evidence,m);
  const t = performance.now();
  const draft: Record<string, unknown> = driver && modelCalls.length && evidence.length && assets.docs.length ?
    await request("synthesize", { ...payload, evidence:evidence.map(({public_email, ...item}) => item) }) : {};
  const generated = typeof draft.reply === "string" && draft.reply.trim() && draft.reply.length <= 1800;
  if (!generated) out.backend_mode = out.model_used = "offline_hybrid";
  step("synthesizer","根据本轮证据整理建议",{ status:generated ? "ok":"fallback", latency_ms: Math.round(performance.now()-t) });
  const cards = generated && Array.isArray(draft.decision_tradeoffs) && draft.decision_tradeoffs.length &&
    draft.decision_tradeoffs.every(isTradeoff) ? draft.decision_tradeoffs.slice(0,4) as DecisionTradeoff[] : base.cards;
  const parts = [generated ? String(draft.reply) : base.reply, ...cards.flatMap(c => [c.option_title,c.fit_for,c.upside,c.risk_warning]),
    cards.flatMap(c => c.evidence_ids.map(id => /^E\d+$/.test(id) ? "["+id+"]" : "[E0]")).join("")];
  const { audit,reply } = groundingCritic(parts.map(p => p.replace(/\x1e/g,"")).join("\x1e"), evidence, assets.docs, msg);
  const values = reply.split("\x1e");
  if (values.length !== parts.length) audit.status = "fallback_evidence";
  const fallback = audit.status === "fallback_evidence";
  out.grounding_audit = audit;
  audit.guardrail_passed = out.guardrail_passed && audit.guardrail_passed;
  out.guardrail_passed = audit.guardrail_passed;
  out.reply = fallback ? base.reply : values[0];
  out.decision_tradeoffs = fallback ? base.cards : cards.map((c,i) => ({
    option_title:values[i*4+1],fit_for:values[i*4+2],upside:values[i*4+3],risk_warning:values[i*4+4],
    evidence_ids:c.evidence_ids.filter(id => evidence.some(e => e.eid === id)),
  }));
  step("critic","已反查本轮证据",{ latency_ms:Math.round(audit.critic_latency_ms),status:fallback?"fallback":audit.issues.length?"repaired":"ok" });
  out.top_three_actions = out.decision_tradeoffs.slice(0,3).map(c => c.upside);
  out.understood_signals = m.interests;
  out.excluded_notes = m.excluded_preferences;
  const next = slots.slice(1).find(s => canAsk(m,s));
  if (!req.force_skip_clarify && next && m.clarify_rounds_used < 2) {
    m.asked_slots!.push(next);
    out.follow_up_cards = [card(next)];
  }
  return out;
}
