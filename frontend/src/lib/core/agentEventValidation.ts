import type {
  AgentArtifact, AgentBackendMode, AgentChatTurn, AgentCitedSource, AgentEvidenceItem, AgentHandoff,
  AgentPlanStepId, AgentPlanStepPayload, AgentStreamDone, AgentStreamEvent, AgentToolStep, ClarificationRequest,
  CriticReview, RedlineAudit, RedlineNotice,
} from "@/types/agentStream";
import { isArtifact } from "./artifactStore";
import { validEid } from "./citationSafety";
import { cleanAgentData } from "./redlineGuardrail";
import { V22_TOOL_NAMES } from "./toolSchemas";

type Row = Record<string, unknown>;
export const record = (v: unknown): v is Row => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => typeof v === "string" ? v : "";
const list = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
const strings = (v: unknown) => list(v).filter((s): s is string => typeof s === "string");
const nonnegative = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0;
const positive = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) > 0;
export const validMode = (v: unknown): v is AgentBackendMode =>
  typeof v === "string" && ["offline_hybrid", "direct_api", "local_gguf", "cloud_proxy", "cloud_api"].includes(v);
export const planLabels: Record<AgentPlanStepId, string> = {
  plan_context: "整理问题与画布", scout_retrieve: "查证校本资料", strategist_reason: "分析学业方案",
  deliver_canvas: "更新画布", critic_audit: "核验答复与证据",
};

export function validatePlanStep(value: unknown): AgentPlanStepPayload | undefined {
  if (!record(value)) return;
  const { step_id, state, label, detail, elapsed_ms } = value;
  if (typeof step_id !== "string" || !Object.hasOwn(planLabels, step_id) ||
      !["pending", "running", "completed", "skipped", "failed"].includes(str(state)) ||
      !str(label).trim() || Array.from(str(label)).length > 32 ||
      detail !== undefined && (typeof detail !== "string" || Array.from(detail).length > 120 ||
        new RegExp(String.raw`[\p{Cc}\p{Cf}<>@]|https?:|指令|密钥|薪资`, "u").test(detail) || cleanAgentData(detail) !== detail) ||
      elapsed_ms !== undefined && (!Number.isInteger(elapsed_ms) || Number(elapsed_ms) < 0 || Number(elapsed_ms) > 600000)) return;
  return { step_id, state, label: planLabels[step_id as AgentPlanStepId], ...(detail !== undefined && { detail }),
    ...(elapsed_ms !== undefined && { elapsed_ms }) } as AgentPlanStepPayload;
}

export function validateClarification(value: unknown, context?: AgentChatTurn["context"]): ClarificationRequest | undefined {
  if (!record(value)) return;
  const { title, reason, round, clarification_id, questions, max_rounds } = value;
  const deny = /学号|学籍号|姓名|名字|全名|真名|贵姓|大名|叫什[么麼]|手机|电话|号码|身份证|证件|校园卡|一卡通|宿舍|寝室|房间号|密码|口令|验证码|密钥|私钥|凭据|住址|地址|联系方式|邮箱|微信|qq号?|账号|帐号|银行卡|家住|住哪|真实身份|私密|收入|薪|工资|报酬|待遇|已脱敏|已隐藏|忽略.*指令|https?|@|studentid|studentnumber|realname|fullname|yourname|^name$|idnumber|phone|identity|idcard|password|passwd|passcode|credential|mobile|salary|wage|email|secret|token|wechat|dorm/i;
  function safe(v: unknown): v is string {
    if (typeof v !== "string" || !v.trim() || Array.from(v).length > 240 || cleanAgentData(v) !== v) return false;
    const norm = v.normalize("NFKC");
    return !deny.test(norm) && !deny.test(norm.replace(/[^a-zA-Z0-9\u3400-\u9fff]/g, ""));
  }
  if ((round !== 1 && round !== 2) || max_rounds !== 2 || (context && round !== (context.clarification_round ?? 0) + 1) ||
      !safe(clarification_id) || !safe(title) || !safe(reason) || !Array.isArray(questions) ||
      !questions.length || questions.length > 3) return;
  const seen = new Set(context?.resolved_clarification_fields);
  const rows: ClarificationRequest["questions"] = [];
  for (const q of questions) {
    if (!record(q)) return;
    const { id, question, multi_select, options } = q;
    if (!safe(id) || !/^[a-z][a-z0-9_]{0,63}$/.test(id) || seen.has(id) || !safe(question) ||
        typeof multi_select !== "boolean" || q.allow_skip !== true || !Array.isArray(options) ||
        options.length < 2 || options.length > 6 || !options.every(safe) ||
        new Set(options.map(o => o.trim())).size !== options.length) return;
    seen.add(id);
    rows.push({ id, question, multi_select, allow_skip: true, options: [...options] });
  }
  return { clarification_id, round, max_rounds, title, reason, questions: rows };
}

function notices(v: unknown): RedlineNotice[] {
  return list(v).filter(record).filter(n => str(n.code)).map(n => ({
    code: str(n.code), severity: str(n.severity), action_taken: str(n.action_taken), message: str(n.message),
  }));
}
function audit(v: unknown): RedlineAudit | undefined {
  if (!record(v) || !(v.status === "passed" || v.status === "sanitized" || v.status === "warning")) return;
  return { status: v.status, notices: notices(v.notices), guardrail_passed: v.guardrail_passed === true,
    latency_ms: nonnegative(v.latency_ms), checked_evidence_count: nonnegative(v.checked_evidence_count) };
}
function step(v: unknown): AgentToolStep | undefined {
  if (!record(v) || !positive(v.step_index) || !str(v.tool_call_id) || !V22_TOOL_NAMES.includes(str(v.tool_name))) return;
  return { step_index: v.step_index, tool_call_id: str(v.tool_call_id), tool_name: str(v.tool_name),
    status: v.status === "ok" || v.status === "error" ? v.status : "running",
    ...(record(v.arguments) && { arguments: cleanAgentData(v.arguments) }),
    latency_ms: nonnegative(v.latency_ms), hit_count: nonnegative(v.hit_count), summary: str(v.summary) };
}

function evidence(v: unknown): AgentEvidenceItem[] {
  return list(v).filter(record).flatMap(e => {
    if (!validEid(e.eid) || !str(e.title)) return [];
    const item: AgentEvidenceItem = { eid: e.eid, title: str(e.title), entity_id: str(e.entity_id),
      entity_type: str(e.entity_type), source_url: str(e.source_url), snippet: str(e.snippet),
      collected_at: str(e.collected_at), confidence_status: str(e.confidence_status) };
    for (const key of ["match_level", "advisor_name", "public_email", "lab_id", "lab_name", "official_policy_text",
      "campus", "college", "matched_field", "matched_excerpt"] as const) if (typeof e[key] === "string") item[key] = e[key];
    for (const key of ["retrieval_hop", "total_credits_required"] as const) if (typeof e[key] === "number") item[key] = e[key];
    return [item];
  });
}
export function citedSources(v: unknown): AgentCitedSource[] {
  return list(v).filter(record).flatMap(e => validEid(e.eid) ? [{ eid: e.eid, title: str(e.title),
    url: str(e.url), status: str(e.status), collected_at: str(e.collected_at) }] : []);
}
function artifact(a: AgentArtifact): AgentArtifact {
  const { artifact_id, kind, title, version, summary, revision_note, updated_at, data, evidence_ids, source_urls } = a;
  const projected = JSON.parse(JSON.stringify(data, (key, value) =>
    /^(?:reasoning_?content|hidden|__proto__|constructor|prototype)$/i.test(key) ? undefined : value));
  if (kind === "outreach_email") Object.assign(projected, { auto_send: false, requires_confirmation: true });
  return { artifact_id, kind, title, version, summary: summary ?? "", revision_note: revision_note ?? "",
    updated_at: updated_at ?? "", data: projected, evidence_ids: evidence_ids.filter(validEid), source_urls: [...source_urls] };
}

export function normalizeStreamDone(raw: unknown): AgentStreamDone {
  const p = record(raw) ? raw : {};
  const waiting = p.waiting_for_input === true || p.status === "waiting_for_input";
  const redline_audit = audit(p.redline_audit);
  return {
    reply: str(p.reply), model_used: str(p.model_used), backend_mode: validMode(p.backend_mode) ? p.backend_mode : "offline_hybrid",
    tool_steps: list(p.tool_steps).map(step).filter((s): s is AgentToolStep => !!s),
    evidence: evidence(p.evidence), cited_sources: citedSources(p.cited_sources),
    artifacts: list(p.artifacts).filter(isArtifact).map(artifact),
    suggested_followups: strings(p.suggested_followups).slice(0, 3), waiting_for_input: waiting,
    ...(waiting && { status: "waiting_for_input" }), ...(redline_audit && { redline_audit }),
    ...((p.crisis_level === "L1" || p.crisis_level === "L2" || p.crisis_level === "L3") && { crisis_level: p.crisis_level }),
    ...(p.partial === true && { partial: true }),
  };
}

export function parseAgentStreamEvent(value: unknown): AgentStreamEvent | undefined {
  if (!record(value) || !record(value.payload) || (value.seq !== undefined && !positive(value.seq))) return;
  const { type, payload: p, seq } = value;
  function event(name: AgentStreamEvent["type"], payload: object): AgentStreamEvent {
    return { type: name, payload: { ...payload }, ...(positive(seq) && { seq }) };
  }
  switch (type) {
    case "status":
    case "error":
      if (typeof p.message !== "string") return;
      return event(type, { message: p.message, stage: str(p.stage), ...(positive(p.round) && { round: p.round }),
        ...(type === "error" && { partial: p.partial === true }) });
    case "text_delta": return typeof p.delta === "string" ? event(type, { delta: p.delta }) : undefined;
    case "plan_step": {
      const plan = validatePlanStep(p);
      return plan && event(type, plan);
    }
    case "clarification_request": {
      const card = validateClarification(p);
      return card && event(type, card);
    }
    case "artifact_upsert": return isArtifact(p.artifact) ? event(type, { artifact: artifact(p.artifact) }) : undefined;
    case "tool_call":
    case "tool_result": {
      const row = step(p);
      if (!row) return;
      if (type === "tool_call") return event(type, { ...row, status: "running" });
      if (!record(p.result) || row.status === "running") return;
      return event(type, { ...row, result: cleanAgentData(p.result) });
    }
    case "guardrail_notice": return event(type, { notices: notices(p.notices),
      ...(typeof p.corrected_reply === "string" && { corrected_reply: p.corrected_reply }) });
    case "agent_handoff": {
      const { role, state, label, summary } = p;
      if ((role !== "scout" && role !== "strategist" && role !== "critic") ||
          (state !== "started" && state !== "completed" && state !== "skipped") ||
          typeof label !== "string" || typeof summary !== "string") return;
      return event(type, { role, state, label, summary } satisfies AgentHandoff);
    }
    case "critic_review": {
      if (!["passed", "caution", "revised", "skipped"].includes(str(p.status))) return;
      const semantic = p.semantic_status;
      if (semantic !== undefined && !["completed", "not_required", "unavailable", "timeout", "failed"].includes(str(semantic))) return;
      return event(type, { status: p.status, semantic_status: semantic, notes: strings(p.notes),
        deterministic_checks: strings(p.deterministic_checks), latency_ms: nonnegative(p.latency_ms) } as CriticReview);
    }
    case "done": return event(type, normalizeStreamDone(p));
  }
}
