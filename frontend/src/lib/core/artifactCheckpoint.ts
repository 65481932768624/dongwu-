import type { AgentArtifact, ArtifactVersionRef, DecisionCriterion, DecisionOption, RestoreResult } from "@/types/agentStream";
import { buildWeeklyPlanMarkdown, isArtifact, rankDecisionOptions, weeklyTasks } from "./artifactStore";
import { evaluateGpaAndEligibility } from "./gpaEligibility";
import { publicLabEmail } from "./redlineGuardrail";

type Recipient = { lab_id: string; lab_name: string; advisor_name: string; public_email?: string | null; confidence_status?: string };
type Result = Exclude<RestoreResult, { ok: true }> | { ok: true; version: number; artifact: AgentArtifact };

export function resolveArtifactVersion(stack: readonly AgentArtifact[], ref: ArtifactVersionRef) {
  return stack.find(a => a.kind === ref.kind && a.artifact_id === ref.artifact_id && a.version === ref.version);
}

function validGpa(d: AgentArtifact["data"]) {
  const inputs = d.inputs as Record<string, unknown>, grade = inputs?.grade;
  if (typeof grade !== "number" || !Number.isInteger(grade) || grade < 1 || grade > 5 || !Array.isArray(d.tracks)) return false;
  const ids = d.tracks.map(t => t.track_id);
  const result = evaluateGpaAndEligibility({ ...inputs, focus_tracks: ids }, grade);
  if (Object.keys(inputs).some(k => inputs[k] !== result.inputs[k]) ||
      result.tracks.length !== ids.length || !result.tracks.every((t, i) =>
        ids[i] === t.track_id && (d.tracks as typeof result.tracks)[i]?.status === t.status)) return false;
  const p = d.gpa_projection as Record<string, unknown>;
  if (!p || typeof p !== "object") return false;
  // Python and JS differ by a hundredth on some half-way rounding cases.
  function matches(actual: unknown, expected: unknown): boolean {
    if (typeof expected === "number") return typeof actual === "number" && Math.abs(actual - expected) <= 0.01000001;
    if (Array.isArray(expected)) return Array.isArray(actual) && actual.length === expected.length &&
      expected.every((v, i) => matches(actual[i], v));
    if (expected && typeof expected === "object") return !!actual && typeof actual === "object" &&
      Object.entries(expected).every(([k, v]) => matches((actual as Record<string, unknown>)[k], v));
    return expected === actual;
  }
  return matches(p, result.gpa_projection);
}

export function validateCheckpoint(item: unknown): item is AgentArtifact {
  if (!isArtifact(item) || item.artifact_id.length > 128) return false;
  const d = item.data;
  try {
    switch (item.kind) {
      case "weekly_plan": {
        const tasks = weeklyTasks(item);
        const sum = tasks.reduce((n, task) => n + task.minutes, 0);
        return Array.isArray(d.tasks) && tasks.length === d.tasks.length && tasks.length <= 64 &&
          sum > 0 && sum === d.total_minutes && typeof d.weekly_hours === "number" &&
          d.weekly_hours <= 168 && Math.abs(d.weekly_hours * 60 - sum) < 1e-7;
      }
      case "outreach_email": return typeof d.subject === "string" && typeof d.body === "string";
      case "academic_checklist":
        return typeof d.major_id === "string" && !!d.major_id && Array.isArray(d.completed_course_ids) &&
          d.completed_course_ids.every(id => typeof id === "string") &&
          ["completed_credits", "total_credits_required", "remaining_credits"].every(k =>
            d[k] === undefined || Number.isFinite(d[k]) && Number(d[k]) >= 0);
      case "decision_matrix":
        rankDecisionOptions(d.criteria as DecisionCriterion[], d.options as DecisionOption[]);
        return true;
      case "gpa_diagnostic": return validGpa(d);
    }
  } catch { return false; }
}

export function restoreArtifactCheckpoint(stack: readonly AgentArtifact[], ref: ArtifactVersionRef,
  expectedLatestVersion: number, updatedAt = new Date().toISOString(), labs: readonly Recipient[] = []): Result {
  const source = resolveArtifactVersion(stack, ref);
  if (!source) return { ok: false, reason: "missing" };
  const max = Math.max(...stack.map(a => a.version));
  const latest = stack.filter(a => a.version === max).at(-1);
  if (!latest || !Number.isSafeInteger(max + 1) || !validateCheckpoint(source) || !validateCheckpoint(latest))
    return { ok: false, reason: "invalid" };
  if (max !== expectedLatestVersion || latest.artifact_id !== ref.artifact_id || latest.kind !== ref.kind)
    return { ok: false, reason: "stale" };
  if (source.version === max) return { ok: false, reason: "already_latest" };
  let artifact: AgentArtifact;
  try { artifact = structuredClone(source); } catch { return { ok: false, reason: "invalid" }; }
  artifact.version = max + 1;
  artifact.updated_at = updatedAt;
  artifact.revision_note = "恢复自 v" + source.version;
  const d = artifact.data;
  switch (artifact.kind) {
    case "outreach_email": {
      const lab = labs.find(l => l.lab_id && l.lab_id === d.lab_id);
      d.requires_confirmation = true;
      d.auto_send = false;
      d.recipient_email = lab && publicLabEmail(lab) || "请以学院官网公开邮箱为准";
      if (lab) Object.assign(d, { lab_name: lab.lab_name, advisor_name: lab.advisor_name });
      break;
    }
    case "weekly_plan": d.markdown = buildWeeklyPlanMarkdown(artifact); break;
    case "academic_checklist": artifact.academicRevisionMode = "restored_snapshot"; break;
    case "decision_matrix": {
      const options = rankDecisionOptions(d.criteria as DecisionCriterion[], d.options as DecisionOption[]);
      d.options = options;
      d.requires_confirmation = true;
      artifact.summary = d.recommendation_summary = `当前权重下首选「${options[0].name}」，偏好分 ${options[0].weighted_score} / 100。`;
      break;
    }
  }
  return { ok: true, version: artifact.version, artifact };
}
