import type { CourseItem, MajorPlan, ModuleGapItem } from "@/types/api";
import type { ManualCredits } from "./core/profileConstants";

export const roundCredits = (value: number) => Math.round(value * 100) / 100;

export function planVerification(plan: MajorPlan) {
  const hasPrereqs = plan.courses.some(course => course.prerequisites.length > 0);
  const planVerified = plan.has_detailed_dag && hasPrereqs && plan.modules.length > 0 &&
    plan.confidence_status === "已核实" && !plan.stale_warning;
  return { hasPrereqs, planVerified };
}

export function safeCredit(value: unknown, max: number) {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(max, value)) : 0;
}

export function moduleCredits(plan: MajorPlan, completedCourses: CourseItem[]): ModuleGapItem[] {
    const prefixes: Record<string, string> = { general: "通识教育", basic: "学科基础", core: "专业核心", elective: "专业选修", practice: "实践教学" };
    const exact = new Map(plan.modules.flatMap((row, i) => [row.module_id, row.module_name].filter(Boolean).map((name) => [name, i] as const)));
    const modulePrefixes = plan.modules.map((row) => prefixes[row.module_id] ?? row.module_name.split(/[（(]/)[0]);
    const credits = plan.modules.map(() => 0);
    for (const course of Array.from(new Map(completedCourses.map((row) => [row.course_id, row])).values())) {
      if (!course.module) continue;
      let index = exact.get(course.module);
      if (index === undefined) {
        const candidates = modulePrefixes.flatMap((prefix, i) => prefix && course.module.startsWith(prefix) ? [{ i, length: prefix.length }] : []);
        if (!candidates.length) modulePrefixes.forEach((prefix, i) => {
          if (prefix.startsWith(course.module)) candidates.push({ i, length: course.module.length });
        });
        candidates.sort((a, b) => b.length - a.length);
        if (candidates[0] && candidates[0].length !== candidates[1]?.length) index = candidates[0].i;
      }
      if (index !== undefined) credits[index] += course.credits;
    }
    return plan.modules.map((m, i) => {
      const done = Math.round(credits[i] * 100) / 100;
      return { module_name: m.module_name, required_credits: m.required_credits, completed_credits: done,
        remaining_credits: Math.round(Math.max(0, m.required_credits - done) * 100) / 100,
        completion_pct: m.required_credits > 0 ? Math.min(100, Math.round(done / m.required_credits * 1000) / 10) : 0 };
    });

}

const generalElective = /^(?:通识教育选修|通识选修|通选)/;
const artCourse = /文化与艺术|文学与艺术|美育|艺术鉴赏|艺术导论|美学|音乐鉴赏|美术鉴赏|戏剧|书法/;

export function accounting(plan: MajorPlan, ids: string[], manual: Partial<ManualCredits>) {
  const completed = new Set(ids);
  const ledger = Array.from(new Map(plan.courses.map((row) => [row.course_id, row])).values());
  const courses = ledger.filter((course) => completed.has(course.course_id));
  const gaps = moduleCredits(plan, courses);
  const listed = moduleCredits(plan, ledger);
  const generalElectiveIndex = plan.modules.findIndex((row) => /^通识教育选修|^通识选修/.test(row.module_name));
  const generalIndex = generalElectiveIndex >= 0 ? generalElectiveIndex :
    plan.modules.findIndex((row) => row.module_id === "general" || /^通识教育课程/.test(row.module_name));
  const professionalIndex = plan.modules.findIndex((row) => row.module_id === "elective" || /^专业(?:方向)?选修/.test(row.module_name));
  const artManual = safeCredit(manual.cultureArt, safeCredit(manual.generalElective, 100));
  const generalManual = safeCredit(manual.generalElective, 100);
  const innovation = safeCredit(manual.innovation, 10);
  const sum = (rows: CourseItem[]) => roundCredits(rows.reduce((total, course) => total + course.credits, 0));
  const generalCourses = courses.filter((row) => generalElective.test(row.module) ||
    generalElectiveIndex < 0 && /^(?:general$|通识教育)/.test(row.module) &&
    (artCourse.test(row.name) || /新生研讨/.test(row.name)));
  const generalTaken = sum(generalCourses) + generalManual;
  const modules = gaps.map((row, index) => {
    const requirement = plan.modules[index];
    const listedCredits = requirement.listed_credits ?? listed[index].completed_credits;
    const unlisted = roundCredits(Math.max(0, row.required_credits - listedCredits));
    const general = index === generalIndex ? generalManual : 0;
    const supplementLimit = index === generalElectiveIndex ? 0 : roundCredits(Math.max(0, unlisted - general));
    const supplement = safeCredit(manual.moduleSupplements?.[requirement.module_id || requirement.module_name], supplementLimit);
    return { ...row, listedCredits, unlisted, supplementLimit, supplement, general, innovation: 0 };
  });
  let remainingInnovation = innovation;
  for (const index of [generalIndex, professionalIndex]) {
    const row = modules[index];
    if (!row) continue;
    const gap = Math.max(0, row.required_credits - row.completed_credits - row.general - row.supplement);
    // A combined general-education module also includes compulsory courses.
    const eligibleGap = index === generalIndex && generalElectiveIndex < 0 ? Math.min(gap, Math.max(0, 10 - generalTaken)) : gap;
    row.innovation = roundCredits(Math.min(eligibleGap, remainingInnovation));
    remainingInnovation = roundCredits(remainingInnovation - row.innovation);
  }
  const rows = modules.map((row) => {
    const added = roundCredits(row.general + row.supplement + row.innovation);
    const raw = roundCredits(row.completed_credits + added);
    const counted = Math.min(raw, row.required_credits);
    return { ...row, added, counted, excess: roundCredits(raw - counted),
      remaining: roundCredits(row.required_credits - counted) };
  });
  const checkedCredits = sum(courses);
  const listedCredits = sum(ledger);
  const manualCredits = roundCredits(rows.reduce((total, row) => total + row.added, 0));
  const total = roundCredits(Math.min(plan.total_credits_required, rows.reduce((total, row) => total + row.counted, 0)));
  return {
    courses, rows, checkedCredits, manualCredits, total, listedCredits,
    partialLedger: listedCredits < plan.total_credits_required || rows.some((row) => row.unlisted > 0),
    unlistedCredits: roundCredits(Math.max(0, plan.total_credits_required - listedCredits)),
    progress: plan.total_credits_required > 0 ? Math.round(total / plan.total_credits_required * 1000) / 10 : 0,
    manual: { generalElective: generalManual, cultureArt: artManual, innovation },
    general: roundCredits(generalTaken + (modules[generalIndex]?.innovation ?? 0)),
    culture: roundCredits(sum(generalCourses.filter((row) => artCourse.test(row.name))) + artManual),
    labor: sum(courses.filter((row) => /劳动教育|劳育/.test(row.name))),
    seminar: courses.some((row) => /新生研讨/.test(row.name)),
  };
}

export function getCourseType(course: Pick<CourseItem, "course_type" | "module" | "is_core" | "name">) {
  if (course.course_type) return course.course_type;
  if (/实践/.test(course.module)) return "实践";
  if (/通识.*选/.test(course.module)) return "任选";
  if (/选修/.test(course.module)) return "限选";
  return course.is_core || /必修|基础|核心/.test(course.module) ? "必修" : "任选";
}

export function orderCourses(courses: CourseItem[]) {
  const byId = new Map(courses.map((row) => [row.course_id, row]));
  const dependencies = new Map(courses.map((row) => [row.course_id, new Set(row.prerequisites.filter((id) => byId.has(id)))]));
  const priority = [...courses].sort((a, b) => a.recommended_semester - b.recommended_semester ||
    (a.course_id === b.course_id ? 0 : a.course_id < b.course_id ? -1 : 1));
  const ordered: CourseItem[] = [];
  while (dependencies.size) {
    const next = priority.find((row) => dependencies.get(row.course_id)?.size === 0)
      ?? priority.find((row) => dependencies.has(row.course_id));
    if (!next) break;
    ordered.push(next);
    dependencies.delete(next.course_id);
    dependencies.forEach((pending) => pending.delete(next.course_id));
  }
  return ordered;
}
