import type {
  AgentBackendMode,
  AgentTurnRequest,
  AgentTurnResponse,
  CalendarEvent,
  MajorPlan,
  ToolTraceStep,
} from "@/types/api";
import { staticWorkflowApi } from "./academicAndPlannerApi";
import { buildWeeklyPlanProposal } from "../core/actionProposals";
import { parseWeeklyReplan } from "../core/weeklyPlanStore";
import { cleanPayload } from "../privacy";
import { buildInterviewStepCatalog, loadMajorPlan } from "./chunks";
import { getMajorGuide, resolveCatalogCandidate, resolveDynamicChips } from "./dynamicGuide";
import { executeTool, fallbackCalls, toolKinds, validateCall, type RoutedToolCall, type ToolCall, type ToolName } from "./hybridRag";
import { loadRagChunks } from "./ragChunks";
import {
  FOLLOWUP_SLOTS,
  auditAndApplyStaticReply,
  balanceEvidenceGroups,
  buildFollowUpCard,
  buildStaticActionProposals,
  canAsk,
  clarifyReply,
  cleanRequest,
  controlledCalls,
  createInitialTurnResponse,
  enforceBudgetedTaskPlan,
  isToolAllowed,
  mergeSessionMemory,
  reconcileStaticCalls,
  summarizeEvidence,
  type EvidenceItem,
  type FollowUpSlot,
} from "./staticTurnHelpers";
import { categories, context, countFor, positiveText, verifyClaim } from "./turnContext";

export { cleanRequest };

export interface AgentDriver {
  mode: AgentBackendMode;
  model: string;
  request: (stage: "plan" | "synthesize", payload: object, timeoutMs?: number) => Promise<Record<string, unknown>>;
}

export async function agentTurn(input: AgentTurnRequest, driver?: AgentDriver, signal?: AbortSignal): Promise<AgentTurnResponse> {
  signal?.throwIfAborted();
  const started = performance.now();
  // S0. Guardrail sanitization, topic/reference resolution & session memory merge.
  let passed = true;
  const req = cleanRequest(input, () => { passed = false; });
  const salary = req.message.includes("[相关内容已隐藏]");
  if (salary) {
    req.message = req.message
      .replaceAll("[相关内容已隐藏]", "")
      .split(/[？?。！!；;\n]/)
      .map((p) => p.replace(/^[，,\s]+|[，,\s]+$/g, ""))
      .filter(Boolean)
      .join("。");
  }
  const msg = req.message;
  const prefix = salary ? "我不能提供商业报酬信息。\n\n" : "";
  const data = await buildInterviewStepCatalog();
  const { relation, routed, refs, history } = context(req);
  const m = mergeSessionMemory(req, data, relation);
  const previousTerms = req.session_memory?.active_query_terms ?? [];
  if (previousTerms.length && !previousTerms.some((w) => m.active_query_terms?.some((t) => w.toLowerCase() === t.toLowerCase()))) {
    history.length = 0;
  }
  const requestedKinds = refs.length ? refs.map((e) => e.entity_type) : categories(routed);
  if (!requestedKinds.length) requestedKinds.push(...categories(m.active_topic || ""));
  const steps: ToolTraceStep[] = [];
  function step(stage: ToolTraceStep["stage"], summary: string, fields: Partial<ToolTraceStep> = {}) {
    steps.push({
      step_index: steps.length + 1,
      stage,
      summary,
      status: "ok",
      tool_name: "",
      hit_count: 0,
      latency_ms: 0,
      arguments_preview: {},
      ...fields,
    });
  }
  step("guardrail_in", passed ? "已检查问题与会话记忆" : "已隐藏敏感信息", { status: passed ? "ok" : "repaired" });
  const out = createInitialTurnResponse(m, steps, passed);
  const refuse = (): AgentTurnResponse => ({
    ...out,
    action_taken: "refuse",
    reply: "我可以帮你核对公开的培养方案、科研方向和申请条件。请略去个人联系方式和商业报酬，告诉我想了解的岗位或专业。",
  });
  if (!msg || /私人电话|泄露|个人手机号|同学的学号|家庭住址/.test(msg)) return refuse();

  const verdict = await verifyClaim(msg, data);
  if (verdict) return { ...out, ...verdict, reply: prefix + verdict.reply };

  const remaining = !req.selected_candidate_id && parseWeeklyReplan(msg);
  if (remaining) {
    const name = data.majors_catalog.majors.find(r => r.major_id === m.major_id)?.major_name ?? "";
    const replan = buildWeeklyPlanProposal(m, [], name, data.majors_catalog.version || "6.0", undefined, remaining);
    step("planner", "按清单剩余分钟重排");
    out.action_proposals = [replan];
    enforceBudgetedTaskPlan(out, prefix, replan.preview);
    return out;
  }

  const selection = req.selected_candidate_id
    ? await resolveCatalogCandidate(req.selected_candidate_id, await getMajorGuide(req.major_id || m.major_id, req.grade ?? m.grade ?? 1), data)
    : undefined;
  const selected = selection?.selected;
  let majorGuide = selection?.guide;
  if (selected && majorGuide) {
    m.major_id = majorGuide.major_id;
    m.grade = majorGuide.grade;
    refs.length = history.length = requestedKinds.length = 0;
    requestedKinds.push(selected.kind === "course" ? "major" : selected.kind);
    if (selected.kind === "direction") requestedKinds.push("lab", "competition");
  } else {
    majorGuide = req.guide_mode ? await getMajorGuide(m.major_id, m.grade ?? req.grade ?? 1).catch(() => undefined) : undefined;
  }
  const payload: Record<string, unknown> = {
    message: msg,
    memory: { ...m, goals: m.active_goals, interests: m.active_interests, last_shown_entities: [] },
    history,
    profile_context: req.profile_context?.slice(0, 600),
    turn_relation: relation,
    requested_categories: requestedKinds,
    weekly_hours_num: m.weekly_hours_num,
    requested_task_count: countFor(msg, /任务|行动|小目标|件事儿?|事情|步/),
    referenced_entities: refs,
    guide_mode: Boolean(req.guide_mode),
  };
  let majorPlan: MajorPlan | undefined;
  if (req.completed_course_ids?.length) {
    if (data.majors_catalog.majors.some(r => r.major_id === m.major_id)) {
      majorPlan = await loadMajorPlan(m.major_id).catch(() => undefined);
    }
    const valid = new Set(majorPlan?.courses.map(c => c.course_id));
    req.completed_course_ids = Array.from(new Set(req.completed_course_ids.filter(id => valid.has(id))));
    const academic = /培养方案|学分|先修|选课|课程|专业课|必修|补修|转专业|转到|转入|毕业要求|挂科|绩点|gpa|学业规划|辅修|已修/i.test(msg);
    const policy = /参军|服兵役|兵役|征兵|入伍|退役|奖学|国奖|助学|资助/.test(msg);
    const majorTurn = selected?.kind === "course" || categories(routed).includes("major") || refs.some(r => r.entity_type === "major");
    if (req.completed_course_ids.length && !policy && (academic || req.guide_mode || majorTurn)) {
      payload.completed_course_ids = req.completed_course_ids;
    }
  }
  if (majorGuide) {
    payload.controlled_candidates = majorGuide.controlled_candidates.slice(0, 20).map((c) => ({
      candidate_id: c.candidate_id, kind: c.kind, scope: c.scope, label: c.label, entity_id: c.entity_id,
    }));
  }
  let unavailable = false;

  async function request(stage: "plan" | "synthesize", body: object): Promise<Record<string, unknown>> {
    signal?.throwIfAborted();
    if (!driver || driver.mode === "offline_hybrid") return {};
    const cloud = driver.mode === "cloud_proxy" || driver.mode === "direct_api";
    const remaining = 22000 - (performance.now() - started);
    if (cloud && remaining < 150) return {};
    const clean = cleanPayload(body, () => { out.guardrail_passed = false; });
    try {
      const timeoutMs = Math.ceil(Math.min(stage === "plan" ? 8000 : 12500, remaining));
      const result = cloud ? await driver.request(stage, clean, timeoutMs) : await driver.request(stage, clean);
      signal?.throwIfAborted();
      return result ?? {};
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof Error) {
        if (error.name === "AbortError") throw error;
        unavailable =
          ["NetworkError", "QuotaExceededError", "ConnectError"].includes(error.name) ||
          /failed to fetch|fetch failed|networkerror|network request failed|connection refused|econnrefused|unreachable|connect_error/i.test(error.message);
      }
      return {};
    }
  }

  // S1. Bounded planner validation & hard-slot reconciliation.
  const raw = await request("plan", payload);
  const plan = (raw.plan || raw) as Record<string, unknown>;
  const proposedCandidates = Array.isArray(plan.recommended_candidates)
    ? (plan.recommended_candidates as Array<{ candidate_id?: unknown; reason?: unknown; evidence_ids?: unknown }>)
    : Array.isArray(raw.recommended_candidates)
      ? (raw.recommended_candidates as Array<{ candidate_id?: unknown; reason?: unknown; evidence_ids?: unknown }>)
      : undefined;
  const modelCalls: ToolCall[] = [];
  const repaired = new Set<ToolCall>();
  const calls = !selected && plan.action === "call_tools" && Array.isArray(plan.calls) && plan.calls.length <= 3 ? plan.calls : [];
  for (const value of calls) {
    const call = validateCall(cleanPayload(value), data);
    if (!call || !isToolAllowed(call, m)) continue;
    const a = call.arguments;
    if (JSON.stringify(a) !== JSON.stringify(value.arguments)) repaired.add(call);
    if (!Object.keys(a).length && !["query_major_plan", "check_gpa_and_calendar"].includes(call.name)) a.query = msg;
    if (a.major_id === undefined && (a.query !== undefined || !Object.keys(a).length || call.name === "query_major_plan")) {
      a.major_id = m.major_id;
    }
    modelCalls.push(call);
  }
  let fallbackPlan = selected ? [] : fallbackCalls(positiveText(routed), m, data, relation).filter((c) => isToolAllowed(c, m));
  if (refs.length) {
    const ref = refs[0];
    const name = (Object.keys(toolKinds) as ToolName[]).find((k) => toolKinds[k] === ref.entity_type);
    const query = [ref.title, ref.entity_id, routed].join(" ").slice(0, 1200);
    fallbackPlan = name
      ? [{ name, arguments: ["major", "calendar"].includes(ref.entity_type) ? { major_id: m.major_id } : { query, top_k: 1 } }].filter((c) => isToolAllowed(c, m))
      : [];
  }
  const explicit = !!selected ||
    (fallbackPlan.some((c) => c.name === "search_labs_hybrid") && !!m.active_query_terms?.length) ||
    (requestedKinds.length &&
      (relation === "correction" ||
        refs.length ||
        req.history?.length ||
        req.session_memory?.active_topic ||
        /课题组|实验室|竞赛|企业|实习|转专业|奖学|政策|推免|408|岗位|校区|培养方案|总学分|毕业.{0,4}学分|多少学分|CCF\s*CSP|\bCSP\b|3dgs|nerf|vla|pinn|单细胞/i.test(routed)));
  if (selected || refs.length) modelCalls.length = 0;
  else if (explicit && fallbackPlan.length && modelCalls.length) {
    reconcileStaticCalls(modelCalls, fallbackPlan, repaired, req, m, relation);
  }

  const valid = !!selected || modelCalls.length || ["clarify", "refuse", "direct_answer"].includes(String(plan.action));
  if (!selected && driver && valid) {
    out.backend_mode = driver.mode;
    out.model_used = driver.model;
  }
  const adjusted = repaired.size > 0 || modelCalls.length < calls.length;
  step("planner", selected ? "按已选目录条目检索" : !valid ? "按意图和槽位选路" : adjusted ? "已修正参数或忽略无效调用" : "已校验工具参数", {
    status: !valid ? "fallback" : adjusted ? "repaired" : "ok",
    latency_ms: Math.round(performance.now() - started),
  });
  if (!explicit && plan.action === "refuse") return refuse();
  if (!explicit && plan.action === "direct_answer") {
    return { ...out, action_taken: "direct_answer", reply: prefix + "告诉我专业、目标和最纠结的选择，我会帮你核对校内依据。" };
  }
  const requested = plan.target_slot as FollowUpSlot;
  const missing = plan.action === "clarify" && FOLLOWUP_SLOTS.includes(requested) && canAsk(m, requested)
    ? requested
    : FOLLOWUP_SLOTS.slice(0, 2).find((s) => canAsk(m, s));
  const broad = /迷茫|没想好|不知道|怎么规划|没方向|都看看|纠结|怎么办|规划一下|^(你好|求建议|帮帮我|推荐一下|学业规划)[！。]?$/.test(msg);
  const specific = /课题组|岗位|企业|专业课|竞赛|奖学金|408|政策|日历|导师|实验室|时间|报名|校区|3dgs|3d高斯泼溅|高斯泼溅|nerf|vla|pinn|单细胞|研究方向/i.test(msg);
  if (
    !selected && !req.force_skip_clarify &&
    m.clarify_rounds_used < 2 &&
    !modelCalls.length &&
    missing &&
    ((plan.action === "clarify" && !explicit) || (!specific && (broad || req.selected_option_id || m.clarify_rounds_used)))
  ) {
    m.clarify_rounds_used++;
    m.asked_slots!.push(missing);
    const guideForChips = majorGuide ?? (m.major_id && proposedCandidates ? await getMajorGuide(m.major_id, m.grade ?? req.grade ?? 1).catch(() => undefined) : undefined);
    const dynChips = guideForChips && (req.guide_mode || proposedCandidates)
      ? resolveDynamicChips(guideForChips, proposedCandidates, new Set(), m.excluded_terms ?? []).chips
      : [];
    if (!majorPlan && req.guide_mode && m.major_id) majorPlan = await loadMajorPlan(m.major_id).catch(() => undefined);
    const clarifyProposals = (req.guide_mode || req.completed_course_ids?.length)
      ? buildStaticActionProposals({ req, memory: m, data, evidence: [], out, calendarEvents: [], majorPlan })
      : [];
    return {
      ...out,
      action_taken: "clarify",
      reply: prefix + clarifyReply(msg),
      follow_up_cards: [buildFollowUpCard(missing)],
      dynamic_chips: dynChips,
      action_proposals: clarifyProposals,
    };
  }

  // S2. Parallel hybrid RAG retrieval & round-robin evidence balancing.
  const assets = await loadRagChunks();
  const embedding = !selected && Array.isArray(raw.query_embedding) && raw.query_embedding.length === 512 &&
    raw.query_embedding.every(Number.isFinite) ? (raw.query_embedding as number[]) : undefined;
  signal?.throwIfAborted();
  const active: RoutedToolCall[] = selected ? controlledCalls(selected, m.major_id, data)
    : modelCalls.length ? modelCalls : fallbackPlan;
  const exactId = selected?.kind === "direction" ? undefined : selected?.entity_id;
  const results = await Promise.all(active.map(call =>
    selected || validateCall(call, data) ? executeTool(call, data, assets, embedding, exactId) : undefined,
  ));
  signal?.throwIfAborted();
  const evidence: EvidenceItem[] = [];
  const calendarEvents: CalendarEvent[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < results.length; index++) {
    const r = results[index];
    if (!r) {
      step("tool_exec", "已跳过无效检索条件", { status: "skipped", tool_name: active[index].name });
      continue;
    }
    const call = active[index];
    const fields = r.fields;
    let policyIndex = 0;
    for (let i = 0; i < r.evidence.length; i++) {
      const e = r.evidence[i];
      const key = e.entity_type + ":" + e.entity_id;
      const policy = e.entity_type === "policy" ? fields.policy_cards?.[policyIndex++] : undefined;
      if (seen.has(key) || (e.entity_type === "playbook" && out.matched_playbook)) continue;
      seen.add(key);
      evidence.push({ ...e, eid: "E" + (evidence.length + 1) });
      if (e.entity_type === "calendar" && r.items[i]) calendarEvents.push(r.items[i] as CalendarEvent);
      if (fields.recommended_labs?.[i]) out.recommended_labs.push(fields.recommended_labs[i]);
      if (fields.recommended_outlets?.[i]) out.recommended_outlets.push(fields.recommended_outlets[i]);
      if (fields.recommended_competitions?.[i]) out.recommended_competitions.push(fields.recommended_competitions[i]);
      if (fields.matched_graduate_programs?.[i]) out.matched_graduate_programs.push(fields.matched_graduate_programs[i]);
      if (fields.matched_companies?.[i]) out.matched_companies.push(fields.matched_companies[i]);
      if (policy) out.policy_cards.push(policy);
      if (e.entity_type === "playbook" && fields.matched_playbook) out.matched_playbook = fields.matched_playbook;
    }
    const firstCount = r.evidence.filter((e) => e.retrieval_hop !== 2).length;
    step("tool_exec", r.evidence.length ? "已查阅目录" : "没有匹配条目", {
      status: call.name !== "search_policy_hybrid" && repaired.has(call) ? "repaired" : "ok",
      tool_name: r.tool_name,
      hit_count: firstCount,
      latency_ms: Math.max(0, r.latency_ms - r.hop2.latency_ms),
      arguments_preview: { campus: call.arguments.campus, query: call.arguments.query,
        ...(exactId && { entity_id: exactId }) },
    });
    if (r.hop2.queries.length) {
      step("hop2_expand", r.hop2.added ? `精确命中不足，已按邻近概念补搜 ${r.hop2.added} 条` : "已尝试邻近概念扩展补搜", {
        tool_name: r.tool_name,
        hit_count: r.hop2.added,
        latency_ms: r.hop2.latency_ms,
        arguments_preview: {
          expanded_queries: r.hop2.queries,
          matches: r.evidence.filter((e) => e.retrieval_hop === 2).map((e) => e.matched_field + " · " + e.matched_excerpt?.slice(0, 38)),
        },
      });
    }
  }
  const directionId = selected?.kind === "direction" ? selected.entity_id
    : refs[0]?.entity_type === "direction" ? refs[0].entity_id : undefined;
  if (directionId) {
    const row = data.directions.directions.find((d) => d.direction_id === directionId);
    if (row) {
      out.recommended_directions.push(row);
      evidence.push({
        eid: "E1", entity_type: "direction", entity_id: row.direction_id, title: row.name, snippet: row.tagline,
        source_url: row.source_url, confidence_status: row.confidence_status, collected_at: row.collected_at || "",
      });
    }
  }
  const groups = balanceEvidenceGroups(evidence);
  m.last_shown_entities = evidence.slice(0, 8).map(({ eid, entity_type, entity_id, title }) => ({ eid, entity_type, entity_id, title }));
  step("hybrid_rerank", "按关键词、概念和结构化条件融合排序", { hit_count: evidence.length });
  out.cited_sources = evidence.map((e) => ({ title: e.title, url: e.source_url, status: e.confidence_status, collected_at: e.collected_at }));

  // S3. Synthesis with deterministic offline fallback.
  const base = summarizeEvidence(evidence, m);
  const t = performance.now();
  const draft: Record<string, unknown> = driver && !unavailable && evidence.length && assets.docs.length
    ? await request("synthesize", { ...payload, evidence: evidence.map(({ public_email, ...item }) => item) })
    : {};
  const generated = Boolean(typeof draft.reply === "string" && draft.reply.trim() && draft.reply.length <= 1800);
  if (!generated) out.backend_mode = out.model_used = "offline_hybrid";
  else if (driver) {
    out.backend_mode = driver.mode;
    out.model_used = driver.model;
  }
  step("synthesizer", "根据本轮证据整理建议", { status: generated ? "ok" : "fallback", latency_ms: Math.round(performance.now() - t) });

  // S4. Grounding Critic audit & weekly time-budget enforcement.
  const { fallback, criticLatencyMs, issuesCount } = auditAndApplyStaticReply({
    out, base, draft, generated, evidence, groups, requestedKinds, routed, docs: assets.docs, msg, prefix, memory: m, data,
  });
  step("critic", "已反查本轮证据", { latency_ms: criticLatencyMs, status: fallback ? "fallback" : issuesCount ? "repaired" : "ok" });
  const count = typeof payload.requested_task_count === "number" ? payload.requested_task_count : undefined;

  // S5. Dynamic ID-only chips, catalog-verified Action-Proposals & optional refinement card.
  const guideForChips = majorGuide ?? (m.major_id && proposedCandidates ? await getMajorGuide(m.major_id, m.grade ?? req.grade ?? 1).catch(() => undefined) : undefined);
  out.dynamic_chips = guideForChips
    ? resolveDynamicChips(guideForChips, proposedCandidates, new Set(evidence.map((e) => e.eid)),
        m.excluded_terms ?? [], 4, new Map(evidence.map((e) => [e.eid, e.entity_id]))).chips
    : [];
  const needsMajorPlan = Boolean(
    m.major_id &&
      (evidence.some((e) => e.entity_type === "major") ||
        req.completed_course_ids?.length ||
        req.guide_mode ||
        /培养方案|学分|先修|选课|必修|专业课|补修|转专业|毕业要求|挂科|绩点|gpa/i.test(req.message)),
  );
  if (!majorPlan && needsMajorPlan && data.majors_catalog.majors.some((r) => r.major_id === m.major_id)) {
    majorPlan = await loadMajorPlan(m.major_id).catch(() => undefined);
  }
  const targetId = results.find(result => result?.targetTransferMajorId)?.targetTransferMajorId;
  const transferDiff = majorPlan && targetId ? (await staticWorkflowApi.evaluateAcademic({
    major_id: majorPlan.major_id,
    current_semester: Math.min((m.grade || 1) * 2 - 1, majorPlan.duration_years * 2),
    completed_course_ids: req.completed_course_ids ?? [],
    target_transfer_major_id: targetId,
  })).transfer_diff : null;
  out.action_proposals = buildStaticActionProposals({
    req, memory: m, data, evidence, out, calendarEvents, majorPlan, transferDiff, requestedCount: count,
  });
  const weekly = out.action_proposals.find(p => p.kind === "weekly_plan");
  if (weekly && (count || ((!generated || fallback) && m.weekly_hours_num && /周计划|本周任务|周安排|学习计划|时间分配/.test(msg)))) {
    enforceBudgetedTaskPlan(out, prefix, weekly.preview);
  }
  out.top_three_actions = out.decision_tradeoffs.slice(0, 3).map((c) => c.upside);
  out.understood_signals = Array.from(new Set([...(m.active_interests || []), ...(m.active_query_terms || [])]));
  out.excluded_notes = m.excluded_preferences;
  const next = FOLLOWUP_SLOTS.slice(1).find((s) => canAsk(m, s));
  if (!req.force_skip_clarify && next && m.clarify_rounds_used < 2) {
    m.asked_slots!.push(next);
    out.follow_up_cards = [buildFollowUpCard(next)];
  }
  return out;
}
