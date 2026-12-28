"use client";

import type { AdvisorChatResponse, AdvisorInterviewResponse } from "@/types/api";
import { cleanPayload } from "./privacy";
import { advisorText, profileMajor } from "./advisorPresentation";
import { grades, officialModels, type Profile } from "./core/profileConstants";

export interface SessionLlmConfig {
  serverManaged?: boolean;
  agentMode?: "cloud_proxy" | "local_gguf" | "direct_api" | "offline_hybrid";
  enabled: boolean;
  model: string;
  baseUrl: string;
  apiKey: string;
}

let memoryConfig: SessionLlmConfig | undefined;
let configController = new AbortController();
export const configSignal = () => configController.signal;
export const explicitOffline = () => loadSessionLlmConfig().agentMode === "offline_hybrid";

const SESSION_KEY = "soopath-llm-session-config";
const ENV_PROXY_URL = (process.env.NEXT_PUBLIC_LLM_PROXY_URL || "").trim().replace(/\/$/, "");
export const agentProxyUrl = (process.env.NEXT_PUBLIC_AGENT_PROXY_URL || "").trim().replace(/\/$/, "");
export const localAgentUrl = "http://127.0.0.1:11434/v1";

export function validEndpoint(value: string, localOnly = false) {
  try {
    const url = new URL(value);
    if (!/^https?:\/\/(?:\[::1\]|[a-z0-9.-]+)(?::\d{1,5})?(?:\/[^\s\\?#]*)?$/i.test(value) || url.port === "0") return false;
    const local = /^(?:https?):\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i.test(value);
    return !url.username && !url.password && !url.hash && !url.search && (!localOnly || local)
      && (url.protocol === "https:" || local && url.protocol === "http:");
  } catch { return false; }
}

export function activeAgentMode(c = loadSessionLlmConfig()): NonNullable<SessionLlmConfig["agentMode"]> {
  if (!c.enabled || c.agentMode === "offline_hybrid") return "offline_hybrid";
  if (c.serverManaged && (c.agentMode === "local_gguf" || c.agentMode === "cloud_proxy")) return c.agentMode;
  if (c.agentMode === "local_gguf") return validEndpoint(c.baseUrl || localAgentUrl, true) ? "local_gguf" : "offline_hybrid";
  if (c.agentMode === "direct_api" || !c.agentMode && c.baseUrl)
    return c.apiKey && validEndpoint(c.baseUrl) ? "direct_api" : "offline_hybrid";
  const root = (c.baseUrl || agentProxyUrl).replace(/\/$/, "");
  return (!c.agentMode || c.agentMode === "cloud_proxy") && validEndpoint(root)
    && (root === agentProxyUrl || /\/v1\/agent$/.test(root)) ? "cloud_proxy" : "offline_hybrid";
}

export function getEnvProxyUrl(): string {
  return ENV_PROXY_URL;
}

export function loadSessionLlmConfig(): SessionLlmConfig {
  const defaults: SessionLlmConfig = {
    enabled: Boolean(agentProxyUrl),
    model: officialModels[1] ?? "DeepSeek-v4.1-flash-1017",
    baseUrl: "",
    apiKey: "",
  };
  if (typeof window === "undefined") return defaults;
  if (memoryConfig) return { ...memoryConfig };
  try {
    const raw = window.sessionStorage.getItem(SESSION_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<SessionLlmConfig>;
    return {
      serverManaged: parsed.serverManaged === true && (parsed.agentMode === "local_gguf" || parsed.agentMode === "cloud_proxy"),
      agentMode: parsed.agentMode,
      enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : defaults.enabled,
      model: typeof parsed.model === "string" && parsed.model.trim() ? parsed.model.trim() : defaults.model,
      baseUrl: typeof parsed.baseUrl === "string" ? parsed.baseUrl.trim() : "",
      apiKey: typeof parsed.apiKey === "string" ? parsed.apiKey.trim() : "",
    };
  } catch {
    return defaults;
  }
}

function updateConfig(config: SessionLlmConfig | undefined) {
  memoryConfig = config && { ...config };
  configController.abort();
  configController = new AbortController();
}

export function saveSessionLlmConfig(config: SessionLlmConfig): boolean {
  if (typeof window === "undefined") return false;
  updateConfig(config);
  try {
    window.sessionStorage.setItem(SESSION_KEY, JSON.stringify(config));
    return true;
  } catch {
    // Avoid reviving an older key on refresh if storage is full but removal still works.
    try { window.sessionStorage.removeItem(SESSION_KEY); } catch { /* restricted storage */ }
    return false;
  }
}

export function clearSessionLlmConfig() {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(SESSION_KEY);
    updateConfig(undefined);
  } catch {
    updateConfig({ enabled:false, agentMode:"offline_hybrid", model:"", baseUrl:"", apiKey:"" });
  }
}

export function activeLlmMode(config = loadSessionLlmConfig()): "proxy" | "direct" | "offline" {
  if (!config.enabled || config.agentMode === "cloud_proxy") return "offline";
  if (config.agentMode === "local_gguf" || config.agentMode === "offline_hybrid") return "offline";
  if (config.baseUrl && config.apiKey && validEndpoint(config.baseUrl)) return "direct";
  if (!config.agentMode && ENV_PROXY_URL && validEndpoint(ENV_PROXY_URL)) return "proxy";
  return "offline";
}

function buildGroundedEvidencePacket(answer: AdvisorChatResponse, profile: Profile): string {
  const lines: string[] = [
    `学生画像：${grades[(profile.grade || 1) - 1] ?? "本科"} · ${profileMajor(profile.major)}`,
  ];
  if (profile.knownSkills?.length) lines.push(`已掌握技能：${profile.knownSkills.slice(0, 12).join("、")}`);
  if (answer.recommended_directions?.length) {
    lines.push("已核实匹配学习方向：" + answer.recommended_directions.slice(0, 3)
      .map((d) => `${d.name}（工具：${d.languages_and_tools.slice(0, 4).join("/")}）`).join("；"));
  }
  if (answer.recommended_outlets?.length) {
    lines.push("已核实匹配岗位：" + answer.recommended_outlets.slice(0, 4)
      .map((o) => `${o.title}（必备：${o.must_have_skills.slice(0, 4).join("/")}${o.ai_impact_warning ? `，AI风险：${o.ai_impact_warning.risk_level}` : ""}）`).join("；"));
  }
  if (answer.recommended_labs?.length) {
    lines.push("已核实苏州大学课题组：" + answer.recommended_labs.slice(0, 4)
      .map((l) => `${l.college}·${l.advisor_name}「${l.lab_name}」（方向：${l.research_directions.slice(0, 3).join("/")}，邮箱：${l.public_email}）`).join("；"));
  }
  if (answer.recommended_competitions?.length) {
    lines.push("已核实推荐竞赛：" + answer.recommended_competitions.slice(0, 4)
      .map((c) => `${c.name}（${c.tier}，报名：${c.registration_window || "见当年通知"}）`).join("；"));
  }
  if (answer.matched_companies?.length) {
    lines.push("已核实江浙沪实习企业：" + answer.matched_companies.slice(0, 3)
      .map((c) => `${c.company_name}（${c.city}，岗位：${c.typical_intern_roles.slice(0, 3).join("/")}）`).join("；"));
  }
  if (answer.matched_graduate_programs?.length) {
    lines.push("已核实苏大研招方向：" + answer.matched_graduate_programs.slice(0, 3)
      .map((p) => `${p.college}·${p.program_name}（${p.uses_national_408 ? "考408" : "自命题"}，数学：${p.math_level}）`).join("；"));
  }
  if (answer.policy_cards?.length) {
    lines.push("已核实政策要点：" + answer.policy_cards.slice(0, 3)
      .map((p) => `${p.title}：${p.summary.slice(0, 120)}`).join("；"));
  }
  if (answer.supplement_responses?.length) {
    lines.push("重点痛点响应：" + answer.supplement_responses.slice(0, 2)
      .map((s) => `${s.topic} -> ${s.immediate_step}`).join("；"));
  }
  return advisorText(lines.join("\n"));
}

const SYSTEM_PROMPT = [
  "你是「东吴学途参谋」，苏州大学本科生专属 AI 学业与生涯发展智能体。",
  "你必须严格基于下方【已核实苏大知识库证据】进行深度分析与个性化建议：",
  "1. 绝不编造任何不存在的苏大课程学分、导师邮箱、竞赛时间或政策数字；若证据中未提及，请提示以苏大教务系统/学院官网当年通知为准。",
  "2. 严禁出现商业薪资数字（如年薪/月薪/k/万）及个人手机号/学号。",
  "3. 回答要像一位既懂专业前沿又熟悉苏州大学各学院的学长/导师：直接回应学生的纠结与目标，把推荐方向、岗位、课题组与本周可执行第一步串联成清晰、克制、有温度的 3–4 段中文分析（总字数控制在 260–450 字）。",
].join("\n");

async function callLlmEndpoint(
  mode: "proxy" | "direct",
  config: SessionLlmConfig,
  messages: Array<{ role: "system" | "user"; content: string }>,
  signal?: AbortSignal,
): Promise<{ content: string; model: string } | null> {
  if (explicitOffline()) return null;
  messages = cleanPayload(messages);
  const controller = new AbortController();
  const combined = AbortSignal.any([controller.signal, configSignal(), ...(signal ? [signal] : [])]);
  const timer = window.setTimeout(() => controller.abort(), 14000);
  try {
    if (mode === "proxy") {
      const res = await fetch(ENV_PROXY_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: config.model, messages }),
        signal: combined,
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { content?: string; model?: string };
      if (!data.content?.trim()) return null;
      return { content: data.content.trim(), model: data.model || config.model };
    }
    const endpoint = config.baseUrl.replace(/\/$/, "") + "/chat/completions";
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        messages,
        temperature: 0.3,
        max_tokens: 900,
      }),
      signal: combined,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const text = data.choices?.[0]?.message?.content?.trim();
    if (!text) return null;
    return { content: text, model: config.model };
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function enhanceReplyWithLlm<T extends AdvisorChatResponse>(
  question: string,
  base: T,
  profile: Profile,
  signal?: AbortSignal,
): Promise<T> {
  const config = loadSessionLlmConfig();
  const mode = activeLlmMode(config);
  if (mode === "offline") return base;

  const safeQuestion = advisorText(question).slice(0, 1000);
  const evidence = buildGroundedEvidencePacket(base, profile);
  const res = await callLlmEndpoint(mode, config, [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: `【学生问题/访谈需求】\n${safeQuestion}\n\n【已核实苏大知识库证据】\n${evidence}\n\n【确定性底座摘要（仅供参考，可重组润色）】\n${advisorText(base.reply).slice(0, 600)}` },
  ], signal);
  if (!res) return base;

  const cleanedReply = advisorText(res.content);
  const officialLines = (base.policy_cards ?? [])
    .filter((card) => card.official_policy_text)
    .map((card) => `${card.title}：${card.official_policy_text}`);
  const finalReply = [cleanedReply, ...officialLines].filter(Boolean).join("\n");
  const nextTrace = [
    ...(base.reasoning_trace ?? []),
    `大模型检索增强综合：${res.model}（${mode === "proxy" ? "云端安全代理" : "当前会话 API"} · 已通过隐私与防幻觉护栏）`,
  ];
  const enhanced: T = {
    ...base,
    reply: finalReply,
    model_used: `${res.model} · RAG增强`,
    reasoning_trace: nextTrace,
  };
  if ("diagnosis_summary" in enhanced) {
    (enhanced as unknown as AdvisorInterviewResponse).diagnosis_summary = finalReply;
  }
  return enhanced;
}
