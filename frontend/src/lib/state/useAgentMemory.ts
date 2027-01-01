"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type {
  AgentChatTurn, LongTermMemoryStore, MemoryCandidate, MemoryFactInput, MemorySelectionContext, StoredMemoryFact,
} from "@/types/agentStream";
import {
  emptyMemoryStore, extractMemoryCandidates, LONG_TERM_MEMORY_KEY, mergeMemoryFact,
  parseMemoryStore, selectMemoryForRequest, serializeMemoryStore, validateMemoryFact,
} from "../core/longTermMemory";
import { safeRandomUuid } from "../core/browserSafety";
import type { Profile } from "../core/profileConstants";
import { extractMemoryConstraints } from "../core/sessionMemory";
import type { AgentPersistence } from "./useAgentPersistence";

type Draft = Pick<MemoryFactInput, "category" | "text">;
const conflict = "其他标签页已更改记忆，已刷新，请重新确认。";
const temporary = "本机存储不可用，记忆仅在当前页面有效。";
const isolated = "当前账号未启用独立存储，记忆仅在当前页面有效。";

function read() {
  return parseMemoryStore(window.localStorage.getItem(LONG_TERM_MEMORY_KEY));
}
const SAFE_ID_ALPHABET = "bcdfghjklmnpqrst";
function newId() {
  // Bijective hex-to-consonant encoding preserves full UUIDv4 entropy while guaranteeing
  // zero digit runs or sensitive keywords ever collide with cross-stack fact.id guardrails.
  return "m_" + safeRandomUuid().replace(/-/g, "").replace(/[0-9a-f]/g, ch => SAFE_ID_ALPHABET[parseInt(ch, 16)]);
}

export function useAgentMemory(persistence: AgentPersistence, profile: Profile, majorLabel: string, completed: number) {
  const { update, state, live } = persistence;
  const { turns, history } = state.stream;
  const [store, setStore] = useState(emptyMemoryStore);
  const current = useRef(store);
  const memoryOnly = useRef(false);
  const [storageNotice, setStorageNotice] = useState("");
  const [validationNotice, setValidationNotice] = useState("");
  const [recentChipIds, setRecentChipIds] = useState<string[]>([]);
  const previous = useRef(new Map<string, string>());
  const memoryChips = useMemo(() => extractMemoryConstraints(profile, majorLabel || profile.major,
    completed, turns, history, state.dismissedChips), [profile, majorLabel, completed, turns, history, state.dismissedChips]);

  useEffect(() => {
    const changed = memoryChips.filter(c => c.removable && previous.current.get(c.id) !== c.label);
    previous.current = new Map(memoryChips.map(c => [c.id, c.label]));
    if (changed.length) setRecentChipIds(changed.map(c => c.id));
  }, [memoryChips]);
  useEffect(() => {
    if (!recentChipIds.length) return;
    const timer = setTimeout(() => setRecentChipIds([]), 2400);
    return () => clearTimeout(timer);
  }, [recentChipIds]);

  function publish(next: LongTermMemoryStore) {
    current.current = next;
    setStore(next);
  }
  function clearCandidates(confirmed?: MemoryCandidate) {
    update(w => ({ ...w, stream: { ...w.stream, turns: w.stream.turns.map(t => {
      if (!t.memoryCandidates) return t;
      const remaining = confirmed && t.memoryCandidates.filter(c => c.canonical.key !== confirmed.canonical.key ||
        (["skill", "experience"].includes(c.canonical.key) && c.canonical.value !== confirmed.canonical.value));
      return { ...t, memoryCandidates: remaining };
    }) } }));
  }
  function sync() {
    if (memoryOnly.current) return true;
    try {
      const latest = read();
      if (latest.revision === current.current.revision && serializeMemoryStore(latest) === serializeMemoryStore(current.current))
        return true;
      publish(latest);
      clearCandidates();
      setStorageNotice(conflict);
      setValidationNotice("");
      return false;
    } catch {
      memoryOnly.current = true;
      setStorageNotice(temporary);
      return true;
    }
  }

  useEffect(() => {
    const accountChanged = () => {
      memoryOnly.current = true;
      publish(emptyMemoryStore());
      clearCandidates();
      setStorageNotice(isolated);
      setValidationNotice("");
    };
    try {
      if (window.sessionStorage?.getItem("soopath-student-session") ||
          window.sessionStorage?.getItem("soopath-demo-student-session-v9")) accountChanged();
      else publish(read());
    } catch { memoryOnly.current = true; setStorageNotice(temporary); }
    const refresh = (event: StorageEvent) => {
      if (event.key === LONG_TERM_MEMORY_KEY || event.key === null) sync();
    };
    window.addEventListener("storage", refresh);
    window.addEventListener("soopath-account-change", accountChanged);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener("soopath-account-change", accountChanged);
    };
  }, []);

  function commit(change: (base: LongTermMemoryStore) => LongTermMemoryStore, confirmed?: MemoryCandidate, isEdit = false) {
    if (!sync()) return false;
    const base = current.current;
    const next = change(base);
    if (next === base) {
      setValidationNotice(!isEdit && base.facts.length >= 20 ? "最多保存 20 条记忆，请先管理已有记录。" : "请核对事实格式或编辑已有记录。");
      return false;
    }
    setValidationNotice("");
    if (!memoryOnly.current) {
      try {
        window.localStorage.setItem(LONG_TERM_MEMORY_KEY, serializeMemoryStore(next));
        setStorageNotice("");
      } catch { memoryOnly.current = true; setStorageNotice(temporary); }
    }
    publish(next);
    clearCandidates(confirmed);
    return true;
  }
  function save(draft: Draft, source: StoredMemoryFact["source"], id?: string, enabled?: boolean, confirmed?: MemoryCandidate, preserveUpdatedAt = false) {
    return commit(base => {
      const old = base.facts.find(f => f.id === id);
      if ((!base.enabled && (!id || confirmed)) || (id && !old)) return base;
      const result = validateMemoryFact({ id: id ?? newId(), category: draft.category, text: draft.text });
      if (!result.ok) return base;
      const now = new Date().toISOString();
      return mergeMemoryFact(base, { ...result.fact, source, enabled: enabled ?? old?.enabled ?? true,
        created_at: old?.created_at ?? now, updated_at: preserveUpdatedAt && old ? old.updated_at : now });
    }, confirmed, Boolean(id));
  }
  function updateMemoryFact(id: string, patch: Partial<Draft & { enabled: boolean }>) {
    const old = current.current.facts.find(f => f.id === id);
    if (!old) return false;
    const toggleOnly = (patch.category === undefined || patch.category === old.category) &&
      (patch.text === undefined || patch.text === old.text) && patch.enabled !== undefined;
    return save({ category: patch.category ?? old.category, text: patch.text ?? old.text },
      toggleOnly ? old.source : "manual", id, patch.enabled, undefined, toggleOnly);
  }
  function dismissMemoryCandidate(turnId: number, candidate: MemoryCandidate) {
    update(w => ({ ...w, stream: { ...w.stream, turns: w.stream.turns.map(t => t.id === turnId ?
      { ...t, memoryCandidates: t.memoryCandidates?.filter(c => c !== candidate) } : t) } }));
  }
  function confirmMemoryCandidate(turnId: number, candidate: MemoryCandidate) {
    const turn = live.current.stream.turns.find(t => t.id === turnId);
    if (!turn?.memoryCandidates?.includes(candidate)) return false;
    return save(candidate, "confirmed_candidate", candidate.replacesId, true, candidate);
  }
  function select(context: MemorySelectionContext, prior: AgentChatTurn[]) {
    if (context.crisisLevel === "L3") return [];
    sync();
    return selectMemoryForRequest(current.current, {
      ...context, goals: profile.goals, knownSkills: profile.knownSkills,
      sessionConstraints: prior.filter(t => t.role === "user").map(t => t.content),
    });
  }
  function candidates(message: string) {
    return current.current.enabled ? extractMemoryCandidates(message, [], current.current.facts) : [];
  }
  const memoryWarning = storageNotice || validationNotice;
  return { select, candidates, memoryChips, recentChipIds, memoryWarning, memoryValidationWarning: validationNotice, longTermMemory: store,
    rememberFact: (draft: Draft) => save(draft, "manual"), updateMemoryFact, confirmMemoryCandidate, dismissMemoryCandidate,
    removeMemoryFact: (id: string) => commit(base => base.facts.some(f => f.id === id)
      ? { ...base, revision: base.revision + 1, facts: base.facts.filter(f => f.id !== id) } : base, undefined, true),
    clearLongTermMemory: () => commit(base => ({ ...base, revision: base.revision + 1, facts: [] }), undefined, true),
    setLongTermMemoryEnabled: (enabled: boolean) => commit(base => ({ ...base, revision: base.revision + 1, enabled }), undefined, true),
  };
}
