// Pass the previous rest followed by newly decoded bytes. A CR/LF pair may itself be split.
export function parseSseLines(buffer: string) {
  const parts = buffer.split(/\r?\n\r?\n/);
  const rest = parts.pop() ?? "";
  const data: string[] = [];
  for (const part of parts) {
    const value = part.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n").trim();
    if (value === "[DONE]") return { data, rest: "", done: true };
    if (value) data.push(value);
  }
  return { data, rest, done: false };
}

export class StreamHttpError extends Error {
  constructor(readonly status: number) {
    super(httpReason(status));
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

function httpReason(status: number) {
  if (status === 401) return "API Key 无效或未授权（HTTP 401），请核对模型设置中的密钥。";
  if (status === 402) return "DeepSeek 账户余额不足（HTTP 402），请检查额度后重试。";
  if (status === 404) return "服务地址或模型名不存在（HTTP 404），请核对地址或升级云代理至最新版。";
  if (status === 400) return "上游模型拒绝了当前请求（HTTP 400），请核对模型名（如 deepseek-chat）。";
  if (status === 429) return "触发上游限频或今日额度已用尽（HTTP 429），请稍后重试。";
  return `上游模型服务暂不可用（HTTP ${status}）。`;
}

export async function* readEvents(url: string, body: string, signal: AbortSignal, key?: string, connectMs?: number) {
  const connect = new AbortController();
  const timer = connectMs && setTimeout(() => connect.abort(), connectMs);
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST", signal: AbortSignal.any([signal, connect.signal]), body, cache: "no-store", redirect: "error", credentials: "omit",
      headers: { Accept: "text/event-stream", "Content-Type": "application/json", ...(key && { Authorization: "Bearer " + key }) },
    });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") throw err;
    throw new Error("无法连接到模型服务（请检查网络、HTTPS 地址或服务是否已启动）。");
  } finally { if (timer) clearTimeout(timer); }
  if (!response.ok || !response.body) {
    void response.body?.cancel().catch(() => undefined);
    throw new StreamHttpError(response.status);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      const parsed = parseSseLines(buffer + decoder.decode(value, { stream: !done }));
      buffer = parsed.rest;
      if (buffer.length > 1048576) throw new Error("事件过大");
      for (const entry of parsed.data) {
        if (entry.length > 1048576) throw new Error("事件过大");
        const value: unknown = JSON.parse(entry);
        if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("无效事件");
        yield value;
      }
      if (parsed.done) { yield null; return; }
      if (done) return;
    }
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
