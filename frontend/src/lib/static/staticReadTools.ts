import type { GoalType } from "@/types/api";
import type { AgentArtifact, AgentArtifactKind, AgentEvidenceItem, AgentStreamRequest } from "@/types/agentStream";
import { academicSkill } from "../core/academicSkills";
import { publicLabEmail } from "../core/redlineGuardrail";
import { safeSourceUrl } from "../privacy";
import { buildInterviewStepCatalog } from "./chunks";
import { executeTool, fallbackCalls, type ToolCall } from "./hybridRag";
import { loadRagChunks } from "./ragChunks";
import { extractQueryTerms } from "./turnContext";

type Fields = Record<string, unknown>;
const pick = (obj: Fields, ...keys: string[]) => Object.fromEntries(keys.filter(k => k in obj).map(k => [k, obj[k]]));
function readCalls(name: string, a: Fields, req: AgentStreamRequest): ToolCall[] {
  const query = String(a.query ?? "");
  const search = pick(a, "query", "top_k");
  if (name === "search_suda_labs") return [{ name: "search_labs_hybrid", arguments: {
    ...search, ...pick(a, "campus", "college", "expanded_queries"), known_skills: req.known_skills,
  } }];
  if (name === "query_major_plan") return [{ name, arguments: {
    ...pick(a, "major_query", "target_transfer_major_id", "current_semester"), major_id: String(a.major_id || req.major_id),
  } }];
  const calls: ToolCall[] = [];
  if (name === "lookup_suda_policies") {
    calls.push({ name: "lookup_policy_clauses", arguments: { query } });
    if (a.month || a.grade || /日历|校历|绩点|学分|挂科|预警|月份|gpa/i.test(query))
      calls.push({ name: "check_gpa_and_calendar", arguments: { ...pick(a, "month", "grade"), topic: query } });
  } else {
    const include = (scope: string) => !a.scope || a.scope === "both" || a.scope === scope;
    if (name === "search_competitions_and_grad") {
      if (include("competition")) calls.push({ name: "search_competitions_hybrid", arguments: { ...search, ...pick(a, "tier") } });
      if (include("grad")) calls.push({ name: "search_grad_programs", arguments: { ...search, ...pick(a, "uses_408") } });
    } else {
      if (include("outlet")) calls.push({ name: "search_outlets_hybrid", arguments: search });
      if (include("company")) calls.push({ name: "search_companies_hybrid", arguments: { ...search, ...pick(a, "city") } });
    }
  }
  if (!calls.length) throw new Error("无效的查证范围");
  return calls;
}


export interface StaticReadContext {
  req: AgentStreamRequest;
  artifacts: ReadonlyMap<AgentArtifactKind, AgentArtifact>;
  evidence: AgentEvidenceItem[];
}

export function createStaticReadTools(context: StaticReadContext) {
  const { req, artifacts, evidence: pool } = context;
  let catalogPromise: ReturnType<typeof buildInterviewStepCatalog> | undefined;
  let scoutFailed = false;
  const tools = {
    get scoutFailed() { return scoutFailed; },
    async execute(name: string, args: Fields) {
      return { result: await search(readCalls(name, args, req)) };
    },
    async scout(deep: boolean) {
      scoutFailed = false;
      const pins = req.pinned_entities ?? [];
      const calls: (ToolCall & { exactId?: string })[] = [];
      for (const pin of pins) {
        const { entity_type: type, entity_id: id } = pin;
        if (type === "artifact") continue;
        if (type === "major") calls.push({ name: "query_major_plan", arguments: { major_id: id } });
        else calls.push({ name: type === "lab" ? "search_labs_hybrid" :
          type === "policy" ? "lookup_policy_clauses" : "search_competitions_hybrid",
          arguments: { query: id }, exactId: id });
      }
      if (deep) {
        const query = ((academicSkill(req.active_skill_id)?.query ?? "") + " " + req.message).trim().slice(0, 300);
        calls.push({ name: "lookup_policy_clauses", arguments: { query, top_k: 2 } });
        if (req.major_id) calls.push({ name: "query_major_plan",
          arguments: { major_id: req.major_id, current_semester: req.grade * 2 - 1 } });
        for (const [pattern, name] of [[/实验室|课题组|导师|科研|套磁/, "search_labs_hybrid"],
          [/竞赛|比赛|大赛/, "search_competitions_hybrid"], [/考研|研招|研究生/, "search_grad_programs"],
          [/实习|就业|岗位/, "search_outlets_hybrid"]] as const)
          if (pattern.test(query)) calls.push({ name, arguments: { query, top_k: 2 } });
      }
      if (calls.length) await search(calls, true).catch(() => { scoutFailed = true; });
      const pinned_entities = pins.flatMap(({ entity_type, entity_id }) => {
        const match = entity_type === "artifact"
          ? Array.from(artifacts.values()).find(a => a.artifact_id === entity_id)
          : pool.find(e => e.entity_type === entity_type && e.entity_id === entity_id);
        return match ? [{ entity_type, entity_id, title: match.title }] : [];
      });
      return { pinned_entities, scout_evidence: pool.slice(0, 16).map(e =>
        pick({ ...e }, "eid", "entity_type", "entity_id", "title", "snippet", "match_level")) };
    },

    async offlineFallback() {
      try {
        const catalog = catalogPromise ??= buildInterviewStepCatalog();
        const { message, grade, major_id, goals, known_skills } = req;
        const calls = fallbackCalls(message.slice(0, 1200), {
          major_id, grade, goals: goals as GoalType[], known_skills, interests: [], excluded_preferences: [],
          active_query_terms: extractQueryTerms(message.slice(0, 1200)),
          weekly_hours: "", academic_pace: "", special_concerns: [], clarify_rounds_used: 0,
        }, await catalog);
        for (const call of calls) await search([call]).catch(() => undefined);
      } catch { /* A disconnected device may not have cached the catalog yet. */ }
      if (!pool.length) return "当前处于离线模式，校内目录里暂未查到对应条目。可以补充专业、课程名或研究关键词后再查。";
      return ["当前处于离线模式，以下是本地目录的查证结果。", ...pool.slice(0, 4).map(e => {
        const match = e.match_level === "adjacent" ? "（邻近方向）" : e.match_level === "filter_only" ? "（仅符合筛选条件）" : "";
        return `- ${e.title}${match} · ${e.snippet} [${e.eid}]`;
      })].join("\n");
    }
  };
  return tools;

  async function search(calls: (ToolCall & { exactId?: string })[], optional = false) {
    const [catalog, assets] = await Promise.all([catalogPromise ??= buildInterviewStepCatalog(), loadRagChunks()]);
    const results = new Map<string, Fields>();
    // Fetch concurrently, then commit in request order so citations are stable.
    const bundles = await Promise.all(calls.map(async call => {
      try { return await executeTool(call, catalog, assets, undefined, call.exactId); }
      catch (err) { if (!optional) throw err; scoutFailed = true; }
    }));
    for (let index = 0; index < bundles.length; index++) {
      const bundle = bundles[index];
      if (!bundle) continue;
      const call = calls[index];
      const { evidence, items } = bundle;
      evidence.forEach((item, i) => {
        const row = items[i] as Fields;
        const { entity_type, entity_id } = item;
        let entry = pool.find(e => e.entity_type === entity_type && e.entity_id === entity_id);
        if (!entry) {
          const safe = safeSourceUrl(item.source_url);
          entry = { ...item, eid: "E" + (pool.length + 1), source_url: safe.passed ? safe.url : "" };
          delete entry.public_email;
          if (entity_type === "lab") {
            Object.assign(entry, pick(row, "lab_id", "lab_name", "advisor_name", "college", "campus"));
            const email = publicLabEmail(item);
            if (email) entry.public_email = email;
          } else if (entity_type === "major") Object.assign(entry, pick(row, "total_credits_required", "has_detailed_dag"));
          else if (entity_type === "policy") entry.official_policy_text = String(row.official_policy_text || "").slice(0, 500);
          pool.push(entry);
        }
        const compact: Fields = {
          ...pick({ ...entry }, "eid", "entity_type", "entity_id", "title", "confidence_status", "campus", "advisor_name", "total_credits_required"),
          snippet: item.snippet, match_level: item.match_level, retrieval_hop: item.retrieval_hop,
        };
        if (entity_type === "lab") Object.assign(compact, { matched_field: item.matched_field, matched_excerpt: item.matched_excerpt?.slice(0, 100) });
        if (entity_type === "major" && call.arguments.current_semester && Array.isArray(row.stage_courses))
          compact.courses = row.stage_courses.slice(0, 24).map(c => pick(c, "course_id", "name", "credits", "prerequisites", "is_core"));
        results.set(entry.eid, compact);
      });
    }
    return { hit_count: results.size, evidence: Array.from(results.values()) };
  }
}
