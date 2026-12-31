import type { AcademicEvaluateResponse } from "@/types/api";
import type { AgentArtifact, AgentArtifactKind, ArtifactHistory, WeeklyTask } from "@/types/agentStream";
import { roundCredits } from "../academicCredits";
import { foldIcsLine, icsText, shanghaiDate } from "./calendarIcs";
import { cleanAgentData } from "./redlineGuardrail";

export const artifactKey = "soopath-v22-artifacts";
export const artifactKinds: AgentArtifactKind[] = ["weekly_plan", "outreach_email", "academic_checklist", "gpa_diagnostic"];
export const emptyArtifacts = (): ArtifactHistory => ({ weekly_plan: [], outreach_email: [], academic_checklist: [], gpa_diagnostic: [] });

export function rebalanceWeeklyMinutes<T extends { minutes: number }>(tasks: T[], totalMinutes: number): T[] {
  if (!Number.isSafeInteger(totalMinutes) || totalMinutes < 0 || !tasks.length) throw new Error("无效的周计划时长");
  const result = tasks.map(t => {
    if (!Number.isFinite(t.minutes)) throw new Error("无效的任务时长");
    const lower = Math.floor(t.minutes);
    const rounded = t.minutes - lower === 0.5 && lower % 2 === 0 ? lower : Math.round(t.minutes);
    return { ...t, minutes: Math.max(0, rounded) };
  });
  const total = result.reduce((sum, row) => sum + row.minutes, 0);
  const active = result.filter(row => !total || row.minutes);
  const last = active[active.length - 1];
  if (total && last.minutes + totalMinutes >= total) last.minutes += totalMinutes - total;
  else {
    let left = totalMinutes;
    for (const row of active.slice(0, -1)) {
      row.minutes = Math.floor((row.minutes || 1) * totalMinutes / (total || active.length));
      left -= row.minutes;
    }
    last.minutes = left;
  }
  return result;
}

export function weeklyTasks(artifact: AgentArtifact): WeeklyTask[] {
  const rows = artifact.data.tasks;
  return Array.isArray(rows) ? rows.filter(t => t && typeof t.title === "string" &&
    Number.isInteger(t.minutes) && t.minutes >= 0 && t.minutes <= 10080 &&
    (t.evidence_id === undefined || typeof t.evidence_id === "string")) : [];
}

export function buildWeeklyPlanMarkdown(artifact: AgentArtifact) {
  const { title, data } = artifact;
  return ["# " + title, `每周 ${data.total_minutes} 分钟`, data.focus_summary || "", "",
    ...weeklyTasks(artifact).map(t => {
      const label = [t.day_hint, t.category, t.title].filter(Boolean).join(" · ");
      const cite = t.evidence_id ? ` [${t.evidence_id}]` : "";
      return `- [${t.done ? "x" : " "}] ${label}（${t.minutes} 分钟） ${t.deliverable || ""}${cite}`.trimEnd();
    })].join("\n");
}

// Schedule the next complete week, starting at 19:00 China time. Same-day entries run consecutively.
export function buildWeeklyPlanIcs(artifact: AgentArtifact, now = new Date()) {
  const stamp = (time: Date) => time.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const { year, month, day } = shanghaiDate(now);
  const today = new Date(Date.UTC(year, month - 1, day, 11));
  const monday = +today + (8 - (today.getUTCDay() || 7)) * 86400000;
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//SooPath Advisor//Weekly Plan 22//ZH", "CALSCALE:GREGORIAN"];
  const offsets = Array(7).fill(0);
  weeklyTasks(artifact).forEach((task, index) => {
    if (!task.minutes) return;
    const hint = String(task.day_hint ?? "").match(/(?:周|星期|礼拜)([一二三四五六日天末1-7])/);
    const weekday = hint ? (Number(hint[1]) || "一二三四五六日".indexOf(hint[1].replace("天", "日").replace("末", "六")) + 1) - 1 : index % 7;
    const start = monday + weekday * 86400000 + offsets[weekday] * 60000;
    offsets[weekday] += task.minutes;
    lines.push("BEGIN:VEVENT", `UID:${monday}-${encodeURIComponent(artifact.artifact_id)}-${index}@soopath.local`,
      "SEQUENCE:" + artifact.version, "DTSTAMP:" + stamp(now), "DTSTART:" + stamp(new Date(start)),
      "DTEND:" + stamp(new Date(start + task.minutes * 60000)), "SUMMARY:" + icsText(task.title),
      "DESCRIPTION:" + icsText([task.category, task.deliverable].filter(Boolean).join(" · ")), "END:VEVENT");
  });
  return [...lines, "END:VCALENDAR"].map(foldIcsLine).join("\r\n") + "\r\n";
}

export function academicData(result: AcademicEvaluateResponse) {
  const { major_id, major_name, college, current_semester, completed_credits, total_credits_required,
    completion_pct, module_gaps, has_detailed_dag, transfer_diff, course_nodes } = result;
  const names = new Map(course_nodes.map(c => [c.course_id, c.name]));
  const completed_course_ids = course_nodes.filter(c => c.status === "completed").map(c => c.course_id);
  const pending = course_nodes.filter(c => c.status !== "completed");
  const fields = ({ course_id, name, credits, recommended_semester, status, missing_prereqs }: typeof pending[number]) =>
    ({ course_id, name, credits, recommended_semester, status, missing_prereqs });
  return {
    major_id, major_name, college, current_semester, completed_credits, total_credits_required, completion_pct,
    module_gaps, has_detailed_dag, transfer_diff, completed_course_ids,
    remaining_credits: roundCredits(Math.max(0, total_credits_required - completed_credits)),
    needs_course_input: !completed_course_ids.length,
    pending_core_courses: pending.filter(c => c.is_core).map(fields),
    blocked_courses: pending.filter(c => c.missing_prereqs.length).map(c => ({
      ...fields(c), missing_prereq_names: c.missing_prereqs.map(id => names.get(id) ?? id),
    })),
  };
}

export function pushArtifactVersion(history: Partial<ArtifactHistory>, artifact: AgentArtifact): ArtifactHistory {
  const stack = (history[artifact.kind] ?? []).filter(a => a.version !== artifact.version);
  return { ...emptyArtifacts(), ...history, [artifact.kind]: [...stack, artifact].sort((a,b) => a.version - b.version).slice(-12) };
}
export function latestArtifactsList(history: Partial<ArtifactHistory>) {
  return artifactKinds.flatMap(kind => history[kind]?.slice(-1) ?? []);
}

export function isArtifact(value: unknown): value is AgentArtifact {
  const a = value as AgentArtifact;
  return !!a && artifactKinds.includes(a.kind) && typeof a.artifact_id === "string" && !!a.artifact_id &&
    typeof a.title === "string" && Number.isSafeInteger(a.version) && a.version > 0 &&
    !!a.data && typeof a.data === "object" && !Array.isArray(a.data) &&
    [a.summary, a.revision_note, a.updated_at].every(v => v === undefined || typeof v === "string") &&
    [a.evidence_ids, a.source_urls].every(arr => Array.isArray(arr) && arr.every(v => typeof v === "string"));
}

// Versions are immutable. Editing a draft should not re-filter twelve unchanged course graphs per keystroke.
const cleanVersions = new WeakMap<AgentArtifact, AgentArtifact>();
export function saveArtifactsToStorage(history: ArtifactHistory) {
  try {
    const cleaned = emptyArtifacts();
    for (const kind of artifactKinds) {
      cleaned[kind] = (history[kind] ?? []).slice(-12).filter(isArtifact).map(item => {
        const cached = cleanVersions.get(item);
        if (cached) return cached;
        const safe = cleanAgentData(item);
        cleanVersions.set(item, safe);
        return safe;
      });
    }
    localStorage.setItem(artifactKey, JSON.stringify(cleaned));
    return true;
  } catch { return false; }
}

export function loadArtifactsFromStorage() {
  let history = emptyArtifacts();
  try {
    const parsed = cleanAgentData(JSON.parse(localStorage.getItem(artifactKey) || "{}"));
    for (const kind of artifactKinds) {
      if (!Array.isArray(parsed?.[kind])) continue;
      for (const a of parsed[kind].slice(-12)) {
        if (!isArtifact(a) || a.kind !== kind) continue;
        if (kind === "outreach_email") Object.assign(a.data, {
          recipient_email: "请以学院官网公开邮箱为准", requires_confirmation: true, auto_send: false,
        });
        history = pushArtifactVersion(history, a);
      }
    }
  } catch { /* Unavailable storage or a damaged snapshot. */ }
  return history;
}
