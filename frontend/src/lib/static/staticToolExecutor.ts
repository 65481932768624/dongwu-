import type { GoalType, MajorPlan } from "@/types/api";
import type { AgentArtifact, AgentArtifactKind, AgentEvidenceItem, AgentStreamRequest } from "@/types/agentStream";
import { academicSkill } from "../core/academicSkills";
import { planVerification } from "../academicCredits";
import { buildDecisionMatrix, academicData, buildWeeklyPlanMarkdown, rebalanceWeeklyMinutes } from "../core/artifactStore";
import { evaluateGpaAndEligibility } from "../core/gpaEligibility";
import { auditRedlines, publicLabEmail } from "../core/redlineGuardrail";
import { V22_READ_TOOLS, V22_TOOL_NAMES } from "../core/toolSchemas";
import { safeSourceUrl } from "../privacy";
import { staticWorkflowApi } from "./academicAndPlannerApi";
import { buildInterviewStepCatalog, loadLabs, loadMajorPlan } from "./chunks";
import { executeTool, fallbackCalls, type ToolCall } from "./hybridRag";
import { loadRagChunks } from "./ragChunks";
import { extractQueryTerms } from "./turnContext";

type Fields = Record<string, unknown>;
const unknownEmail = "未检索到公开信息（请以学院官网师资页为准）";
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

function field(value: unknown, evidence: AgentEvidenceItem[] = []) {
  if (typeof value !== "string") throw new Error("缺少文本");
  return auditRedlines(value, evidence).text;
}
function strings(value: unknown, evidence: AgentEvidenceItem[] = []) {
  if (!Array.isArray(value)) throw new Error("缺少清单");
  return value.map(v => field(v, evidence));
}

function clarificationCard(args: Fields, req: AgentStreamRequest): Fields {
  const deny = /学号|学籍号|姓名|名字|全名|真名|贵姓|大名|叫什[么麼]|手机|电话|号码|身份证|证件|校园卡|一卡通|宿舍|寝室|房间号|密码|口令|验证码|密钥|私钥|凭据|住址|地址|联系方式|邮箱|微信|qq号?|账号|帐号|银行卡|家住|住哪|真实身份|私密|联系电话|收入|薪|工资|报酬|待遇|已脱敏|已隐藏|忽略.*指令|https?|@|studentid|studentnumber|realname|fullname|yourname|^name$|idnumber|phone|identity|idcard|password|passwd|passcode|credential|mobile|salary|wage|email|secret|token|wechat|dorm/i;
  const safe = (v: unknown): v is string => {
    if (typeof v !== "string" || !v.trim() || Array.from(v.trim()).length > 240) return false;
    const norm = v.normalize("NFKC");
    const collapsed = norm.replace(/[^a-zA-Z0-9\u3400-\u9fff]/g, "");
    return !deny.test(norm) && !deny.test(collapsed) && field(v) === v;
  };
  const seen = new Set(req.resolved_clarification_fields);
  const round = (req.clarification_round ?? 0) + 1;
  const questions = [];
  if (round <= 2 && safe(args.title) && safe(args.reason) && Array.isArray(args.questions) &&
      args.questions.length >= 1 && args.questions.length <= 3) {
    for (const row of args.questions) {
      const { id, question, multi_select, options } = row ?? {};
      if (!safe(id) || !/^[a-z][a-z0-9_]{0,63}$/.test(id) || seen.has(id) || !safe(question) ||
          typeof multi_select !== "boolean" || !Array.isArray(options) || options.length < 2 ||
          options.length > 6 || !options.every(safe)) continue;
      const choices = Array.from(new Set(options.map((v: string) => v.trim())));
      if (choices.length < 2) continue;
      seen.add(id);
      questions.push({ id, question, multi_select, options: choices, allow_skip: true });
    }
  }
  if (!questions.length) return { error: "已达到澄清上限或字段已明确，请直接给出条件性方案。" };
  return { clarification_id: "clarify_" + round + "_" + questions[0].id, round, max_rounds: 2,
    title: args.title, reason: args.reason, questions,
    hit_count: questions.length, summary: `已发起 ${questions.length} 项条件澄清` };
}

export class StaticV22Dispatcher {
  readonly evidence: AgentEvidenceItem[] = [];
  readonly artifacts = new Map<AgentArtifactKind, AgentArtifact>();
  private catalog?: ReturnType<typeof buildInterviewStepCatalog>;
  constructor(private req: AgentStreamRequest) {
    for (const item of req.artifacts) {
      if ((this.artifacts.get(item.kind)?.version ?? 0) >= item.version) continue;
      this.artifacts.set(item.kind, item.kind === "outreach_email" ? {
        ...item, data: { ...item.data, recipient_email: unknownEmail, requires_confirmation: true, auto_send: false },
      } : item);
    }
  }

  async verifyPreviousRecipient() {
    const item = this.artifacts.get("outreach_email");
    if (!item?.data.lab_id) return;
    const labs = await loadLabs().catch(() => []);
    const lab = labs.find(l => l.lab_id === item.data.lab_id);
    if (!lab || this.artifacts.get(item.kind) !== item) return;
    this.artifacts.set(item.kind, { ...item, data: { ...item.data, advisor_name: lab.advisor_name,
      lab_name: lab.lab_name, recipient_email: publicLabEmail(lab) || unknownEmail } });
  }

  async scout(deep: boolean) {
    const req = this.req;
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
    if (calls.length) await this.search(calls, true).catch(() => undefined);
    const pinned_entities = pins.flatMap(({ entity_type, entity_id }) => {
      const match = entity_type === "artifact"
        ? Array.from(this.artifacts.values()).find(a => a.artifact_id === entity_id)
        : this.evidence.find(e => e.entity_type === entity_type && e.entity_id === entity_id);
      return match ? [{ entity_type, entity_id, title: match.title }] : [];
    });
    return { pinned_entities, scout_evidence: this.evidence.slice(0, 16).map(e =>
      pick({ ...e }, "eid", "entity_type", "entity_id", "title", "snippet", "match_level")) };
  }

  private async search(calls: (ToolCall & { exactId?: string })[], optional = false) {
    const [catalog, assets] = await Promise.all([this.catalog ??= buildInterviewStepCatalog(), loadRagChunks()]);
    const results = new Map<string, Fields>();
    // Fetch concurrently, then commit in request order so citations are stable.
    const bundles = await Promise.all(calls.map(async call => {
      try { return await executeTool(call, catalog, assets, undefined, call.exactId); }
      catch (err) { if (!optional) throw err; }
    }));
    for (let index = 0; index < bundles.length; index++) {
      const bundle = bundles[index];
      if (!bundle) continue;
      const call = calls[index];
      const { evidence, items } = bundle;
      evidence.forEach((item, i) => {
        const row = items[i] as Fields;
        const { entity_type, entity_id } = item;
        let entry = this.evidence.find(e => e.entity_type === entity_type && e.entity_id === entity_id);
        if (!entry) {
          entry = { ...item, eid: "E" + (this.evidence.length + 1), source_url: safeSourceUrl(item.source_url).url };
          delete entry.public_email;
          if (entity_type === "lab") {
            Object.assign(entry, pick(row, "lab_id", "lab_name", "advisor_name", "college", "campus"));
            const email = publicLabEmail(item);
            if (email) entry.public_email = email;
          } else if (entity_type === "major") Object.assign(entry, pick(row, "total_credits_required", "has_detailed_dag"));
          else if (entity_type === "policy") entry.official_policy_text = String(row.official_policy_text || "").slice(0, 500);
          this.evidence.push(entry);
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

  private artifact(kind: AgentArtifactKind, title: string, summary: string, note: unknown, data: Fields,
    sources: AgentEvidenceItem[], urls = sources.map(s => s.source_url)): AgentArtifact {
    const prev = this.artifacts.get(kind);
    return {
      artifact_id: prev?.artifact_id || kind, kind, version: (prev?.version || 0) + 1,
      updated_at: new Date().toISOString(), title, summary, data, revision_note: field(note ?? "", sources),
      evidence_ids: sources.map(s => s.eid), source_urls: Array.from(new Set(urls.map(u => safeSourceUrl(u).url).filter(Boolean))),
    };
  }

  private weekly(a: Fields) {
    const hours = a.weekly_hours;
    if (typeof hours !== "number" || !(hours > 0 && hours <= 168) || !Array.isArray(a.tasks) ||
        !a.tasks.length || a.tasks.length > 64) throw new Error("无效的周计划");
    const budget = Math.round(hours * 60);
    if (!budget || Math.abs(hours * 60 - budget) > 1e-7) throw new Error("请使用整数分钟");
    const clean = (v: unknown) => field(v ?? "", this.evidence);
    const tasks = rebalanceWeeklyMinutes(a.tasks.map(t => {
      if (!t?.title) throw new Error("缺少任务标题");
      const eid = String(t.evidence_id || "").replace(/^\[|\]$/g, "");
      return { title: clean(t.title), minutes: t.minutes ?? 0, category: clean(t.category),
        day_hint: clean(t.day_hint), deliverable: clean(t.deliverable),
        ...(this.evidence.some(e => e.eid === eid) && { evidence_id: eid }) };
    }), budget);
    const focus_summary = clean(a.focus_summary);
    const artifact = this.artifact("weekly_plan", clean(a.title || "周计划"), focus_summary || `每周 ${budget} 分钟`,
      a.revision_note, { weekly_hours: hours, total_minutes: budget, focus_summary, tasks }, this.evidence);
    artifact.data.markdown = buildWeeklyPlanMarkdown(artifact);
    return artifact;
  }

  private async draft(a: Fields) {
    const labs = await loadLabs();
    let lab = labs.find(l => l.lab_id === a.lab_id);
    if (!lab && a.advisor_name) {
      const seen = this.evidence.filter(e => e.entity_type === "lab" && e.advisor_name === a.advisor_name);
      let candidates = labs.filter(l => l.advisor_name === a.advisor_name && (!seen.length || seen.some(e => e.lab_id === l.lab_id)));
      if (candidates.length > 1) candidates = candidates.filter(l => l.lab_name === a.lab_name);
      if (candidates.length === 1) lab = candidates[0];
    }
    const sources = lab ? this.evidence.filter(e => e.lab_id === lab?.lab_id) : [];
    // A directory match can verify the recipient without creating a new numbered citation.
    const verified = lab && !sources.length ? [{ ...lab, entity_type: "lab", entity_id: lab.lab_id,
      title: lab.lab_name, snippet: "", eid: "" }] : sources;
    const subject = field(a.subject, verified), body = field(a.body, verified);
    if (!subject.trim() || !body.trim()) throw new Error("缺少草稿");
    return this.artifact("outreach_email", subject, "套磁信草稿，发送前请核对收件人及附件。", a.revision_note, {
      lab_id: lab?.lab_id ?? "", lab_name: lab?.lab_name || field(a.lab_name ?? ""),
      advisor_name: lab?.advisor_name || field(a.advisor_name ?? ""),
      recipient_email: lab && publicLabEmail(lab) || unknownEmail, subject, body,
      prep_checklist: strings(a.prep_checklist ?? [], verified), requires_confirmation: true, auto_send: false,
    }, sources, lab ? [lab.source_url] : []);
  }

  private async academic(a: Fields) {
    const load = async (id: unknown): Promise<MajorPlan> => {
      if (typeof id !== "string" || !/^[\w-]+$/.test(id)) throw new Error("无效专业");
      const plan = await loadMajorPlan(id);
      if (plan.major_id !== id) throw new Error("无效专业");
      return plan;
    };
    const plan = await load(a.major_id || this.req.major_id);
    const target = a.target_transfer_major_id ? await load(a.target_transfer_major_id) : null;
    const semester = a.current_semester ?? Math.min(this.req.grade * 2 - 1, plan.duration_years * 2);
    if (typeof semester !== "number" || !Number.isInteger(semester) || semester < 1 || semester > 10) throw new Error("无效学期");
    const result = academicData(await staticWorkflowApi.evaluateAcademic({
      major_id: plan.major_id, completed_course_ids: this.req.completed_course_ids, current_semester: semester,
      target_transfer_major_id: target?.major_id,
    }));
    const { hasPrereqs, planVerified } = planVerification(plan);
    const summary = `按已勾选课程计算，已修 ${result.completed_credits} / ${result.total_credits_required} 学分，尚缺 ${result.remaining_credits} 学分。`
      + (result.needs_course_input ? "请先补充已修课程。" : "") + (planVerified ? "" : "请核对入学年份的正式培养方案和先修要求。");
    return this.artifact("academic_checklist", plan.major_name + "学分核对单", summary, a.revision_note, {
      ...result, target_transfer_major_id: target?.major_id ?? null, has_prerequisites: hasPrereqs,
      plan_verified: planVerified, confidence_status: plan.confidence_status,
      advisor_notes: field(a.advisor_notes ?? ""), priority_actions: strings(a.priority_actions ?? []),
    }, [], [plan.source_url, target?.source_url ?? ""]);
  }

  private async gpa(a: Fields) {
    let majorName = "", duration = 4;
    if (this.req.major_id && /^[\w-]+$/.test(this.req.major_id)) {
      const plan = await loadMajorPlan(this.req.major_id).catch(() => undefined);
      if (plan?.major_id === this.req.major_id) {
        majorName = plan.major_name;
        duration = plan.duration_years || 4;
      }
    }
    const evaluation = evaluateGpaAndEligibility(a, this.req.grade, duration);
    const notes = field(a.advisor_notes ?? "", this.evidence);
    const actions = strings(a.priority_actions ?? [], this.evidence);
    const proj = evaluation.gpa_projection;
    const summary = proj.has_projection
      ? proj.achievable && proj.required_future_score != null
        ? `目标 GPA ${proj.target_gpa?.toFixed(2)}（${proj.difficulty}）：剩余 ${proj.remaining_gpa_credits} 学分需均绩 ${proj.required_future_gpa?.toFixed(2)}（约 ${proj.required_future_score} 分）。`
        : `目标 GPA ${proj.target_gpa?.toFixed(2)}（${proj.difficulty}）：剩余学分满绩最高可达 ${proj.max_possible_gpa?.toFixed(2)}。`
      : `已完成 ${evaluation.tracks.length} 项升学与奖助资格诊断（高度匹配 ${evaluation.tracks.filter(t => t.status === "高度匹配").length} 项），补充绩点学分可同步反推均分。`;
    const title = majorName ? `${majorName} GPA 与资格诊断` : "苏大 GPA 冲刺与四轨资格诊断";
    return this.artifact("gpa_diagnostic", title, summary, a.revision_note, {
      ...evaluation, major_name: majorName, advisor_notes: notes, priority_actions: actions,
    }, this.evidence);
  }

  private matrix(args: Fields) {
    const { title, data, sources, revision_note } = buildDecisionMatrix(args, this.evidence);
    return this.artifact("decision_matrix", title, data.recommendation_summary, revision_note, data, sources);
  }

  async execute(name: string, args: Fields): Promise<{ result: Fields; artifact?: AgentArtifact }> {
    if (!V22_TOOL_NAMES.includes(name)) throw new Error("未知工具");
    if (V22_READ_TOOLS.has(name)) return { result: await this.search(readCalls(name, args, this.req)) };
    if (name === "request_student_clarification") return { result: clarificationCard(args, this.req) };
    const artifact = name === "build_decision_matrix" ? this.matrix(args)
      : name === "upsert_weekly_plan" ? this.weekly(args)
      : name === "draft_outreach_email" ? await this.draft(args)
      : name === "evaluate_gpa_and_eligibility" ? await this.gpa(args)
      : await this.academic(args);
    const { artifact_id, kind, title, summary, version, data } = artifact;
    this.artifacts.set(kind, artifact);
    const result: Fields = { artifact_id, kind, title, summary, version,
      ...pick(data, "total_minutes", "completed_credits", "remaining_credits", "requires_confirmation", "auto_send", "transfer_diff", "gpa_projection") };
    if (kind === "decision_matrix" && Array.isArray(data.options))
      result.ranking = data.options.map((o: Fields) => pick(o, "name", "weighted_score", "rank"));
    if (kind === "outreach_email") result.recipient_verified = data.recipient_email !== unknownEmail;
    if (kind === "gpa_diagnostic" && Array.isArray(data.tracks)) {
      result.tracks = data.tracks.map((t: Fields) => pick(t, "track_id", "title", "status"));
    }
    for (const key of ["blocked_courses", "pending_core_courses"]) if (Array.isArray(data[key])) result[key] = data[key].slice(0, 4);
    return { result, artifact };
  }

  async offlineFallback() {
    try {
      const catalog = this.catalog ??= buildInterviewStepCatalog();
      const { message, grade, major_id, goals, known_skills } = this.req;
      const calls = fallbackCalls(message.slice(0, 1200), {
        major_id, grade, goals: goals as GoalType[], known_skills, interests: [], excluded_preferences: [],
        active_query_terms: extractQueryTerms(message.slice(0, 1200)),
        weekly_hours: "", academic_pace: "", special_concerns: [], clarify_rounds_used: 0,
      }, await catalog);
      for (const call of calls) await this.search([call]).catch(() => undefined);
    } catch { /* A disconnected device may not have cached the catalog yet. */ }
    if (!this.evidence.length) return "当前处于离线模式，校内目录里暂未查到对应条目。可以补充专业、课程名或研究关键词后再查。";
    return ["当前处于离线模式，以下是本地目录的查证结果。", ...this.evidence.slice(0, 4).map(e => {
      const match = e.match_level === "adjacent" ? "（邻近方向）" : e.match_level === "filter_only" ? "（仅符合筛选条件）" : "";
      return `- ${e.title}${match} · ${e.snippet} [${e.eid}]`;
    })].join("\n");
  }
}
