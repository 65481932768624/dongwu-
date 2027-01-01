"use client";

import { ExternalLink, History, RefreshCw } from "lucide-react";
import type { CourseItem, ModuleGapItem, TransferDiffResult } from "@/types/api";
import { AgentMarkdown } from "../AgentMarkdown";
import { buildCitationAskTask, resolveArtifactEvidence, type CanvasContainerProps, type CanvasPanelProps } from "../agentUiTypes";

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

export function AcademicChecklistCanvas({
  item,
  session,
  major,
  completed,
  courses,
  openCourses,
  toggleCourse,
  readOnly,
  onOpenResource,
}: CanvasContainerProps & CanvasPanelProps) {
  const d = item.data;
  const advisorEvidence = resolveArtifactEvidence(item, session.turns);
  const citationDisabled = session.isStreaming || Boolean(session.pendingClarification);
  const same = d.major_id === major;
  const isRestoredSnapshot =
    item.academicRevisionMode === "restored_snapshot" ||
    (!readOnly && session.academicRevisionMode === "restored_snapshot");
  const checked = same && !readOnly && !isRestoredSnapshot ? completed : strings(d.completed_course_ids);
  const gaps: ModuleGapItem[] = Array.isArray(d.module_gaps) ? d.module_gaps.filter(Boolean) : [];
  const transfer = d.transfer_diff as TransferDiffResult | undefined;
  const blocked = Array.isArray(d.blocked_courses) ? d.blocked_courses.filter(Boolean) : [];
  const pending = Array.isArray(d.pending_core_courses) ? d.pending_core_courses.filter(Boolean) : [];
  const core: CourseItem[] = same && courses.length ? courses.filter(c => c.is_core) : pending;

  const renderCourse = (c: CourseItem) => (
    <label key={String(c.course_id)} className="aw-check">
      <input
        type="checkbox"
        disabled={readOnly || !same || isRestoredSnapshot || session.isStreaming}
        checked={checked.includes(c.course_id)}
        onChange={() => toggleCourse(c.course_id)}
      />
      {String(c.name)}
      <small className="tabular-nums">{Number(c.credits)} 学分</small>
    </label>
  );

  return (
    <>
      {!readOnly && isRestoredSnapshot && (
        <div className="aw-snapshot-banner" role="status">
          <span>
            <History size={14} />此版本使用历史课程快照
          </span>
          <button
            type="button"
            className="aw-tint"
            disabled={!same || session.isStreaming}
            onClick={() => session.recalculateAcademicSnapshot()}
          >
            <RefreshCw size={12} />按当前已修课程重新计算
          </button>
        </div>
      )}
      <h2>{item.title}</h2>
      <div className="aw-meter">
        <b className="tabular-nums">已修 {Number(d.completed_credits)} / {Number(d.total_credits_required)} 学分</b>
        <span className="tabular-nums">尚缺 {Number(d.remaining_credits)}</span>
      </div>
      <progress aria-label="学分完成度" max={100} value={Number(d.completion_pct) || 0} />
      {!d.plan_verified && <p>请核对入学年份的正式培养方案和先修要求。</p>}
      {!same && <p>当前所选专业与本单不同，请切换到对应专业再勾选。</p>}
      {same && !checked.length && <p>尚未录入课程，请勾选你已修完的课程。</p>}
      {session.creditError && (
        <button type="button" role="alert" onClick={session.retryCredit}>
          {session.creditError} 点击重试
        </button>
      )}
      <h3>模块缺口</h3>
      {gaps.map((g, i) => (
        <div key={i} className="aw-meter">
          <span>{String(g.module_name)}</span>
          <span className="tabular-nums">缺 {Number(g.remaining_credits)} 学分</span>
        </div>
      ))}
      <h3>核心课 · 待修 {pending.length} 门</h3>
      {core.map(renderCourse)}
      {same && (
        <details>
          <summary>其他课程</summary>
          {courses.filter(c => !c.is_core).map(renderCourse)}
        </details>
      )}
      {!!blocked.length && (
        <details open>
          <summary>先修未满足 · {blocked.length} 门</summary>
          {blocked.map(c => (
            <p key={String(c.course_id)}>
              {String(c.name)} · 先修 {strings(c.missing_prereq_names).join("、")}
            </p>
          ))}
        </details>
      )}
      {transfer && (
        <>
          <h3>转入 {String(transfer.target_major_name)}</h3>
          <p>可认定 {Number(transfer.recognized_credits)} 学分，需补修 {Number(transfer.makeup_credits)} 学分</p>
          <p>{strings(transfer.required_makeup_courses).join("、")}</p>
        </>
      )}
      <h3>学业建议与优先行动</h3>
      <AgentMarkdown
        text={String(d.advisor_notes || "")}
        evidence={advisorEvidence}
        disabled={citationDisabled}
        onOpenResource={onOpenResource}
        onCitationAsk={ev => {
          if (window.matchMedia?.("(max-width: 980px)").matches) session.setRightRailMode("closed");
          void session.launchTask(buildCitationAskTask(ev));
        }}
      />
      {strings(d.priority_actions).map((v, i) => <p key={i}>{i + 1}. {v}</p>)}
      <div className="aw-actions">
        <button type="button" onClick={() => openCourses(String(d.major_id))}>
          <ExternalLink size={14} />培养方案学分图谱
        </button>
      </div>
    </>
  );
}
