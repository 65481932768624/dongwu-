import type { WeeklyPlanTaskAllocation } from "@/types/api";

export type PlanTaskInput = WeeklyPlanTaskAllocation & { weight?: number };

function allocateIntegerBudget(total: number, weights: number[]): number[] {
  if (!weights.length) return [];
  if (total <= 0) return weights.map(() => 0);
  const clean = weights.map((w) => (Number.isFinite(w) && w > 0 ? w : 1));
  const sumW = clean.reduce((a, b) => a + b, 0);
  const raw = clean.map((w) => total * (w / sumW));
  const floors = raw.map((v) => Math.floor(v));
  const leftover = total - floors.reduce((a, b) => a + b, 0);
  const order = raw
    .map((v, i) => ({ i, frac: v - floors[i] }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; k < leftover; k++) floors[order[k].i] += 1;
  return floors;
}

export function rebalancePlanMinutes<T extends PlanTaskInput>(
  tasks: T[],
  totalMinutes: number | null | undefined,
  editedIndex?: number,
  newMinutes?: number,
): Array<Omit<T, "weight"> & { minutes: number | null }> {
  if (!tasks.length) return [];
  const cloned = tasks.map(({ weight: _w, ...rest }) => ({ ...rest })) as Array<Omit<T, "weight"> & { minutes: number | null }>;
  if (totalMinutes == null || !Number.isInteger(totalMinutes) || totalMinutes <= 0) {
    return cloned.map((item) => ({ ...item, minutes: null }));
  }
  const n = cloned.length;
  if (editedIndex !== undefined && newMinutes !== undefined && editedIndex >= 0 && editedIndex < n) {
    const clamped = Math.max(0, Math.min(totalMinutes, Math.round(newMinutes)));
    cloned[editedIndex].minutes = clamped;
    if (n === 1) {
      cloned[0].minutes = totalMinutes;
      return cloned;
    }
    const remaining = totalMinutes - clamped;
    const others = cloned.map((_, i) => i).filter((i) => i !== editedIndex);
    let rawWeights = others.map((i) => {
      const m = cloned[i].minutes;
      return typeof m === "number" && Number.isFinite(m) && m > 0 ? m : 0;
    });
    if (rawWeights.reduce((a, b) => a + b, 0) <= 0) {
      rawWeights = others.map((i) => (tasks[i].weight && tasks[i].weight! > 0 ? tasks[i].weight! : 1));
    }
    const allocated = allocateIntegerBudget(remaining, rawWeights);
    others.forEach((idx, k) => {
      cloned[idx].minutes = allocated[k];
    });
    return cloned;
  }
  const weights = tasks.map((t) => (t.weight && t.weight > 0 ? t.weight : 1));
  const allocated = allocateIntegerBudget(totalMinutes, weights);
  return cloned.map((item, i) => ({ ...item, minutes: allocated[i] }));
}

export function serializeWeeklyPlanMarkdown(
  title: string,
  tasks: WeeklyPlanTaskAllocation[],
  totalMinutes: number | null,
): string {
  const header =
    totalMinutes != null
      ? `# ${title}\n\n- 每周总预算：${totalMinutes} 分钟（${(totalMinutes / 60).toFixed(totalMinutes % 60 === 0 ? 0 : 1)} 小时）\n`
      : `# ${title}\n\n- 每周总预算：待设定\n`;
  const lines = tasks.map((t, idx) => {
    const mins = t.minutes != null ? `${t.minutes} 分钟` : "时长待定";
    const ev = t.evidence_id ? ` [${t.evidence_id}]` : "";
    return `${idx + 1}. **${t.title}**（${t.category} · ${mins}）${ev}\n   - 可检验产出：${t.deliverable}`;
  });
  return `${header}\n${lines.join("\n")}\n`;
}
