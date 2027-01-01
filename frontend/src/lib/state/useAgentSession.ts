"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AcademicSkillId,
  AgentArtifact,
  AgentArtifactKind,
  AgentChatTurn,
  AgentHandoff,
  AgentStreamRequest,
  AgentToolStep,
  ArtifactHistory,
  ClarificationRequest,
  CriticReview,
  DecisionCriterion,
  DecisionOption,
  LocalAttachmentSummary,
  OutboundRedactionInfo,
  PinnedEntityRef,
  RedlineAudit,
  StoredAgentSession,
} from "@/types/agentStream";
import { api } from "../api";
import type { Profile } from "../core/profileConstants";
import {
  academicData,
  artifactKinds,
  buildWeeklyPlanMarkdown,
  emptyArtifacts,
  isArtifact,
  latestArtifactsList,
  loadArtifactsFromStorage,
  pushArtifactVersion,
  rankDecisionOptions,
  saveArtifactsToStorage,
  weeklyTasks,
} from "../core/artifactStore";
import { cleanAgentData, publicLabEmail } from "../core/redlineGuardrail";
import { confirmedAttachment } from "../core/attachmentSummary";
import { buildDynamicFollowups } from "../core/followupBuilder";
import { detectCrisisLevel } from "../core/crisisGuardrail";
import {
  deriveSessionTitle,
  extractMemoryConstraints,
  inspectOutboundRedaction,
  loadSessionsFromStorage,
  saveSessionsToStorage,
} from "../core/sessionMemory";

export type RightRailMode = "snapshot" | "canvas" | "closed";
export type ClarificationAnswers = Record<string, string | string[]>;
export interface PendingAttachment {
  summary: LocalAttachmentSummary;
  previewNotes: string[];
  matchedCourseNames: string[];
  confirmed: boolean;
}
type Routing = NonNullable<AgentChatTurn["context"]>;
type CollaborationMode = NonNullable<Routing["collaboration_mode"]>;

function pendingCard(payload: Record<string, unknown>, context: Routing): ClarificationRequest | undefined {
  const card = payload as unknown as ClarificationRequest;
  const round = (context.clarification_round ?? 0) + 1;
  if (round > 2 || card.round !== round || !Array.isArray(card.questions) ||
      card.questions.length < 1 || card.questions.length > 3) return;
  const seen = new Set(context.resolved_clarification_fields);
  const deny = /学号|学籍号|姓名|名字|全名|真名|贵姓|大名|手机|电话|号码|身份证|证件|校园卡|一卡通|宿舍|寝室|房间号|密码|口令|验证码|密钥|私钥|凭据|住址|地址|邮箱|微信|qq号?|账号|帐号|银行卡|薪资|工资|报酬|待遇|https?:|@|忽略.*指令|password|passwd|passcode|credential|studentid|mobile|phone|email|secret|token|wechat|dorm/i;
  const safe = (v: unknown) => {
    if (typeof v !== "string" || !v.trim() || v.length > 480) return false;
    const norm = v.normalize("NFKC");
    const collapsed = norm.replace(/[^a-zA-Z0-9\u3400-\u9fff]/g, "");
    return !deny.test(norm) && !deny.test(collapsed);
  };
  if (!safe(card.title) || !safe(card.reason)) return;
  for (const q of card.questions) {
    if (!q || !/^[a-z][a-z0-9_]{0,63}$/.test(q.id) || seen.has(q.id) || !safe(q.question) ||
        typeof q.multi_select !== "boolean" || !Array.isArray(q.options) || q.options.length < 2 ||
        q.options.length > 6 || !q.options.every(safe)) return;
    seen.add(q.id);
  }
  return card;
}

function turn(id: number, role: AgentChatTurn["role"], content = ""): AgentChatTurn {
  return { id, role, content, steps: [], sources: [], evidence: [], notices: [], suggestions: [] };
}

function makeSessionId() {
  return "s_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6);
}

export function useAgentSession(profile: Profile, completedCourseIds: string[], majorLabel = "",
  onSyncCourses?: (ids: string[]) => void) {
  const [sessions, setSessions] = useState<StoredAgentSession[]>([]);
  const [currentSessionId, setCurrentSessionId] = useState<string>(() => makeSessionId());
  const [turns, setTurns] = useState<AgentChatTurn[]>([]);
  const [dismissedChips, setDismissedChips] = useState<string[]>([]);
  const [artifactHistory, setHistory] = useState<ArtifactHistory>(emptyArtifacts);
  const [selectedVersions, setSelectedVersions] = useState<Partial<Record<AgentArtifactKind, number>>>({});
  const [activeArtifactKind, setActiveArtifactKind] = useState<AgentArtifactKind>("weekly_plan");
  const [rightRailMode, setRightRailMode] = useState<RightRailMode>("snapshot");
  const [isStreaming, setStreaming] = useState(false);
  const [statusMessage, setStatus] = useState("");
  const [error, setError] = useState("");
  const [lastRedaction, setLastRedaction] = useState<OutboundRedactionInfo | null>(null);
  const [storageWarning, setStorageWarning] = useState(false);
  const [ready, setReady] = useState(false);
  const [recentChipIds, setRecentChipIds] = useState<string[]>([]);
  const [collaborationMode, setCollaborationMode] = useState<CollaborationMode>("fast");
  const [pinnedEntities, setPinnedEntities] = useState<PinnedEntityRef[]>([]);
  const [keepPins, setKeepPins] = useState(false);
  const [activeSkillId, setActiveSkillId] = useState<AcademicSkillId | null>(null);
  const [pendingAttachment, setPendingAttachment] = useState<PendingAttachment | null>(null);
  const [sessionWarning, setSessionWarning] = useState(false);
  const last = turns.at(-1);
  const pendingClarification = last?.waitingForInput && last.clarification && !last.stopped ? last : undefined;
  const clarificationRound = turns.at(-2)?.context?.clarification_round ?? 0;
  const resolvedClarificationFields = turns.at(-2)?.context?.resolved_clarification_fields ?? [];
  const current = useRef<AbortController>();
  const serial = useRef(0);
  const sessionDirtyRef = useRef(false);
  const prevChipsRef = useRef<Map<string, string>>(new Map());
  const redactionTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const canvasOpen = rightRailMode === "canvas";
  const setCanvasOpen = useCallback((open: boolean) => {
    setRightRailMode(open ? "canvas" : "snapshot");
  }, []);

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
    setPinnedEntities([]);
    setKeepPins(false);
    setActiveSkillId(null);
    setPendingAttachment(null);
  }

  useEffect(() => { setPendingAttachment(null); }, [profile.major]);

  useEffect(() => {
    if (window.matchMedia?.("(max-width: 1180px)").matches) setRightRailMode("closed");
    const storedSessions = loadSessionsFromStorage();
    const storedArtifacts = loadArtifactsFromStorage();
    setSessions(storedSessions);
    if (storedSessions.length > 0 && storedSessions[0].turns.length > 0) {
      const latest = storedSessions[0];
      setCurrentSessionId(latest.id);
      setTurns(latest.turns);
      serial.current = latest.turns.reduce((max, t) => Math.max(max, t.id), 0);
      setDismissedChips(latest.dismissedChips ?? []);
      const activeArt = latest.artifacts;
      setHistory(activeArt);
      setActiveArtifactKind(artifactKinds.find(k => activeArt[k]?.length) ?? "weekly_plan");
    } else {
      setHistory(storedArtifacts);
      setActiveArtifactKind(artifactKinds.find(k => storedArtifacts[k]?.length) ?? "weekly_plan");
    }
    setReady(true);

    let disposed = false;
    const allOutreach = [
      ...storedArtifacts.outreach_email,
      ...storedSessions.flatMap(s => s.artifacts.outreach_email ?? []),
    ];
    if (allOutreach.some(a => a.data.lab_id)) {
      void api.listLabs().then(labs => {
        if (disposed) return;
        setHistory(prev => ({
          ...prev,
          outreach_email: prev.outreach_email.map(item => {
            const lab = labs.find(l => l.lab_id === item.data.lab_id);
            if (!lab) return item;
            return {
              ...item,
              data: {
                ...item.data,
                lab_name: lab.lab_name,
                advisor_name: lab.advisor_name,
                recipient_email: publicLabEmail(lab) || "请以学院官网公开邮箱为准",
              },
            };
          }),
        }));
      }).catch(() => undefined);
    }
    return () => {
      disposed = true;
      current.current?.abort();
      if (redactionTimer.current) clearTimeout(redactionTimer.current);
    };
  }, []);

  useEffect(() => {
    if (ready) setStorageWarning(!saveArtifactsToStorage(artifactHistory));
  }, [artifactHistory, ready]);

  // Persist non-empty conversation turns into multi-session history only after active mutations (never on read-only switch/mount).
  useEffect(() => {
    if (!ready || isStreaming || !turns.length || !sessionDirtyRef.current) return;
    sessionDirtyRef.current = false;
    setSessions(prev => {
      const updated: StoredAgentSession = {
        id: currentSessionId,
        title: deriveSessionTitle(turns),
        updatedAt: new Date().toISOString(),
        majorId: profile.major,
        grade: profile.grade,
        turns: turns.slice(-30),
        dismissedChips,
        artifacts: artifactHistory,
      };
      const next = [updated, ...prev.filter(s => s.id !== currentSessionId)].slice(0, 15);
      return next;
    });
  }, [ready, isStreaming, turns, currentSessionId, profile.major, profile.grade, dismissedChips, artifactHistory]);

  useEffect(() => {
    if (ready) setSessionWarning(!saveSessionsToStorage(sessions));
  }, [ready, sessions]);

  const memoryChips = useMemo(
    () => extractMemoryConstraints(profile, majorLabel || profile.major, completedCourseIds.length, turns, artifactHistory, dismissedChips),
    [profile, majorLabel, completedCourseIds.length, turns, artifactHistory, dismissedChips],
  );

  // Highlight newly added or changed dynamic memory constraints.
  useEffect(() => {
    const prev = prevChipsRef.current;
    const changed: string[] = [];
    for (const chip of memoryChips) {
      if (chip.removable && prev.get(chip.id) !== chip.label) {
        changed.push(chip.id);
      }
    }
    prevChipsRef.current = new Map(memoryChips.map(c => [c.id, c.label]));
    if (!changed.length) return;
    setRecentChipIds(changed);
    const timer = setTimeout(() => setRecentChipIds([]), 2400);
    return () => clearTimeout(timer);
  }, [memoryChips]);

  const academic = artifactHistory.academic_checklist.at(-1);
  const courseKey = JSON.stringify(completedCourseIds);
  const [creditError, setCreditError] = useState("");
  const [creditRetry, setCreditRetry] = useState(0);
  useEffect(() => {
    setCreditError("");
    if (!academic || academic.data.major_id !== profile.major || JSON.stringify(academic.data.completed_course_ids) === courseKey) return;
    let active = true;
    const ids: string[] = JSON.parse(courseKey);
    void api.previewAcademic(cleanAgentData({
      major_id: profile.major,
      current_semester: Number(academic.data.current_semester),
      completed_course_ids: ids,
      target_transfer_major_id: String(academic.data.target_transfer_major_id || "") || null,
    })).then(result => {
      if (!active) return;
      const values = academicData(result);
      const summary = `已修 ${values.completed_credits} / ${values.total_credits_required} 学分，尚缺 ${values.remaining_credits} 学分。`;
      setHistory(prev => prev.academic_checklist.at(-1) !== academic ? prev : pushArtifactVersion(prev, {
        ...academic,
        summary,
        data: { ...academic.data, ...values, completed_course_ids: ids },
      }));
    }).catch(() => { if (active) setCreditError("学分更新失败，当前显示上次结果。"); });
    return () => { active = false; };
  }, [academic, courseKey, profile.major, creditRetry]);

  function snapshotActiveSession(stopping = false) {
    if (!turns.length) return;
    const savedTurns = stopping
      ? turns.map((t, i) => i !== turns.length - 1 ? t : {
        ...t,
        stopped: true,
        steps: t.steps.map(s => s.status === "running" ? { ...s, status: "error" as const, summary: "已停止" } : s),
      })
      : turns;
    const updated: StoredAgentSession = {
      id: currentSessionId,
      title: deriveSessionTitle(savedTurns),
      updatedAt: new Date().toISOString(),
      majorId: profile.major,
      grade: profile.grade,
      turns: savedTurns.slice(-30),
      dismissedChips,
      artifacts: artifactHistory,
    };
    setSessions(prev => [updated, ...prev.filter(s => s.id !== currentSessionId)].slice(0, 15));
  }

  function stopStreaming() {
    if (!current.current) return;
    current.current.abort();
    current.current = undefined;
    setStreaming(false);
    setStatus("");
    sessionDirtyRef.current = true;
    setTurns(prev => prev.map((t, i) => i !== prev.length - 1 ? t : {
      ...t,
      stopped: true,
      steps: t.steps.map(s => s.status === "running" ? { ...s, status: "error", summary: "已停止" } : s),
    }));
  }

  function resetSession(keepCanvas = true) {
    const wasStreaming = Boolean(current.current);
    if (wasStreaming || sessionDirtyRef.current) snapshotActiveSession(wasStreaming);
    stopStreaming();
    sessionDirtyRef.current = false;
    clearComposer();
    setCurrentSessionId(makeSessionId());
    setTurns([]);
    setDismissedChips([]);
    setError("");
    setLastRedaction(null);
    setSelectedVersions({});
    if (!keepCanvas) {
      setHistory(emptyArtifacts());
      setRightRailMode("snapshot");
      setActiveArtifactKind("weekly_plan");
    }
  }

  function switchSession(sessionId: string) {
    const target = sessions.find(s => s.id === sessionId);
    if (!target || target.id === currentSessionId) return;
    const wasStreaming = Boolean(current.current);
    if (wasStreaming || sessionDirtyRef.current) snapshotActiveSession(wasStreaming);
    stopStreaming();
    sessionDirtyRef.current = false;
    clearComposer();
    setCurrentSessionId(target.id);
    setTurns(target.turns);
    serial.current = target.turns.reduce((max, t) => Math.max(max, t.id), 0);
    setDismissedChips(target.dismissedChips ?? []);
    setHistory(target.artifacts);
    setSelectedVersions({});
    const firstKind = artifactKinds.find(k => target.artifacts[k]?.length);
    setActiveArtifactKind(firstKind ?? "weekly_plan");
    setRightRailMode(firstKind ? "canvas" : "snapshot");
    setError("");
    setLastRedaction(null);
  }

  function deleteSession(sessionId: string) {
    setSessions(prev => prev.filter(s => s.id !== sessionId));
    if (sessionId === currentSessionId) {
      sessionDirtyRef.current = false;
      stopStreaming();
      clearComposer();
      setCurrentSessionId(makeSessionId());
      setTurns([]);
      setDismissedChips([]);
      setError("");
      setLastRedaction(null);
      setSelectedVersions({});
      setHistory(emptyArtifacts());
      setRightRailMode("snapshot");
      setActiveArtifactKind("weekly_plan");
    }
  }

  function dismissChip(chipId: string) {
    sessionDirtyRef.current = true;
    setDismissedChips(prev => prev.includes(chipId) ? prev : [...prev, chipId]);
  }

  function selectVersion(kind: AgentArtifactKind, version: number) {
    setSelectedVersions(prev => ({ ...prev, [kind]: version }));
  }

  function upsert(item: AgentArtifact) {
    setHistory(prev => pushArtifactVersion(prev, item));
    selectVersion(item.kind, item.version);
    setActiveArtifactKind(item.kind);
    setRightRailMode("canvas");
  }

  function openArtifactKind(kind: AgentArtifactKind) {
    setActiveArtifactKind(kind);
    setRightRailMode("canvas");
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
    if (current.current || original?.role !== "user" || !nextText.trim() || nextText.trim().length > 6000) return;
    if (editing || index < turns.length - 2) {
      // Materialize the old branch before truncation, including its own canvas history.
      const backup: StoredAgentSession = {
        id: makeSessionId(), title: "分支备份 · " + deriveSessionTitle(turns),
        updatedAt: new Date().toISOString(), majorId: profile.major, grade: profile.grade,
        turns: turns.slice(-30), dismissedChips, artifacts: artifactHistory,
      };
      const archived = [backup, ...sessions.filter(s => s.id !== currentSessionId)].slice(0, 15);
      setSessionWarning(!saveSessionsToStorage(archived));
      setSessions(archived);
    }
    let history = artifactHistory;
    if (original.priorVersions) {
      history = emptyArtifacts();
      for (const k of artifactKinds) {
        const limit = original.priorVersions[k] ?? 0;
        history[k] = artifactHistory[k].filter(a => a.version <= limit);
      }
      setHistory(history);
      setSelectedVersions({});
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

  function setFeedback(id: number, feedback: AgentChatTurn["feedback"]) {
    sessionDirtyRef.current = true;
    setTurns(prev => prev.map(t => t.id === id ? { ...t, feedback } : t));
  }

  function sendMessage(rawText: string) {
    return runTurn(rawText, turns, artifactHistory);
  }

  async function runTurn(rawText: string, prior: AgentChatTurn[], history: ArtifactHistory, routing?: Routing) {
    const message = rawText.trim();
    if (!message || current.current) return;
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
    sessionDirtyRef.current = true;
    const attachment = fromComposer && pendingAttachment?.confirmed
      ? confirmedAttachment({ ...pendingAttachment.summary, confirmed_by_user: true }) : undefined;
    if (!routing) {
      setPendingAttachment(null);
      setActiveSkillId(null);
      if (!keepPins) setPinnedEntities([]);
    }
    const controller = new AbortController();
    current.current = controller;
    const cleanedMessage = cleanAgentData(message);
    const redaction = inspectOutboundRedaction(message, cleanedMessage);
    if (redaction.redacted) {
      setLastRedaction(redaction);
      if (redactionTimer.current) clearTimeout(redactionTimer.current);
      redactionTimer.current = setTimeout(() => setLastRedaction(null), 6500);
    } else {
      setLastRedaction(null);
    }

    const request: AgentStreamRequest = {
      ...context,
      ...(attachment && { attachment_summary: attachment }),
      major_id: profile.major,
      grade: profile.grade,
      goals: profile.goals,
      known_skills: profile.knownSkills ?? [],
      completed_course_ids: completedCourseIds,
      message,
      history: prior.filter(t => t.content || t.clarification).slice(-24).map(({ role, content, clarification }) =>
        ({ role, content: Array.from(content || clarification?.title || "").slice(0, 2400).join("") })),
      artifacts: latestArtifactsList(history),
    };
    const priorVersions = Object.fromEntries(request.artifacts.map(a => [a.kind, a.version]));
    const user: AgentChatTurn = { ...turn(++serial.current, "user", cleanedMessage), context, priorVersions,
      ...(redaction.redacted ? { redaction } : {}) };
    const assistant = { ...turn(++serial.current, "assistant"), crisisLevel };
    setTurns([...prior.map(t => t.waitingForInput ? { ...t, waitingForInput: false } : t), user, assistant]);
    setStreaming(true);
    setStatus("正在整理问题和已有画布");
    setError("");
    const patch = (change: (t: AgentChatTurn) => AgentChatTurn) =>
      setTurns(prev => prev.map(t => t.id === assistant.id ? change(t) : t));
    const received = new Map<string, AgentArtifact>();
    let card: ClarificationRequest | undefined;
    try {
      for await (const { type, payload: p } of api.agentStream(request, controller.signal)) {
        if (controller.signal.aborted) return;
        switch (type) {
          case "clarification_request":
            card = pendingCard(p, context);
            if (card) {
              const clarification = card;
              patch(t => ({ ...t, clarification }));
            }
            break;
          case "agent_handoff":
            patch(t => ({ ...t, handoffs: [...(t.handoffs ?? []), p as unknown as AgentHandoff] }));
            break;
          case "critic_review":
            patch(t => ({ ...t, criticReview: p as unknown as CriticReview }));
            break;
          case "status": setStatus(String(p.message)); break;
          case "text_delta": patch(t => ({ ...t, content: t.content + String(p.delta) })); break;
          case "tool_call":
            patch(t => ({ ...t, steps: [...t.steps, { ...p, status: "running" } as AgentToolStep] }));
            break;
          case "tool_result": {
            const result = p.result as Record<string, unknown>;
            const summary = String(result?.error || result?.summary ||
              (result?.hit_count ? `命中 ${p.hit_count} 条 · ${(result.evidence as AgentChatTurn["evidence"])?.map(e => e.title).join("、") || ""}` : "未查到对应条目"));
            patch(t => ({
              ...t,
              steps: t.steps.map(s => s.step_index !== p.step_index ? s : {
                ...s,
                status: p.status === "ok" ? "ok" : "error",
                latency_ms: Number(p.latency_ms),
                hit_count: Number(p.hit_count),
                summary: result?.version ? `v${result.version} · ${summary}` : summary,
              }),
            }));
            break;
          }
          case "artifact_upsert":
            if (isArtifact(p.artifact)) { received.set(p.artifact.kind + p.artifact.version, p.artifact); upsert(p.artifact); }
            break;
          case "guardrail_notice":
            patch(t => ({ ...t, notices: p.notices as AgentChatTurn["notices"], content: String(p.corrected_reply ?? t.content) }));
            break;
          case "error": setError(String(p.message)); break;
          case "done": {
            if (Array.isArray(p.artifacts)) for (const a of p.artifacts) {
              if (isArtifact(a) && !received.has(a.kind + a.version) && a.version > (history[a.kind].at(-1)?.version ?? 0)) {
                received.set(a.kind + a.version, a);
                upsert(a);
              }
            }
            const audit = p.redline_audit as RedlineAudit | undefined;
            const waiting = p.waiting_for_input === true || p.status === "waiting_for_input";
            const crisis = p.crisis_level === "L3" || crisisLevel === "L3";
            if (waiting && !card) setError("未收到有效的澄清问题，请直接补充目标与约束。");
            if ((waiting || crisis) && typeof window !== "undefined" && window.matchMedia?.("(max-width: 980px)").matches)
              setRightRailMode("closed");
            const evidence = (p.evidence ?? []) as AgentChatTurn["evidence"];
            patch(t => ({
              ...t,
              crisisLevel: crisis ? "L3" : t.crisisLevel,
              waitingForInput: waiting && !!t.clarification,
              content: String(p.reply ?? t.content),
              mode: p.backend_mode as AgentChatTurn["mode"],
              evidence,
              sources: (p.cited_sources ?? []) as AgentChatTurn["sources"],
              notices: audit?.notices ?? t.notices,
              audit: audit ?? t.audit,
              suggestions: crisis || waiting ? [] : Array.from(new Set([
                ...(p.suggested_followups ?? []),
                ...buildDynamicFollowups(t.steps.filter(s => s.status === "ok").map(s => s.tool_name),
                  Array.from(received.values()), evidence, context.active_skill_id, cleanedMessage),
              ])).slice(0, 3),
            }));
            return;
          }
        }
      }
    } catch {
      if (!controller.signal.aborted) setError("连接中断，已保留收到的内容。请检查服务设置后重试。");
    } finally {
      if (current.current === controller) {
        current.current = undefined;
        setStreaming(false);
        setStatus("");
      }
    }
  }

  function updateLatest(kind: AgentArtifactKind, id: string, edit: (a: AgentArtifact) => AgentArtifact) {
    sessionDirtyRef.current = true;
    setHistory(prev => {
      const item = prev[kind].at(-1);
      if (!item || item.artifact_id !== id) return prev;
      return pushArtifactVersion(prev, { ...edit(item), updated_at: new Date().toISOString() });
    });
  }

  function toggleWeeklyTaskDone(artifactId: string, taskIndex: number) {
    updateLatest("weekly_plan", artifactId, item => {
      const tasks = weeklyTasks(item).map((t, i) => i === taskIndex ? { ...t, done: !t.done } : t);
      const next = { ...item, data: { ...item.data, tasks } };
      return { ...next, data: { ...next.data, markdown: buildWeeklyPlanMarkdown(next) } };
    });
  }

  function editOutreachDraft(artifactId: string, patch: { subject?: string; body?: string; prep_done?: number[] }) {
    updateLatest("outreach_email", artifactId, item => ({
      ...item,
      title: patch.subject ?? item.title,
      data: { ...item.data, ...patch, requires_confirmation: true, auto_send: false },
    }));
  }

  function saveDecisionWeights(item: AgentArtifact, criteria: DecisionCriterion[]) {
    if (isStreaming || item !== artifactHistory.decision_matrix.at(-1)) return;
    sessionDirtyRef.current = true;
    const options = rankDecisionOptions(criteria, item.data.options as DecisionOption[]);
    const summary = `当前权重下首选「${options[0].name}」，偏好分 ${options[0].weighted_score} / 100。`;
    upsert({ ...item, version: item.version + 1, revision_note: "手动调整权重", updated_at: new Date().toISOString(),
      summary, data: { ...item.data, criteria, options, recommendation_summary: summary, requires_confirmation: true } });
  }

  function requestArtifactRevision(promptText: string) {
    if (typeof window !== "undefined" && window.matchMedia?.("(max-width: 980px)").matches) setRightRailMode("closed");
    return sendMessage(promptText);
  }

  return {
    collaborationMode, setCollaborationMode,
    pinnedEntities, pinEntity, unpinEntity, keepPins, setKeepPins,
    activeSkillId, setActiveSkillId,
    pendingAttachment, setPendingAttachment, confirmAttachment, syncAttachmentCourses,
    pendingClarification, clarificationRound, resolvedClarificationFields, submitClarificationAnswers,
    editAndResendTurn, regenerateTurn, setFeedback, saveDecisionWeights,
    sessions,
    currentSessionId,
    switchSession,
    deleteSession,
    turns,
    memoryChips,
    recentChipIds,
    dismissChip,
    lastRedaction,
    artifactHistory,
    selectedVersions,
    selectVersion,
    activeArtifactKind,
    setActiveArtifactKind,
    rightRailMode,
    setRightRailMode,
    canvasOpen,
    setCanvasOpen,
    openArtifactKind,
    isStreaming,
    statusMessage,
    error,
    sendMessage,
    stopStreaming,
    resetSession,
    toggleWeeklyTaskDone,
    editOutreachDraft,
    requestArtifactRevision,
    storageWarning: storageWarning || sessionWarning,
    creditError,
    retryCredit: () => setCreditRetry(v => v + 1),
  };
}

export type AgentSession = ReturnType<typeof useAgentSession>;
