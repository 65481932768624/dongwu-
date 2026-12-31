import { positiveText, categories, countFor, extractCampus, extractQueryTerms, focus, interests, topics } from "./turnContext";
import type { AgentTurnResponse, PolicyCard, SessionMemoryState } from "@/types/api";
import type { AdvisorCatalog } from "@/types/advisorCatalog";
import { labSubjects, literalHit, approvedBridges, DEFAULT_FOCUS, expandQuery, grams, project, skillMatches } from "../core/conceptSynonyms";
import type { EvidenceItem } from "../core/groundingCritic";
import { statedMajor, understandQuery } from "../staticIntent";
import { loadCompanies, loadCompetitions, loadGraduatePrograms, loadLabs, loadMajorPlan, loadOutlets, loadPlaybooks, loadPolicies } from "./chunks";
import type { RagAssets } from "./ragChunks";

export const toolKinds = {
  query_major_plan: "major", search_labs_hybrid: "lab", search_outlets_hybrid: "outlet",
  search_companies_hybrid: "company", search_competitions_hybrid: "competition", search_grad_programs: "grad",
  lookup_policy_clauses: "policy", check_gpa_and_calendar: "calendar",
} as const;
export type ToolName = keyof typeof toolKinds;
const textField = { type: "string", default: "", maxLength: 1200 };
const textList = (maxItems: number) => ({ type: "array", items: { type: "string", maxLength: 1200 }, maxItems });
const choice = (...values: string[]) => ({ type: "string", default: "", enum: [...values, ""] });
const flag = { type: "boolean", default: false };
const optionalFlag = { anyOf: [{ type: "boolean" }, { type: "null" }], default: null };
const optionalInteger = (maximum: number) => ({
  anyOf: [{ type: "integer", minimum: 1, maximum }, { type: "null" }], default: null,
});
const toolSchema = (fields: object) => ({
  type: "object", properties: { major_id: textField, ...fields }, additionalProperties: false,
});
const searchSchema = (fields: object, maximum = 5) => toolSchema({
  query: textField, expanded_queries: textList(3), top_k: { type: "integer", default: 3, minimum: 1, maximum }, ...fields,
});

export const TOOL_ANNOTATIONS: Record<ToolName, {
  title: string; description: string; requires_confirmation: boolean; inputSchema: Record<string, unknown>;
  readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean;
}> = {
  query_major_plan: {
    title: "查询培养方案与转专业课程折抵",
    description: "查询苏大 143 个本科专业培养方案、分学期课程、毕业学分与转专业课程对照。",
    requires_confirmation: false,
    inputSchema: toolSchema({ major_query: textField, target_transfer_major_id: textField, current_semester: optionalInteger(10) }),
    readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false,
  },
  search_labs_hybrid: {
    title: "检索苏大科研课题组",
    description: "按研究方向、导师姓名、学院、校区及已有技能软匹配检索苏大 1,105 个公开课题组，支持两跳邻近扩展。",
    requires_confirmation: false,
    inputSchema: searchSchema({ college: textField, campus: textField, known_skills: textList(24), excluded_keywords: textList(24), open_to_cross_majors: optionalFlag }),
    readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false,
  },
  search_outlets_hybrid: {
    title: "检索就业岗位与能力画像",
    description: "按专业、AI 风险、学历偏好与面试轮次检索 306 个无薪资合规岗位画像。",
    requires_confirmation: false,
    inputSchema: searchSchema({ degree_preference: textField, suzhou_ecosystem_fit: textField, exclude_high_ai_risk: flag, exclude_heavy_coding: flag, exclude_hardware: flag, interview_prep: flag }),
    readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false,
  },
  search_companies_hybrid: {
    title: "检索长三角实习企业",
    description: "按城市、行业与专业适配度检索 235+ 长三角公开校招/实习企业。",
    requires_confirmation: false,
    inputSchema: searchSchema({ city: textField, industry_sector: textField }),
    readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false,
  },
  search_competitions_hybrid: {
    title: "检索分级学科竞赛与 84 白名单",
    description: "按 T0–T3 分级、硬核赛道及 84 项白名单检索 175 项学科竞赛及时间窗。",
    requires_confirmation: false,
    inputSchema: searchSchema({ tier: choice("T0", "T1", "T2", "T3"), hard_tech_track: textField, only_84_whitelist: flag }),
    readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false,
  },
  search_grad_programs: {
    title: "检索苏大研招专业目录",
    description: "按学院、学硕/专硕、是否统考 408 及数学级别检索苏大 29 院研招目录。",
    requires_confirmation: false,
    inputSchema: searchSchema({ college: textField, uses_408: optionalFlag, degree_type: choice("学术学位", "专业学位"), math_level: textField }),
    readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false,
  },
  lookup_policy_clauses: {
    title: "查询校内学业与奖助政策条款",
    description: "检索保研推免、考研、考公选调、奖助学金、征兵入伍与创新创业公开政策条款。",
    requires_confirmation: false,
    inputSchema: searchSchema({ policy_tabs: textList(24) }, 4),
    readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false,
  },
  check_gpa_and_calendar: {
    title: "查询学业红线日历与学分绩点规则",
    description: "按年级、月份与紧急度查询苏大校历红线节点、毕业学分规则及分学科求职攻略。",
    requires_confirmation: false,
    inputSchema: toolSchema({ grade: optionalInteger(5), month: optionalInteger(12), urgency: choice("红线必办", "重点提前筹备", "常规关注"), include_playbook: flag, topic: textField }),
    readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false,
  },
};

export function toolDescriptors() {
  return (Object.keys(toolKinds) as ToolName[]).map((name) => {
    const meta = TOOL_ANNOTATIONS[name];
    return {
      name,
      entity_type: toolKinds[name],
      title: meta.title,
      description: meta.description,
      requires_confirmation: meta.requires_confirmation,
      inputSchema: meta.inputSchema,
      annotations: {
        readOnlyHint: meta.readOnlyHint,
        destructiveHint: meta.destructiveHint,
        idempotentHint: meta.idempotentHint,
        openWorldHint: meta.openWorldHint,
      },
    };
  });
}
export interface ToolArgs {
  query?: string; expanded_queries?: string[]; top_k?: number; major_id?: string; major_query?: string; target_transfer_major_id?: string; current_semester?: number;
  college?: string; campus?: string; known_skills?: string[]; excluded_keywords?: string[]; open_to_cross_majors?: boolean;
  degree_preference?: string; suzhou_ecosystem_fit?: string; exclude_high_ai_risk?: boolean; exclude_heavy_coding?: boolean;
  exclude_hardware?: boolean; interview_prep?: boolean; city?: string; industry_sector?: string; tier?: string;
  hard_tech_track?: string; only_84_whitelist?: boolean; uses_408?: boolean; degree_type?: string; math_level?: string;
  policy_tabs?: string[]; grade?: number; month?: number; urgency?: string; include_playbook?: boolean; topic?: string;
}
export type ToolCall = { name: ToolName; arguments: ToolArgs };
// Internal alias for a guide selection. The public planner still has eight tools.
export type RoutedToolCall = ToolCall | { name: "search_policy_hybrid"; arguments: ToolArgs };
const fields: Record<ToolName, string[]> = {
  query_major_plan: ["major_query","target_transfer_major_id","current_semester"],
  search_labs_hybrid: ["college","campus","known_skills","excluded_keywords","open_to_cross_majors"],
  search_outlets_hybrid: ["degree_preference","suzhou_ecosystem_fit","exclude_high_ai_risk","exclude_heavy_coding","exclude_hardware","interview_prep"],
  search_companies_hybrid: ["city","industry_sector"],
  search_competitions_hybrid: ["tier","hard_tech_track","only_84_whitelist"],
  search_grad_programs: ["college","uses_408","degree_type","math_level"],
  lookup_policy_clauses: ["policy_tabs"],
  check_gpa_and_calendar: ["grade","month","urgency","include_playbook","topic"],
};
const booleans = new Set(["open_to_cross_majors","exclude_high_ai_risk","exclude_heavy_coding","exclude_hardware",
  "interview_prep","only_84_whitelist","uses_408","include_playbook"]);
const enums = new Map([["tier",["T0","T1","T2","T3",""]],["degree_type",["专业学位","学术学位",""]],
  ["urgency",["红线必办","重点提前筹备","常规关注",""]]]);
const limits = new Map([["month",12],["grade",5],["current_semester",10]]);
export function validateCall(value: unknown, data: AdvisorCatalog): ToolCall | undefined {
  const call = value as ToolCall;
  if (!call || typeof call.name !== "string" || !Object.hasOwn(toolKinds,call.name) ||
      !call.arguments || typeof call.arguments !== "object" || Array.isArray(call.arguments)) return;
  const name = call.name, args: Record<string, unknown> = {};
  const search = !["major","calendar"].includes(toolKinds[name]);
  for (const [key,v] of Object.entries(call.arguments)) {
    if (v === undefined) continue;
    if (key !== "major_id" && !(search && ["query","expanded_queries","top_k"].includes(key)) && !fields[name].includes(key)) return;
    if (v === null && (limits.has(key) || key === "uses_408" || key === "open_to_cross_majors")) continue;
    if (key === "top_k") {
      if (!Number.isSafeInteger(v)) return;
      args[key] = Math.max(1,Math.min(toolKinds[name] === "policy" ? 4 : 5, v));
    } else if (limits.has(key)) {
      if (!Number.isInteger(v) || v < 1 || v > limits.get(key)!) return;
      args[key] = v;
    } else if (booleans.has(key)) {
      if (typeof v !== "boolean") return;
      args[key] = v;
    } else if (key === "expanded_queries") {
      if (!Array.isArray(v) || v.length > 3 || !v.every(x => typeof x === "string" && x.trim() && x.length <= 1200)) return;
      args[key] = v.map(x => x.trim());
    } else if (["known_skills","excluded_keywords","policy_tabs"].includes(key)) {
      if (!Array.isArray(v) || v.length > 24 || !v.every(x => typeof x === "string" && x.trim() && x.length <= 1200)) return;
      args[key] = v.map(x => x.trim());
    } else {
      if (typeof v !== "string" || v.length > 1200 || (enums.has(key) && !enums.get(key)!.includes(v.trim()))) return;
      let s = v.trim();
      if (["major_id","target_transfer_major_id"].includes(key) && s && !data.majors_catalog.majors.some(r => r.major_id === s)) {
        const m = statedMajor(s, data, true);
        if (!m) return;
        s = m.major_id;
      }
      args[key] = s;
    }
  }
  return { name, arguments:args };
}

type Lab = Awaited<ReturnType<typeof loadLabs>>[number];
type Hit = [string,string];
function labFields(r: Lab): Hit[] {
  const values: Hit[] = [["lab_name",r.lab_name],["advisor_name",r.advisor_name]];
  for (const field of ["research_directions","achievements"] as const)
    for (const value of r[field] ?? []) values.push([field,value]);
  for (const [key,items] of Object.entries(r.required_skills))
    if (Array.isArray(items)) for (const value of items) values.push(["required_skills."+key,value]);
  return values;
}

type Row = { fields?: Hit[]; id: string; title: string; snippet: string; searchText?: string; skillText?: string; item: {
  source_url: string; collected_at?: string; confidence_status: string; advisor_name?: string; advisor_title?: string; public_email?: string;
} };
export { skillMatches };

function byId(a: Row, b: Row) {
  return a.id < b.id ? -1 : a.id === b.id ? 0 : 1;
}

function rank<T extends Row>(
  rows: T[], kind: string, input: string, assets: RagAssets, count: number,
  embedding?: number[], boosts?: Map<string, number>,
) {
  if (!rows.length) return [];
  if (!input.trim()) return [];
  const activeFocus = Object.keys(assets.focus).length ? assets.focus : DEFAULT_FOCUS;
  const { query, direct, extra } = expandQuery(input, activeFocus, assets.concept_synonyms);
  const expanded = [query, ...extra].join(" ");
  const vector = assets.vector_mode === "deterministic_concept_512" ? project(expanded, activeFocus) : embedding;
  const docs = assets.docs.filter(d => d.doc_type === kind);
  const ids = new Map(docs.map(d => [d.entity_id, d.doc_id]));
  const tokens = Array.from(new Set([...grams(query), ...direct]));
  const keywords = [...tokens,...tokens,...tokens,...Array.from(new Set(grams(extra.join(" "))))];
  if (!keywords.length && kind === "lab") keywords.push(query);
  if (!keywords.length) return [];
  const bm = new Map<number,number>();
  const index = assets.sparse;
  const live = new Map<string,number>();
  if (index) {
    const avg = index.doc_len.reduce((sum,n)=>sum+n,0)/index.doc_len.length;
    for (const token of keywords) {
      const posting = Object.hasOwn(index.postings,token) ? index.postings[token] : [];
      for (const i of posting) {
        const weight = index.idf[posting.length] / (1 + 1.5*(.25 + .75*index.doc_len[i]/avg));
        bm.set(i,(bm.get(i) || 0)+weight);
      }
    }
  } else {
    const corpus = rows.map(r => new Set(grams(r.title+" "+(r.searchText ?? r.snippet))));
    const df = new Map<string,number>();
    for (const words of corpus) for (const word of Array.from(words)) df.set(word,(df.get(word) || 0)+1);
    const avg = Math.max(1,corpus.reduce((s,w)=>s+w.size,0)/rows.length);
    corpus.forEach((words,i) => {
      const penalty = 1 + 1.5*(.25 + .75*words.size/avg);
      live.set(rows[i].id,keywords.reduce((s,w)=>words.has(w) ?
        s+Math.log((rows.length+1)/(df.get(w)!+.5))/penalty : s,0));
    });
  }
  const scores: Array<{ row: T; dense: number; structural: number; bm: number; score: number; literal: number }> = [];
  for (const row of rows) {
    const title = row.title.toLowerCase(), body = (row.searchText ?? row.snippet).toLowerCase();
    const i = ids.get(row.id);
    let dense = 0;
    if (i !== undefined && assets.vectors && assets.scales && vector?.length === 512) {
      const at = 16 + i * 516;
      for (let d=0; d<512; d++) dense += assets.vectors[at + 4 + d] * vector[d];
      dense = Math.round(dense * assets.scales.getFloat32(at, true) * 1e5)/1e5;
    }
    const match = (words: string[], a: number, b: number) =>
      words.reduce((s, w) => s + a*Number(title.includes(w)) + b*Number(body.includes(w)), 0);
    const advisor = (row.item.advisor_name || "").toLowerCase();
    const advisorHit = Boolean(advisor.length >= 2 && query.includes(advisor));
    const structural = match(direct,12,5) + match(tokens,2,1) + match(extra,.4,.2)
      + (query.includes(title) ? 25 : 0) + (advisorHit ? 25 : 0);
    const lexical = (index ? bm.get(i!) : live.get(row.id)) || 0;
    if (assets.vector_mode !== "bge_small_zh_v1.5" && !structural && !lexical) dense = 0;
    scores.push({ row, dense, structural, bm: lexical, score: 0,
      literal: Number(query.includes(title) || advisorHit || direct.some(w => title.includes(w))) });
  }
  for (const key of ["bm", "dense", "structural"] as const) {
    [...scores].sort((a,b) => Math.round(b[key]*1e8)-Math.round(a[key]*1e8) || byId(a.row,b.row)).forEach((r,i) => {
      if (r[key] > 1e-6) r.score += (key === "structural" ? .8 : 1) / (60 + i + 1);
    });
  }
  if (boosts?.size) {
    for (const r of scores) {
      const boost = boosts.get(r.row.id) || 0;
      if (boost >= 0.05) {
        r.literal = 1;
        r.score = Math.max(r.score, 1 / 61) + boost;
      } else if (r.score > 0 && boost > 0) {
        r.score += boost;
      }
    }
  }
  return scores.filter(r => r.score > 0).sort((a,b) => b.literal-a.literal || Math.round(b.score*1e12)-Math.round(a.score*1e12) || Math.round(b.structural*1e8)-Math.round(a.structural*1e8) || byId(a.row,b.row)).slice(0, count);
}

export function fallbackCalls(msg: string, m: SessionMemoryState, catalog: AdvisorCatalog, relation="follow_up") {
  const calls: ToolCall[] = [];
  const signals = understandQuery(msg, catalog, m.major_id, m.excluded_preferences);
  const current = categories(msg);
  const curTerms = extractQueryTerms(msg);
  const continued = !current.length && ["refinement","follow_up"].includes(relation);
  const inheritTerms = ["refinement","follow_up"].includes(relation) && (!current.length || !curTerms.length);
  let kinds = continued ? categories(m.active_topic || "") : current;
  if (!kinds.length && continued && m.last_shown_entities?.length) {
    const firstType = m.last_shown_entities[0].entity_type;
    if (Object.hasOwn(topics, firstType)) kinds = [firstType];
  }
  const goals = m.active_goals?.length ? m.active_goals : !kinds.length && !m.active_topic ? m.goals : [];
  const inherited = inheritTerms ? Array.from(new Set([...(m.active_query_terms ?? []), ...(m.active_interests ?? [])])) : [];
  const add = (name: ToolName, args: ToolArgs = {}) => {
    const kind = toolKinds[name];
    let query = Array.from(new Set([kinds.length > 1 ? focus(msg,kind) : msg, ...inherited])).join(" ").slice(0,1200);
    if (kind === "lab" && relation !== "reference") {
      const terms = m.active_query_terms?.length ? m.active_query_terms : inheritTerms ? m.active_interests : [];
      if (terms?.length && kinds.length <= 1 && !/研究方向|老师|学院|对比|比较/.test(msg)) query = terms.join(" ");
      else if (relation === "correction") query = positiveText(query);
    }
    const count = countFor(msg,topics[kind]) ?? (kind==="lab" ? m.top_k : undefined);
    calls.push({name, arguments:{major_id:m.major_id, ...(!["major","calendar"].includes(kind) ?
      {query,...(count ? {top_k:count} : {})} : {}), ...args}});
  };
  if (kinds.includes("major"))
    add("query_major_plan", { major_query: msg.includes("转") ? "" : statedMajor(msg,catalog,true)?.major_id, target_transfer_major_id: msg.includes("转") ? statedMajor(msg.split(/转专业(?:到)?|转到|转入/).at(-1)!, catalog, true)?.major_id : "" });
  if (kinds.includes("grad")) add("search_grad_programs", {
    uses_408: /408|自命题/.test(msg) ? !/不考\s*408|自命题/.test(msg) : undefined, math_level: msg.match(/数学[一二三]/)?.[0],
    degree_type: msg.includes("专硕") ? "专业学位" : msg.includes("学硕") ? "学术学位" : "" });
  if (kinds.includes("company")) add("search_companies_hybrid", { city: (msg+" "+m.active_topic).match(/上海|苏州|南京|杭州|无锡|宁波|常州|合肥|嘉兴/)?.[0] });
  if (kinds.includes("competition") || signals.competitions.length)
    add("search_competitions_hybrid", { tier: msg.match(/T[0-3]/i)?.[0].toUpperCase(), only_84_whitelist: msg.includes("白名单") });
  const policy = kinds.includes("policy");
  if (policy) {
    add("lookup_policy_clauses", { policy_tabs: signals.tabs.slice(0,3) });
    calls.unshift(calls.pop()!);
  }
  if (kinds.includes("calendar"))
    add("check_gpa_and_calendar", { topic: msg, grade: m.grade ?? undefined, month: Number(msg.match(/(1[0-2]|[1-9])月/)?.[1]) || undefined,
      include_playbook: msg.includes("求职"), urgency: msg.includes("红线") ? "红线必办" : "" });
  const tech = kinds.includes("lab") || (!kinds.length && (interests.test(msg) || curTerms.length > 0));
  const general = !calls.length, prefs = m.excluded_preferences.join(" ");
  if (tech || general && (goals.includes("research_lab") || !goals.length && !kinds.length)) {
    add("search_labs_hybrid", { campus:m.active_campus, known_skills:m.known_skills,
      excluded_keywords:m.excluded_terms, open_to_cross_majors:m.open_to_cross_majors ?? undefined });
  }
  if (general && goals.includes("postgrad_exam")) add("search_grad_programs");
  if (kinds.includes("outlet") || general && (goals.includes("direct_employment") || !kinds.length && !goals.length))
    add("search_outlets_hybrid", { exclude_heavy_coding: /代码|编程|no_heavy_coding/.test(prefs), exclude_hardware: /硬件|no_hardware/.test(prefs),
      exclude_high_ai_risk: prefs.includes("高风险"), interview_prep: msg.includes("面试"), degree_preference: msg.includes("本科直通") ? "本科直通" : "" });
  const secondary = (c: ToolCall) => Number(["query_major_plan","search_grad_programs"].includes(c.name));
  if (policy && calls.length > 3) calls.sort((a,b) => secondary(a)-secondary(b));
  if (kinds.includes("lab")) calls.sort((a,b)=> Number(toolKinds[b.name]==="lab")-Number(toolKinds[a.name]==="lab"));
  return calls.slice(0,3);
}

export async function executeTool(call: RoutedToolCall, data: AdvisorCatalog, assets: RagAssets, embedding?: number[], exactId?: string) {
  const validated = validateCall(call.name === "search_policy_hybrid" && exactId
    ? { ...call, name: "lookup_policy_clauses" } : call, data);
  if (!validated) throw new TypeError("无效的检索参数");
  const start = performance.now(), kind = toolKinds[validated.name], a = validated.arguments;
  let query = a.query || a.topic || "";
  let named = false;
  const major = a.major_query ? statedMajor(a.major_query, data, true)
    : data.majors_catalog.majors.find(r => r.major_id === a.major_id);
  const fields: Partial<AgentTurnResponse> = {};
  const evidence: EvidenceItem[] = [];
  let targetTransferMajorId: string | undefined;
  const items: unknown[] = [];
  const hop2 = { queries: [] as string[], added: 0, latency_ms: 0 };
  function emit(r: Row, type: string = kind, match_level: NonNullable<EvidenceItem["match_level"]> = "exact") {
    const v = r.item;
    evidence.push({ eid: "", entity_type: type, entity_id: r.id, title: r.title, snippet: r.snippet.slice(0, type === "major" ? 360 : 240),
      source_url: v.source_url, confidence_status: v.confidence_status, collected_at: v.collected_at || "",
      advisor_name: v.advisor_name, advisor_title: v.advisor_title, public_email: v.public_email, match_level });
    items.push(v);
  }
  function select<T extends Row>(rows: T[], boosts?: Map<string, number>) {
    const count = Math.max(1, Math.min(kind === "policy" ? 4 : 5, Math.trunc(a.top_k || 3)));
    const structured = Object.entries(a).some(([k,v]) => {
      if (k === "major_id") return !!major && kind !== "policy" && kind !== "calendar";
      if (["query","expanded_queries","topic","top_k","include_playbook","known_skills"].includes(k)) return false;
      if (k === "open_to_cross_majors" || k === "uses_408") return typeof v === "boolean";
      return Array.isArray(v) ? v.length > 0 : !!v;
    });
    const out: Array<T["item"]> = [];
    if (exactId) rows = rows.filter(row => row.id === exactId);
    const allRows = rows;
    const subjects = kind === "lab" && !named ? labSubjects(query) : [];
    const exact = new Map<string,Hit>();
    if (kind === "lab") {
      for (const row of rows) {
        const hit: Hit | undefined = exactId || query.includes(row.title) ? ["lab_name",row.title] : named ? ["advisor_name",row.item.advisor_name!] : literalHit(row.fields ?? [],subjects);
        if (hit) exact.set(row.id,hit);
      }
      if (named || subjects.length) rows = rows.filter(row=>exact.has(row.id));
      else if (structured) query = "";
      else return out;
    }

    const seen = new Set<string>();
    const pushHit = (row: T, score: number, hop: 1 | 2, related?: Hit) => {
      seen.add(row.id);
      const level = kind === "lab" ? exact.has(row.id) ? "exact" : related ? "adjacent" : "filter_only"
        : hop===2 ? "adjacent" : query.trim() ? "exact" : "filter_only";
      emit(row,kind,level);
      const e = evidence[evidence.length-1];
      const filter = kind === "lab" && (["campus","college","open_to_cross_majors"] as const).find(k=>a[k]!=null && a[k]!=="");
      const [field,value] = exact.get(row.id) ?? related ??
        (filter ? [filter,String((row.item as Lab)[filter])] : ["title",row.title]);
      const proof = {retrieval_hop:hop, matched_field:field, matched_excerpt:value.slice(0,160)};
      Object.assign(e,proof);
      if (kind === "lab") {
        const matched_skills = (a.known_skills ?? []).filter(w => skillMatches(w,row.skillText ?? ""));
        out.push({ ...row.item, ...proof, match_score: Math.min(100, Math.round(score*2200)), match_reason: row.snippet,
          matched_skills, match_mode: level } as T["item"]);
      } else out.push(row.item);
    };
    if (exactId) {
      if (rows.length) pushHit(rows[0], 1 / 61, 1);
      return out;
    }
    let matches: Array<{ row: T; score: number }>;
    if (!query.trim() && structured) {
      const ordered = [...rows].sort((x,y)=>(boosts?.get(y.id) || 0)-(boosts?.get(x.id) || 0) || byId(x,y));
      matches = ordered.slice(0, count).map(row => ({ row, score: 1/61 + (boosts?.get(row.id) || 0) }));
    } else {
      matches = rank(rows, kind, query, assets, count, embedding, boosts);
    }
    for (const { row, score } of matches) pushHit(row, score, 1);

    if (!named && query.trim() && out.length < count && !["major","calendar"].includes(kind)) {
      const queries = approvedBridges(query,a.expanded_queries,a.excluded_keywords,assets.concept_synonyms);
      const start2 = performance.now();
      for (const eq of queries) {
        if (out.length >= count) break;
        const remaining = allRows.filter(r=>!seen.has(r.id));
        if (!remaining.length) break;
        hop2.queries.push(eq);
        const hits = new Map<string,Hit>();
        const related = kind !== "lab" ? remaining : remaining.filter(r=>{
          const hit = literalHit(r.fields ?? [],eq.split(/\s+/));
          if (hit) hits.set(r.id, hit);
          return Boolean(hit);
        });
        for (const { row,score } of rank(related,kind,eq,assets,count-out.length,undefined,boosts)) {
          pushHit(row,score,2,hits.get(row.id));
          hop2.added++;
        }
      }
      if (hop2.queries.length) hop2.latency_ms = Math.round(performance.now()-start2);
    }
    return out;
  }

  if (kind === "major" && major) {
    const plan = await loadMajorPlan(major.major_id);
    const courses = plan.courses.filter(c => exactId ? c.course_id === exactId : !a.current_semester || c.recommended_semester === a.current_semester);
    const target = a.target_transfer_major_id && data.majors_catalog.majors.some(m => m.major_id === a.target_transfer_major_id)
      ? await loadMajorPlan(a.target_transfer_major_id) : plan;
    if (a.target_transfer_major_id && target.major_id === a.target_transfer_major_id) targetTransferMajorId = target.major_id;
    const item = { ...plan, target_transfer_major_id: targetTransferMajorId, stage_courses: courses, core_skills: plan.major_core_skills, transfer_rules: target.transfer_rules,
      source_url:target.source_url, collected_at:target.collected_at, confidence_status:target.confidence_status };
    let courseFocus = "";
    if (exactId && courses[0]) {
      const names = new Map(plan.courses.map(c => [c.course_id, c.name]));
      const prior = courses[0].prerequisites.map(id => names.get(id)).filter(Boolean);
      const downstream = plan.courses.filter(c => c.prerequisites.includes(exactId)).map(c => c.name);
      courseFocus = "「" + courses[0].name + "」 · 先修课：" + (prior.join("、") || "目录未列出") +
        " · 直接依赖本课的后续课程：" + (downstream.join("、") || "目录未列出");
    }
    const reqs = (plan.curriculum_requirements ?? {}) as Record<string, unknown>;
    const majorHighlights = [
      plan.credits_note || `培养方案参考 ${plan.total_credits_required} 学分`,
      typeof reqs.software_proficiency_test === "string" ? reqs.software_proficiency_test : "",
      typeof reqs.graduation_thesis_requirement === "string" ? reqs.graduation_thesis_requirement : "",
      courses.length ? "核心课：" + courses.slice(0, 5).map(c => c.name).join("、") : "",
    ].filter(Boolean).join(" ");
    emit({ item, id: plan.major_id, title: plan.major_name, snippet: courseFocus || (target !== plan && target.transfer_rules ?
      "转入"+target.major_name+"，"+target.transfer_rules.assessment_method : majorHighlights) });
  } else if (kind === "lab") {
    const labs = await loadLabs();
    const specified = new Set(labs.filter(r=>query.split(" ").includes(r.lab_id) || r.lab_name === query).map(r=>r.lab_id));
    const advisors = new Set(labs.map(r=>r.advisor_name).filter(n=>n.length>=2 && query.includes(n)));
    const colleges = new Set(labs.map(r=>r.college).filter(c=>query.includes(c)));
    named = !!exactId || advisors.size > 0 || specified.size > 0;
    const labRows = labs.filter(r =>
      (exactId || !named || (specified.size ? specified.has(r.lab_id) : advisors.has(r.advisor_name)) && (!colleges.size || colleges.has(r.college))) &&
      (!a.college || r.college.includes(a.college)) && (!a.campus || r.campus === a.campus || r.secondary_campuses?.includes(a.campus))
      && (a.open_to_cross_majors == null || a.open_to_cross_majors === r.open_to_cross_majors)
      && (!major || r.open_to_cross_majors || r.related_majors.includes(major.major_name)))
      .map(item => {
        const core = item.required_skills.core_tech ?? [];
        const tools = item.required_skills.programming_and_tools ?? [];
        const nice = item.required_skills.nice_to_have ?? [];
        const ach = (item.achievements ?? []).slice(0, 2).map(s => s.slice(0, 80));
        const snippetParts = Array.from(new Set([...item.research_directions.slice(0, 5), ...core.slice(0, 4), ...tools.slice(0, 3)].filter(Boolean)));
        const snippet = [item.college, item.advisor_name, snippetParts.join("、")].join(" · ");
        const searchText = [item.college, item.campus || "", item.advisor_name, ...item.research_directions, ...core, ...tools, ...nice, ...ach].filter(Boolean).join(" ");
        const skillText = Object.values(item.required_skills).filter(Array.isArray).flat().join(" ").toLowerCase();
        return { item, fields: labFields(item), id: item.lab_id, title: item.lab_name, snippet, searchText, skillText };
      })
      .filter(r => {
        const text = (r.title + " " + r.searchText).toLowerCase() + " " + r.skillText;
        return !a.excluded_keywords?.some(w => skillMatches(w,text));
      });
    let boosts: Map<string, number> | undefined;
    if (a.known_skills?.length) {
      boosts = new Map();
      const total = a.known_skills.length;
      for (const r of labRows) {
        const matchedN = a.known_skills.filter(w => skillMatches(w,r.skillText)).length;
        if (matchedN) boosts.set(r.id, 0.006 * (matchedN / total));
      }
    }
    fields.recommended_labs = select(labRows, boosts);
  } else if (kind === "outlet") {
    fields.recommended_outlets = select((await loadOutlets()).filter(r =>
      (!major || r.related_majors.includes(major.major_name)) && (!a.degree_preference || r.degree_preference?.includes(a.degree_preference))
      && (!a.suzhou_ecosystem_fit || r.suzhou_ecosystem_fit?.includes(a.suzhou_ecosystem_fit))
      && (!a.exclude_high_ai_risk || (r.ai_impact_warning?.risk_score || 0) < 4) && (!a.interview_prep || r.interview_rounds?.length))
      .map(item => ({ item, id: item.outlet_id, title: item.title, snippet: a.interview_prep && item.interview_rounds?.length
        ? item.interview_rounds.map(stage => stage.round+"，"+stage.focus).join(" · ")
        : [item.must_have_skills.slice(0,4).join("、"), item.degree_preference, item.category].join(" · ") }))
      .filter(r => (!a.exclude_hardware || !/硬件|电路|嵌入式|单片机|芯片/.test(r.title+r.snippet)) &&
                   (!a.exclude_heavy_coding || !/Java|C\+\+|编程|后端|前端|算法|代码|软件开发/i.test(r.title+r.snippet))));
  } else if (kind === "company") {
    const cluster = major ? (await loadPlaybooks()).major_to_playbook_map[major.major_id] : "";
    fields.matched_companies = select((await loadCompanies()).filter(r => (!a.city || r.city === a.city)
      && (!a.industry_sector || r.industry_sector === a.industry_sector)
      && (!major || r.suited_majors.includes(major.major_name) || r.discipline_clusters.includes(cluster)))
      .map(item => ({ item, id: item.company_id, title: item.company_name, snippet: [item.city, item.industry_sector,
        ...item.typical_intern_roles.slice(0,3), ...item.application_windows.slice(0,1)].join(" · ") })));
  } else if (kind === "competition") {
    const qLow = query.toLowerCase();
    const isAliasHit = (r: { name: string; aliases?: string[] }) => Boolean(
      qLow && (qLow.includes(r.name.toLowerCase()) ||
        (r.aliases ?? []).some(alias => alias.trim().length >= 2 && qLow.includes(alias.trim().toLowerCase()))),
    );
    const compBoosts = new Map<string, number>();
    const compRows = (await loadCompetitions()).filter(r => {
      const hit = isAliasHit(r);
      if (hit) compBoosts.set(r.comp_id, 0.08);
      return (!a.tier || r.tier === a.tier)
        && (!a.only_84_whitelist || r.in_84_whitelist)
        && (!a.hard_tech_track || r.hard_tech_track === a.hard_tech_track)
        && (!major || hit || [...(r.related_majors ?? []), ...(r.suitable_majors ?? [])].includes(major.major_name));
    }).map(item => ({ item, id: item.comp_id, title: item.name,
      snippet: [item.tier, item.aliases?.slice(0, 4).join("、"), item.registration_window].join(" · ") }));
    fields.recommended_competitions = select(compRows, compBoosts.size ? compBoosts : undefined);
  } else if (kind === "grad") {
    fields.matched_graduate_programs = select((await loadGraduatePrograms()).programs.filter(r =>
      (!major || !!query || r.related_undergrad_majors.includes(major.major_name)) &&
      (!a.college || r.college === a.college) && (!a.math_level || r.math_level === a.math_level) &&
      (a.uses_408 == null || r.uses_national_408 === a.uses_408) && (!a.degree_type || r.degree_type === a.degree_type))
      .map(item => ({ item, id: item.program_id, title: item.program_name,
        snippet: [item.college,item.degree_type,...item.preliminary_subjects].join(" · ") })));
  } else if (kind === "policy") {
    fields.policy_cards = select(data.advisor.policies.map((item,i) => ({ item, id: "policy_"+i, title: item.title, snippet: item.summary }))
      .filter(r => !a.policy_tabs?.length || a.policy_tabs.includes(r.item.policy_tab)));
  } else if (kind === "calendar") {
    const policies = await loadPolicies();
    select((policies.campus_calendar.events ?? []).filter(r => (!a.month || a.month === r.month)
      && (!a.urgency || a.urgency === r.urgency) && (!a.grade || r.target_grades.includes("大"+"一二三四五"[a.grade-1])))
      .map(item => ({ item, id: item.event_id, title: item.title, snippet: item.month+"月 · "+item.urgency+" · "+item.action_summary })));
    if (a.include_playbook && major) {
      const books = await loadPlaybooks();
      const item = books.playbooks.find(b => b.playbook_id === books.major_to_playbook_map[major.major_id]);
      if (item) { fields.matched_playbook = item; emit({ item, id: item.playbook_id, title: item.title, snippet: item.subtitle }, "playbook"); }
    }
    if (/绩点|学分|挂科|gpa/i.test(query)) {
      const r = policies.curriculum_credit_rules.graduation_and_credit_system as Record<string, string>;
      const key = /挂科|预警/.test(query) ? "academic_warning_rules" : "degree_awarding_reference";
      const summary = typeof r[key] === "string" ? r[key] : Object.values(r[key] || {}).filter(v => typeof v === "string").join(" ");
      const item: PolicyCard = { title: r.section_title, source_url: r.source_url, confidence_status: r.confidence_status,
        policy_tab: "curriculum_credit_rules", policy_view: "courses", summary, collected_at: r.collected_at, policy_section_id: key };
      fields.policy_cards = [item];
      emit({ item, title: item.title, id: "credit_rules", snippet: summary }, "policy");
    }
  }
  return { fields, evidence, items, targetTransferMajorId, tool_name: call.name, latency_ms: Math.round(performance.now()-start), hop2 };
}
