"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AgentArtifactKind, AgentChatTurn, StoredAgentSession } from "@/types/agentStream";
import { createStreamState, interruptStream, type AgentStreamState } from "../core/agentStreamReducer";
import {
  artifactKey, artifactKinds, emptyArtifacts, loadArtifactsFromStorage, saveArtifactsToStorage,
} from "../core/artifactStore";
import { safeRandomUuid } from "../core/browserSafety";
import type { Profile } from "../core/profileConstants";
import { deriveSessionTitle, loadSessionsFromStorage, saveSessionsToStorage, SESSIONS_STORAGE_KEY } from "../core/sessionMemory";

export type RightRailMode = "snapshot" | "canvas" | "closed";
export interface AgentWorkspace {
  id: string;
  stream: AgentStreamState;
  dismissedChips: string[];
  selectedVersions: Partial<Record<AgentArtifactKind, number>>;
  activeArtifactKind: AgentArtifactKind;
  rightRailMode: RightRailMode;
}

function makeSessionId() {
  return "s_" + safeRandomUuid();
}

function workspace(session?: StoredAgentSession, history = session?.artifacts ?? emptyArtifacts()): AgentWorkspace {
  const first = artifactKinds.find(k => history[k].length);
  return {
    id: session?.id ?? makeSessionId(), stream: { ...createStreamState(session?.turns ?? [], history), done: true },
    dismissedChips: session?.dismissedChips ?? [], selectedVersions: {},
    activeArtifactKind: first ?? "weekly_plan", rightRailMode: first ? "canvas" : "snapshot",
  };
}

function snapshot(ws: AgentWorkspace, profile: Profile): StoredAgentSession {
  const { turns, history } = interruptStream(ws.stream);
  return {
    id: ws.id, title: deriveSessionTitle(turns), updatedAt: new Date().toISOString(),
    majorId: profile.major, grade: profile.grade, turns: turns.slice(-30).map(({ memoryCandidates, ...t }) => t),
    dismissedChips: ws.dismissedChips, artifacts: history,
  };
}

export function useAgentPersistence(profile: Profile) {
  const [sessions, setSessions] = useState<StoredAgentSession[]>([]);
  const [state, setState] = useState(() => workspace());
  const live = useRef(state);
  const dirty = useRef(false);
  const initialized = useRef(false);
  const [storageWarning, setWarning] = useState(false);
  const baseline = useRef<string>();
  const artifactBaseline = useRef<string | null>(null);
  const [conflict, setConflict] = useState(false);

  // Keep a synchronous snapshot for stop/switch/restore within the same React batch.
  const update = useCallback((change: (prev: AgentWorkspace) => AgentWorkspace, persist = false) => {
    const base = live.current;
    const next = change(base);
    if (next === base) return;
    live.current = next;
    if (persist) dirty.current = true;
    setState(prev => prev === base ? next : change(prev));
  }, []);

  function activate(next: AgentWorkspace, version?: string) {
    dirty.current = false;
    baseline.current = version;
    setConflict(false);
    update(() => next);
  }

  useEffect(() => {
    if (!initialized.current) {
      initialized.current = true;
      const saved = loadSessionsFromStorage();
      setSessions(saved);
      const latest = saved[0]?.turns.length ? saved[0] : undefined;
      const next = workspace(latest, latest?.artifacts ?? loadArtifactsFromStorage());
      next.rightRailMode = window.matchMedia?.("(max-width: 1180px)").matches ? "closed" : "snapshot";
      activate(next, latest?.updatedAt);
      try { artifactBaseline.current = localStorage.getItem(artifactKey); } catch { setWarning(true); }
    }
    const refresh = (event: StorageEvent) => {
      if (event.key !== null && event.key !== SESSIONS_STORAGE_KEY) return;
      const saved = loadSessionsFromStorage();
      setSessions(saved);
      const active = saved.find(s => s.id === live.current.id);
      if (active?.updatedAt === baseline.current) return;
      if (dirty.current || !live.current.stream.done) setConflict(true);
      else activate(workspace(active), active?.updatedAt);
    };
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, []);

  function write(rows: StoredAgentSession[]) {
    if (!saveSessionsToStorage(rows)) {
      setWarning(true);
      return false;
    }
    setSessions(rows);
    setWarning(false);
    return true;
  }

  function archive() {
    const current = live.current;
    if (!dirty.current) return;
    const saved = loadSessionsFromStorage();
    if (saved.find(s => s.id === current.id)?.updatedAt !== baseline.current) {
      setConflict(true);
      return;
    }
    const session = snapshot(current, profile);
    if (session.turns.length) {
      const rows = [session, ...saved.filter(s => s.id !== current.id)].slice(0, 15);
      if (!write(rows)) return;
      baseline.current = session.updatedAt;
    }
    dirty.current = false;
    saveCanvas(session.artifacts);
  }

  function saveCanvas(history: AgentStreamState["history"]) {
    try {
      if (localStorage.getItem(artifactKey) !== artifactBaseline.current) return;
      if (!saveArtifactsToStorage(history)) setWarning(true);
      else artifactBaseline.current = localStorage.getItem(artifactKey);
    } catch { setWarning(true); }
  }

  useEffect(() => {
    if (state.stream.done && state === live.current) archive();
  }, [state]);

  function backupBranch() {
    const current = live.current;
    const saved = loadSessionsFromStorage();
    if (saved.find(s => s.id === current.id)?.updatedAt !== baseline.current) {
      setConflict(true);
      return false;
    }
    const backup = snapshot(current, profile);
    backup.id = makeSessionId();
    backup.title = "分支备份 · " + backup.title;
    const existing = saved.find(s => s.id === current.id);
    const rest = saved.filter(s => s.id !== current.id);
    return write((existing ? [existing, backup, ...rest] : [backup, ...rest]).slice(0, 15));
  }

  function resetSession(keepCanvas = true) {
    archive();
    const current = live.current;
    const next = workspace(undefined, keepCanvas ? current.stream.history : emptyArtifacts());
    if (keepCanvas) {
      next.rightRailMode = current.rightRailMode;
      next.activeArtifactKind = current.activeArtifactKind;
    }
    activate(next);
    if (!keepCanvas) saveCanvas(next.stream.history);
  }

  function switchSession(id: string) {
    archive();
    const target = loadSessionsFromStorage().find(s => s.id === id);
    if (target) activate(workspace(target), target.updatedAt);
  }

  function deleteSession(id: string) {
    const saved = loadSessionsFromStorage();
    if (!write(saved.filter(s => s.id !== id))) return;
    if (live.current.id === id) {
      const next = workspace();
      activate(next);
      saveCanvas(next.stream.history);
    }
  }

  function dismissChip(id: string) {
    update(w => ({ ...w, dismissedChips: Array.from(new Set([...w.dismissedChips, id])) }), true);
  }

  function setFeedback(id: number, feedback: AgentChatTurn["feedback"]) {
    update(w => ({ ...w, stream: { ...w.stream, turns: w.stream.turns.map(t => t.id === id ? { ...t, feedback } : t) } }), true);
  }

  return { state, live, update, sessions, storageWarning: storageWarning || conflict,
    switchSession, resetSession, deleteSession, backupBranch, dismissChip, setFeedback };
}

export type AgentPersistence = ReturnType<typeof useAgentPersistence>;
