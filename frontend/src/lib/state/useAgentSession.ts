"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type {
  AgentArtifact,
  AgentArtifactKind,
  AgentChatTurn,
  AgentStreamRequest,
  AgentToolStep,
  ArtifactHistory,
  OutboundRedactionInfo,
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
  saveArtifactsToStorage,
  weeklyTasks,
} from "../core/artifactStore";
import { cleanAgentData, publicLabEmail } from "../core/redlineGuardrail";
import {
  deriveSessionTitle,
  extractMemoryConstraints,
  inspectOutboundRedaction,
  loadSessionsFromStorage,
  saveSessionsToStorage,
} from "../core/sessionMemory";

export type RightRailMode = "snapshot" | "canvas" | "closed";

function turn(id: number, role: AgentChatTurn["role"], content = ""): AgentChatTurn {
  return { id, role, content, steps: [], sources: [], evidence: [], notices: [], suggestions: [] };
}

function makeSessionId() {
  return "s_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6);
}

export function useAgentSession(profile: Profile, completedCourseIds: string[], majorLabel = "") {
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
  const current = useRef<AbortController>();
  const serial = useRef(0);
  const prevChipsRef = useRef<Map<string, string>>(new Map());
  const redactionTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const canvasOpen = rightRailMode === "canvas";
  function setCanvasOpen(open: boolean) {
    setRightRailMode(open ? "canvas" : "snapshot");
  }

  useEffect(() => {
    const storedSessions = loadSessionsFromStorage();
    const storedArtifacts = loadArtifactsFromStorage();
    setSessions(storedSessions);
    if (storedSessions.length > 0 && storedSessions[0].turns.length > 0) {
      const latest = storedSessions[0];
      setCurrentSessionId(latest.id);
      setTurns(latest.turns);
      serial.current = latest.turns.reduce((max, t) => Math.max(max, t.id), 0);
      setDismissedChips(latest.dismissedChips ?? []);
      const hasSessionArt = artifactKinds.some(k => latest.artifacts[k]?.length);
      const activeArt = hasSessionArt ? latest.artifacts : storedArtifacts;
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

  // Persist non-empty conversation turns into multi-session history.
  useEffect(() => {
    if (!ready || isStreaming || !turns.length) return;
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
      saveSessionsToStorage(next);
      return next;
    });
  }, [ready, isStreaming, turns, currentSessionId, profile.major, profile.grade, dismissedChips, artifactHistory]);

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
    void api.evaluateAcademic(cleanAgentData({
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

  function stopStreaming() {
    if (!current.current) return;
    current.current.abort();
    current.current = undefined;
    setStreaming(false);
    setStatus("");
    setTurns(prev => prev.map((t, i) => i !== prev.length - 1 ? t : {
      ...t,
      stopped: true,
      steps: t.steps.map(s => s.status === "running" ? { ...s, status: "error", summary: "已停止" } : s),
    }));
  }

  function resetSession(keepCanvas = true) {
    stopStreaming();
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
    stopStreaming();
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
    setSessions(prev => {
      const next = prev.filter(s => s.id !== sessionId);
      saveSessionsToStorage(next);
      return next;
    });
    if (sessionId === currentSessionId) {
      resetSession(true);
    }
  }

  function dismissChip(chipId: string) {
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

  async function sendMessage(rawText: string) {
    const message = rawText.trim();
    if (!message || current.current) return;
    if (message.length > 6000) { setError("问题请控制在 6000 字以内。"); return; }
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
      major_id: profile.major,
      grade: profile.grade,
      goals: profile.goals,
      known_skills: profile.knownSkills ?? [],
      completed_course_ids: completedCourseIds,
      message,
      history: turns.filter(t => t.content).slice(-24).map(({ role, content }) =>
        ({ role, content: Array.from(content).slice(0, 2400).join("") })),
      artifacts: latestArtifactsList(artifactHistory),
    };
    const user: AgentChatTurn = { ...turn(++serial.current, "user", cleanedMessage), ...(redaction.redacted ? { redaction } : {}) };
    const assistant = turn(++serial.current, "assistant");
    setTurns(prev => [...prev, user, assistant]);
    setStreaming(true);
    setStatus("正在整理问题和已有画布");
    setError("");
    const patch = (change: (t: AgentChatTurn) => AgentChatTurn) =>
      setTurns(prev => prev.map(t => t.id === assistant.id ? change(t) : t));
    const received = new Set<string>();
    try {
      for await (const { type, payload: p } of api.agentStream(request, controller.signal)) {
        if (controller.signal.aborted) return;
        switch (type) {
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
            if (isArtifact(p.artifact)) { received.add(p.artifact.kind + p.artifact.version); upsert(p.artifact); }
            break;
          case "guardrail_notice":
            patch(t => ({ ...t, notices: p.notices as AgentChatTurn["notices"], content: String(p.corrected_reply ?? t.content) }));
            break;
          case "error": setError(String(p.message)); break;
          case "done": {
            if (Array.isArray(p.artifacts)) for (const a of p.artifacts) {
              if (isArtifact(a) && !received.has(a.kind + a.version) && a.version > (artifactHistory[a.kind].at(-1)?.version ?? 0)) upsert(a);
            }
            const audit = p.redline_audit as RedlineAudit | undefined;
            patch(t => ({
              ...t,
              content: String(p.reply ?? t.content),
              mode: p.backend_mode as AgentChatTurn["mode"],
              evidence: (p.evidence ?? []) as AgentChatTurn["evidence"],
              sources: (p.cited_sources ?? []) as AgentChatTurn["sources"],
              notices: audit?.notices ?? t.notices,
              audit: audit ?? t.audit,
              suggestions: (p.suggested_followups ?? []) as string[],
            }));
            break;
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

  function requestArtifactRevision(promptText: string) {
    if (typeof window !== "undefined" && window.matchMedia?.("(max-width: 980px)").matches) setRightRailMode("closed");
    return sendMessage(promptText);
  }

  return {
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
    storageWarning,
    creditError,
    retryCredit: () => setCreditRetry(v => v + 1),
  };
}

export type AgentSession = ReturnType<typeof useAgentSession>;
