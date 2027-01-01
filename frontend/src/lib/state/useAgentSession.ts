"use client";

import { useEffect, useRef, useState } from "react";
import type {
  AcademicSkillId, AgentChatTurn, AgentTaskLaunch, ArtifactHistory, LocalAttachmentSummary,
  OutboundRedactionInfo, PinnedEntityRef, StreamIdentity,
} from "@/types/agentStream";
import { api } from "../api";
import type { Profile } from "../core/profileConstants";
import { artifactKinds, emptyArtifacts, latestArtifactsList } from "../core/artifactStore";
import { cleanAgentData } from "../core/redlineGuardrail";
import { detectCrisisLevel } from "../core/crisisGuardrail";
import { buildTurnRequest, inspectOutboundRedaction } from "../core/sessionMemory";
import { parseAgentStreamEvent, validateClarification } from "../core/agentEventValidation";
import { chatTurn, createStreamState, interruptStream, reduceAgentEvent, sameStream } from "../core/agentStreamReducer";
import { useAgentPersistence } from "./useAgentPersistence";
import { useAgentMemory } from "./useAgentMemory";
import { revealArtifact, useArtifactActions } from "./useArtifactActions";

export type { RightRailMode } from "./useAgentPersistence";
export type ClarificationAnswers = Record<string, string | string[]>;
export interface PendingAttachment {
  summary: LocalAttachmentSummary;
  previewNotes: string[];
  warnings?: string[];
  matchedCourseNames: string[];
  confirmed: boolean;
}
type Routing = NonNullable<AgentChatTurn["context"]>;
type CollaborationMode = NonNullable<Routing["collaboration_mode"]>;

export function useAgentSession(profile: Profile, completedCourseIds: string[], majorLabel = "",
  onSyncCourses?: (ids: string[]) => void) {
  const persistence = useAgentPersistence(profile);
  const { state, live, update, sessions, dismissChip, setFeedback, storageWarning } = persistence;
  const { select, candidates, ...memory } = useAgentMemory(persistence, profile, majorLabel, completedCourseIds.length);
  const actions = useArtifactActions(persistence, profile.major, completedCourseIds);
  const { id: currentSessionId, stream } = state;
  const { turns, history: artifactHistory, statusMessage, error } = stream;
  const [lastRedaction, setLastRedaction] = useState<OutboundRedactionInfo | null>(null);
  const current = useRef<{ identity: StreamIdentity; controller: AbortController }>();
  const epoch = useRef(0);
  const redactionTimer = useRef<ReturnType<typeof setTimeout>>();
  const [collaborationMode, setCollaborationMode] = useState<CollaborationMode>("fast");
  const [pinnedEntities, setPinnedEntities] = useState<PinnedEntityRef[]>([]);
  const [keepPins, setKeepPins] = useState(false);
  const [activeSkillId, setActiveSkillId] = useState<AcademicSkillId | null>(null);
  const [pendingAttachment, setPendingAttachment] = useState<PendingAttachment | null>(null);
  const last = turns.at(-1);
  const pendingClarification = last?.waitingForInput && last.clarification && !last.stopped ? last : undefined;
  const clarificationRound = turns.at(-2)?.context?.clarification_round ?? 0;
  const resolvedClarificationFields = turns.at(-2)?.context?.resolved_clarification_fields ?? [];

  function invalidate() {
    epoch.current++;
    current.current?.controller.abort();
    current.current = undefined;
  }

  useEffect(() => () => {
    invalidate();
    if (redactionTimer.current) clearTimeout(redactionTimer.current);
  }, []);

  useEffect(() => {
    setPendingAttachment(null);
  }, [profile.major]);

  function pinEntity({ entity_type, entity_id, title }: PinnedEntityRef) {
    if (!entity_id || entity_id.length > 128 || !title.trim()) return;
    setPinnedEntities(prev => prev.length >= 5 || prev.some(e => e.entity_type === entity_type && e.entity_id === entity_id)
      ? prev : [...prev, { entity_type, entity_id, title: title.slice(0, 200) }]);
  }

  function unpinEntity(entity: PinnedEntityRef) {
    setPinnedEntities(prev => prev.filter(e => e.entity_type !== entity.entity_type || e.entity_id !== entity.entity_id));
  }

  function confirmAttachment(confirmed: boolean) {
    setPendingAttachment(prev => prev && { ...prev, confirmed });
  }

  function syncAttachmentCourses() {
    if (pendingAttachment?.confirmed && pendingAttachment.summary.matched_course_ids.length)
      onSyncCourses?.(pendingAttachment.summary.matched_course_ids);
  }

  function clearComposer() {
    if (redactionTimer.current) clearTimeout(redactionTimer.current);
    setLastRedaction(null);
    setPinnedEntities([]);
    setKeepPins(false);
    setActiveSkillId(null);
    setPendingAttachment(null);
  }

  function stopStreaming() {
    const identity = current.current?.identity;
    invalidate();
    if (!identity) return;
    update(w => sameStream(w.stream.identity, identity) ? { ...w, stream: interruptStream(w.stream) } : w, true);
  }
  function resetSession(keepCanvas = true) {
    stopStreaming();
    clearComposer();
    persistence.resetSession(keepCanvas);
  }
  function switchSession(id: string) {
    if (id === live.current.id || !sessions.some(s => s.id === id)) return;
    stopStreaming();
    clearComposer();
    persistence.switchSession(id);
  }
  function deleteSession(id: string) {
    if (id === live.current.id) {
      stopStreaming();
      clearComposer();
    }
    persistence.deleteSession(id);
  }

  function submitClarificationAnswers(turnId: number, answers: ClarificationAnswers, skippedIds: string[]) {
    const card = pendingClarification?.clarification;
    if (!card || turnId !== pendingClarification.id || current.current || clarificationRound >= 2) return;
    const lines: string[] = [];
    const values: string[] = [];
    for (const q of card.questions) {
      const answer = answers[q.id];
      const parts = (Array.isArray(answer) ? answer : [answer]).filter(Boolean).map(s => s.trim()).filter(Boolean);
      const value = skippedIds.includes(q.id) ? "暂不提供，请按常规估算并标明假设" : parts.join("、");
      if (!value) return;
      lines.push(`- ${q.question}（${q.id}）：${value}`);
      values.push(skippedIds.includes(q.id) ? "按常规估算" : value);
    }
    const round = Math.min(2, clarificationRound + 1);
    const message = [`补充条件（第 ${round} 轮）：`, ...lines, "请沿用原任务继续分析，不再追问已回答或跳过的条件。"].join("\n");
    const context: Routing = {
      ...turns.at(-2)?.context,
      clarification_round: round,
      resolved_clarification_fields: Array.from(new Set([...resolvedClarificationFields, ...card.questions.map(q => q.id)])),
    };
    const prior = turns.map(t => t.id === turnId
      ? { ...t, waitingForInput: false, clarificationSummary: cleanAgentData(values.join(" · ")) } : t);
    return runTurn(message, prior, artifactHistory, context);
  }

  function replay(index: number, nextText: string, editing: boolean) {
    const original = turns[index];
    if (live.current.id !== currentSessionId || current.current || original?.role !== "user" || !nextText.trim() || nextText.trim().length > 6000) return;
    if ((editing || index < turns.length - 2) && !persistence.backupBranch()) return;
    let history = artifactHistory;
    if (original.priorVersions) {
      history = emptyArtifacts();
      for (const k of artifactKinds) {
        const limit = original.priorVersions[k] ?? 0;
        history[k] = artifactHistory[k].filter(a => a.version <= limit);
      }
    }
    const prior = turns.slice(0, index);
    if (editing && prior.at(-1)?.clarificationSummary) {
      prior[prior.length - 1] = { ...prior[prior.length - 1], clarificationSummary: "已编辑补充条件" };
    }
    return runTurn(nextText, prior, history, original.context ?? {});
  }

  function editAndResendTurn(turnId: number, nextText: string) {
    return replay(turns.findIndex(t => t.id === turnId), nextText, true);
  }

  function regenerateTurn(assistantTurnId: number) {
    const index = turns.findIndex(t => t.id === assistantTurnId && t.role === "assistant");
    if (index > 0) return replay(index - 1, turns[index - 1].content, false);
  }

  function sendMessage(rawText: string) {
    return runTurn(rawText, live.current.stream.turns, live.current.stream.history);
  }

  async function launchTask(task: AgentTaskLaunch) {
    const { message, active_skill_id, pinned_entities, collaboration_mode } = task;
    if (current.current || live.current.stream.turns.at(-1)?.waitingForInput) return;
    await runTurn(message, live.current.stream.turns, live.current.stream.history, {
      active_skill_id, collaboration_mode, pinned_entities: pinned_entities.slice(0, 5),
      clarification_round: 0, resolved_clarification_fields: [],
    });
  }

  function setError(message: string) {
    update(w => ({ ...w, stream: { ...w.stream, error: message } }));
  }

  async function runTurn(rawText: string, prior: AgentChatTurn[], history: ArtifactHistory, routing?: Routing) {
    const message = rawText.trim();
    if (!message || current.current || currentSessionId !== live.current.id) return;
    if (message.length > 6000) { setError("问题请控制在 6000 字以内。"); return; }
    const crisisLevel = detectCrisisLevel(message);
    const fromComposer = !routing && crisisLevel !== "L3";
    if (fromComposer && pendingAttachment && !pendingAttachment.confirmed) {
      setError("请先确认脱敏摘要，或移除附件后发送。");
      return;
    }
    const respondingToClarify = !routing && Boolean(pendingClarification?.clarification);
    const context: Routing = routing ?? {
      collaboration_mode: collaborationMode, pinned_entities: pinnedEntities, active_skill_id: activeSkillId,
      clarification_round: respondingToClarify ? Math.min(2, clarificationRound + 1) : 0,
      resolved_clarification_fields: respondingToClarify
        ? Array.from(new Set([...resolvedClarificationFields, ...(pendingClarification?.clarification?.questions.map(q => q.id) ?? [])]))
        : [],
    };
    const attachment = fromComposer && pendingAttachment?.confirmed ? pendingAttachment.summary : undefined;
    if (!routing) {
      setPendingAttachment(null);
      setActiveSkillId(null);
      if (!keepPins) setPinnedEntities([]);
    }
    const cleanedMessage = cleanAgentData(message);
    const redaction = inspectOutboundRedaction(message, cleanedMessage);
    if (redaction.redacted) {
      setLastRedaction(redaction);
      if (redactionTimer.current) clearTimeout(redactionTimer.current);
      redactionTimer.current = setTimeout(() => setLastRedaction(null), 6500);
    } else {
      setLastRedaction(null);
    }

    const facts = select({ userText: message, crisisLevel }, prior);
    const request = buildTurnRequest(profile, completedCourseIds, message, prior, context,
      latestArtifactsList(history), facts, attachment);
    const priorVersions = Object.fromEntries(request.artifacts.map(a => [a.kind, a.version]));
    const userId = prior.reduce((n, t) => Math.max(n, t.id), 0) + 1;
    const user: AgentChatTurn = { ...chatTurn(userId, "user", cleanedMessage), context, priorVersions,
      ...(redaction.redacted && { redaction }) };
    const assistant = { ...chatTurn(userId + 1, "assistant"), crisisLevel };
    const identity: StreamIdentity = { sessionId: currentSessionId, assistantTurnId: assistant.id, epoch: ++epoch.current };
    const controller = new AbortController();
    current.current = { controller, identity };
    const active = () => sameStream(current.current?.identity, identity) && live.current.id === identity.sessionId &&
      sameStream(live.current.stream.identity, identity) && !controller.signal.aborted;
    const initial = createStreamState([
      ...prior.map(t => t.waitingForInput ? { ...t, waitingForInput: false } : t), user, assistant,
    ], history, identity);
    update(w => ({ ...w, selectedVersions: history === w.stream.history ? w.selectedVersions : {},
      stream: { ...initial, statusMessage: "正在整理问题和已有画布" } }), true);
    try {
      for await (const raw of api.agentStream(request, controller.signal)) {
        if (!active()) return;
        const event = parseAgentStreamEvent(raw);
        if (!event) throw new Error("无效事件");
        if (event.type === "clarification_request" && !validateClarification(event.payload, context)) continue;
        const mobile = event.type === "done" && window.matchMedia?.("(max-width: 980px)").matches;
        const proposals = event.type === "done" && crisisLevel === "L1" && !respondingToClarify && !context.clarification_round
          ? candidates(message) : [];
        update(prev => {
          if (!sameStream(prev.stream.identity, identity)) return prev;
          const next = reduceAgentEvent(prev.stream, event);
          if (next === prev.stream) return prev;
          let workspace = { ...prev, stream: next };
          for (const a of next.received.slice(prev.stream.received.length)) workspace = revealArtifact(workspace, a);
          const last = next.turns.at(-1)!;
          if (next.done && mobile && (last.waitingForInput || last.crisisLevel === "L3"))
            workspace = { ...workspace, rightRailMode: "closed" };
          if (next.done && proposals.length && !last.failed && !last.partial && !last.waitingForInput && !next.error &&
              last.crisisLevel === "L1" && last.content.trim() && !/我不能|拒绝提供|无法提供|不能提供|请略去个人联系方式/.test(last.content)) {
            const turns = [...next.turns.slice(0, -1), { ...last, memoryCandidates: proposals }];
            workspace = { ...workspace, stream: { ...next, turns } };
          }
          return workspace;
        }, true);
        if (live.current.stream.done) return;
      }
    } catch {
      // Untrusted upstream errors must never be echoed. The same interruption path handles premature EOF.
    } finally {
      if (active()) {
        current.current = undefined;
        update(w => w.stream.done || !sameStream(w.stream.identity, identity) ? w :
          { ...w, stream: interruptStream(w.stream, controller.signal.aborted) }, true);
      }
    }
  }

  function requestArtifactRevision(promptText: string) {
    if (current.current || live.current.stream.turns.at(-1)?.waitingForInput) return;
    if (window.matchMedia?.("(max-width: 980px)").matches) actions.setRightRailMode("closed");
    return runTurn(promptText, live.current.stream.turns, live.current.stream.history, {
      collaboration_mode: collaborationMode,
      active_skill_id: null,
      pinned_entities: [],
      clarification_round: 0,
      resolved_clarification_fields: [],
    });
  }

  return {
    ...memory, ...actions, sessions, currentSessionId, turns, dismissChip, lastRedaction, storageWarning,
    collaborationMode, setCollaborationMode, pinnedEntities, pinEntity, unpinEntity, keepPins, setKeepPins,
    activeSkillId, setActiveSkillId, pendingAttachment, setPendingAttachment, confirmAttachment, syncAttachmentCourses,
    pendingClarification, clarificationRound, resolvedClarificationFields, submitClarificationAnswers,
    editAndResendTurn, regenerateTurn, setFeedback, switchSession, deleteSession, resetSession,
    isStreaming: !stream.done, statusMessage, error, sendMessage, stopStreaming, launchTask, requestArtifactRevision,
  };
}

export type AgentSession = ReturnType<typeof useAgentSession>;
