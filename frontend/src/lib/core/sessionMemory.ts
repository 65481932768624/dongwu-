/**
 * Pure L1_CORE utilities for:
 * 1. Outbound privacy/salary redaction inspection (never echoing raw secrets).
 * 2. Deterministic multi-turn Active Memory Constraint Chip extraction.
 * 3. Sanitized local multi-session history persistence (up to 15 sessions).
 */
import type {
  AgentChatTurn, AgentStreamRequest, LocalAttachmentSummary,
  ArtifactHistory,
  MemoryConstraintChip,
  OutboundRedactionInfo,
  StoredAgentSession,
} from "@/types/agentStream";
import { normalizeStreamDone, parseAgentStreamEvent, record, validateClarification, validatePlanStep } from "./agentEventValidation";
import { validEid } from "./citationSafety";
import { confirmedAttachment } from "./attachmentSummary";
import { emptyArtifacts, isArtifact, artifactKinds } from "./artifactStore";
import { goalLabels, grades, type Profile } from "./profileConstants";
import { cleanAgentData, publicLabEmail } from "./redlineGuardrail";

export const SESSIONS_STORAGE_KEY = "soopath-v23-sessions";
const MAX_SESSIONS = 15;
const MAX_TURNS_PER_SESSION = 30;

export function inspectOutboundRedaction(rawText: string, cleanedText: string): OutboundRedactionInfo {
  if (rawText === cleanedText) return { redacted: false, categories: [], summary: "" };
  const categories: string[] = [];
  if (cleanedText.includes("[已脱敏手机号]") && !rawText.includes("[已脱敏手机号]")) categories.push("手机号");
  if (cleanedText.includes("[已脱敏学号]") && !rawText.includes("[已脱敏学号]")) categories.push("学号");
  if (cleanedText.includes("[已脱敏证件号]") && !rawText.includes("[已脱敏证件号]")) categories.push("证件号");
  if (cleanedText.includes("[已脱敏邮箱]") && !rawText.includes("[已脱敏邮箱]")) categories.push("私人邮箱");
  if (cleanedText.includes("[已脱敏姓名]") && !rawText.includes("[已脱敏姓名]")) categories.push("真实姓名");
  if (cleanedText.includes("[相关内容已隐藏]") && !rawText.includes("[相关内容已隐藏]")) categories.push("商业薪资词");
  if (!categories.length) {
    if (/[\u4e00-\u9fff\w]/.test(rawText) && rawText.normalize("NFKC") !== cleanedText) {
      categories.push("敏感字段");
    } else {
      return { redacted: false, categories: [], summary: "" };
    }
  }
  return {
    redacted: true,
    categories,
    summary: `本地已拦截并脱敏：${categories.join("、")}（原文未出浏览器）`,
  };
}

export function extractMemoryConstraints(
  profile: Profile,
  majorLabel: string,
  completedCount: number,
  turns: AgentChatTurn[],
  artifacts: ArtifactHistory,
  dismissedIds: readonly string[],
): MemoryConstraintChip[] {
  const dismissed = new Set(dismissedIds);
  const chips: MemoryConstraintChip[] = [];

  const gradeText = grades[profile.grade - 1] ?? `大${profile.grade}`;
  chips.push({
    id: "profile:grade_major",
    category: "profile",
    label: `${gradeText} · ${majorLabel}`,
    value: `${gradeText} ${majorLabel}`,
    removable: false,
  });

  if (completedCount > 0) {
    chips.push({
      id: "profile:completed",
      category: "profile",
      label: `已修 ${completedCount} 门课`,
      value: `${completedCount}门`,
      removable: false,
    });
  }

  for (const goal of profile.goals.slice(0, 2)) {
    const text = goalLabels[goal] || goal;
    chips.push({
      id: `goal:${goal}`,
      category: "goal",
      label: `主线：${text}`,
      value: text,
      removable: false,
    });
  }

  // Extract evolving multi-turn constraints from latest user messages & artifacts (newest wins).
  const userTexts = turns.filter(t => t.role === "user" && t.content.trim()).map(t => t.content);
  let weeklyHours: string | null = null;
  let targetGpa: string | null = null;
  let campus: string | null = null;
  const focusList: string[] = [];
  const excludes: string[] = [];

  const latestWeekly = artifacts.weekly_plan.at(-1);
  if (latestWeekly && typeof latestWeekly.data.weekly_hours === "number") {
    weeklyHours = `${latestWeekly.data.weekly_hours} 小时/周`;
  }
  const latestGpa = artifacts.gpa_diagnostic.at(-1);
  const proj = latestGpa?.data.gpa_projection as { target_gpa?: number } | undefined;
  if (proj && typeof proj.target_gpa === "number") {
    targetGpa = `目标 GPA ${proj.target_gpa.toFixed(2)}`;
  }

  for (const text of userTexts) {
    const hr = text.match(/每周\s*(?:只有|大约|大概|改为|改成|调成|安排|投入|学习)?\s*(\d+(?:\.\d+)?)\s*(?:个)?小时/);
    if (hr) weeklyHours = `${hr[1]} 小时/周`;
    const daily = text.match(/每天\s*(?:大约|大概|只有|改为|改成)?\s*(\d+(?:\.\d+)?)\s*(?:个)?小时/);
    if (daily && !hr) weeklyHours = `每天 ${daily[1]} 小时`;

    const gpaMatch = text.match(/(?:目标|冲刺|冲到|拉到|达到)\s*(?:绩点|GPA|gpa)?\s*([1-3]\.\d{1,2}|4\.0{1,2})/);
    if (gpaMatch) targetGpa = `目标 GPA ${gpaMatch[1]}`;

    const camp = text.match(/(未来校区|天赐庄校区|独墅湖校区|阳澄湖校区)/);
    if (camp) campus = camp[1];

    const goalHit = text.match(/(保研|推免|考研|出国|留学|实习|就业|考公|选调|转专业|进课题组|进组)/);
    if (goalHit && !focusList.includes(goalHit[1])) focusList.push(goalHit[1]);

    const topicHit = text.match(/\b(3DGS|LLM|Agent|CV|NLP|VLM|CUDA|PyTorch|408)\b|计算机视觉|三维重建|大模型|具身智能|生物信息|量化金融|芯片设计|法考|数学建模/i);
    if (topicHit) {
      const val = topicHit[0];
      if (!focusList.includes(val)) focusList.push(val);
    }

    const excl = text.match(/(?:不想|不要|不考虑|避开|规避|排除)\s*([\u4e00-\u9fffA-Za-z0-9]{2,8})/);
    if (excl) {
      const val = excl[1].replace(/[，。！？、；].*$/, "");
      if (val.length >= 2 && !excludes.includes(val)) excludes.push(val);
    }
  }

  if (weeklyHours && !dismissed.has("mem:hours")) {
    chips.push({ id: "mem:hours", category: "hours", label: weeklyHours, value: weeklyHours, removable: true });
  }
  if (targetGpa && !dismissed.has("mem:gpa")) {
    chips.push({ id: "mem:gpa", category: "gpa", label: targetGpa, value: targetGpa, removable: true });
  }
  if (campus && !dismissed.has("mem:campus")) {
    chips.push({ id: "mem:campus", category: "campus", label: campus, value: campus, removable: true });
  }
  for (const item of focusList.slice(-2)) {
    const id = `mem:focus:${item}`;
    if (!dismissed.has(id)) {
      chips.push({ id, category: "focus", label: `关注：${item}`, value: item, removable: true });
    }
  }
  for (const item of excludes.slice(-2)) {
    const id = `mem:exclude:${item}`;
    if (!dismissed.has(id)) {
      chips.push({ id, category: "exclude", label: `规避：${item}`, value: item, removable: true });
    }
  }

  return chips;
}

export function deriveSessionTitle(turns: AgentChatTurn[], fallback = "新学业对话"): string {
  const firstUser = turns.find(t => t.role === "user" && t.content.trim());
  if (!firstUser) return fallback;
  const compact = firstUser.content.replace(/\s+/g, " ").trim();
  return compact.length > 22 ? compact.slice(0, 22) + "…" : compact;
}

function preserveCampusArtifact<T extends ArtifactHistory[keyof ArtifactHistory][number]>(item: T): T {
  const cleaned = cleanAgentData(item);
  if (item.kind !== "outreach_email") return cleaned;
  const rawEmail = typeof item.data.recipient_email === "string" ? item.data.recipient_email : "";
  const verifiedEmail = /^[\w+%.-]+@suda\.edu\.cn$/i.test(rawEmail) ? rawEmail : cleaned.data.recipient_email;
  const advisor = typeof item.data.advisor_name === "string" && item.data.advisor_name.trim() && item.data.lab_id
    ? item.data.advisor_name : cleaned.data.advisor_name;
  const labName = typeof item.data.lab_name === "string" && item.data.lab_name.trim() && item.data.lab_id
    ? item.data.lab_name : cleaned.data.lab_name;
  return {
    ...cleaned,
    data: { ...cleaned.data, advisor_name: advisor, lab_name: labName, recipient_email: verifiedEmail },
  };
}

export function sanitizeEvidenceList(items: AgentChatTurn["evidence"], cited: ReadonlySet<string> = new Set()): AgentChatTurn["evidence"] {
  return items.filter(e => validEid(e.eid)).sort((a, b) => Number(cited.has(b.eid)) - Number(cited.has(a.eid)))
    .slice(0, 12).map(ev => {
    const cleaned = cleanAgentData(ev);
    const verifiedEmail = publicLabEmail(ev) || undefined;
    const isVerifiedLab = ev.entity_type === "lab" && ev.confidence_status === "已核实";
    return {
      ...cleaned,
      ...(isVerifiedLab && ev.advisor_name ? { advisor_name: ev.advisor_name } : {}),
      ...(isVerifiedLab && ev.lab_name ? { lab_name: ev.lab_name } : {}),
      ...(verifiedEmail ? { public_email: verifiedEmail } : {}),
    };
  });
}

function sanitizeArtifactsMap(raw: unknown): ArtifactHistory {
  const result = emptyArtifacts();
  if (!raw || typeof raw !== "object") return result;
  const record = raw as Record<string, unknown>;
  for (const kind of artifactKinds) {
    const rows = record[kind];
    if (Array.isArray(rows)) {
      result[kind] = rows.slice(-12).filter(isArtifact).filter(item => item.kind === kind).map(item => preserveCampusArtifact(item));
    }
  }
  return result;
}

const strings = (v: unknown): string[] => Array.isArray(v) ? v.filter(s => typeof s === "string") : [];
const positive = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) > 0;

function routing(v: unknown): AgentChatTurn["context"] {
  if (!record(v)) return;
  const skills = ["baoyan_checkup", "lab_outreach", "transfer_eval", "credit_audit", "competition_gantt",
    "research_onboarding", "public_sector", "decision_compare"];
  const pins = Array.isArray(v.pinned_entities) ? v.pinned_entities.filter(p => record(p) &&
    typeof p.entity_type === "string" && ["lab", "major", "competition", "policy", "artifact"].includes(p.entity_type) &&
    typeof p.entity_id === "string" && p.entity_id && p.entity_id.length <= 128 &&
    typeof p.title === "string" && p.title.trim()).slice(0, 5)
    .map(({ entity_id, title, entity_type }) => ({ entity_id, title: title.slice(0, 200), entity_type })) : [];
  return {
    collaboration_mode: v.collaboration_mode === "deep_multi_agent" ? "deep_multi_agent" : "fast",
    pinned_entities: pins, active_skill_id: typeof v.active_skill_id === "string" && skills.includes(v.active_skill_id)
      ? v.active_skill_id as NonNullable<AgentChatTurn["context"]>["active_skill_id"] : null,
    clarification_round: v.clarification_round === 1 || v.clarification_round === 2 ? v.clarification_round : 0,
    resolved_clarification_fields: strings(v.resolved_clarification_fields).filter(s => /^[a-z][a-z0-9_]{0,63}$/.test(s)).slice(0, 16),
  };
}

// Shared read/write projection. Replay metadata is intentionally narrower than a request.
export function deserializeStoredTurn(value: unknown): AgentChatTurn | undefined {
  if (!record(value) || !positive(value.id) || (value.role !== "user" && value.role !== "assistant") ||
      typeof value.content !== "string") return;
  const done = normalizeStreamDone({ tool_steps: value.steps, cited_sources: value.sources, evidence: value.evidence,
    redline_audit: value.audit, suggested_followups: value.suggestions, backend_mode: value.mode, crisis_level: value.crisisLevel });
  const card = validateClarification(value.clarification);
  const redaction = record(value.redaction) && value.redaction.redacted === true ? {
    redacted: true, categories: strings(value.redaction.categories),
    summary: typeof value.redaction.summary === "string" ? value.redaction.summary : "",
  } : undefined;
  const priorVersions: AgentChatTurn["priorVersions"] = {};
  const prior = value.priorVersions;
  if (record(prior)) for (const k of artifactKinds) if (positive(prior[k])) priorVersions[k] = prior[k];
  const handoffs = Array.isArray(value.handoffs) ? value.handoffs.slice(0, 12)
    .map(payload => parseAgentStreamEvent({ type: "agent_handoff", payload })?.payload).filter(Boolean) : [];
  const critic = parseAgentStreamEvent({ type: "critic_review", payload: value.criticReview })?.payload;
  const notices = parseAgentStreamEvent({ type: "guardrail_notice", payload: { notices: value.notices } })?.payload.notices;
  const artifactRefs = Array.isArray(value.artifactRefs) ? value.artifactRefs.filter(a => record(a) &&
    artifactKinds.some(k => k === a.kind) && typeof a.artifact_id === "string" && positive(a.version))
    .map(({ kind, artifact_id, version }) => ({ kind, artifact_id, version })) : [];
  const artifactEvidenceIds = strings(value.artifactEvidenceIds).filter(validEid);
  const cited = new Set([...Array.from(value.content.matchAll(/\[(E[1-9]\d*)\]/g), m => m[1]),
    ...artifactEvidenceIds, ...done.cited_sources.map(e => e.eid), ...strings(value.unarchivedEvidenceIds).filter(validEid)]);
  const evidence = sanitizeEvidenceList(done.evidence, cited);
  const turn: AgentChatTurn = {
    id: value.id, role: value.role, content: value.content, evidence: [],
    steps: done.tool_steps.slice(0, 12).map(({ arguments: _args, ...step }) => step),
    sources: done.cited_sources.slice(0, 12), suggestions: done.suggested_followups,
    notices: notices as AgentChatTurn["notices"], audit: done.redline_audit, redaction,
    mode: value.mode === done.backend_mode ? done.backend_mode : undefined, crisisLevel: done.crisis_level,
    stopped: value.stopped === true, partial: value.partial === true, failed: value.failed === true,
    feedback: value.feedback === "helpful" || value.feedback === "improve" ? value.feedback : undefined,
    context: routing(value.context), priorVersions: record(prior) ? priorVersions : undefined,
    clarification: card, waitingForInput: !!card && value.waitingForInput === true,
    clarificationSummary: typeof value.clarificationSummary === "string" ? value.clarificationSummary : undefined,
    planSteps: Array.isArray(value.planSteps) ? value.planSteps.map(validatePlanStep).filter(Boolean).slice(0, 5) as AgentChatTurn["planSteps"] : [],
    handoffs: handoffs as unknown as AgentChatTurn["handoffs"], criticReview: critic as unknown as AgentChatTurn["criticReview"],
    artifactRefs, artifactEvidenceIds, unarchivedEvidenceIds: Array.from(cited).filter(id => !evidence.some(e => e.eid === id)),
  };
  return { ...cleanAgentData(turn), evidence };
}

export function serializeStoredTurn(turn: AgentChatTurn): AgentChatTurn {
  const result = deserializeStoredTurn(turn);
  if (!result) throw new Error("会话记录无效");
  return result;
}

export function loadSessionsFromStorage(): StoredAgentSession[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(SESSIONS_STORAGE_KEY) || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(record).slice(0, MAX_SESSIONS).flatMap(s => {
      if (typeof s.id !== "string" || !s.id || !Array.isArray(s.turns)) return [];
      const turns = s.turns.slice(-MAX_TURNS_PER_SESSION).map(deserializeStoredTurn).filter((t): t is AgentChatTurn => !!t);
      return [{ id: s.id, title: typeof s.title === "string" && s.title ? cleanAgentData(s.title) : deriveSessionTitle(turns),
        updatedAt: typeof s.updatedAt === "string" ? s.updatedAt : "", majorId: typeof s.majorId === "string" ? s.majorId : "ai_2025",
        grade: typeof s.grade === "number" && s.grade >= 1 && s.grade <= 5 ? s.grade : 1,
        turns, dismissedChips: strings(s.dismissedChips), artifacts: sanitizeArtifactsMap(s.artifacts) }];
    });
  } catch { return []; }
}

export function saveSessionsToStorage(sessions: StoredAgentSession[]): boolean {
  try {
    const compact = sessions.slice(0, MAX_SESSIONS).map(s => ({
      id: s.id, title: cleanAgentData(s.title), updatedAt: s.updatedAt, majorId: s.majorId, grade: s.grade,
      dismissedChips: cleanAgentData(s.dismissedChips), turns: s.turns.slice(-MAX_TURNS_PER_SESSION).map(serializeStoredTurn),
      artifacts: sanitizeArtifactsMap(s.artifacts),
    }));
    window.localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(compact));
    return true;
  } catch { return false; }
}

export function buildTurnRequest(profile: Profile, completed: string[], message: string, prior: AgentChatTurn[],
  context: NonNullable<AgentChatTurn["context"]>, artifacts: AgentStreamRequest["artifacts"],
  memory: AgentStreamRequest["long_term_memory"], attachment?: LocalAttachmentSummary): AgentStreamRequest {
  return {
    ...context, stream_protocol: "v25", major_id: profile.major, grade: profile.grade,
    goals: profile.goals, known_skills: profile.knownSkills ?? [], completed_course_ids: completed, message, artifacts,
    ...(memory?.length && { long_term_memory: memory }),
    ...(attachment && { attachment_summary: confirmedAttachment({ ...attachment, confirmed_by_user: true }) }),
    history: prior.filter(t => t.content || t.clarification).slice(-24).map(({ role, content, clarification }) =>
      ({ role, content: Array.from(content || clarification?.title || "").slice(0, 2400).join("") })),
  };
}
