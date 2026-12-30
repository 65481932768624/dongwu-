"use client";

import { useState } from "react";
import { Mail, RotateCw, ShieldCheck } from "lucide-react";
import { api } from "@/lib/api";
import { requestError, safeText, type Profile } from "@/lib/workspace";
import type { ActionProposal } from "@/types/api";
import { CopyInlineButton, asArray, asString } from "./shared";

export function extractPlaceholders(text: string): string[] {
  const matches = text.match(/\[[^\[\]\n]{1,24}\]/g) ?? [];
  return Array.from(new Set(matches));
}

export function OutreachEmailArtifactCard({
  proposal,
  profile,
  completedCourseNames,
}: {
  proposal: ActionProposal;
  profile: Profile;
  completedCourseNames: string[];
}) {
  const preview = proposal.preview ?? {};
  const labId = asString(preview.lab_id, asString(proposal.parameters?.lab_id));
  const labName = asString(preview.lab_name, proposal.title);
  const salutation = asString(preview.salutation, `${asString(preview.advisor_name, "课题组")}老师`);
  const publicEmail = asString(preview.public_email, "未检索到公开信息");
  const researchDirections = asArray<string>(preview.research_directions);
  const collectedAt = asString(preview.collected_at, "");
  const initialChecklist = asArray<string>(preview.checklist);

  const [expanded, setExpanded] = useState(false);
  const [subject, setSubject] = useState(asString(preview.subject));
  const [body, setBody] = useState(asString(preview.body));
  const [checklist, setChecklist] = useState<string[]>(initialChecklist);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<{ kind: "idle" | "ok" | "error"; message: string }>({
    kind: "idle",
    message: "",
  });

  const placeholders = extractPlaceholders(body);
  const hasRealEmail = /@/.test(publicEmail) && !publicEmail.includes("未检索");

  async function refreshFromCatalog() {
    if (!labId || loading) return;
    setLoading(true);
    setStatus({ kind: "idle", message: "" });
    try {
      const result = await api.draftLabEmail({
        lab_id: labId,
        student_major: asString(proposal.parameters?.student_major, profile.major || "本科"),
        student_grade: Number(proposal.parameters?.student_grade) || profile.grade || 1,
        student_skills: asArray<string>(proposal.parameters?.student_skills),
        completed_courses: completedCourseNames.length
          ? completedCourseNames
          : asArray<string>(proposal.parameters?.completed_courses),
      });
      setSubject(result.subject);
      setBody(result.body);
      setChecklist(result.checklist);
      setExpanded(true);
      setStatus({
        kind: "ok",
        message: "已按核验目录重新生成脱敏套磁信草稿。请核对高亮待填占位符后自行发送。",
      });
    } catch (error) {
      setStatus({
        kind: "error",
        message: `草稿刷新失败：${requestError(error)}`,
      });
    } finally {
      setLoading(false);
    }
  }

  return (
    <article className="artifact-card" data-kind="outreach_email">
      <header className="artifact-head">
        <div className="artifact-title-row">
          <Mail size={16} className="text-dongwu shrink-0" aria-hidden="true" />
          <h4>{safeText(proposal.title)}</h4>
        </div>
        <div className="artifact-badges">
          <span className="studio-tag studio-tag-lake">称谓：{safeText(salutation)}</span>
          <span className="studio-tag studio-tag-ginkgo">不自动外发</span>
        </div>
      </header>
      <p className="artifact-summary">{safeText(proposal.summary)}</p>

      <div className="artifact-meta-box">
        <p className="text-xs text-ink-secondary">
          绑定课题组：<strong>{safeText(labName)}</strong>（ID: <code className="font-mono">{labId}</code>
          {collectedAt ? ` · 采集日 ${collectedAt}` : ""}）
        </p>
        {researchDirections.length > 0 && (
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-ink-muted">目录原文研究方向：</span>
            {researchDirections.map((dir) => (
              <span key={dir} className="studio-tag studio-tag-neutral">
                {safeText(dir)}
              </span>
            ))}
          </div>
        )}
        <p className="mt-1 text-xs text-ink-secondary break-all">
          目录公开办公邮箱：<strong className="font-mono">{safeText(publicEmail)}</strong>
        </p>
      </div>

      <p className="artifact-safety-note">
        <ShieldCheck size={14} className="shrink-0 text-pine" aria-hidden="true" />
        草稿不会自动外发，请核对个人信息、待填占位符及目录邮箱后自行复制发送。
      </p>

      <div className="artifact-actions">
        <button
          type="button"
          className="studio-primary"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded ? "收起套磁信草稿" : "生成/预览套磁信草稿"}
        </button>
        <button type="button" className="studio-button" disabled={loading || !labId} onClick={() => void refreshFromCatalog()}>
          <RotateCw size={13} aria-hidden="true" /> {loading ? "生成中…" : "按当前目录重新生成"}
        </button>
        {hasRealEmail && <CopyInlineButton label="复制公开邮箱" getText={() => publicEmail} />}
      </div>

      {expanded && (
        <div className="artifact-email-editor">
          {placeholders.length > 0 && (
            <div className="artifact-placeholder-alert" role="status">
              <span>待填占位符（请替换为你的真实信息后再发送）：</span>
              <span className="flex flex-wrap gap-1.5">
                {placeholders.map((token) => (
                  <mark key={token} className="artifact-placeholder-mark">
                    {token}
                  </mark>
                ))}
              </span>
            </div>
          )}
          <label className="block text-xs font-medium text-ink-secondary">
            邮件主题
            <input
              type="text"
              className="studio-input mt-1 w-full"
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
            />
          </label>
          <label className="block text-xs font-medium text-ink-secondary">
            可编辑正文（脱敏草稿）
            <textarea
              rows={7}
              className="studio-input mt-1 w-full leading-6"
              value={body}
              onChange={(event) => setBody(event.target.value)}
            />
          </label>
          {checklist.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-xs text-ink-secondary">
              {checklist.map((item, idx) => (
                <li key={idx}>{safeText(item)}</li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            <CopyInlineButton label="一键复制套磁信全文" getText={() => `主题：${subject}\n\n${body}`} />
            <CopyInlineButton label="仅复制正文" getText={() => body} />
          </div>
        </div>
      )}

      {status.kind !== "idle" && (
        <div className="artifact-status" data-tone={status.kind === "ok" ? "saved" : "error"} role="status">
          <span>{status.message}</span>
          {status.kind === "error" && (
            <button type="button" className="studio-button text-xs" onClick={() => void refreshFromCatalog()}>
              <RotateCw size={12} aria-hidden="true" /> 重试
            </button>
          )}
        </div>
      )}
    </article>
  );
}
