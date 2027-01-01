/**
 * Pure L1_CORE utilities for:
 * 1. Outbound privacy/salary redaction inspection (never echoing raw secrets).
 * 2. Deterministic multi-turn Active Memory Constraint Chip extraction.
 * 3. Sanitized local multi-session history persistence (up to 15 sessions).
 */
import type {
  AgentChatTurn,
  ArtifactHistory,
  MemoryConstraintChip,
  OutboundRedactionInfo,
  StoredAgentSession,
} from "@/types/agentStream";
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

function sanitizeEvidenceList(items: AgentChatTurn["evidence"]): AgentChatTurn["evidence"] {
  return items.slice(0, 12).map(ev => {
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
      result[kind] = rows.slice(-12).filter(isArtifact).map(item => preserveCampusArtifact(item));
    }
  }
  return result;
}

export function loadSessionsFromStorage(): StoredAgentSession[] {
  try {
    const raw = window.localStorage.getItem(SESSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s): s is StoredAgentSession =>
        Boolean(s && typeof s.id === "string" && Array.isArray(s.turns)))
      .slice(0, MAX_SESSIONS)
      .map(s => ({
        id: String(s.id),
        title: typeof s.title === "string" && s.title ? s.title : deriveSessionTitle(s.turns),
        updatedAt: typeof s.updatedAt === "string" ? s.updatedAt : new Date().toISOString(),
        majorId: typeof s.majorId === "string" ? s.majorId : "ai_2025",
        grade: typeof s.grade === "number" && s.grade >= 1 && s.grade <= 5 ? s.grade : 1,
        turns: s.turns.slice(-MAX_TURNS_PER_SESSION).filter(t => t && (t.role === "user" || t.role === "assistant")),
        dismissedChips: Array.isArray(s.dismissedChips) ? s.dismissedChips.filter((x): x is string => typeof x === "string") : [],
        artifacts: sanitizeArtifactsMap(s.artifacts),
      }));
  } catch {
    return [];
  }
}

export function saveSessionsToStorage(sessions: StoredAgentSession[]): boolean {
  try {
    const compact = sessions.slice(0, MAX_SESSIONS).map(s => ({
      ...s,
      title: cleanAgentData(s.title),
      turns: s.turns.slice(-MAX_TURNS_PER_SESSION).map(t => {
        const cleaned = cleanAgentData({
          ...t,
          // Keep essential fields while stripping oversized transient buffers.
          steps: t.steps.slice(0, 12),
          evidence: [],
          sources: t.sources.slice(0, 12),
        });
        return { ...cleaned, evidence: sanitizeEvidenceList(t.evidence ?? []) };
      }),
      artifacts: sanitizeArtifactsMap(s.artifacts),
    }));
    window.localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(compact));
    return true;
  } catch {
    return false;
  }
}
