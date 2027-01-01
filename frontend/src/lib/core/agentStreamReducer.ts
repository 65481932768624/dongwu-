import type {
  AgentArtifact, AgentChatTurn, AgentHandoff, AgentPlanStepPayload, AgentStreamEvent, AgentToolStep,
  ArtifactHistory, ClarificationRequest, CriticReview, RedlineNotice, StreamIdentity,
} from "@/types/agentStream";
import { emptyArtifacts, isArtifact, pushArtifactVersion } from "./artifactStore";
import { resolveCitation, verifiedSourceUrl } from "./citationSafety";
import { buildDynamicFollowups } from "./followupBuilder";

export interface AgentStreamState {
  turns: AgentChatTurn[];
  history: ArtifactHistory;
  identity?: StreamIdentity;
  received: AgentArtifact[];
  lastSeq: number;
  statusMessage: string;
  error: string;
  done: boolean;
  committed: boolean;
}

export function chatTurn(id: number, role: AgentChatTurn["role"], content = ""): AgentChatTurn {
  return { id, role, content, steps: [], sources: [], evidence: [], notices: [], suggestions: [] };
}

export function createStreamState(turns = [chatTurn(1, "assistant")], history = emptyArtifacts(),
  identity?: StreamIdentity): AgentStreamState {
  return { turns, history, identity, received: [], lastSeq: 0, statusMessage: "", error: "", done: false, committed: false };
}

export function sameStream(a?: StreamIdentity, b?: StreamIdentity) {
  return !!a && !!b && a.sessionId === b.sessionId && a.assistantTurnId === b.assistantTurnId && a.epoch === b.epoch;
}

function transition(steps: AgentPlanStepPayload[] = [], next: AgentPlanStepPayload) {
  const prev = steps.find(s => s.step_id === next.step_id);
  if (!prev) return [...steps, next];
  if (prev.state === next.state || next.state === "pending" ||
      (prev.state !== "running" && prev.state !== "pending") ||
      (prev.state === "pending" && next.state !== "running" && next.state !== "skipped")) return steps;
  return steps.map(s => s === prev ? next : s);
}

function replaceLast(state: AgentStreamState, turn: AgentChatTurn) {
  return { ...state, turns: [...state.turns.slice(0, -1), turn] };
}

export function interruptStream(state: AgentStreamState, stopped = true): AgentStreamState {
  const last = state.turns.at(-1);
  if (state.done || last?.role !== "assistant") return state;
  return replaceLast({ ...state, done: true, statusMessage: "",
    error: stopped ? "" : state.error || "连接中断，已保留收到的内容。请检查服务设置后重试。" }, {
    ...last, stopped, failed: !stopped, partial: !stopped && state.committed, waitingForInput: false,
    steps: last.steps.map(s => s.status === "running" ? { ...s, status: "error", summary: stopped ? "已停止" : "连接中断" } : s),
    planSteps: last.planSteps?.map(s => s.state === "running" ? { ...s, state: "failed" }
      : s.state === "pending" ? { ...s, state: "skipped" } : s),
  });
}

const sameVersion = (a: AgentArtifact, b: AgentArtifact) =>
  a.kind === b.kind && a.artifact_id === b.artifact_id && a.version === b.version;

function receive(state: AgentStreamState, item: AgentArtifact) {
  if (state.received.some(a => sameVersion(a, item)) ||
      state.history[item.kind].some(a => a.artifact_id === item.artifact_id && a.version >= item.version)) return state;
  return { ...state, received: [...state.received, item], history: pushArtifactVersion(state.history, item) };
}

// The final payload may repeat all existing canvases. Bind evidence only to new versions from this turn.
export function finalizeStream(state: AgentStreamState, p: AgentStreamEvent["payload"]): AgentStreamState {
  if (state.done) return state;
  const last = state.turns.at(-1), user = state.turns.at(-2);
  if (last?.role !== "assistant") return state;
  const context = user?.context;
  const waiting = p.waiting_for_input || p.status === "waiting_for_input";
  const crisisLevel = p.crisis_level ?? last.crisisLevel;
  const evidence = p.evidence ?? [];
  const partial = p.partial || last.partial;
  let next = state;
  for (const a of p.artifacts ?? []) if (isArtifact(a)) next = receive(next, a);
  let history = next.history;
  const cited = new Set<string>();
  for (const a of next.received) {
    const citationSources = a.evidence_ids.flatMap(eid => {
      cited.add(eid);
      const e = resolveCitation(eid, evidence);
      return e ? [{ eid, title: e.title, status: e.confidence_status, collected_at: e.collected_at, url: verifiedSourceUrl(e) }] : [];
    });
    history = pushArtifactVersion(history, { ...a, citationSources });
  }
  const steps = p.tool_steps?.length ? p.tool_steps.map(s => {
    const row = last.steps.find(t => t.step_index === s.step_index && t.tool_call_id === s.tool_call_id);
    return { ...row, ...s, summary: row?.summary || s.summary };
  }) : last.steps;
  const turn: AgentChatTurn = {
    ...last, content: p.reply ?? last.content, mode: p.backend_mode, evidence, steps, crisisLevel, partial,
    sources: p.cited_sources ?? [], audit: p.redline_audit, notices: p.redline_audit?.notices ?? last.notices,
    artifactRefs: next.received.map(({ kind, artifact_id, version }) => ({ kind, artifact_id, version })),
    artifactEvidenceIds: Array.from(cited), waitingForInput: !!waiting && !!last.clarification,
    planSteps: last.planSteps?.map(s => s.state === "running" ? { ...s, state: "failed" }
      : s.state === "pending" ? { ...s, state: "skipped" } : s),
    suggestions: crisisLevel === "L3" || waiting || partial ? [] : Array.from(new Set([
      ...(p.suggested_followups ?? []), ...buildDynamicFollowups(steps.filter(s => s.status === "ok").map(s => s.tool_name),
        next.received, evidence, context?.active_skill_id, user?.content),
    ])).slice(0, 3),
  };
  return replaceLast({ ...next, history, done: true, statusMessage: "",
    error: waiting && !turn.clarification ? "未收到有效的澄清问题，请直接补充目标与约束。" : next.error }, turn);
}

export function commitsOutput(event: AgentStreamEvent) {
  return !["status", "plan_step", "agent_handoff", "error"].includes(event.type) &&
    (event.type !== "text_delta" || !!event.payload.delta);
}

// Accept projected events only. No scheduling, persistence or UI effects.
export function reduceAgentEvent(state: AgentStreamState, event: AgentStreamEvent): AgentStreamState {
  const { type, payload: p, seq } = event;
  const last = state.turns.at(-1);
  if (state.done || last?.role !== "assistant") return state;
  const fallback = type === "status" && p.stage === "fallback" && !state.committed;
  if (!fallback && seq !== undefined && seq <= state.lastSeq) return state;
  const next = { ...state, lastSeq: seq ?? state.lastSeq, committed: state.committed || commitsOutput(event) };
  const patch = (fields: Partial<AgentChatTurn>) => replaceLast(next, { ...last, ...fields });
  switch (type) {
    case "status":
      if (fallback) return replaceLast({ ...next, error: "", statusMessage: String(p.message), lastSeq: seq ?? 0 },
        { ...last, handoffs: [], planSteps: [], partial: false, failed: false });
      return { ...next, statusMessage: String(p.message) };
    case "plan_step": return patch({ planSteps: transition(last.planSteps, p as unknown as AgentPlanStepPayload) });
    case "agent_handoff": return patch({ handoffs: [...(last.handoffs ?? []), p as unknown as AgentHandoff] });
    case "critic_review": return patch({ criticReview: p as unknown as CriticReview });
    case "clarification_request": return patch({ clarification: p as unknown as ClarificationRequest });
    case "text_delta": return patch({ content: last.content + p.delta });
    case "tool_call": return patch({ steps: [...last.steps, { ...p, status: "running" } as AgentToolStep] });
    case "tool_result": {
      const result = p.result as Record<string, unknown>;
      const titles = Array.isArray(result?.evidence) ? result.evidence.map(e => e?.title).filter(Boolean).join("、") : "";
      const summary = String(result?.error || result?.summary || (p.hit_count ? "命中 " + p.hit_count + " 条 · " + titles : "未查到对应条目"));
      return patch({ steps: last.steps.map(s => s.step_index !== p.step_index || s.tool_call_id !== p.tool_call_id ? s :
        { ...s, status: p.status === "ok" ? "ok" : "error", latency_ms: Number(p.latency_ms), hit_count: Number(p.hit_count),
          summary: result?.version ? "v" + result.version + " · " + summary : summary }) });
    }
    case "artifact_upsert": return isArtifact(p.artifact) ? receive(next, p.artifact) : next;
    case "guardrail_notice": return patch({ notices: p.notices as RedlineNotice[], content: String(p.corrected_reply ?? last.content) });
    case "error": return { ...patch({ partial: last.partial || p.partial, failed: true }), error: String(p.message) };
    case "done": return finalizeStream(next, p);
  }
}
