import type { WeeklyPlanTaskAllocation } from "@/types/api";
import { safeStudentText } from "../privacy";

export const WEEKLY_PLAN_STORAGE_KEY = "soopath-weekly-action-plan";

export interface SavedWeeklyActionPlan {
  saved_at: string;
  proposal_id: string;
  title: string;
  major_id: string;
  total_minutes: number | null;
  tasks: WeeklyPlanTaskAllocation[];
  completed_task_ids: string[];
  competition_ids?: string[];
}

export function normalizeWeeklyPlan(value: unknown): SavedWeeklyActionPlan | null {
  const p = value as Partial<SavedWeeklyActionPlan> | null;
  if (!p || typeof p.title !== "string" || !p.title.trim() || typeof p.saved_at !== "string" ||
      !Number.isFinite(Date.parse(p.saved_at)) || !Array.isArray(p.tasks) || !p.tasks.length || p.tasks.length > 5) return null;
  const total = p.total_minutes;
  if (total !== null && (typeof total !== "number" || !Number.isInteger(total) || total < 1 || total > 84 * 60)) return null;
  const ids = new Set<string>();
  for (const task of p.tasks) {
    if (!task || typeof task.task_id !== "string" || !task.task_id.trim() || ids.has(task.task_id) ||
        typeof task.title !== "string" || !task.title.trim() ||
        (total === null ? task.minutes !== null : task.minutes === null || !Number.isInteger(task.minutes) || task.minutes < 0)) return null;
    ids.add(task.task_id);
  }
  if (total !== null && p.tasks.reduce((s, t) => s + (t.minutes ?? 0), 0) !== total) return null;
  const done = new Set(Array.isArray(p.completed_task_ids) ? p.completed_task_ids : []);
  return {
    saved_at: p.saved_at, title: p.title, total_minutes: total,
    major_id: typeof p.major_id === "string" ? p.major_id : "",
    proposal_id: typeof p.proposal_id === "string" ? p.proposal_id : "",
    tasks: p.tasks.map(t => ({
      task_id: t.task_id, title: t.title, minutes: t.minutes,
      category: typeof t.category === "string" ? t.category : "",
      deliverable: typeof t.deliverable === "string" ? t.deliverable : "",
      evidence_id: typeof t.evidence_id === "string" ? t.evidence_id : "",
    })),
    completed_task_ids: Array.from(ids).filter(id => done.has(id)),
    competition_ids: Array.isArray(p.competition_ids) ? p.competition_ids.filter(id => typeof id === "string") : [],
  };
}

export function toggleWeeklyTask(plan: SavedWeeklyActionPlan, taskId: string) {
  if (!plan.tasks.some(task => task.task_id === taskId)) return plan;
  const done = new Set(plan.completed_task_ids);
  if (done.has(taskId)) done.delete(taskId);
  else done.add(taskId);
  return { ...plan, completed_task_ids: Array.from(done) };
}

export function weeklyProgress(plan: SavedWeeklyActionPlan) {
  const pending = plan.tasks.filter(t => !plan.completed_task_ids.includes(t.task_id));
  const total = plan.total_minutes;
  const remaining = total === null ? null : pending.reduce((s, t) => s + (t.minutes ?? 0), 0);
  const completed = total === null ? null : total - (remaining ?? 0);
  const count = plan.tasks.length - pending.length;
  const label = total === null ? `已完成 ${count} / ${plan.tasks.length} 项 · 时长待分配` : `已完成 ${completed} / ${total} 分钟`;
  return { pending, remaining, completed, label, fraction: total ? (completed ?? 0) / total : count / plan.tasks.length };
}

export function parseWeeklyReplan(message: string) {
  const [header, ...rows] = message.trim().split(/\r?\n/);
  const match = header.match(/^本周(?:剩余 (\d{1,4}) 分钟|预算待定)[，,]请只重排以下 ([1-5]) 个未完成任务[，,]保留任务名称并按优先级分配时间。$/);
  if (!match || rows.length !== Number(match[2])) return;
  const minutes = match[1] ? Number(match[1]) : null;
  if (minutes !== null && (minutes < 1 || minutes > 84 * 60)) return;
  const titles = rows.map(row => row.slice(3).trim());
  if (rows.some((row, i) => !row.startsWith((i + 1) + ". ") || !titles[i] || titles[i].length > 200)) return;
  return { minutes, titles };
}

export function weeklyReplanPrompt(plan: SavedWeeklyActionPlan) {
  const { pending, remaining } = weeklyProgress(plan);
  if (!pending.length || remaining === 0) return "";
  const budget = remaining === null ? "预算待定" : `剩余 ${remaining} 分钟`;
  return `本周${budget}，请只重排以下 ${pending.length} 个未完成任务，保留任务名称并按优先级分配时间。\n` +
    pending.map((t, i) => `${i + 1}. ${safeStudentText(t.title).replace(/[\r\n]+/g, " ").slice(0, 200)}`).join("\n");
}
