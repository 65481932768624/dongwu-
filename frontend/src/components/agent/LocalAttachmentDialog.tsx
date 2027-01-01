"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import { AlertTriangle, FileText, ShieldCheck, Upload, X } from "lucide-react";
import type { CourseItem } from "@/types/api";
import type { LocalAttachmentSummary } from "@/types/agentStream";
import { parseLocalAttachment, parseLocalAttachmentFile } from "@/lib/core/localAttachmentParser";
import type { AgentSession, PendingAttachment } from "@/lib/state/useAgentSession";
import { Modal } from "../WorkspaceUI";

const ALLOWED_EXT = /\.(csv|tsv|txt|md)$/i;

function preview(summary: LocalAttachmentSummary, courses: CourseItem[], warnings: string[] = []): PendingAttachment {
  const matchedCourseNames = courses.filter(c => summary.matched_course_ids.includes(c.course_id)).map(c => c.name);
  const previewNotes = summary.doc_type === "transcript" ? [
    `识别 ${summary.course_count} 门课 · 约 ${summary.estimated_credits ?? "—"} 学分 · 估算 GPA ${summary.estimated_gpa?.toFixed(2) ?? "—"}`,
    `匹配本专业已修课 ${matchedCourseNames.length} 门（仅发送 ${summary.matched_course_ids.length} 个核对后的课程编号）`,
    ...warnings,
  ] : [
    "技能 · " + (summary.skills.join("、") || "未识别"),
    "项目方向 · " + (summary.project_domains.join("、") || "未识别"),
    ...warnings,
  ];
  return { summary, previewNotes, warnings: [...warnings], matchedCourseNames, confirmed: false };
}

function Preview({ item, warnings }: { item: PendingAttachment; warnings: string[] }) {
  const { summary, previewNotes, matchedCourseNames } = item;
  const baseNotes = previewNotes.filter(note => !warnings.includes(note));
  return (
    <div className="aw-preview">
      <b>{summary.doc_type === "transcript" ? "成绩单" : "简历"}摘要 · 已擦除 {summary.redacted_count} 项隐私信息</b>
      {baseNotes.map(note => <p key={note}>{note}</p>)}
      {!!warnings.length && (
        <ul className="aw-preview-warnings" role="status" aria-label="解析核对提示">
          {warnings.map(w => (
            <li key={w}><AlertTriangle size={13} />{w}</li>
          ))}
        </ul>
      )}
      {!!matchedCourseNames.length && (
        <details>
          <summary>查看匹配课程及发送的课程编号（{matchedCourseNames.length} 门）</summary>
          <p>{matchedCourseNames.join("、")}</p>
          <small>{summary.matched_course_ids.join("、")}</small>
        </details>
      )}
    </div>
  );
}

export function LocalAttachmentDialog({ session, courses, close }: {
  session: AgentSession; courses: CourseItem[]; close: () => void;
}) {
  const [draft, setDraft] = useState<PendingAttachment | null>(session.pendingAttachment);
  const [warnings, setWarnings] = useState<string[]>(() => session.pendingAttachment?.warnings ?? []);
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const ticket = useRef(0);
  const paste = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => () => { ticket.current++; }, []);

  async function parse(source: string | File) {
    const id = ++ticket.current;
    setDraft(null);
    setWarnings([]);
    setError("");
    setReading(true);
    try {
      if (typeof source === "string" && !source.trim()) return;
      const localWarnings: string[] = [];
      const summary = typeof source === "string"
        ? parseLocalAttachment(source, courses, localWarnings)
        : await parseLocalAttachmentFile(source, courses, localWarnings);
      if (ticket.current !== id) return;
      setWarnings(localWarnings);
      setDraft(preview(summary, courses, localWarnings));
      if (!summary.course_count && !summary.skills.length && !summary.project_domains.length) {
        setError("未识别到课程成绩或技能标签，请核对表头、分隔符和文件编码。");
      }
    } catch {
      if (ticket.current === id) {
        setError("无法解析，请检查列格式，并使用不超过 200 KB 的 CSV、TSV、TXT 或 MD 纯文本。");
      }
    } finally {
      if (ticket.current === id) setReading(false);
    }
  }

  function handleFileSelection(files: FileList | null) {
    if (!files || !files.length) return;
    if (files.length > 1) {
      setDraft(null);
      setWarnings([]);
      setError("一次仅支持选择或拖入单个 CSV、TSV、TXT 或 MD 文件。");
      return;
    }
    const selected = files[0];
    if (!ALLOWED_EXT.test(selected.name)) {
      setDraft(null);
      setWarnings([]);
      setError("仅支持 CSV、TSV、TXT 或 MD 纯文本文件（不超过 200 KB）。");
      return;
    }
    if (paste.current) paste.current.value = "";
    void parse(selected);
  }

  function onDragOver(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(true);
  }

  function onDragLeave(e: DragEvent<HTMLDivElement>) {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    handleFileSelection(e.dataTransfer?.files ?? null);
  }

  return (
    <Modal label="浏览器端零外泄解析" open onClose={close}>
      <div className="aw-config aw-attachment-dialog">
        <div className="aw-meter">
          <h2>浏览器端零外泄解析</h2>
          <button type="button" aria-label="关闭附件预览" onClick={close}><X size={17} /></button>
        </div>
        <strong><ShieldCheck size={16} />原件不出浏览器 · 仅确认后的脱敏摘要入模</strong>
        <input
          hidden
          type="file"
          ref={file}
          accept=".csv,.tsv,.txt,.md"
          aria-label="选择成绩单或简历文件"
          onChange={e => {
            const selected = e.target.files;
            handleFileSelection(selected);
            e.target.value = "";
          }}
        />
        <div
          className="aw-dropzone"
          data-dragging={dragging}
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
        >
          <Upload size={18} />
          <p>将成绩单或简历拖入此处（单个文件 · CSV / TSV / TXT / MD，≤ 200 KB）</p>
          <button type="button" className="aw-tint" onClick={() => file.current?.click()}>
            选择本地文件
          </button>
        </div>
        <label className="aw-field">
          或直接粘贴苏大教务系统成绩表（支持制表符 / 逗号 / 竖线与课程代码列）或简历文本
          <textarea
            ref={paste}
            rows={5}
            autoComplete="off"
            spellCheck={false}
            placeholder={"课程代码\t课程名称\t学分\t百分制成绩\nA101\t高等数学\t4\t88"}
            onChange={e => void parse(e.target.value)}
          />
        </label>
        {reading && <p role="status">正在本地解析…</p>}
        {draft && <Preview item={draft} warnings={warnings} />}
        {error && <p role="alert">{error}</p>}
        <small>仅提取课程统计、核对后的课程编号或标准技能与方向标签。重修/补考及重复课程将提示人工核对，绩点为估算值，发送后自动清除。</small>
        <label className="aw-check">
          <input
            type="checkbox"
            disabled={!draft || !!error || reading}
            checked={!!draft?.confirmed}
            onChange={e => draft && setDraft({ ...draft, confirmed: e.target.checked })}
          />
          确认仅发送上述脱敏摘要
        </label>
        <button
          type="button"
          className="aw-primary"
          disabled={!draft?.confirmed || !!error || reading || session.isStreaming}
          onClick={() => { if (draft?.confirmed && !error) { session.setPendingAttachment(draft); close(); } }}
        >
          挂载脱敏摘要
        </button>
      </div>
    </Modal>
  );
}

export function AttachedSummary({ session, completed, open }: {
  session: AgentSession; completed: string[]; open: () => void;
}) {
  const item = session.pendingAttachment;
  if (!item) return null;
  const ids = item.summary.matched_course_ids;
  const synced = ids.every(id => completed.includes(id));
  return (
    <div className="aw-attached">
      <button type="button" onClick={open} title="查看完整脱敏预览">
        <FileText size={14} />{item.confirmed ? "已确认" : "待确认"} · {item.previewNotes[0]} · 已擦除 {item.summary.redacted_count} 项
      </button>
      {!!ids.length && (
        <button type="button" disabled={synced || !item.confirmed} onClick={session.syncAttachmentCourses}>
          {synced ? "已同步" : "同步已修课"}（{ids.length}）
        </button>
      )}
      <button type="button" onClick={() => session.confirmAttachment(!item.confirmed)}>
        {item.confirmed ? "撤销确认" : "重新确认"}
      </button>
      <button type="button" aria-label="移除附件" onClick={() => session.setPendingAttachment(null)}><X size={14} /></button>
    </div>
  );
}
