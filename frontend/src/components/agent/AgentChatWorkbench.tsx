"use client";

import { useEffect, useRef, useState } from "react";
import {
  BookMarked,
  History,
  MessageSquarePlus,
  PanelRight,
  Sparkles,
  X,
} from "lucide-react";
import type { CourseItem } from "@/types/api";
import type { ResourceTarget } from "@/types/navigation";
import { grades, undergraduateYears, type Profile } from "@/lib/core/profileConstants";
import type { AgentSession } from "@/lib/state/useAgentSession";
import { MajorPicker, Modal } from "../WorkspaceUI";
import { AgentComposerBar } from "./AgentComposerBar";
import { AgentEngineModal } from "./AgentEngineModal";
import { AgentMemoryDrawer } from "./AgentMemoryDrawer";
import { Reply, UserTurn, WelcomeEmptyState } from "./AgentMessageTurns";
import { SessionHistoryPopover } from "./SessionHistoryPopover";

interface Props {
  profile: Profile;
  courses: CourseItem[];
  completed: string[];
  onProfile: (next: Profile) => void;
  duration?: number;
  session: AgentSession;
  onOpenResource?: (target: ResourceTarget) => void;
}

export function AgentChatWorkbench({
  profile,
  onProfile,
  duration,
  session,
  onOpenResource,
  courses,
  completed,
}: Props) {
  const {
    turns,
    rightRailMode,
    setRightRailMode,
    canvasOpen,
    isStreaming,
    statusMessage,
    resetSession,
    memoryChips,
    recentChipIds,
    dismissChip,
    sessions,
    currentSessionId,
    switchSession,
    deleteSession,
    longTermMemory,
  } = session;
  const [resetOpen, setResetOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [resetCounter, setResetCounter] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const pin = useRef(true);
  const last = turns.at(-1);

  useEffect(() => {
    const box = scroll.current;
    if (!box) return;
    if (isStreaming) pin.current = true;
    const follow = () => {
      if (!pin.current || !turns.length) return;
      const focus = box.querySelector<HTMLElement>(".aw-clarify, .aw-reply:last-child .aw-guard");
      if (focus) focus.scrollIntoView({ block: "nearest" });
      else box.scrollTop = box.scrollHeight;
    };
    follow();
    if (typeof ResizeObserver === "undefined" || !box.firstElementChild) return;
    const observer = new ResizeObserver(follow);
    observer.observe(box.firstElementChild);
    return () => observer.disconnect();
  }, [last?.id, isStreaming, turns.length]);

  function askDirect(message: string) {
    if (isStreaming || Boolean(session.pendingClarification) || !message.trim()) return;
    pin.current = true;
    void session.launchTask({
      message,
      active_skill_id: null,
      collaboration_mode: session.collaborationMode,
      pinned_entities: [],
    });
  }

  function start(keep: boolean) {
    resetSession(keep);
    setResetOpen(false);
    setResetCounter(c => c + 1);
  }

  const revisions = Object.values(session.artifactHistory).some(stack => stack.length);
  const railActive = rightRailMode !== "closed";
  const handleOpenResource = onOpenResource ?? (() => undefined);
  const enabledMemoryCount = longTermMemory.enabled
    ? longTermMemory.facts.filter(f => f.enabled).length
    : 0;

  return (
    <section className="aw-chat" aria-label="东吴学途 Agent">
      <div className="aw-toolbar">
        <div className="aw-grades">
          {grades.slice(0, undergraduateYears(duration)).map((g, i) => (
            <button
              type="button"
              key={g}
              disabled={isStreaming}
              aria-pressed={profile.grade === i + 1}
              onClick={() => onProfile({ ...profile, grade: i + 1 })}
            >
              {g}
            </button>
          ))}
        </div>
        <div className="aw-major">
          <MajorPicker
            compact
            disabled={isStreaming}
            value={profile.major}
            onChange={major => onProfile({ ...profile, major })}
          />
        </div>
        <div className="aw-controls">
          <AgentEngineModal busy={isStreaming} last={last} />
          <button
            type="button"
            aria-pressed={memoryOpen || longTermMemory.enabled}
            onClick={() => setMemoryOpen(true)}
            title="管理跨会话长期学业记忆（本地保存）"
            aria-label="学业记忆"
          >
            <BookMarked size={15} />
            <span>学业记忆</span>
            {enabledMemoryCount > 0 && <small className="aw-count-badge">{enabledMemoryCount}</small>}
          </button>
          <button type="button" onClick={() => setHistoryOpen(true)} title="查看本地历史对话" aria-label="历史对话">
            <History size={15} />
            <span>历史</span>
            {sessions.length > 0 && <small className="aw-count-badge">{sessions.length}</small>}
          </button>
          <button
            type="button"
            aria-pressed={canvasOpen || railActive}
            onClick={() => setRightRailMode(canvasOpen ? "snapshot" : revisions ? "canvas" : railActive ? "closed" : "snapshot")}
            aria-label={canvasOpen ? "切回学业快照" : revisions ? "打开任务画布" : "学业快照"}
            title={canvasOpen ? "切回学业快照" : revisions ? "打开任务画布" : "学业快照"}
          >
            <PanelRight size={15} />
            <span>{canvasOpen ? "任务画布" : revisions ? "任务画布" : "学业快照"}</span>
            {revisions && <i />}
          </button>
          <button type="button" aria-label="新对话" onClick={() => (revisions ? setResetOpen(true) : start(true))}>
            <MessageSquarePlus size={15} />
            <span>新对话</span>
          </button>
        </div>
      </div>

      {memoryChips.length > 0 && (turns.length > 0 || memoryChips.length > 1) && (
        <div className="aw-memory-bar" aria-label="当前生效对话记忆约束">
          <span className="aw-memory-title"><Sparkles size={12} />生效上下文</span>
          <div className="aw-memory-chips">
            {memoryChips.map(chip => (
              <span
                key={chip.id}
                className="aw-mem-chip"
                data-cat={chip.category}
                data-pulse={recentChipIds.includes(chip.id) || undefined}
              >
                {chip.label}
                {chip.removable && (
                  <button
                    type="button"
                    aria-label={`移除条件 ${chip.label}`}
                    onClick={() => dismissChip(chip.id)}
                  >
                    <X size={11} />
                  </button>
                )}
              </span>
            ))}
          </div>
        </div>
      )}

      <div
        className="aw-scroll"
        ref={scroll}
        onScroll={e => {
          const el = e.currentTarget;
          pin.current = el.scrollHeight - el.scrollTop - el.clientHeight < 76;
        }}
      >
        {!turns.length ? (
          <WelcomeEmptyState onPickStarter={askDirect} />
        ) : (
          <div className="aw-thread">
            {turns.map((t, i) =>
              t.role === "user" ? (
                <UserTurn key={t.id} turn={t} session={session} />
              ) : (
                <Reply
                  key={t.id}
                  context={turns[i - 1]?.context}
                  session={session}
                  turn={t}
                  live={isStreaming && last === t}
                  status={statusMessage}
                  busy={isStreaming}
                  onAsk={askDirect}
                  onOpenResource={handleOpenResource}
                />
              ),
            )}
          </div>
        )}
      </div>

      <AgentComposerBar
        session={session}
        courses={courses}
        completed={completed}
        profileMajor={profile.major}
        resetCounter={resetCounter}
        onBeforeSend={() => { pin.current = true; }}
      />

      <AgentMemoryDrawer open={memoryOpen} session={session} onClose={() => setMemoryOpen(false)} />

      <SessionHistoryPopover
        open={historyOpen}
        sessions={sessions}
        currentId={currentSessionId}
        onClose={() => setHistoryOpen(false)}
        onSelect={switchSession}
        onDelete={deleteSession}
        onNewChat={() => start(true)}
      />

      {resetOpen && (
        <Modal open label="新对话" onClose={() => setResetOpen(false)}>
          <div className="aw-config">
            <h2>开启新对话</h2>
            <p>当前对话已自动归档至「历史对话」，是否继续保留右侧任务画布与历史版本？</p>
            <button type="button" className="aw-primary" onClick={() => start(true)}>保留画布开启新对话</button>
            <button type="button" className="aw-tint" onClick={() => start(false)}>同时清空画布</button>
            <button type="button" onClick={() => setResetOpen(false)}>取消</button>
          </div>
        </Modal>
      )}
    </section>
  );
}
