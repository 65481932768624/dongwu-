"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, Paperclip, ShieldCheck, Square, X } from "lucide-react";
import type { CourseItem } from "@/types/api";
import { academicSkill } from "@/lib/core/academicSkills";
import { detectCrisisLevel } from "@/lib/core/crisisGuardrail";
import type { AgentSession } from "@/lib/state/useAgentSession";
import { ComposerMentionsPopover, useComposerMentions } from "./ComposerMentionsPopover";
import { AttachedSummary, LocalAttachmentDialog } from "./LocalAttachmentDialog";

export interface AgentComposerBarProps {
  session: AgentSession;
  courses: CourseItem[];
  completed: string[];
  profileMajor: string;
  resetCounter: number;
  onBeforeSend: () => void;
}

export function AgentComposerBar({
  session,
  courses,
  completed,
  profileMajor,
  resetCounter,
  onBeforeSend,
}: AgentComposerBarProps) {
  const { isStreaming, stopStreaming, sendMessage, lastRedaction, error, turns } = session;
  const [text, setText] = useState("");
  const [attachmentOpen, setAttachmentOpen] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const menu = useComposerMentions(session, input, text, setText);
  const skill = academicSkill(session.activeSkillId);
  const unconfirmed = !!session.pendingAttachment && !session.pendingAttachment.confirmed;
  const last = turns.at(-1);

  useEffect(() => {
    if (resetCounter === 0) return;
    setText("");
    menu.close();
    input.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetCounter]);

  useEffect(() => {
    const el = input.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = Math.min(156, el.scrollHeight) + "px";
    }
  }, [text]);

  function submit() {
    if (isStreaming || !text.trim()) return;
    if (unconfirmed && detectCrisisLevel(text) !== "L3") {
      setAttachmentOpen(true);
      return;
    }
    const payload = text;
    onBeforeSend();
    menu.close();
    setText("");
    void sendMessage(payload);
  }

  return (
    <>
      <div className="aw-bottom">
        {lastRedaction?.redacted && (
          <p className="aw-redact-toast" role="status">
            <ShieldCheck size={14} />{lastRedaction.summary}
          </p>
        )}
        {error && (
          <p className="aw-error" role="alert">
            {error}{" "}
            {!isStreaming && last && (
              <button type="button" onClick={() => void session.regenerateTurn(last.id)}>重试</button>
            )}
          </p>
        )}
        {session.storageWarning && <small role="alert">本机存储不可用，请及时复制或导出。</small>}
        <div
          className="aw-composer-frame"
          onBlur={e => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) menu.close();
          }}
        >
          <ComposerMentionsPopover menu={menu} />
          <div className="aw-mounts">
            {(!!session.pinnedEntities.length || skill) && (
              <div className="aw-pinned">
                {skill && (
                  <button type="button" onClick={() => session.setActiveSkillId(null)}>
                    {skill.command} <X size={12} />
                  </button>
                )}
                {session.pinnedEntities.map(p => (
                  <button
                    type="button"
                    key={p.entity_type + p.entity_id}
                    title={p.title}
                    aria-label={"移除引用 " + p.title}
                    onClick={() => session.unpinEntity(p)}
                  >
                    <span>@{p.title}</span><X size={12} />
                  </button>
                ))}
                {!!session.pinnedEntities.length && (
                  <label>
                    <input
                      type="checkbox"
                      checked={session.keepPins}
                      onChange={e => session.setKeepPins(e.target.checked)}
                    />
                    保留引用
                  </label>
                )}
              </div>
            )}
            <AttachedSummary session={session} completed={completed} open={() => setAttachmentOpen(true)} />
          </div>
          <div className="aw-compose">
            <textarea
              aria-label="给东吴学途参谋发消息"
              rows={1}
              ref={input}
              value={text}
              maxLength={6000}
              placeholder={skill ? skill.instruction.split(" 流程")[0] : "说说你的目标，输入 @ 引用校本资料，或用 / 选择技能…"}
              role="combobox"
              aria-expanded={Boolean(menu.symbol)}
              aria-autocomplete="list"
              aria-controls={menu.symbol ? "aw-choices" : undefined}
              aria-activedescendant={menu.options.length ? "aw-choice-" + menu.index : undefined}
              onChange={e => { setText(e.target.value); menu.detect(e.target.value, e.target.selectionStart); }}
              onClick={e => menu.detect(text, e.currentTarget.selectionStart)}
              onKeyUp={e => {
                if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Home" || e.key === "End") {
                  menu.detect(e.currentTarget.value, e.currentTarget.selectionStart);
                }
              }}
              onKeyDown={e => {
                if (menu.handleKey(e)) return;
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                  e.preventDefault();
                  submit();
                }
              }}
            />
            {isStreaming ? (
              <button type="button" className="aw-send" title="停止生成" aria-label="停止生成" onClick={stopStreaming}>
                <Square size={14} fill="currentColor" />
              </button>
            ) : (
              <button type="button" className="aw-send" aria-label="发送" disabled={!text.trim()} onClick={submit}>
                <ArrowUp size={19} />
              </button>
            )}
          </div>
          <div className="aw-composer-tools">
            <button type="button" onClick={() => menu.open("@")}>@ 引用</button>
            <button type="button" onClick={() => menu.open("/")}>/ 技能</button>
            <button type="button" disabled={isStreaming} onClick={() => setAttachmentOpen(true)}>
              <Paperclip size={14} />成绩单/简历<span>（本地脱敏）</span>
            </button>
            <div className="aw-collab" role="group" aria-label="协同模式">
              <button
                type="button"
                disabled={isStreaming}
                aria-pressed={session.collaborationMode === "fast"}
                onClick={() => session.setCollaborationMode("fast")}
              >
                极速参谋
              </button>
              <button
                type="button"
                disabled={isStreaming}
                aria-pressed={session.collaborationMode === "deep_multi_agent"}
                onClick={() => session.setCollaborationMode("deep_multi_agent")}
              >
                深度协同<span>（三角色）</span>
              </button>
            </div>
          </div>
        </div>
        <div className="aw-helper">
          <span><ShieldCheck size={13} />发送前本地自动脱敏学号/手机号与商业薪资</span>
          <span>Enter 发送 · Shift + Enter 换行</span>
        </div>
      </div>

      {attachmentOpen && (
        <LocalAttachmentDialog
          key={profileMajor}
          session={session}
          courses={courses}
          close={() => setAttachmentOpen(false)}
        />
      )}
    </>
  );
}
