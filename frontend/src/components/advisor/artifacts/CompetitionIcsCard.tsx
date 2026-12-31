"use client";

import { useState } from "react";
import { AlertTriangle, CalendarPlus, Download, RotateCw } from "lucide-react";
import { campusCalendarIcs } from "@/lib/core/calendarIcs";
import { safeSourceUrl } from "@/lib/privacy";
import { safeText } from "@/lib/workspace";
import type { ActionProposal, CalendarEvent } from "@/types/api";
import { asArray, asString } from "./shared";

interface IcsPreviewEvent {
  event_id: string;
  title: string;
  month: number;
  occurrence_date: string | null;
  event_kind: "deadline" | "registration_start" | "reference" | "prep_reminder";
  period_label: string;
  source_url: string;
}

export function CompetitionIcsArtifactCard({ proposal }: { proposal: ActionProposal }) {
  const preview = proposal.preview ?? {};
  const events = asArray<IcsPreviewEvent>(preview.events);
  const filename = asString(preview.filename, "东吴学途_竞赛与日程提醒.ics");
  const dateNote = asString(
    preview.date_accuracy_note,
    "报名启动与参考截止分别标注，仅有月份时按每月 1 日提醒。下年度日期仅供筹备，请核对当年正式通知。",
  );
  const [status, setStatus] = useState<{ kind: "idle" | "saved" | "error"; message: string }>({
    kind: "idle",
    message: "",
  });

  function downloadIcs() {
    try {
      const provided = asString(preview.ics_content);
      let content = provided.startsWith("BEGIN:VCALENDAR") ? provided : "";
      if (!content) {
        const fallbackEvents: CalendarEvent[] = events.map((ev) => ({
          event_id: ev.event_id,
          month: ev.month,
          occurrence_date: ev.occurrence_date ?? undefined,
          period_label: ev.period_label || `${ev.month}月`,
          category: "竞赛大创",
          title: ev.title,
          action_summary: "以当年正式通知为准确认报名截止日期。",
          target_grades: ["全体本科生"],
          source_url: ev.source_url || "",
          collected_at: "2026-12-26",
          confidence_status: "待核实",
          stale_warning: false,
        }));
        content = campusCalendarIcs(fallbackEvents) ?? "";
      }
      if (!content) throw new Error("日历内容生成失败");
      const url = URL.createObjectURL(new Blob([content], { type: "text/calendar;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatus({
        kind: "saved",
        message: `已导出「${filename}」（共 ${events.length} 条日程，可导入手机或系统日历）。`,
      });
    } catch {
      setStatus({
        kind: "error",
        message: "日程文件导出失败，请点击重试。",
      });
    }
  }

  return (
    <article className="artifact-card" data-kind="competition_ics">
      <header className="artifact-head">
        <div className="artifact-title-row">
          <CalendarPlus size={16} className="text-ginkgo shrink-0" aria-hidden="true" />
          <h4>{safeText(proposal.title)}</h4>
        </div>
        <div className="artifact-badges">
          <span className="studio-tag studio-tag-ginkgo tabular-nums">{events.length} 条日程</span>
          <span className="studio-tag studio-tag-neutral">RFC 5545</span>
        </div>
      </header>
      <p className="artifact-summary">{safeText(proposal.summary)}</p>

      <ul className="artifact-ics-list">
        {events.map((ev) => {
          const safeUrl = safeSourceUrl(ev.source_url).url;
          return (
            <li key={ev.event_id} className="artifact-ics-row">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={`studio-tag studio-tag-${ev.event_kind === "deadline" ? "dongwu" : "ginkgo"}`}>
                  {{ deadline: "参考截止", registration_start: "报名启动", reference: "参考日期", prep_reminder: "月份筹备提醒" }[ev.event_kind]}
                </span>
                <strong className="text-sm text-ink">{safeText(ev.title)}</strong>
              </div>
              <p className="text-xs text-ink-muted">
                {safeText(ev.period_label)}
                {safeUrl && (
                  <>
                    {" · "}
                    <a className="text-link" href={safeUrl} target="_blank" rel="noopener noreferrer">
                      查看官方来源
                    </a>
                  </>
                )}
              </p>
            </li>
          );
        })}
      </ul>

      <p className="artifact-safety-note">
        <AlertTriangle size={14} className="shrink-0 text-ginkgo" aria-hidden="true" />
        {safeText(dateNote)}
      </p>

      <div className="artifact-actions">
        <button type="button" className="studio-primary" disabled={!events.length} onClick={downloadIcs}>
          <Download size={14} aria-hidden="true" /> 确认下载日程 (.ics)
        </button>
      </div>

      {status.kind !== "idle" && (
        <div className="artifact-status" data-tone={status.kind} role="status">
          <span>{status.message}</span>
          {status.kind === "error" && (
            <button type="button" className="studio-button text-xs" onClick={downloadIcs}>
              <RotateCw size={12} aria-hidden="true" /> 重试下载
            </button>
          )}
        </div>
      )}
    </article>
  );
}
