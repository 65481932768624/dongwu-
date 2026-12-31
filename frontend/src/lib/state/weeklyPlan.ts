import {
  WEEKLY_PLAN_STORAGE_KEY, normalizeWeeklyPlan, toggleWeeklyTask, type SavedWeeklyActionPlan,
} from "../core/weeklyPlanStore";

export type ExistingPlan =
  | { kind: "valid"; existingRaw: string; plan: SavedWeeklyActionPlan }
  | { kind: "corrupt"; existingRaw: string };

export function readSavedWeeklyPlan(): ExistingPlan | { kind: "empty" } | { kind: "unreadable" } {
  let existingRaw: string | null;
  try {
    existingRaw = window.localStorage.getItem(WEEKLY_PLAN_STORAGE_KEY);
  } catch {
    return { kind: "unreadable" };
  }
  if (existingRaw === null) return { kind: "empty" };
  try {
    const plan = normalizeWeeklyPlan(JSON.parse(existingRaw));
    if (plan) return { kind: "valid", existingRaw, plan };
  } catch {
    // A malformed record also requires confirmation before replacement.
  }
  return { kind: "corrupt", existingRaw };
}

export function writeSavedWeeklyPlan(plan: SavedWeeklyActionPlan | null) {
  if (plan) window.localStorage.setItem(WEEKLY_PLAN_STORAGE_KEY, JSON.stringify(plan));
  else window.localStorage.removeItem(WEEKLY_PLAN_STORAGE_KEY);
  window.dispatchEvent(new CustomEvent("soopath-storage", { detail: WEEKLY_PLAN_STORAGE_KEY }));
}

// Never apply a stale checkbox or clear confirmation to a replacement plan.
export function updateSavedWeeklyPlan(plan: SavedWeeklyActionPlan, taskId: string | null) {
  const current = readSavedWeeklyPlan();
  if (current.kind !== "valid" || current.plan.saved_at !== plan.saved_at || current.plan.proposal_id !== plan.proposal_id ||
      (taskId === null && JSON.stringify(current.plan) !== JSON.stringify(plan))) return false;
  if (taskId !== null && current.plan.completed_task_ids.includes(taskId) !== plan.completed_task_ids.includes(taskId)) {
    return false;
  }
  writeSavedWeeklyPlan(taskId === null ? null : toggleWeeklyTask(current.plan, taskId));
  return true;
}
