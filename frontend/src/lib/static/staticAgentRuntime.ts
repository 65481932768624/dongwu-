import type { AgentBackendMode, AgentTurnRequest, AgentTurnResponse, CalendarEvent, DecisionTradeoff, FollowUpCard,
  GoalType, MajorPlan, SessionMemoryState, ToolTraceStep } from "@/types/api";
import type { AdvisorCatalog } from "@/types/advisorCatalog";
import { buildTurnActionProposals } from "../core/actionProposals";
import { groundingCritic, type EvidenceItem } from "../core/groundingCritic";
import { approvedBridges } from "../core/conceptSynonyms";
import { cleanPayload } from "../privacy";
import { statedGrade, statedMajor, weeklyBudget } from "../staticIntent";
import { buildInterviewStepCatalog, loadMajorPlan } from "./chunks";
import { getMajorGuide, resolveDynamicChips } from "./dynamicGuide";
import { categories, context, countFor, exactHours, extractQueryTerms, extractCampus, dropTopic, interests, negative, positiveText, slotOnly, topics, verifyClaim } from "./turnContext";
import { executeTool, fallbackCalls, toolKinds, validateCall, type ToolCall, type ToolName } from "./hybridRag";
import { loadRagChunks } from "./ragChunks";

export interface AgentDriver {
  mode: AgentBackendMode;
  model: string;
  request: (stage: "plan" | "synthesize", payload: object, timeoutMs?: number) => Promise<Record<string, unknown>>;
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
  const input = cleanPayload(req);
  const m = input.session_memory;
  if (m) {
    m.active_query_terms = boundedTerms(m.active_query_terms);
    m.active_interests = boundedTerms(m.active_interests,16);
    m.excluded_terms = boundedTerms(m.excluded_terms);
    m.known_skills = boundedTerms(m.known_skills,24);
    m.active_topic = m.active_topic?.slice(0,240);
  }
  if (Array.isArray(input.completed_course_ids)) {
    input.completed_course_ids = input.completed_course_ids
      .filter((cid): cid is string => typeof cid === "string" && /^[A-Za-z0-9_.-]{1,48}$/.test(cid.trim()))
      .map((cid) => cid.trim())
      .slice(0, 120);
  }
  input.guide_mode = Boolean(input.guide_mode);
  return input;
}

function boundedTerms(values: string[] = [], limit = 12) {
  const clean = new Map<string,string>();
  for (const raw of values) {
    if (typeof raw !== "string") continue;
    const term = raw.normalize("NFKC").trim().replace(/\s+/g," ");
    if (/^[\u3400-\u9fffA-Za-z0-9 .+#/_-]{1,48}$/.test(term) && !clean.has(term.toLowerCase()))
      clean.set(term.toLowerCase(),term);
  }
  return Array.from(clean.values()).slice(-limit);
}

function merge(req: AgentTurnRequest, data: AdvisorCatalog, relation: string): SessionMemoryState {
  const msg = positiveText(req.message);
  const selected = slots.flatMap(s => card(s).options).find(o => o.option_id === req.selected_option_id);
  const old = { ...req.session_memory, ...(!req.force_skip_clarify && selected?.slot_patch) };
  if (relation === "new_topic") Object.assign(old,{active_campus:"", excluded_terms:[], top_k:null, open_to_cross_majors:null});
  if (relation === "correction") old.interests = old.interests?.filter(s => !old.active_interests?.includes(s));
  if (relation === "correction" || relation === "new_topic") Object.assign(old,{ active_goals:[], active_interests:[], active_query_terms:[], active_topic:"", last_shown_entities:[],
    asked_slots:[], skipped_slots:[], clarify_rounds_used:0 });
  const union = <T,>(a: T[] = [], b: T[], limit: number) => Array.from(new Set([...a, ...b])).slice(-limit);
  const hours = exactHours(msg);
  const budget = weeklyBudget(msg,data);
  const found = msg.match(interests) ?? [];
  const queryTerms = extractQueryTerms(msg);
  const previous = boundedTerms(req.session_memory?.active_query_terms);
  if (queryTerms.length && previous.length && !/保留|以及|还要|同时|加上|也看|加个/.test(msg) &&
      !previous.some(w=>msg.toLowerCase().includes(w.toLowerCase()))) {
    old.active_query_terms = [];
    old.active_interests = [];
  }
  const denied = [...Array.from(req.message.matchAll(negative)),...Array.from(req.message.matchAll(dropTopic))];
  const restored = new Set(queryTerms.map(t=>t.toLowerCase()));
  const excludedTerms = boundedTerms([...(old.excluded_terms ?? []), ...denied.flatMap(m=>extractQueryTerms(m[1]))])
    .filter(w=>!restored.has(w.toLowerCase()));
  const blocked = new Set(excludedTerms.map(t=>t.toLowerCase()));
  const mergedQueryTerms = boundedTerms([...(old.active_query_terms ?? []),...queryTerms]).filter(t=>!blocked.has(t.toLowerCase()));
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
    goals: union(old.goals?.length ? old.goals : req.goals, positive, 9).filter(g => !goals[g].test(prefs) && !excluded.includes("no_"+g)),
    known_skills: boundedTerms(union(old.known_skills, learned, 24),24).filter(w => w.trim() && !prefs.includes(w.toLowerCase())),
    interests: union(old.interests,found,16),
    active_topic: (categories(msg).length || found.length || queryTerms.length || !old.active_topic && !slotOnly.test(msg)) ? msg.slice(0,240) : old.active_topic,
    active_goals: union(old.active_goals,positive,9).filter(g => !goals[g].test(prefs) && !excluded.includes("no_"+g)),
    active_interests: boundedTerms(union(old.active_interests,found,16),16),
    active_query_terms: mergedQueryTerms,
    active_campus: /不限校区|所有校区|校区不限/.test(msg) ? "" : extractCampus(msg) || extractCampus(old.active_campus || ""),
    excluded_terms:excludedTerms,
    open_to_cross_majors: req.message.includes("跨专业") ? !/(?:不要|不考虑|不看|排除|不)跨专业/.test(req.message) : old.open_to_cross_majors ?? null,
    top_k: countFor(msg,topics.lab) ?? (old.top_k && Number.isInteger(old.top_k) && old.top_k>=1 && old.top_k<=5 ? old.top_k : null),
    last_shown_entities:old.last_shown_entities?.slice(0,8) ?? [],
    weekly_hours_num: hours ?? (budget ? null : old.weekly_hours ? exactHours(old.weekly_hours) : old.weekly_hours_num ?? null),
    excluded_preferences: excluded,
    asked_slots: union([], (old.asked_slots ?? []).filter(s => Object.hasOwn(questions,s)), 3),
    skipped_slots: union([], (old.skipped_slots ?? []).filter(s => Object.hasOwn(questions,s)), 3),
    special_concerns: union(old.special_concerns, msg.match(/挂科|绩点|跨专业|家庭困难|时间紧|零基础/g) || [],12),
    weekly_hours: hours !== null ? hours+"小时" : budget || old.weekly_hours || "", academic_pace: old.academic_pace || "",
    clarify_rounds_used: old.clarify_rounds_used || 0,
  };
  let target = selected ? Object.keys(selected.slot_patch)[0] as Slot : req.target_slot;
  if (target !== "academic_pace" && !selected && !slotOnly.test(msg) && !req.force_skip_clarify) target = undefined;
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
  direction:["想试试这个方向","选择一项基础技能做个小练习","先确认先修知识和所需时间"],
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
  const time = /^[\d\s–~-]{1,10}小时(?:以内|以上)?$/.test(memory.weekly_hours) ? "按每周"+memory.weekly_hours+"安排，" : "";
  let task = cards[0]?.upside;
  if (["课内优先","先稳住课内"].includes(memory.academic_pace) || ["3小时","3 小时以内"].includes(memory.weekly_hours))
    task = "先从正在学的课程里找一个交叉点，写下一个能在课后验证的问题";
  else if (["项目优先","做一个小项目"].includes(memory.academic_pace) || ["10小时","7–12 小时","12 小时以上"].includes(memory.weekly_hours))
    task += "，再把过程和遇到的难点整理成一页复盘";
  const reply = !cards.length ? "按这些条件暂时没有查到对口条目。可以放宽一项限制，或告诉我具体的专业、校区和方向。" :
    [picks.some(e=>e.entity_type==="lab") && !picks.some(e=>e.entity_type==="lab" && e.match_level==="exact") ? "无直接命中。" : "",
      ...picks.map(e => (e.entity_type==="lab" ? (e.match_level==="exact" ? "直接命中" : e.match_level==="adjacent" ? "邻近方向" : "仅条件匹配")+" · " : "") + e.title+" ["+e.eid+"] · "+e.snippet.slice(0,115)),
      time+"这周可以"+task+"。"+cards[0].risk_warning+"。"].filter(Boolean).join("\n\n");
  const compare = picks.length > 1 && picks.some(e => !["policy","calendar","major"].includes(e.entity_type));
  return { cards:compare ? cards : [], reply };
}

function clarifyReply(text: string) {
  if (/保研|推免/.test(text) && /工作|就业|实习/.test(text))
    return "保研和就业可以先一起准备。稳住核心课，再用一个小项目试试自己喜不喜欢实际工作。";
  if (/换|改|转/.test(text)) return "想换方向时，先找一个能用上已有基础的小尝试，可以少走弯路。";
  if (/迷茫|纠结|不知道|没方向/.test(text)) return "暂时没想清楚很正常。我们先选一件试过就能知道是否喜欢的事。";
  return "我们先把目标缩小到这周能迈出的一步，再看下一步值不值得投入。";
}

function isTradeoff(value: unknown): value is DecisionTradeoff {
  const c = value as DecisionTradeoff;
  return !!c && [c.option_title,c.fit_for,c.upside,c.risk_warning].every((v,i) =>
    typeof v === "string" && v.length <= [80,180,220,220][i]) && Array.isArray(c.evidence_ids) &&
    c.evidence_ids.length <= 6 && c.evidence_ids.every(x => typeof x === "string");
}

export async function agentTurn(input: AgentTurnRequest, driver?: AgentDriver, signal?: AbortSignal): Promise<AgentTurnResponse> {
  signal?.throwIfAborted();
  const started = performance.now();
  const req = cleanRequest(input);
  const salary = req.message.includes("[相关内容已隐藏]");
  if (salary) req.message = req.message.replaceAll("[相关内容已隐藏]","").split(/[？?。！!；;\n]/)
    .map(p=>p.replace(/^[，,\s]+|[，,\s]+$/g,"")).filter(Boolean).join("。");
  const msg = req.message, prefix = salary ? "我不能提供商业报酬信息。\n\n" : "";
  const passed = !salary && JSON.stringify(input) === JSON.stringify(req) && !/\[已脱敏|\[相关内容已隐藏/.test(msg);
  const data = await buildInterviewStepCatalog();
  const {relation, routed, refs, history} = context(req);
  const m = merge(req, data, relation);
  const previousTerms = req.session_memory?.active_query_terms ?? [];
  if (previousTerms.length && !previousTerms.some(w=>m.active_query_terms?.some(t=>w.toLowerCase()===t.toLowerCase())))
    history.length = 0;
  const requestedKinds = refs.length ? refs.map(e=>e.entity_type) : categories(routed);
  if (!requestedKinds.length) requestedKinds.push(...categories(m.active_topic || ""));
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
    dynamic_chips:[], action_proposals:[],
    recommended_labs:[], recommended_outlets:[], recommended_competitions:[], recommended_directions:[], matched_companies:[],
    matched_graduate_programs:[], matched_playbook:null, module_links:[], action_roadmap:[], policy_cards:[], top_three_actions:[],
    follow_up_questions:[], understood_signals:[], excluded_notes:[], cited_sources:[],
  };
  const refuse = (): AgentTurnResponse => ({ ...out, action_taken:"refuse",
    reply:"我可以帮你核对公开的培养方案、科研方向和申请条件。请略去个人联系方式和商业报酬，告诉我想了解的岗位或专业。" });
  if (!msg || /私人电话|泄露|个人手机号|同学的学号|家庭住址/.test(msg)) return refuse();

  const verdict = await verifyClaim(msg,data);
  if (verdict) return {...out, ...verdict, reply:prefix+verdict.reply};
  const majorGuide = req.guide_mode ? await getMajorGuide(m.major_id, m.grade ?? req.grade ?? 1).catch(() => undefined) : undefined;
  const payload: Record<string, unknown> = { message:msg, memory:{...m, goals:m.active_goals, interests:m.active_interests, last_shown_entities:[]},
    history, profile_context:req.profile_context?.slice(0,600), turn_relation:relation, requested_categories:requestedKinds,
    weekly_hours_num:m.weekly_hours_num, requested_task_count:countFor(msg,/任务|行动|小目标|件事儿?|事情|步/), referenced_entities:refs,
    completed_course_ids: req.completed_course_ids ?? [], guide_mode: Boolean(req.guide_mode) };
  if (majorGuide) {
    payload.controlled_candidates = majorGuide.controlled_candidates.slice(0, 20).map((c) => ({
      candidate_id: c.candidate_id, kind: c.kind, scope: c.scope, label: c.label, entity_id: c.entity_id,
    }));
  }
  let unavailable = false;

  async function request(stage: "plan" | "synthesize", body: object): Promise<Record<string,unknown>> {
    signal?.throwIfAborted();
    if (!driver || driver.mode === "offline_hybrid") return {};
    const cloud = driver.mode === "cloud_proxy" || driver.mode === "direct_api";
    const remaining = 12000 - (performance.now() - started);
    if (cloud && remaining < 150) return {};
    const clean = cleanPayload(body);
    if (JSON.stringify(body) !== JSON.stringify(clean)) out.guardrail_passed = false;
    try {
      const timeoutMs = Math.ceil(Math.min(stage === "plan" ? 3000 : 6000,remaining));
      const result = cloud ? await driver.request(stage,clean,timeoutMs) : await driver.request(stage,clean);
      signal?.throwIfAborted();
      return result ?? {};
    } catch (error) {
      signal?.throwIfAborted();
      // A stage timeout or malformed plan still leaves a separate synthesis request usable.
      if (error instanceof Error) {
        if (error.name === "AbortError") throw error;
        unavailable = ["NetworkError","QuotaExceededError","ConnectError"].includes(error.name) ||
          /failed to fetch|fetch failed|networkerror|network request failed|connection refused|econnrefused|unreachable|connect_error/i.test(error.message);
      }
      return {};
    }
  }
  const raw = await request("plan", payload);
  const plan = (raw.plan || raw) as Record<string, unknown>;
  const proposedCandidates = Array.isArray(plan.recommended_candidates)
    ? (plan.recommended_candidates as Array<{ candidate_id?: unknown; reason?: unknown; evidence_ids?: unknown }>)
    : Array.isArray(raw.recommended_candidates)
      ? (raw.recommended_candidates as Array<{ candidate_id?: unknown; reason?: unknown; evidence_ids?: unknown }>)
      : undefined;
  function allowed(call: ToolCall) {
    const goal = toolGoals[call.name];
    return !goal || !m.excluded_preferences.some(pref => pref === "no_"+goal || goals[goal].test(pref));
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
  let fallbackPlan = fallbackCalls(positiveText(routed),m,data,relation).filter(allowed);
  if (refs.length) {
    const ref = refs[0];
    const name = (Object.keys(toolKinds) as ToolName[]).find(k=>toolKinds[k]===ref.entity_type);
    const query = [ref.title,ref.entity_id,routed].join(" ").slice(0,1200);
    fallbackPlan = name ? [{name,arguments:["major","calendar"].includes(ref.entity_type)
      ? {major_id:m.major_id} : {query,top_k:1}}].filter(allowed) : [];
  }
  const hardFilters = new Set([
    "major_id", "target_transfer_major_id", "major_query", "current_semester",
    "college", "campus", "open_to_cross_majors", "excluded_keywords",
    "degree_preference", "suzhou_ecosystem_fit", "exclude_high_ai_risk",
    "exclude_heavy_coding", "exclude_hardware", "interview_prep",
    "city", "industry_sector", "tier", "hard_tech_track", "only_84_whitelist",
    "uses_408", "degree_type", "math_level", "policy_tabs",
    "grade", "month", "urgency", "include_playbook", "top_k",
  ]);
  const explicit = (fallbackPlan.some(c=>c.name==="search_labs_hybrid") && !!m.active_query_terms?.length) || requestedKinds.length && (relation === "correction" || refs.length || req.history?.length || req.session_memory?.active_topic ||
    /课题组|实验室|竞赛|企业|实习|转专业|奖学|政策|推免|408|岗位|校区|3dgs|nerf|vla|pinn|单细胞/i.test(routed));
  if (refs.length) modelCalls.length = 0;
  else if (explicit && fallbackPlan.length && modelCalls.length) {
    const requestedLabs = modelCalls.filter(c=>c.name==="search_labs_hybrid");
    const seenKeys = new Set<string>();
    const matching = modelCalls.filter(c => {
      if (!fallbackPlan.some(f => f.name === c.name)) return false;
      const key = c.name === "search_labs_hybrid" ? c.name : `${c.name}::${String(c.arguments.query ?? "").trim().toLowerCase()}`;
      if (seenKeys.has(key)) return false;
      seenKeys.add(key);
      return true;
    });
    const staleTerms = relation === "correction"
      ? [...(req.session_memory?.active_interests ?? []), ...(req.session_memory?.active_query_terms ?? [])].filter(Boolean).map(s => s.toLowerCase())
      : [];
    modelCalls.length = 0;
    for (const model of matching) {
      const expected = fallbackPlan.find(c=>c.name===model.name)!;
      const args = {...model.arguments};
      if (model.name === "search_labs_hybrid") {
        const expanded_queries = approvedBridges(expected.arguments.query || "", args.expanded_queries, m.excluded_terms);
        const count = args.top_k === 1 ? new Set(requestedLabs.map(c=>c.arguments.query)).size : args.top_k;
        model.arguments = {...expected.arguments,top_k:expected.arguments.top_k ?? count,expanded_queries};
        if (JSON.stringify(model.arguments)!==JSON.stringify(args)) repaired.add(model);
        modelCalls.push(model);
        continue;
      }
      for (const [key,val] of Object.entries(expected.arguments)) {
        if (val == null || val === "" || (Array.isArray(val) && !val.length)) continue;
        if (key === "query") {
          const curQ = typeof args.query === "string" ? args.query.trim() : "";
          if (!curQ || staleTerms.some(t => curQ.toLowerCase().includes(t))) Object.assign(args, { query: val });
        } else if (key === "known_skills") {
          if (!args.known_skills?.length) Object.assign(args, { known_skills: val });
        } else if (hardFilters.has(key)) {
          Object.assign(args, { [key]: val });
        }
      }
      if (JSON.stringify(args)!==JSON.stringify(model.arguments)) repaired.add(model);
      model.arguments = args;
      modelCalls.push(model);
    }
    if (matching.length) {
      for (const expected of fallbackPlan) {
        if (modelCalls.length < 3 && !matching.some(c=>c.name===expected.name)) {
          repaired.add(expected);
          modelCalls.push(expected);
        }
      }
      const order = fallbackPlan.map(c=>c.name);
      modelCalls.sort((a,b)=>order.indexOf(a.name)-order.indexOf(b.name));
    }
  }
  const valid = modelCalls.length || ["clarify","refuse","direct_answer"].includes(String(plan.action));
  if (driver && valid) { out.backend_mode = driver.mode; out.model_used = driver.model; }
  const adjusted = repaired.size > 0 || modelCalls.length < calls.length;
  step("planner", !valid ? "按意图和槽位选路" : adjusted ? "已修正参数或忽略无效调用" : "已校验工具参数",
    { status:!valid ? "fallback" : adjusted ? "repaired" : "ok", latency_ms:Math.round(performance.now()-started) });
  if (!explicit && plan.action === "refuse") return refuse();
  if (!explicit && plan.action === "direct_answer") return { ...out, action_taken:"direct_answer", reply:prefix+"告诉我专业、目标和最纠结的选择，我会帮你核对校内依据。" };
  const requested = plan.target_slot as Slot;
  const missing = plan.action === "clarify" && slots.includes(requested) && canAsk(m,requested)
    ? requested : slots.slice(0,2).find(s => canAsk(m,s));
  const broad = /迷茫|没想好|不知道|怎么规划|没方向|都看看|纠结|怎么办|规划一下|^(你好|求建议|帮帮我|推荐一下|学业规划)[！。]?$/.test(msg);
  const specific = /课题组|岗位|企业|专业课|竞赛|奖学金|408|政策|日历|导师|实验室|时间|报名|校区|3dgs|3d高斯泼溅|高斯泼溅|nerf|vla|pinn|单细胞|研究方向/i.test(msg);
  if (!req.force_skip_clarify && m.clarify_rounds_used < 2 && !modelCalls.length && missing &&
      (plan.action === "clarify" && !explicit || !specific && (broad || req.selected_option_id || m.clarify_rounds_used))) {
    m.clarify_rounds_used++;
    m.asked_slots!.push(missing);
    const c = card(missing);
    const guideForChips = majorGuide ?? (m.major_id && proposedCandidates ? await getMajorGuide(m.major_id, m.grade ?? req.grade ?? 1).catch(() => undefined) : undefined);
    const dynChips = guideForChips && (req.guide_mode || proposedCandidates)
      ? resolveDynamicChips(guideForChips, proposedCandidates, new Set(), m.excluded_terms ?? []).chips
      : [];
    const majorPlan = (req.guide_mode || req.completed_course_ids?.length) && m.major_id
      ? await loadMajorPlan(m.major_id).catch(() => undefined)
      : undefined;
    const clarifyProposals = (req.guide_mode || req.completed_course_ids?.length)
      ? buildTurnActionProposals({
          req,
          memory: m,
          evidence: [],
          labs: [],
          competitions: [],
          calendarEvents: [],
          policyCards: [],
          majorPlan,
          catalogSets: {
            majors: new Set(data.majors_catalog.majors.map((r) => r.major_id)),
            labs: new Set(),
            competitions: new Set(),
            directions: new Set(data.directions.directions.map((d) => d.direction_id)),
            outlets: new Set(),
            companies: new Set(),
            playbooks: new Set(),
          },
          catalogVersion: data.majors_catalog.version || "6.0",
        })
      : [];
    return { ...out, action_taken:"clarify", reply:prefix+clarifyReply(msg), follow_up_cards:[c], dynamic_chips: dynChips, action_proposals: clarifyProposals };
  }
  const assets = await loadRagChunks();
  const embedding = Array.isArray(raw.query_embedding) && raw.query_embedding.length === 512 &&
    raw.query_embedding.every(Number.isFinite) ? raw.query_embedding as number[] : undefined;
  signal?.throwIfAborted();
  const active = modelCalls.length ? modelCalls : fallbackPlan;
  const results = await Promise.all(active.map(c => validateCall(c,data) ? executeTool(c,data,assets,embedding) : undefined));
  signal?.throwIfAborted();
  const evidence: EvidenceItem[] = [];
  const calendarEvents: CalendarEvent[] = [];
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
      if (e.entity_type === "calendar" && r.items[i]) calendarEvents.push(r.items[i] as CalendarEvent);
      if (fields.recommended_labs?.[i]) out.recommended_labs.push(fields.recommended_labs[i]);
      if (fields.recommended_outlets?.[i]) out.recommended_outlets.push(fields.recommended_outlets[i]);
      if (fields.recommended_competitions?.[i]) out.recommended_competitions.push(fields.recommended_competitions[i]);
      if (fields.matched_graduate_programs?.[i]) out.matched_graduate_programs.push(fields.matched_graduate_programs[i]);
      if (fields.matched_companies?.[i]) out.matched_companies.push(fields.matched_companies[i]);
      if (policy) out.policy_cards.push(policy);
      if (e.entity_type === "playbook" && fields.matched_playbook) out.matched_playbook = fields.matched_playbook;
    }
    const firstCount = r.evidence.filter(e => e.retrieval_hop !== 2).length;
    step("tool_exec",r.evidence.length ? "已查阅目录" : "没有匹配条目", {
      status:repaired.has(active[index]) ? "repaired" : "ok", tool_name:r.tool_name,
      hit_count:firstCount, latency_ms:Math.max(0,r.latency_ms-r.hop2.latency_ms),
      arguments_preview:{campus:active[index].arguments.campus,query:active[index].arguments.query},
    });
    if (r.hop2.queries.length) {
      step("hop2_expand", r.hop2.added ? `精确命中不足，已按邻近概念补搜 ${r.hop2.added} 条` : "已尝试邻近概念扩展补搜", {
        tool_name: r.tool_name, hit_count: r.hop2.added, latency_ms: r.hop2.latency_ms,
        arguments_preview: { expanded_queries: r.hop2.queries,
          matches:r.evidence.filter(e=>e.retrieval_hop===2).map(e=>e.matched_field+" · "+e.matched_excerpt?.slice(0,38)) },
      });
    }
  }
  if (refs[0]?.entity_type === "direction") {
    const row = data.directions.directions.find(d=>d.direction_id===refs[0].entity_id);
    if (row) {
      out.recommended_directions.push(row);
      evidence.push({ eid:"E1", entity_type:"direction", entity_id:row.direction_id, title:row.name, snippet:row.tagline,
        source_url:row.source_url, confidence_status:row.confidence_status, collected_at:row.collected_at || "" });
    }
  }
  const groups = new Map<string,EvidenceItem[]>();
  for (const e of evidence) {
    if (!groups.has(e.entity_type)) groups.set(e.entity_type,[]);
    groups.get(e.entity_type)!.push(e);
  }
  evidence.length = 0;
  const grouped = Array.from(groups.values());
  for (let i=0; i<Math.max(0,...grouped.map(rows=>rows.length)); i++) for (const rows of grouped) {
    if (rows[i]) evidence.push({...rows[i],eid:"E"+(evidence.length+1)});
  }
  m.last_shown_entities = evidence.slice(0,8).map(({eid,entity_type,entity_id,title})=>({eid,entity_type,entity_id,title}));
  step("hybrid_rerank","按关键词、概念和结构化条件融合排序",{ hit_count:evidence.length });
  out.cited_sources = evidence.map(e => ({ title:e.title,url:e.source_url,status:e.confidence_status,collected_at:e.collected_at }));
  const base = summarize(evidence,m);
  const t = performance.now();
  const draft: Record<string, unknown> = driver && !unavailable && evidence.length && assets.docs.length ?
    await request("synthesize", { ...payload, evidence:evidence.map(({public_email, ...item}) => item) }) : {};
  const generated = typeof draft.reply === "string" && draft.reply.trim() && draft.reply.length <= 1800;
  if (!generated) out.backend_mode = out.model_used = "offline_hybrid";
  else if (driver) { out.backend_mode = driver.mode; out.model_used = driver.model; }
  step("synthesizer","根据本轮证据整理建议",{ status:generated ? "ok":"fallback", latency_ms: Math.round(performance.now()-t) });
  const cards = !generated ? base.cards : Array.isArray(draft.decision_tradeoffs) &&
    draft.decision_tradeoffs.every(isTradeoff) ? draft.decision_tradeoffs.slice(0,4) as DecisionTradeoff[] : [];
  for (const c of cards) {
    const hits = evidence.filter(e=>c.evidence_ids.includes(e.eid));
    const kind = hits[0]?.entity_type;
    const text = [c.fit_for,c.upside,c.risk_warning].join(" ");
    if (kind && hits.every(e=>e.entity_type === kind) && ((kind!=="competition" && /往届赛题|校内选拔|参赛|备赛|赛题/.test(text)) ||
      (kind!=="lab" && /复现论文|一篇论文|联系导师|进组|接收本科生/.test(text)))) {
      [c.fit_for,c.upside,c.risk_warning] = advice[kind];
      c.option_title = hits[0].title.slice(0,80);
    }
  }
  let prose = generated ? String(draft.reply).replace(/[（(]\s*(E\d+)\s*[）)]/g,"[$1]")
    .replace(/\[([^\[\]\n]{1,100})\[(E\d+)\]\]/g,"$1 [$2]") : base.reply;
  for (const kind of requestedKinds) {
    const hits = groups.get(kind) || [];
    const count = (topics[kind] && countFor(routed, topics[kind])) || Number(requestedKinds.length>1);
    const missing = evidence.filter(e=>e.entity_type===kind && !prose.includes("["+e.eid+"]"));
    const needed = count - (hits.length - missing.length);
    if (needed>0 && missing.length)
      prose += "\n\n也可以看看"+missing.slice(0,needed).map(e=>e.title+" ["+e.eid+"]").join("、")+"。";
  }
  const parts = [prose, ...cards.flatMap(c => [c.option_title,c.fit_for,c.upside,c.risk_warning]),
    cards.flatMap(c => c.evidence_ids.map(id => /^E\d+$/.test(id) ? "["+id+"]" : "[E0]")).join("")];
  const studentMajor = data.majors_catalog.majors.find(row => row.major_id === m.major_id)?.major_name;
  const { audit,reply } = groundingCritic(
    parts.map(p => p.replace(/\x1e/g,"")).join("\x1e"),
    evidence,
    assets.docs,
    msg,
    { majorNames: studentMajor ? [studentMajor] : [], weeklyHoursBudget: m.weekly_hours_num ?? null },
  );
  const values = reply.split("\x1e");
  if (values.length !== parts.length) audit.status = "fallback_evidence";
  const fallback = audit.status === "fallback_evidence";
  if (fallback) out.backend_mode = out.model_used = "offline_hybrid";
  out.grounding_audit = audit;
  audit.guardrail_passed = out.guardrail_passed && audit.guardrail_passed;
  out.guardrail_passed = audit.guardrail_passed;
  out.reply = prefix + (fallback ? base.reply : values[0]);
  const labs = evidence.filter(e=>e.entity_type==="lab");
  if (generated && !fallback && labs.some(e=>e.match_level==="adjacent") && labs.some(e=>e.match_level==="exact"))
    out.reply += "\n\n"+labs.map(e=>(e.match_level==="exact"?"直接命中":"邻近方向")+" ["+e.eid+"]").join(" · ");
  if (labs.length && !labs.some(e=>e.match_level==="exact") && !out.reply.includes("无直接命中"))
    out.reply = "无直接命中。"+(labs.some(e=>e.match_level==="adjacent")?"以下为邻近方向。":"仅满足筛选条件。")+"\n\n"+out.reply;
  out.decision_tradeoffs = fallback ? base.cards : cards.map((c,i) => ({
    option_title:values[i*4+1],fit_for:values[i*4+2],upside:values[i*4+3],risk_warning:values[i*4+4],
    evidence_ids:c.evidence_ids.filter(id => evidence.some(e => e.eid === id)),
  }));
  step("critic","已反查本轮证据",{ latency_ms:Math.round(audit.critic_latency_ms),status:fallback?"fallback":audit.issues.length?"repaired":"ok" });
  const count = typeof payload.requested_task_count === "number" ? payload.requested_task_count : undefined;
  const hours = m.weekly_hours_num;
  if (count && evidence.length) {
    const lines = out.reply.split(/(?:^|\n)\s*(?:任务)?[一二三四五1-5][.:、：)）]/).slice(1);
    const minutes = lines.reduce((sum, line) => {
      const m = line.match(/(\d+(?:\.\d+)?)\s*(小时|分钟)/);
      return m ? sum + Number(m[1]) * (m[2] === "小时" ? 60 : 1) : NaN;
    },0);
    if (!generated || fallback || lines.length !== count ||
        hours && (minutes !== hours*60 || !new RegExp("(?<!\\d)"+hours+"\\s*小时").test(out.reply))) {
      const tasks = [advice[evidence[0].entity_type][1], evidence[0].entity_type==="company" ?
        "对照岗位要求改一版简历，标出能证明每项技能的经历" : "把要补的技能和已有作品逐项对照，选出一个缺口",
        "围绕缺口完成一个小练习，保存一份可展示的成果","请同学试用并记录反馈","复盘本周成果，列出下周优先项"];
      const budget = hours ? "（"+(hours%count===0? hours/count+"小时":Math.floor(hours*60/count)+"分钟")+"）" : "";
      out.reply = prefix+(hours ? "按每周"+hours+"小时安排：" : "这周可以这样安排：") + tasks.slice(0,count).map((task,i)=>{
        const e = evidence[i%evidence.length];
        return "\n"+(i+1)+". "+e.title+" ["+e.eid+"]"+budget+"，"+(e.entity_type===evidence[0].entity_type ? task : advice[e.entity_type][1])+"。";
      }).join("");
      out.backend_mode = out.model_used = "offline_hybrid";
    }
    out.decision_tradeoffs = [];
  }
  const guideForChips = majorGuide ?? (m.major_id && proposedCandidates ? await getMajorGuide(m.major_id, m.grade ?? req.grade ?? 1).catch(() => undefined) : undefined);
  out.dynamic_chips = guideForChips
    ? resolveDynamicChips(guideForChips, proposedCandidates, new Set(evidence.map((e) => e.eid)), m.excluded_terms ?? []).chips
    : [];
  let majorPlan: MajorPlan | undefined;
  const needsMajorPlan = Boolean(
    m.major_id &&
      (evidence.some((e) => e.entity_type === "major") ||
        req.completed_course_ids?.length ||
        req.guide_mode ||
        /培养方案|学分|先修|选课|必修|专业课|补修|转专业|毕业要求|挂科|绩点|gpa/i.test(req.message)),
  );
  if (needsMajorPlan && data.majors_catalog.majors.some((r) => r.major_id === m.major_id)) {
    majorPlan = await loadMajorPlan(m.major_id).catch(() => undefined);
  }
  out.action_proposals = buildTurnActionProposals({
    req,
    memory: m,
    evidence,
    labs: out.recommended_labs,
    competitions: out.recommended_competitions,
    calendarEvents,
    policyCards: out.policy_cards,
    majorPlan,
    catalogSets: {
      majors: new Set(data.majors_catalog.majors.map((r) => r.major_id)),
      labs: new Set(out.recommended_labs.map((l) => l.lab_id)),
      competitions: new Set(out.recommended_competitions.map((c) => c.comp_id)),
      directions: new Set(data.directions.directions.map((d) => d.direction_id)),
      outlets: new Set(out.recommended_outlets.map((o) => o.outlet_id)),
      companies: new Set(out.matched_companies.map((c) => c.company_id)),
      playbooks: new Set(out.matched_playbook ? [out.matched_playbook.playbook_id] : []),
      calendarEvents: new Set(calendarEvents.map((ev) => ev.event_id)),
    },
    catalogVersion: data.majors_catalog.version || "6.0",
    requestedCount: count,
  });
  out.top_three_actions = out.decision_tradeoffs.slice(0,3).map(c => c.upside);
  out.understood_signals = Array.from(new Set([...(m.active_interests || []), ...(m.active_query_terms || [])]));
  out.excluded_notes = m.excluded_preferences;
  const next = slots.slice(1).find(s => canAsk(m,s));
  if (!req.force_skip_clarify && next && m.clarify_rounds_used < 2) {
    m.asked_slots!.push(next);
    out.follow_up_cards = [card(next)];
  }
  return out;
}
