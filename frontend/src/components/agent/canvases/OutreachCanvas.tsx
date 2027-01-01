"use client";

import { ShieldCheck } from "lucide-react";
import { CopyButton } from "../ArtifactActions";
import type { CanvasPanelProps } from "../agentUiTypes";

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

export function OutreachCanvas({ item, session, readOnly }: CanvasPanelProps) {
  const { data, artifact_id } = item;
  const subject = String(data.subject ?? "");
  const body = String(data.body ?? "");
  const done = Array.isArray(data.prep_done) ? data.prep_done : [];
  const disabled = readOnly || session.isStreaming;
  const actionDisabled = disabled || Boolean(session.pendingClarification);
  const locator = `artifactId=${artifact_id}，expectedVersion=${item.version}`;

  return (
    <>
      <small className="aw-safety"><ShieldCheck size={15} />仅草稿 · 人工确认后自行发送，绝不代发</small>
      <h2>{String(data.advisor_name || "待核对导师")}</h2>
      <p>{String(data.lab_name ?? "")}</p>
      <p className="aw-email">{String(data.recipient_email || "请以学院官网公开邮箱为准")}</p>
      <label className="aw-field">
        主题
        <input
          value={subject}
          readOnly={disabled}
          onChange={e => session.editOutreachDraft(artifact_id, { subject: e.target.value })}
        />
      </label>
      <label className="aw-field">
        正文
        <textarea
          rows={11}
          value={body}
          readOnly={disabled}
          onChange={e => session.editOutreachDraft(artifact_id, { body: e.target.value })}
        />
      </label>
      <h3>面试准备清单</h3>
      {strings(data.prep_checklist).map((v, i) => (
        <label className="aw-check" key={i}>
          <input
            type="checkbox"
            checked={done.includes(i)}
            disabled={disabled}
            onChange={() =>
              session.editOutreachDraft(artifact_id, {
                prep_done: done.includes(i) ? done.filter(n => n !== i) : [...done, i],
              })
            }
          />
          {v}
        </label>
      ))}
      <div className="aw-actions">
        <CopyButton label="一键复制全文" value={subject + "\n\n" + body} />
        <button
          type="button"
          disabled={actionDisabled}
          onClick={() => void session.requestArtifactRevision(`请局部修订套磁信（${locator}）：把语气改得更谦虚诚恳，保留具体经历，仅作待确认草稿。`)}
        >
          语气更谦虚
        </button>
        <button
          type="button"
          disabled={actionDisabled}
          onClick={() => void session.requestArtifactRevision(`请局部修订套磁信（${locator}）：补充我做过的项目。若我还没介绍项目，请先追问，不要虚构。`)}
        >
          补充项目经历
        </button>
        <button
          type="button"
          disabled={actionDisabled}
          onClick={() => void session.requestArtifactRevision(`请局部修订套磁信（${locator}）：将正文压至 250 字以内精炼版，保留核心方向契合点，不虚构经历。`)}
        >
          压至 250 字精炼版
        </button>
        <button
          type="button"
          disabled={actionDisabled}
          onClick={() => void session.requestArtifactRevision(`请局部修订套磁信（${locator}）：结合本轮查证的课题组方向强化科研匹配段，缺少的个人经历继续留空。`)}
        >
          强化科研匹配段
        </button>
        <button
          type="button"
          disabled={actionDisabled}
          onClick={() => void session.requestArtifactRevision(`请局部修订套磁信（${locator}）：在保留中文正文基础上，于末尾附一段简洁礼貌的英文版本供参考，仅作待确认草稿。`)}
        >
          附英文版本
        </button>
      </div>
    </>
  );
}
