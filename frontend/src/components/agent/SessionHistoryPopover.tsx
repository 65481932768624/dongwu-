"use client";

import { Clock, MessageSquarePlus, Trash2, X } from "lucide-react";
import type { StoredAgentSession } from "@/types/agentStream";
import { grades } from "@/lib/core/profileConstants";
import { Modal } from "../WorkspaceUI";

interface SessionHistoryPopoverProps {
  open: boolean;
  sessions: StoredAgentSession[];
  currentId: string;
  onClose: () => void;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  onNewChat: () => void;
}

function formatTime(iso: string) {
  try {
    const dt = new Date(iso);
    const diffMin = Math.max(0, Math.round((Date.now() - dt.getTime()) / 60000));
    if (diffMin < 1) return "刚刚";
    if (diffMin < 60) return `${diffMin} 分钟前`;
    const diffHr = Math.round(diffMin / 60);
    if (diffHr < 24) return `${diffHr} 小时前`;
    return `${dt.getMonth() + 1}/${dt.getDate()} ${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`;
  } catch {
    return "";
  }
}

export function SessionHistoryPopover({
  open,
  sessions,
  currentId,
  onClose,
  onSelect,
  onDelete,
  onNewChat,
}: SessionHistoryPopoverProps) {
  if (!open) return null;
  return (
    <Modal open label="历史学业对话" onClose={onClose}>
      <div className="aw-config aw-history-modal">
        <div className="aw-meter">
          <h2>历史学业对话（本地保存）</h2>
          <button type="button" aria-label="关闭历史对话" onClick={onClose}><X size={18} /></button>
        </div>
        <p>所有历史会话均已本地脱敏后存于本机浏览器，刷新页面不会丢失，随时可切换复盘。</p>
        <button
          type="button"
          className="aw-tint aw-history-new"
          onClick={() => { onNewChat(); onClose(); }}
        >
          <MessageSquarePlus size={15} />开启一段新对话
        </button>
        {!sessions.length ? (
          <p className="aw-snap-muted">暂无已保存的历史对话，发送第一条消息后将自动归档到这里。</p>
        ) : (
          <ul className="aw-history-list">
            {sessions.map(item => {
              const active = item.id === currentId;
              const userTurns = item.turns.filter(t => t.role === "user").length;
              return (
                <li key={item.id} className="aw-history-item" data-active={active}>
                  <button
                    type="button"
                    className="aw-history-select"
                    onClick={() => { onSelect(item.id); onClose(); }}
                  >
                    <b>{item.title}</b>
                    <span>
                      <span>{grades[item.grade - 1] ?? `大${item.grade}`}</span>
                      <span>· {userTurns} 轮追问</span>
                      <span className="aw-history-time"><Clock size={11} />{formatTime(item.updatedAt)}</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="aw-icon-btn aw-history-del"
                    aria-label={`删除对话 ${item.title}`}
                    title="删除该会话"
                    onClick={() => onDelete(item.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Modal>
  );
}
