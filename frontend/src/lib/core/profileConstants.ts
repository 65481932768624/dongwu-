import { weeklyProgress, type SavedWeeklyActionPlan } from "./weeklyPlanStore";
import type { CompetitionTier, GoalType, PlannerResponse } from "@/types/api";
import { redactActiveStudent, safeStudentText } from "../privacy";

export const majors = [
  { id: "ai_2025", name: "人工智能" },
  { id: "cs_2025", name: "计算机科学与技术" },
  { id: "finance_2025", name: "金融学" },
  { id: "math_2025", name: "数学与应用数学" },
  { id: "chinese_2025", name: "汉语言文学" },
  { id: "law_2025", name: "法学" },
];

export const grades = ["大一", "大二", "大三", "大四", "大五"];

export function undergraduateYears(duration?: number) {
  return duration && duration >= 5 ? 5 : 4;
}

export const goalLabels: Record<GoalType, string> = {
  postgrad_recommend: "保研",
  postgrad_exam: "考研",
  study_abroad: "海外留学",
  civil_service: "考公与选调",
  research_lab: "进组",
  direct_employment: "就业",
  scholarship: "奖学金",
  entrepreneurship: "双创",
  major_transfer: "转专业",
};
export const goalOptions = Object.entries(goalLabels) as [GoalType, string][];

export interface Profile {
  major: string;
  grade: number;
  goals: GoalType[];
  competition: boolean;
  direction?: string;
  interviewContext?: string;
  knownSkills?: string[];
  priorAchievements?: string[];
}

export function sanitizeProfile(profile: Profile): Profile {
  const cleanText = (value: unknown) => typeof value === "string" ? safeStudentText(redactActiveStudent(value)) : undefined;
  const cleanList = (values?: string[]) => Array.isArray(values)
    ? values.filter((value) => typeof value === "string").map((value) => safeStudentText(redactActiveStudent(value)))
    : undefined;
  return {
    ...profile,
    direction: cleanText(profile.direction),
    interviewContext: cleanText(profile.interviewContext),
    knownSkills: cleanList(profile.knownSkills),
    priorAchievements: cleanList(profile.priorAchievements),
  };
}

export type SavedPlan = { plan: PlannerResponse; changes: string[]; warningCap: number };

export function planProfileKey(profile: Profile) {
  return JSON.stringify([profile.major, profile.grade, [...profile.goals].sort(), profile.competition, profile.direction]);
}

export const presets: { id: string; title: string; profile: Profile }[] = [
  { id: "ai", title: "大一·人工智能（进组+冲国奖）", profile: { major: "ai_2025", grade: 1, goals: ["research_lab", "scholarship"], competition: true } },
  { id: "cs", title: "大二·计算机（转专业+竞赛就业）", profile: { major: "cs_2025", grade: 2, goals: ["major_transfer", "direct_employment"], competition: true } },
  { id: "finance", title: "大三·金融学（保研+量化）", profile: { major: "finance_2025", grade: 3, goals: ["postgrad_recommend", "direct_employment"], competition: false, direction: "量化" } },
  { id: "law", title: "大二·法学（选调+律所实务）", profile: { major: "law_2025", grade: 2, goals: ["civil_service", "direct_employment"], competition: false, direction: "律师" } },
];

export const officialModels = [
  "DeepSeek-v4-pro-0813", "DeepSeek-v4.1-flash-1017",
  "GLM-5.3-flash", "GLM-5.3", "MiniMax-m3.1-flash", "MiniMax-m3",
  "Qwen3.8-flash", "Qwen3.8-max",
];
export const offlineModel = "offline-deterministic-v2";

export function majorName(id: string) {
  return majors.find((major) => major.id === id)?.name ?? id;
}

export function httpUrl(value?: string) {
  if (!value || !/^https?:\/\//i.test(value)) return undefined;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export interface BookmarkItem {
  type: "outlet" | "direction" | "lab" | "competition" | "policy";
  id: string;
  title: string;
  subtitle?: string;
  tier?: CompetitionTier;
  policyView?: "grad_paths" | "public_party" | "awards_academies";
  policySectionId?: string;
}

export const bookmarkLabels: Record<BookmarkItem["type"], string> = {
  outlet: "工作岗位", direction: "学习方向", lab: "科研课题组", competition: "学科竞赛", policy: "校园政策",
};
export const bookmarkKey = (item: BookmarkItem) => JSON.stringify([item.type, item.id, item.policyView, item.policySectionId]);

export function sanitizeBookmark(item: BookmarkItem): BookmarkItem {
  return { ...item, title: safeStudentText(item.title), subtitle: item.subtitle ? safeStudentText(item.subtitle) : undefined };
}

export function sanitizeBookmarks(items: BookmarkItem[]): BookmarkItem[] {
  return Array.isArray(items)
    ? items.filter((item) => item && typeof item.title === "string" &&
        typeof item.id === "string" && (item.subtitle === undefined || typeof item.subtitle === "string")).map(sanitizeBookmark)
    : [];
}

export interface ManualCredits {
  generalElective: number;
  cultureArt: number;
  innovation: number;
  moduleSupplements?: Record<string, number>;
}
export const emptyManualCredits: ManualCredits = { generalElective: 0, cultureArt: 0, innovation: 0 };

export function buildStudyPlanMarkdown(profile: Profile, activeMajorName: string, bookmarks: BookmarkItem[], completedCount: number, totalCredits: number, weekly?: SavedWeeklyActionPlan | null) {
  const { direction, knownSkills, priorAchievements, interviewContext } = sanitizeProfile(profile);
  const escape = (value: string) => safeStudentText(redactActiveStudent(value)).replace(/[\r\n]+/g, " ").replace(/[<>&]/g, (character) =>
    ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[character] ?? character)).replace(/[\\`*_{}\[\]]/g, "\\$&");
  const lines = [
    "# 东吴学途规划书", "",
    `**学籍** ${escape(activeMajorName)} · ${grades[profile.grade - 1] ?? "本科"}`,
    `**目标** ${[...profile.goals.map((goal) => goalLabels[goal]), ...(profile.competition ? ["竞赛"] : [])].join("、") || "探索中"}`,
    `**学分进度** 已勾修 ${completedCount} 门课程 · 已修 ${totalCredits} 学分`, "",
  ];
  if (direction) lines.push("**方向** " + escape(direction), "");
  for (const [title, entries] of [["已有技能", knownSkills], ["已有成果", priorAchievements]] as const) {
    if (entries?.length) lines.push("## " + title, "", ...entries.map((value) => "- " + escape(value)), "");
  }
  const context = (interviewContext ?? "").split(/\r?\n/).map(escape).filter(Boolean);
  if (context.length) lines.push("## 访谈概况", "", ...context.map((value) => "- " + value), "");
  if (weekly) {
    lines.push("## 本周行动计划（执行打卡）", "", escape(weekly.title), "", weeklyProgress(weekly).label, "");
    for (const task of weekly.tasks) {
      const status = weekly.completed_task_ids.includes(task.task_id) ? "x" : " ";
      const minutes = task.minutes === null ? "待分配" : task.minutes + " 分钟";
      lines.push(`- [${status}] ${escape(task.title)}（${minutes}）` + (task.deliverable ? " · " + escape(task.deliverable) : ""));
    }
    lines.push("");
  }
  const safeBookmarks = sanitizeBookmarks(bookmarks);
  lines.push("## 我的学途清单", "");
  if (!safeBookmarks.length) lines.push("暂未收藏条目。", "");
  for (const [type, title] of Object.entries(bookmarkLabels)) {
    const rows = safeBookmarks.filter((item) => item.type === type);
    if (rows.length) {
      lines.push("### " + title, "", ...rows.map((item) =>
        "- " + escape(item.title) + (item.subtitle ? " · " + escape(item.subtitle) : "")), "");
    }
  }
  lines.push("学分和政策以苏州大学教务系统及当年正式通知为准。", "");
  return lines.join("\n");
}
