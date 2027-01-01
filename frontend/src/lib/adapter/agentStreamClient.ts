import type { AgentBackendMode, AgentStreamEvent, AgentStreamRequest } from "@/types/agentStream";
import { crisisEvents, detectCrisisLevel } from "../core/crisisGuardrail";
import { cleanStreamRequest } from "../core/redlineGuardrail";
import { activeAgentMode, agentProxyUrl, configSignal, loadSessionLlmConfig, validEndpoint, type SessionLlmConfig } from "../llmClient";
import { usesServerAgent } from "./agentClient";
import { getApiBase } from "./apiBase";
import { getBackendFallbackState } from "./backendFallback";

import { parseAgentStreamEvent } from "../core/agentEventValidation";
import { commitsOutput } from "../core/agentStreamReducer";
import { completion } from "./nativeCompletionClient";
import { readEvents, StreamHttpError } from "./agentSseTransport";
export { parseSseLines } from "./agentSseTransport";

export function browserAgentMode(config: SessionLlmConfig) {
  if (config.enabled && config.agentMode === "cloud_proxy" && validEndpoint(config.baseUrl || agentProxyUrl)) return "cloud_proxy";
  return activeAgentMode(config);
}

export async function* streamAgentTurn(request: AgentStreamRequest, signal?: AbortSignal): AsyncGenerator<AgentStreamEvent> {
  if (detectCrisisLevel(request.message) === "L3") {
    signal?.throwIfAborted();
    const v25 = request.stream_protocol === "v25";
    yield { type: "status", ...(v25 && { seq: 1 }), payload: { stage: "S0", message: "先照顾好你的安全" } };
    let seq = 1;
    for (const event of crisisEvents()) {
      signal?.throwIfAborted();
      yield v25 ? { ...event, seq: ++seq } : event;
    }
    return;
  }
  const config = loadSessionLlmConfig();
  const abort = signal ? AbortSignal.any([signal, configSignal()]) : configSignal();
  abort.throwIfAborted();
  const managed = process.env.NEXT_PUBLIC_STATIC_DEMO !== "1" && usesServerAgent(config);
  const circuitOpen = getBackendFallbackState().status === "fallback" && Date.now() < getBackendFallbackState().retryAt;
  const tryServer = managed && !circuitOpen;
  if (tryServer) {
    let hasCommittedOutput = false, hasReportedError = false, lastSeq = 0;
    try {
      const base = getApiBase().replace(/\/api\/v1$/, "");
      const timeout = AbortSignal.any([abort, AbortSignal.timeout(195000)]);
      const body = JSON.stringify(cleanStreamRequest({ ...request, stream_protocol: "v25" }));
      for await (const frame of readEvents(base + "/api/v1/advisor/agent-stream", body, timeout, undefined, 6000)) {
        abort.throwIfAborted();
        if (frame === null) break;
        const event = parseAgentStreamEvent(frame);
        if (!event || (event.seq !== undefined && event.seq <= lastSeq)) throw new Error("无效事件");
        lastSeq = event.seq ?? lastSeq;
        if (commitsOutput(event)) hasCommittedOutput = true;
        if (event.type === "error") hasReportedError = true;
        yield event;
        if (event.type === "done") return;
      }
    } catch (err) {
      abort.throwIfAborted();
      if (!hasCommittedOutput && err instanceof StreamHttpError && ![502, 503, 504].includes(err.status)) {
        yield { type: "error", payload: { message: err.message, partial: false } };
        return;
      }
    }
    abort.throwIfAborted();
    if (hasCommittedOutput || hasReportedError) {
      if (hasCommittedOutput && !hasReportedError) yield { type: "error", ...(lastSeq && { seq: lastSeq + 1 }),
        payload: { message: "回答中途连接中断，已保留收到的内容。", partial: true } };
      return;
    }
  }
  const fallback = config.serverManaged ? { ...config, serverManaged: false, enabled: !!agentProxyUrl,
    agentMode: "cloud_proxy" as const, apiKey: "", baseUrl: "" } : config;
  const mode = browserAgentMode(fallback);
  const { runStaticReactLoop } = await import("../static/reactAgentLoop");
  const local = tryServer ? { ...request, stream_protocol: "v25" as const } : request;
  for await (const event of runStaticReactLoop(local, { mode, model: fallback.model, signal: abort,
    streamCompletion: mode === "offline_hybrid" ? undefined : completion(fallback, mode) })) {
    abort.throwIfAborted();
    const parsed = parseAgentStreamEvent(event);
    if (!parsed) throw new Error("无效的本地事件");
    if (tryServer && parsed.type === "status" && parsed.payload.stage === "S0") parsed.payload.stage = "fallback";
    yield parsed;
  }
}
