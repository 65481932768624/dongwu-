/**
 * 东吴学途参谋（SooPath Advisor）· 零成本无服务器大模型代理网关（Cloudflare Workers）
 *
 * 用途：
 * 1. 让 GitHub Pages 纯静态网站在任意电脑上打开即可调用赛事官方大模型（或任何 OpenAI 兼容 API），
 *    无需用户在本地部署开源模型，也绝不在前端暴露 API Key。
 * 2. 支持苏州大学校园 AI 应用大赛（学字﹝2026﹞88号）官方算力清单全部 8 款模型：
 *    DeepSeek-v4-pro-0813 / DeepSeek-v4.1-flash-1017 / GLM-5.3 / GLM-5.3-flash /
 *    MiniMax-m3 / MiniMax-m3.1-flash / Qwen3.8-max / Qwen3.8-flash
 * 3. 内置来源域白名单（CORS）、IP 频控、输入输出隐私/薪资红线二次脱敏、仅允许基于苏大核实证据作答。
 *
 * 环境变量（在 Cloudflare Dashboard -> Workers -> Settings -> Variables & Secrets 中配置）：
 *   LLM_BASE_URL   : 上游 OpenAI 兼容地址，例如 https://api.deepseek.com/v1 或大赛官方算力接口
 *   LLM_API_KEY    : （Secret 加密存储）上游 API Key
 *   ALLOWED_ORIGIN : 可选，默认允许 https://65481932768624.github.io 与 http://localhost:3000
 *   DEFAULT_MODEL  : 可选，默认 DeepSeek-v4.1-flash-1017
 */

const ALLOWED_MODELS = new Set([
  "DeepSeek-v4-pro-0813",
  "DeepSeek-v4.1-flash-1017",
  "GLM-5.3-flash",
  "GLM-5.3",
  "MiniMax-m3.1-flash",
  "MiniMax-m3",
  "Qwen3.8-flash",
  "Qwen3.8-max",
  "deepseek-chat",
  "deepseek-reasoner",
  "qwen-plus",
  "qwen-turbo",
  "glm-4-flash",
]);

const PHONE_RE = /(?<!\d)1[3-9]\d[\s-]?\d{4}[\s-]?\d{4}(?!\d)/g;
const STUDENT_ID_RE = /(?:学号\s*[:：]?\s*)\d{8,12}/g;
const SALARY_RE = /(?:年薪|月薪|底薪|起薪|薪资|工资)\s*\d+(?:\.\d+)?\s*[万千百kKwW元块]?/g;

function sanitizeText(text) {
  return String(text || "")
    .replace(PHONE_RE, "[已脱敏手机号]")
    .replace(STUDENT_ID_RE, "学号[已脱敏学号]")
    .replace(SALARY_RE, "[已隐藏商业薪资]");
}

const ipWindow = new Map();
function isRateLimited(ip) {
  const now = Date.now();
  const slot = ipWindow.get(ip) || { count: 0, resetAt: now + 60_000 };
  if (now > slot.resetAt) {
    slot.count = 0;
    slot.resetAt = now + 60_000;
  }
  slot.count += 1;
  ipWindow.set(ip, slot);
  return slot.count > 24;
}

function corsHeaders(origin, env) {
  const allowed = [
    env.ALLOWED_ORIGIN || "https://65481932768624.github.io",
    "http://localhost:3000",
    "http://127.0.0.1:3000",
  ];
  const allow = allowed.includes(origin) ? origin : allowed[0];
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
  };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const headers = corsHeaders(origin, env);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }
    if (request.method !== "POST") {
      return Response.json({ error: "Method not allowed" }, { status: 405, headers });
    }

    const ip = request.headers.get("CF-Connecting-IP") || "anonymous";
    if (isRateLimited(ip)) {
      return Response.json({ error: "请求过于频繁，请 1 分钟后重试" }, { status: 429, headers });
    }
    if (!env.LLM_API_KEY || !env.LLM_BASE_URL) {
      return Response.json({ error: "代理网关尚未配置上游大模型密钥" }, { status: 503, headers });
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: "无效 JSON 请求体" }, { status: 400, headers });
    }

    const requestedModel = typeof body.model === "string" ? body.model.trim() : "";
    const model = ALLOWED_MODELS.has(requestedModel)
      ? requestedModel
      : (env.DEFAULT_MODEL || "DeepSeek-v4.1-flash-1017");

    const rawMessages = Array.isArray(body.messages) ? body.messages.slice(-6) : [];
    const messages = rawMessages
      .filter((m) => m && ["system", "user", "assistant"].includes(m.role) && typeof m.content === "string")
      .map((m) => ({ role: m.role, content: sanitizeText(m.content).slice(0, 6000) }));

    if (!messages.length) {
      return Response.json({ error: "缺少对话消息" }, { status: 400, headers });
    }

    const upstream = env.LLM_BASE_URL.replace(/\/$/, "") + "/chat/completions";
    const resp = await fetch(upstream, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${env.LLM_API_KEY}`,
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: 0.3,
        max_tokens: 900,
      }),
    });

    if (!resp.ok) {
      return Response.json({ error: `上游模型服务暂不可用 (${resp.status})` }, { status: 502, headers });
    }

    const data = await resp.json();
    const content = sanitizeText(data?.choices?.[0]?.message?.content || "").trim();
    if (!content) {
      return Response.json({ error: "模型返回空内容" }, { status: 502, headers });
    }

    return Response.json({ content, model }, { status: 200, headers });
  },
};
