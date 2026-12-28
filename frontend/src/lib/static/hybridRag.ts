import { categories, countFor, focus, topics } from "./turnContext";
import MiniSearch from "minisearch";
import type { AgentTurnResponse, PolicyCard, SessionMemoryState } from "@/types/api";
import type { AdvisorCatalog } from "@/types/advisorCatalog";
import { expandQuery, grams, project, tokenize } from "../core/conceptSynonyms";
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
export interface ToolArgs {
  query?: string; top_k?: number; major_id?: string; major_query?: string; target_transfer_major_id?: string; current_semester?: number;
  college?: string; campus?: string; known_skills?: string[]; excluded_keywords?: string[]; open_to_cross_majors?: boolean;
  degree_preference?: string; suzhou_ecosystem_fit?: string; exclude_high_ai_risk?: boolean; exclude_heavy_coding?: boolean;
  exclude_hardware?: boolean; interview_prep?: boolean; city?: string; industry_sector?: string; tier?: string;
  hard_tech_track?: string; only_84_whitelist?: boolean; uses_408?: boolean; degree_type?: string; math_level?: string;
  policy_tabs?: string[]; grade?: number; month?: number; urgency?: string; include_playbook?: boolean; topic?: string;
}
export type ToolCall = { name: ToolName; arguments: ToolArgs };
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
    if (key !== "major_id" && !(search && ["query","top_k"].includes(key)) && !fields[name].includes(key)) return;
    if (key === "top_k") {
      if (!Number.isSafeInteger(v)) return;
      args[key] = Math.max(1,Math.min(toolKinds[name] === "policy" ? 4 : 5, v));
    } else if (limits.has(key)) {
      if (!Number.isInteger(v) || v < 1 || v > limits.get(key)!) return;
      args[key] = v;
    } else if (booleans.has(key)) {
      if (typeof v !== "boolean") return;
      args[key] = v;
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

type Row = { id: string; title: string; snippet: string; item: {
  source_url: string; collected_at?: string; confidence_status: string; advisor_name?: string; public_email?: string;
} };
const cache = new WeakMap<RagAssets, Map<string, MiniSearch>>();

function rank<T extends Row>(rows: T[], kind: string, input: string, assets: RagAssets, count: number, embedding?: number[]) {
  if (!rows.length) return [];
  if (!input.trim()) return [];
  const { query, direct, extra } = expandQuery(input, assets.focus, assets.concept_synonyms);
  const expanded = [query, ...extra].join(" ");
  const vector = assets.vector_mode === "deterministic_concept_512" ? project(expanded, assets.focus) : embedding;
  const docs = assets.docs.filter(d => d.doc_type === kind);
  const ids = new Map(docs.map(d => [d.entity_id, d.doc_id]));
  const searches = cache.get(assets) ?? new Map<string, MiniSearch>();
  cache.set(assets, searches);
  let engine = searches.get(kind);
  const indexed = docs.length && assets.words.length === assets.docs.length;
  if (!engine || !indexed) {
    engine = new MiniSearch({ fields: ["title", "words"], tokenize: (s, field) => field === "words" ? s.split(" ") : tokenize(s) });
    engine.addAll(indexed ? docs.map(d => ({ id: d.entity_id, title: d.title, words: assets.words[d.doc_id].join(" ") }))
      : rows.map(r => ({ id: r.id, title: r.title, words: tokenize(r.snippet).join(" ") })));
    if (indexed) searches.set(kind, engine);
  }
  const bm = new Map(engine.search(expanded, { boost: { title: 2 } }).map(r => [r.id, r.score]));
  const tokens = Array.from(new Set([...grams(query), ...direct]));
  const scores = rows.map(row => {
    const i = ids.get(row.id);
    let dense = 0;
    if (i !== undefined && assets.vectors && assets.scales && vector?.length === 512) {
      const at = 16 + i * 516;
      for (let d=0; d<512; d++) dense += assets.vectors[at + 4 + d] * vector[d];
      dense *= assets.scales.getFloat32(at, true);
    }
    const title = row.title.toLowerCase(), body = row.snippet.toLowerCase();
    function match(words: string[], a: number, b: number) {
      return words.reduce((s, w) => s + a*Number(title.includes(w)) + b*Number(body.includes(w)), 0);
    }
    const structural = match(direct,12,5) + match(tokens,2,1) + match(extra,.4,.2) + (query.includes(title) ? 25 : 0);
    const lexical = bm.get(row.id) || 0;
    if (assets.vector_mode !== "bge_small_zh_v1.5" && !structural && !lexical) dense = 0;
    return { row, dense, structural, bm: lexical, score: 0,
      literal: Number(query.includes(title) || direct.some(w => title.includes(w))) };
  });
  for (const key of ["bm", "dense", "structural"] as const) {
    [...scores].sort((a,b) => b[key]-a[key]).forEach((r,i) => {
      if (r[key] > 1e-6) r.score += (key === "structural" ? .8 : 1) / (60 + i + 1);
    });
  }
  return scores.filter(r => r.score > 0).sort((a,b) => b.literal-a.literal || b.score-a.score || b.structural-a.structural).slice(0, count);
}

export function fallbackCalls(msg: string, m: SessionMemoryState, catalog: AdvisorCatalog, relation="follow_up") {
  const calls: ToolCall[] = [];
  const signals = understandQuery(msg, catalog, m.major_id, m.excluded_preferences);
  const current = categories(msg);
  const continued = !current.length && ["refinement","follow_up"].includes(relation);
  const kinds = continued ? categories(m.active_topic || "") : current;
  const goals = m.active_goals?.length ? m.active_goals : !kinds.length && !m.active_topic ? m.goals : [];
  const add = (name: ToolName, args: ToolArgs = {}) => {
    const kind = toolKinds[name];
    const query = Array.from(new Set([kinds.length > 1 ? focus(msg,kind) : msg,
      ...(continued ? m.active_interests ?? [] : [])])).join(" ").slice(0,1200);
    const count = countFor(msg,topics[kind]);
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
  const tech = kinds.includes("lab") || !kinds.length && /深度学习|agent|智能体|神经网络|大模型|机器学习/i.test(msg);
  const general = !calls.length, prefs = m.excluded_preferences.join(" ");
  if (tech || general && (goals.includes("research_lab") || !goals.length && !kinds.length))
    add("search_labs_hybrid", { known_skills: m.known_skills, open_to_cross_majors: msg.includes("跨专业") ? true : undefined });
  if (general && goals.includes("postgrad_exam")) add("search_grad_programs");
  if (kinds.includes("outlet") || general && (goals.includes("direct_employment") || !kinds.length && !goals.length))
    add("search_outlets_hybrid", { exclude_heavy_coding: /代码|编程|no_heavy_coding/.test(prefs), exclude_hardware: /硬件|no_hardware/.test(prefs),
      exclude_high_ai_risk: prefs.includes("高风险"), interview_prep: msg.includes("面试"), degree_preference: msg.includes("本科直通") ? "本科直通" : "" });
  const secondary = (c: ToolCall) => Number(["query_major_plan","search_grad_programs"].includes(c.name));
  if (policy && calls.length > 3) calls.sort((a,b) => secondary(a)-secondary(b));
  if (kinds.includes("lab")) calls.sort((a,b)=> Number(toolKinds[b.name]==="lab")-Number(toolKinds[a.name]==="lab"));
  return calls.slice(0,3);
}

export async function executeTool(call: ToolCall, data: AdvisorCatalog, assets: RagAssets, embedding?: number[]) {
  const validated = validateCall(call, data);
  if (!validated) throw new TypeError("无效的检索参数");
  const start = performance.now(), kind = toolKinds[call.name], a = validated.arguments;
  const query = a.query || a.topic || "";
  const major = a.major_query ? statedMajor(a.major_query, data, true)
    : data.majors_catalog.majors.find(r => r.major_id === a.major_id);
  const fields: Partial<AgentTurnResponse> = {};
  const evidence: EvidenceItem[] = [];
  const items: unknown[] = [];
  function emit(r: Row, type: string = kind) {
    const v = r.item;
    evidence.push({ eid: "", entity_type: type, entity_id: r.id, title: r.title, snippet: r.snippet.slice(0,240),
      source_url: v.source_url, confidence_status: v.confidence_status, collected_at: v.collected_at || "",
      advisor_name: v.advisor_name, public_email: v.public_email });
    items.push(v);
  }
  function select<T extends Row>(rows: T[]) {
    const count = Math.max(1, Math.min(kind === "policy" ? 4 : 5, Math.trunc(a.top_k || 3)));
    const structured = Object.entries(a).some(([k,v]) => {
      if (k === "major_id") return !!major && kind !== "policy" && kind !== "calendar";
      if (["query","topic","top_k","include_playbook"].includes(k)) return false;
      if (k === "open_to_cross_majors" || k === "uses_408") return typeof v === "boolean";
      return Array.isArray(v) ? v.length > 0 : !!v;
    });
    const matches = !query && structured ? rows.slice(0,count).map(row => ({row, score:1/61}))
      : rank(rows, kind, query, assets, count, embedding);
    return matches.map(({row, score}) => {
      emit(row);
      return kind === "lab" ? { ...row.item, match_score: Math.min(100, Math.round(score*2200)), match_reason: row.snippet } : row.item;
    }) as Array<T["item"]>;
  }

  if (kind === "major" && major) {
    const plan = await loadMajorPlan(major.major_id);
    const courses = plan.courses.filter(c => !a.current_semester || c.recommended_semester === a.current_semester);
    const target = a.target_transfer_major_id && data.majors_catalog.majors.some(m => m.major_id === a.target_transfer_major_id)
      ? await loadMajorPlan(a.target_transfer_major_id) : plan;
    const item = { ...plan, stage_courses: courses, core_skills: plan.major_core_skills, transfer_rules: target.transfer_rules,
      source_url:target.source_url, collected_at:target.collected_at, confidence_status:target.confidence_status };
    emit({ item, id: plan.major_id, title: plan.major_name, snippet: target !== plan && target.transfer_rules ?
      "转入"+target.major_name+"，"+target.transfer_rules.assessment_method : "培养方案参考 " + plan.total_credits_required +
      " 学分，" + courses.slice(0,5).map(c => c.name).join("、") });
  } else if (kind === "lab") {
    fields.recommended_labs = select((await loadLabs()).filter(r =>
      (!a.college || r.college.includes(a.college)) && (!a.campus || r.campus === a.campus || r.secondary_campuses?.includes(a.campus))
      && (a.open_to_cross_majors == null || a.open_to_cross_majors === r.open_to_cross_majors)
      && (!major || r.open_to_cross_majors || r.related_majors.includes(major.major_name)))
      .map(item => ({ item, id: item.lab_id, title: item.lab_name,
        snippet: [item.college,item.advisor_name,[...item.research_directions.slice(0,4),...item.required_skills.core_tech.slice(0,3)].join("、")].join(" · ") }))
      .filter(r => {
        const skills = Object.values(r.item.required_skills).filter(Array.isArray).flat().join(" ").toLowerCase();
        const text = (r.title + r.snippet).toLowerCase() + skills;
        return (!a.known_skills?.length || a.known_skills.some(w => skills.includes(w.toLowerCase()))) &&
          !a.excluded_keywords?.some(w => text.includes(w.toLowerCase()));
      }));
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
    fields.recommended_competitions = select((await loadCompetitions()).filter(r => (!a.tier || r.tier === a.tier)
      && (!a.only_84_whitelist || r.in_84_whitelist) && (!a.hard_tech_track || r.hard_tech_track === a.hard_tech_track)
      && (!major || [...(r.related_majors ?? []), ...(r.suitable_majors ?? [])].includes(major.major_name)))
      .map(item => ({ item, id: item.comp_id, title: item.name,
        snippet: [item.tier,item.aliases?.slice(0,4).join("、"),item.registration_window].join(" · ") })));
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
  return { fields, evidence, items, tool_name: call.name, latency_ms: Math.round(performance.now()-start) };
}
