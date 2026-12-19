"use client";

import { useEffect, useState } from "react";
import { ApiError } from "@/lib/api";
import type { GoalType, PlannerResponse } from "@/types/api";

export const majors = [
  { id: "ai_2025", name: "人工智能" },
  { id: "cs_2025", name: "计算机科学与技术" },
  { id: "finance_2025", name: "金融学" },
  { id: "math_2025", name: "数学与应用数学" },
  { id: "chinese_2025", name: "汉语言文学" },
  { id: "law_2025", name: "法学" },
];

export const grades = ["大一", "大二", "大三", "大四"];
export const goalLabels: Record<GoalType, string> = {
  postgrad_recommend: "保研",
  postgrad_exam: "考研",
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

export function safeText(value: string) {
  const restricted = /薪[\s资酬水金俸级]{0,3}(?:资|酬|水|金|俸|级)|(?:月|年|日|周|时|起|底|实习|税前|税后|基本|总)薪|工\s*资|总包|年包|年终奖|劳务报酬|劳动报酬|(?:月|年|日)(?:收入|入账|入(?=\d))|\d+\s*薪|\b(?:salar(?:y|ies)|wages?|payroll|compensation|remuneration|stipends?|earnings|base\s*pay|take[- ]home pay|pay\s*(?:grade|band|range|rate|scale|package)|paid\s+per)\b|(?:到手|税前|税后)(?=\s*[¥$￥\d零一二两三四五六七八九十百千万])|\d+(?:\.\d+)?\s*(?:k|w|千|万|元|人民币)\s*(?:[/／每]月|[/／每]年|[/／每]小时|monthly|annually)/i;
  const amount = /[¥$]\s*\d[\d,.]*|\d[\d,.]*\s*(?:[kw](?![a-z])|[千万元块]|人民币|rmb\b|usd\b)|[零一二两三四五六七八九十百千万]+\s*[元块万]/gi;
  const context = /按月|每月|实习|转正|试用期|待遇/;
  const bareAmount = "\\d[\\d,.]{2,}(?![\\d,.])(?!\\s*(?:学分|学时|小时|分钟|个?月|年|周|天|人|项|次|门|名|份|字))";
  const barePay = new RegExp(`(?:${context.source})(?:期间|工资|待遇|发放|给到?|开到|大约|约|可达|是|为|[:=\\s])*${bareAmount}`);
  const leadingAmount = new RegExp(`^(?:${amount.source}|${bareAmount})`, "i");
  let previousPay = false;
  return value.replace(/(?:\d[,，]\d|[^,，。！？!?；;\r\n])+/g, (part) => {
    const text = part.normalize("NFKC");
    const hasContext = context.test(text);
    const hasKeyword = restricted.test(text);
    const amounts = Array.from(text.matchAll(amount));
    const hasAmount = amounts.some((match) =>
      !/(?:奖学金|助学金)(?:标准|金额|额度|为|是|[:：\s])*$/.test(text.slice(0, match.index))
    );
    const hasBarePay = barePay.test(text);
    const detached = previousPay && leadingAmount.test(text.trimStart());
    previousPay = (hasContext || hasKeyword) && !(hasAmount || hasBarePay);
    return hasKeyword || (hasContext && hasAmount) || hasBarePay || detached ? "[相关内容已隐藏]" : part;
  });
}

export function safeStudentText(value: string) {
  const normalized = value.normalize("NFKC");
  const separator = "[ \\t().\\-‐‑–\\u200b\\u200c\\u200d]*";
  const phone = new RegExp(`(?<![0-9])(?:(?:\\+86|0086)${separator})?1${separator}[3-9](?:${separator}[0-9]){9}(?![0-9])`, "g");
  const cleaned = normalized
    .replace(/[A-Za-z0-9_+%-]+(?:\.[A-Za-z0-9_+%-]+)*@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,63}(?![A-Za-z0-9-])/g, "[已脱敏邮箱]")
    .replace(/(学号(?:是|为)?\s*[:=]?\s*)[0-9]{10,12}(?![0-9])/g, "$1[已脱敏学号]")
    .replace(phone, "[已脱敏手机号]")
    .replace(/(?<![A-Za-z0-9])[0-9]{10,12}(?![A-Za-z0-9])/g, "[已脱敏学号]")
    .replace(/((?:我叫|姓名(?:是|为|(?=\s*[:=])|(?=[\u3400-\u9fff])))[ \t]*[:=]?[ \t]*[「『“"']?)(?:(?!(?:和|及|与|填写|一栏|字段|信息|加密|脱敏))[\u3400-\u9fff](?:(?!(?:同学|老师|来自|今年|目前|现在|想|请|可以|希望|正在|是|在|的|学号|手机|邮箱|邮件))[\u3400-\u9fff·]){1,7}|[A-Za-z][A-Za-z'-]*(?:[ \t]+[A-Z][A-Za-z'-]*)*)/g, "$1[已脱敏姓名]");
  return safeText(cleaned === normalized ? value : cleaned);
}

export function useStoredState<T>(key: string, initial: T) {
  const [value, setValue] = useState(initial);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    try {
      const stored = localStorage.getItem(key);
      if (stored) setValue(JSON.parse(stored) as T);
    } catch {
      // Storage can be unavailable in private browsing.
    }
    setReady(true);
  }, [key]);
  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Keep the current session usable when storage is unavailable.
    }
  }, [key, ready, value]);
  return [value, setValue, ready] as const;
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
