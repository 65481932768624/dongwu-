"use client";

import { Calendar, CalendarArrowDown, Scissors, Shuffle, Sparkles } from "lucide-react";
import { buildWeeklyPlanIcs, buildWeeklyPlanMarkdown, weeklyTasks } from "@/lib/core/artifactStore";
import { verifiedSourceUrl } from "@/lib/core/citationSafety";
import { CopyButton, exportFile } from "../ArtifactActions";
import type { CanvasPanelProps } from "../agentUiTypes";

export function WeeklyPlanCanvas({ item, session, readOnly }: CanvasPanelProps) {
  const tasks = weeklyTasks(item);
  const markdown = buildWeeklyPlanMarkdown(item);
  const disabled = readOnly || session.isStreaming;
  const actionDisabled = disabled || Boolean(session.pendingClarification);

  function resolveTaskUrl(eid?: string): string {
    if (!eid) return "";
    const bound = item.citationSources?.find(s => s.eid === eid);
    if (bound) return verifiedSourceUrl({ source_url: bound.url, confidence_status: bound.status });
    const idx = item.evidence_ids.indexOf(eid);
    if (idx >= 0 && item.evidence_ids.length === item.source_urls.length) {
      return verifiedSourceUrl({ source_url: item.source_urls[idx] });
    }
    return "";
  }

  function requestTaskEdit(taskIndex: number, title: string, minutes: number, operation: "split" | "lighter") {
    const locator = `artifactId=${item.artifact_id}，expectedVersion=${item.version}，taskIndex=${taskIndex}，originalTitle=「${title}」，operation=${operation}`;
    const prompt =
      operation === "split"
        ? `请仅局部修订周计划（${locator}）：将第 ${taskIndex + 1} 项任务「${title}」（${minutes} 分钟）拆分为 2 个更细的可执行子任务，保持该任务拆分后分钟数合计仍为 ${minutes} 分钟且全周总分钟数不变，其他任务保持不变并更新画布。`
        : `请仅局部修订周计划（${locator}）：将第 ${taskIndex + 1} 项任务「${title}」（${minutes} 分钟）替换为更轻松、更容易启动的替代任务，保持总分钟数不变，其他任务与已完成状态保持不变并更新画布。`;
    void session.requestArtifactRevision(prompt);
  }

  return (
    <>
      <div className="aw-meter">
        <b className="tabular-nums">每周 {String(item.data.total_minutes)} 分钟</b>
        <span className="tabular-nums">已完成 {tasks.filter(t => t.done).length} / {tasks.length}</span>
      </div>
      <h2>{item.title}</h2>
      <p>{String(item.data.focus_summary || item.summary)}</p>
      <div className="aw-checks">
        {tasks.map((t, i) => {
          const url = resolveTaskUrl(t.evidence_id);
          const isWeekend = /周末|周六|周日/.test(String(t.day_hint ?? ""));
          return (
            <div className="aw-task" key={`${t.title}-${i}`}>
              <label>
                <input
                  type="checkbox"
                  checked={!!t.done}
                  disabled={disabled}
                  onChange={() => session.toggleWeeklyTaskDone(item.artifact_id, i)}
                />
                <span>
                  <small>{[t.day_hint, t.category].filter(Boolean).join(" · ")}</small>
                  <b>{t.title}</b>
                  <span>{String(t.deliverable ?? "")}</span>
                </span>
                <strong className="tabular-nums">{t.minutes} 分钟</strong>
              </label>
              <div className="aw-task-foot">
                {t.evidence_id && (
                  url ? (
                    <a
                      className="aw-cite"
                      target="_blank"
                      rel="noopener noreferrer"
                      referrerPolicy="no-referrer"
                      href={url}
                    >
                      [{t.evidence_id}]
                    </a>
                  ) : (
                    <small>[{t.evidence_id}]</small>
                  )
                )}
                {!readOnly && (
                  <div className="aw-task-pinpoints" role="group" aria-label={`局部调整：${t.title}`}>
                    <button
                      type="button"
                      disabled={actionDisabled}
                      onClick={() => requestTaskEdit(i, t.title, t.minutes, "split")}
                    >
                      <Scissors size={11} />拆分更细
                    </button>
                    <button
                      type="button"
                      disabled={actionDisabled}
                      onClick={() => requestTaskEdit(i, t.title, t.minutes, "lighter")}
                    >
                      <Shuffle size={11} />换轻松任务
                    </button>
                    <button
                      type="button"
                      disabled={disabled || isWeekend}
                      onClick={() => session.moveWeeklyTaskDayHint(item.artifact_id, i, "周末")}
                    >
                      <CalendarArrowDown size={11} />{isWeekend ? "已在周末" : "移到周末"}
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <div className="aw-actions">
        <CopyButton value={markdown} label="复制 Markdown" />
        <button type="button" onClick={() => exportFile(markdown, "周行动计划.md", "text/markdown")}>导出 .md</button>
        <button
          type="button"
          title="下周起，各日默认 19:00（北京时间）"
          disabled={!tasks.some(t => t.minutes)}
          onClick={() => exportFile(buildWeeklyPlanIcs(item), "周行动计划.ics", "text/calendar")}
        >
          <Calendar size={14} />导出 .ics 日历
        </button>
        <button
          type="button"
          disabled={actionDisabled}
          className="aw-tint"
          onClick={() => void session.requestArtifactRevision("请按剩余未完成任务重排本周计划，保留每周总时长并更新画布。")}
        >
          <Sparkles size={14} />按剩余任务重排
        </button>
      </div>
      <small>日历按下周安排，每天从北京时间 19:00 开始。</small>
    </>
  );
}
