"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "@/lib/api";
import type { CompetitionTier, GoalType, PlannerResponse } from "@/types/api";
import { redactActiveStudent, safeStudentText } from "./privacy";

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

export function requestError(error: unknown) {
  if (error instanceof ApiError) {
    if (error.message) return error.message;
    if (error.status < 500) return "服务暂时无法处理这项请求。请检查所选条件或输入后重试。";
    return "服务暂时无法处理这项请求，请稍后重试。";
  }
  if (error instanceof Error && /[\u3400-\u9fff]/.test(error.message)) {
    return error.message;
  }
  if (process.env.NEXT_PUBLIC_STATIC_DEMO === "1") {
    return "静态知识库加载异常，可能是浏览器缓存未刷新或数据分片中断。请点击重试或刷新页面（Ctrl+F5）。";
  }
  return "暂时无法连接服务。请检查网络或确认后端已启动，然后重试。";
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

export { safeStudentText, safeText } from "./privacy";

export function mutateStoredValue<T>(key: string, initial: T, fallback: T, updater: (prior: T) => T,
  publish: (value: T) => void, normalize?: (stored: T) => T) {
  const mutate = () => {
    let prior = fallback;
    let raw: string | null = null;
    try {
      raw = window.localStorage.getItem(key);
      prior = raw === null ? initial : JSON.parse(raw) as T;
      if (normalize) prior = normalize(prior);
    } catch {
      // Preserve session progress if storage is unavailable or corrupt.
    }
    const next = updater(prior);
    if (Object.is(next, prior)) {
      publish(next);
      return;
    }
    try {
      const serialized = JSON.stringify(next);
      if (serialized !== raw) {
        window.localStorage.setItem(key, serialized);
        window.dispatchEvent(new CustomEvent("soopath-storage", { detail: key }));
      }
    } catch {
      // The caller still receives the updated session value.
    }
    publish(next);
  };

  // Origin-wide Web Locks serialize the read-modify-write across tabs.
  const locks = window.navigator?.locks;
  if (locks) {
    let entered = false;
    void locks.request("soopath-storage:" + key, () => {
      entered = true;
      mutate();
    }).catch(() => {
      if (!entered) mutate();
    });
  } else mutate();
}

export function useStoredState<T>(key: string, initial: T, normalize?: (stored: T) => T) {
  const defaults = useRef(initial);
  const current = useRef(initial);
  const [value, setValue] = useState(initial);
  const [ready, setReady] = useState(false);
  const publish = useCallback((next: T) => {
    current.current = next;
    setValue(next);
  }, []);

  useEffect(() => {
    const read = () => {
      try {
        const stored = window.localStorage.getItem(key);
        const parsed = stored === null ? defaults.current : JSON.parse(stored) as T;
        const next = normalize ? normalize(parsed) : parsed;
        if (JSON.stringify(next) !== JSON.stringify(current.current)) publish(next);
      } catch {
        // Storage can be unavailable in private browsing.
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) read();
    };
    const onLocal = (event: Event) => {
      if ((event as CustomEvent<string>).detail === key) read();
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("soopath-storage", onLocal);
    read();
    setReady(true);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("soopath-storage", onLocal);
    };
  }, [key, normalize, publish]);

  const update = useCallback((next: T | ((prior: T) => T)) => {
    mutateStoredValue(key, defaults.current, current.current,
      typeof next === "function" ? next as (prior: T) => T : () => next, publish, normalize);
  }, [key, normalize, publish]);
  return [value, update, ready] as const;
}

export function useDebounced(value: string, delay = 280) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timer);
  }, [delay, value]);
  return debounced;
}

type RemoteState<T> = { key: string; version: number; latest?: T; error?: string };

export function useRemote<T>(key: string, load: () => Promise<T>, enabled = true) {
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<RemoteState<T>>();
  const retry = () => setVersion((value) => value + 1);

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    // Defer starting the request so the Strict Mode probe can clean up first.
    const timer = window.setTimeout(() => {
      load().then(
        (latest) => current && setResult({ key, version, latest }),
        (error: unknown) => current && setResult((old) => ({ key, version, latest: old?.latest, error: requestError(error) })),
      );
    }, 0);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
    // The key identifies all request parameters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, key, version]);

  const active = enabled && result?.key === key && result.version === version ? result : undefined;
  useEffect(() => {
    if (!active?.error) return;
    const reconnect = () => setVersion((value) => value + 1);
    window.addEventListener("online", reconnect);
    return () => window.removeEventListener("online", reconnect);
  }, [active?.error]);

  return { data: active?.error ? undefined : active?.latest, previous: result?.latest, error: active?.error, loading: enabled && !active, retry };
}

function storedIds(value: string[]) {
  return Array.isArray(value) ? Array.from(new Set(value.filter((id) => typeof id === "string" && /^[a-z0-9_]+$/.test(id)))) : [];
}

function storedChecks(value: Record<string, string[]>) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([id, checks]) =>
    /^[a-z0-9_]+$/.test(id) && Array.isArray(checks)).map(([id, checks]) => [id, storedIds(checks)]));
}

export const useUnlockedEndings = () => useStoredState<string[]>("soopath-unlocked-endings", [], storedIds);
export const usePortfolioChecks = () => useStoredState<Record<string, string[]>>("soopath-portfolio-checks", {}, storedChecks);
export const useInterviewMastery = () => useStoredState<Record<string, string[]>>("soopath-interview-mastery", {}, storedChecks);
export const useDebateExperiments = () => useStoredState<Record<string, string[]>>("soopath-debate-experiments", {}, storedChecks);
export function checklistItemKey(text: string) {
  return encodeURIComponent(safeStudentText(text, undefined, true).normalize("NFKC").trim().replace(/\s+/g, " "));
}

export function writeStoredCheck(storage: Storage, key: string, checked: boolean) {
  // Each checkbox has its own atomic storage entry, even on browsers without Web Locks.
  const saved = storage.getItem(key) === "1";
  if (checked === saved) return;
  if (checked) storage.setItem(key, "1");
  else storage.removeItem(key);
}

function useIndependentChecks(namespace: string) {
  const prefix = namespace + ":";
  const [checks, setChecks] = useState<Record<string, boolean>>({});
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const read = () => {
      try {
        const storage = window.localStorage;
        const next: Record<string, boolean> = {};
        for (let i = 0; i < storage.length; i++) {
          const key = storage.key(i);
          if (key?.startsWith(prefix) && storage.getItem(key) === "1") next[key.slice(prefix.length)] = true;
        }
        setChecks(next);
      } catch {
        // Keep session state when storage is unavailable.
      }
    };
    const receive = (event: StorageEvent) => {
      if (event.key === null) read();
      else if (event.key.startsWith(prefix)) {
        const key = event.key;
        setChecks((prior) => ({ ...prior, [key.slice(prefix.length)]: window.localStorage.getItem(key) === "1" }));
      }
    };
    const local = (event: Event) => {
      if ((event as CustomEvent<string>).detail === namespace) read();
    };
    window.addEventListener("storage", receive);
    window.addEventListener("soopath-storage", local);
    read();
    setReady(true);
    return () => {
      window.removeEventListener("storage", receive);
      window.removeEventListener("soopath-storage", local);
    };
  }, [namespace, prefix]);
  const update = (id: string, checked: boolean) => {
    try {
      writeStoredCheck(window.localStorage, prefix + id, checked);
      window.dispatchEvent(new CustomEvent("soopath-storage", { detail: namespace }));
    } catch {
      setChecks((prior) => ({ ...prior, [id]: checked }));
    }
  };
  return [checks, update, ready] as const;
}

export const usePolicyMaterials = () => useIndependentChecks("soopath-policy-materials");
export const useCalendarChecks = () => useIndependentChecks("soopath-calendar-checks");

export interface GpaGradeRow {
  id: number;
  courseId?: string;
  name: string;
  credits: string;
  score: string;
  gradeOnly?: boolean;
}

export interface GpaStudioState {
  rows: GpaGradeRow[];
  historicalCredits: string;
  historicalGpa: string;
}

const emptyGpaStudio: GpaStudioState = {
  rows: [{ id: 0, name: "", credits: "", score: "" }], historicalCredits: "", historicalGpa: "",
};

function storedGpaStudios(value: Record<string, GpaStudioState>) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([major, state]) => /^[a-z0-9_]+(?::(?:[1-9]|10))?$/i.test(major) && state && Array.isArray(state.rows))
    .map(([major, state]) => [major, {
      historicalCredits: typeof state.historicalCredits === "string" ? state.historicalCredits : "",
      historicalGpa: typeof state.historicalGpa === "string" ? state.historicalGpa : "",
      rows: state.rows.filter((row) => row && Number.isSafeInteger(row.id) &&
        typeof row.name === "string" && typeof row.credits === "string" && typeof row.score === "string"),
    }]));
}

export function updateGpaTerm(studios: Record<string, GpaStudioState>, major: string, term: number,
  change: (state: GpaStudioState) => GpaStudioState = (state) => state) {
  const key = major + ":" + term;
  const previous = studios[key] ?? studios[major] ?? emptyGpaStudio;
  const next = change(previous);
  if (!studios[major] && next === previous) return studios;
  const migrated = { ...studios, [key]: next };
  delete migrated[major];
  return migrated;
}

export function useGpaStudio(major: string, term: number) {
  const [studios, update, ready] = useStoredState<Record<string, GpaStudioState>>("soopath-gpa-studio", {}, storedGpaStudios);
  const legacy = studios[major];
  useEffect(() => {
    if (ready && legacy) update((prior) => updateGpaTerm(prior, major, term));
  }, [ready, legacy, update, major, term]);
  return [studios[major + ":" + term] ?? legacy ?? emptyGpaStudio, (change: (state: GpaStudioState) => GpaStudioState) =>
    update((prior) => updateGpaTerm(prior, major, term, change)), ready] as const;
}

export function toggleStoredCheck(previous: Record<string, string[]>, group: string, id: string) {
  const checks = previous[group] ?? [];
  return { ...previous, [group]: checks.includes(id) ? checks.filter((value) => value !== id) : [...checks, id] };
}

export async function copyStudentCard(text: string) {
  await navigator.clipboard.writeText(safeStudentText(redactActiveStudent(text)));
}

export function useAchievements() {
  const [unlocked, setUnlocked, ready] = useStoredState<string[]>("soopath-achievements", [], storedIds);
  const [visited, setVisited, visitsReady] = useStoredState<string[]>("soopath-policy-tabs", [], storedIds);
  const unlockBadge = useCallback((id: string) => {
    if (ready) setUnlocked((items) => items.includes(id) ? items : [...items, id]);
  }, [ready, setUnlocked]);
  const visitPolicy = useCallback((id: string) => {
    if (visitsReady) setVisited((items) => items.includes(id) ? items : [...items, id]);
  }, [visitsReady, setVisited]);
  useEffect(() => { if (visited.length >= 3) unlockBadge("policy_decoder"); }, [visited, unlockBadge]);
  return { unlocked, unlockBadge, visitPolicy, visitedCount: visited.length };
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
  return Array.isArray(items) ? items.filter((item) => item && typeof item.title === "string" &&
    typeof item.id === "string" && (item.subtitle === undefined || typeof item.subtitle === "string")).map(sanitizeBookmark) : [];
}

export interface ManualCredits {
  generalElective: number;
  cultureArt: number;
  innovation: number;
  moduleSupplements?: Record<string, number>;
}
export const emptyManualCredits: ManualCredits = { generalElective: 0, cultureArt: 0, innovation: 0 };
export function useManualCredits() {
  return useStoredState<Record<string, ManualCredits>>("soopath-manual-credits", {});
}

export function buildStudyPlanMarkdown(profile: Profile, majorName: string, bookmarks: BookmarkItem[], completedCount: number, totalCredits: number) {
  const { direction, knownSkills, priorAchievements, interviewContext } = sanitizeProfile(profile);
  const escape = (value: string) => safeStudentText(redactActiveStudent(value)).replace(/[\r\n]+/g, " ").replace(/[<>&]/g, (character) =>
    ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[character] ?? character)).replace(/[\\`*_{}\[\]]/g, "\\$&");
  const lines = ["# 东吴学途规划书", "", `**学籍** ${escape(majorName)} · ${grades[profile.grade - 1] ?? "本科"}`,
    `**目标** ${[...profile.goals.map((goal) => goalLabels[goal]), ...(profile.competition ? ["竞赛"] : [])].join("、") || "探索中"}`,
    `**学分进度** 已勾修 ${completedCount} 门课程 · 已修 ${totalCredits} 学分`, ""];
  if (direction) lines.push("**方向** " + escape(direction), "");
  for (const [title, entries] of [["已有技能", knownSkills], ["已有成果", priorAchievements]] as const) {
    if (entries?.length) lines.push("## " + title, "", ...entries.map((value) => "- " + escape(value)), "");
  }
  const context = (interviewContext ?? "").split(/\r?\n/).map(escape).filter(Boolean);
  if (context.length) lines.push("## 访谈概况", "", ...context.map((value) => "- " + value), "");
  const safeBookmarks = sanitizeBookmarks(bookmarks);
  lines.push("## 我的学途清单", "");
  if (!safeBookmarks.length) lines.push("暂未收藏条目。", "");
  for (const [type, title] of Object.entries(bookmarkLabels)) {
    const rows = safeBookmarks.filter((item) => item.type === type);
    if (rows.length) lines.push("### " + title, "", ...rows.map((item) =>
      "- " + escape(item.title) + (item.subtitle ? " · " + escape(item.subtitle) : "")), "");
  }
  lines.push("学分和政策以苏州大学教务系统及当年正式通知为准。", "");
  return lines.join("\n");
}
