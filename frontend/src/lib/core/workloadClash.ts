import type { CalendarEvent, CompetitionItem, MajorPlan } from "@/types/api";
import { shanghaiDate } from "./calendarIcs";

type Competition = Pick<CompetitionItem, "comp_id" | "timeline_months" | "registration_window" | "frequency">;
type Redline = Pick<CalendarEvent, "event_id" | "urgency" | "month" | "target_grades" | "occurrence_date">;

function activeIn(row: Competition, year: number, month: number) {
  if ((row.frequency?.includes("奇数年") && year % 2 === 0) ||
      (row.frequency?.includes("偶数年") && year % 2 === 1)) return false;
  const window = row.registration_window ?? "";
  const dates: string[] = window.match(/(?<!\d)20\d{2}-\d{2}-\d{2}(?!\d)/g) ?? [];
  if (dates.length) {
    if (dates.some(d => {
      const date = new Date(d + "T00:00:00Z");
      return !Number.isFinite(+date) || date.toISOString().slice(0, 10) !== d;
    })) return false;
    const key = year + "-" + String(month).padStart(2, "0");
    return dates[0].slice(0, 7) <= key && key <= dates[dates.length - 1].slice(0, 7);
  }
  if (Object.values(row.timeline_months ?? {}).some(months => months.includes(month))) return true;
  // Only parse explicit month numbers and ranges, including windows crossing New Year.
  for (const match of Array.from(window.matchAll(/(?<!\d)(0?[1-9]|1[0-2])\s*(?:月?\s*(?:至|到|[-—–~～])\s*(?:次年\s*)?(0?[1-9]|1[0-2])\s*)?月/g))) {
    const start = Number(match[1]), end = Number(match[2] ?? match[1]);
    if (start <= end ? month >= start && month <= end : month >= start || month <= end) return true;
  }
  return false;
}

// The caller supplies only matched/bookmarked competitions. Require all three sources
// in one month; no inferred study hours, risk score or combined two-month totals.
export function workloadClash(
  plan: Pick<MajorPlan, "courses">, semester: number, competitions: Competition[],
  events: Redline[], now: Date, grade?: string,
) {
  const core = plan.courses.filter(
    c => (c.is_core || c.module === "学科基础") && c.recommended_semester === semester,
  ).length;
  if (!core) return null;
  const today = shanghaiDate(now);
  for (const offset of [0, 1]) {
    const month = (today.month - 1 + offset) % 12 + 1;
    const year = today.year + Number(month < today.month);
    const matches = new Set(competitions.filter(c => activeIn(c, year, month)).map(c => c.comp_id));
    if (!matches.size) continue;
    const redlines = new Set(events.filter(e => e.urgency === "红线必办" && e.month === month &&
      (!e.occurrence_date || e.occurrence_date.startsWith(year + "-")) &&
      (!grade || !e.target_grades?.length || e.target_grades.includes(grade) || e.target_grades.includes("全体本科生")))
      .map(e => e.event_id));
    if (!redlines.size) continue;
    return { month, year, core, competitions: matches.size, redlines: redlines.size,
      message: (offset ? "下月" : "本月") + "负荷提示：" + core + " 门核心课、" + matches.size +
        " 项竞赛与 " + redlines.size + " 个校历必办节点重叠，建议为课内任务留出时间，适当缩减课外周预算。" };
  }
  return null;
}
