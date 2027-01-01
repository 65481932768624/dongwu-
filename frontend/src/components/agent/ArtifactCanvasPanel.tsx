"use client";

import { useEffect, useRef, useState } from "react";
import { Compass, FilePlus2, RotateCcw, Sparkles, X } from "lucide-react";
import { artifactKinds } from "@/lib/core/artifactStore";
import { ReportActions } from "./ArtifactActions";
import { ArtifactDiffView } from "./ArtifactDiffView";
import { DecisionMatrixPanel } from "./DecisionMatrixPanel";
import {
  CANVAS_FULL_TITLES,
  CANVAS_STARTER_PROMPTS,
  CANVAS_TAB_TITLES,
  type CanvasContainerProps,
} from "./agentUiTypes";
import { AcademicChecklistCanvas } from "./canvases/AcademicChecklistCanvas";
import { GpaDiagnosticCanvas } from "./canvases/GpaDiagnosticCanvas";
import { OutreachCanvas } from "./canvases/OutreachCanvas";
import { WeeklyPlanCanvas } from "./canvases/WeeklyPlanCanvas";

const RESTORE_ERROR_MSG = {
  busy: "正在生成或等待澄清，请完成后再恢复历史版本。",
  stale: "画布已更新，请核对最新版本后重试。",
  already_latest: "当前已是最新版本。",
  missing: "该历史版本校验未通过，无法恢复。",
  invalid: "该历史版本校验未通过，无法恢复。",
} as const;

export function ArtifactCanvasPanel(props: CanvasContainerProps) {
  const { session } = props;
  const { activeArtifactKind: kind, artifactHistory: history, selectedVersions, setCanvasOpen, setRightRailMode, canvasOpen } = session;
  const stack = history[kind] ?? [];
  const last = stack.at(-1);
  const item = stack.find(a => a.version === selectedVersions[kind]) ?? last;
  const readOnly = item !== last;
  const [diff, setDiff] = useState(false);
  const [restoreNotice, setRestoreNotice] = useState("");
  const sameArtifactCount = item ? stack.filter(a => a.artifact_id === item.artifact_id && a.kind === item.kind).length : 0;
  const canDiff = sameArtifactCount >= 2;
  const close = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setDiff(false);
  }, [kind, item?.version, canvasOpen, session.currentSessionId]);

  useEffect(() => {
    if (!restoreNotice) return;
    const timer = setTimeout(() => setRestoreNotice(""), 5000);
    return () => clearTimeout(timer);
  }, [restoreNotice]);

  useEffect(() => {
    if (!canvasOpen) return;
    const mobile = window.matchMedia?.("(max-width: 980px)");
    const previous = document.activeElement;
    const canvas = close.current?.closest("aside");
    function keyboard(e: KeyboardEvent) {
      if (document.querySelector("dialog[open]")) return;
      if (e.key === "Escape" && !e.defaultPrevented) setRightRailMode("closed");
      if (!mobile?.matches || e.key !== "Tab" || !canvas) return;
      const controls = Array.from(canvas.querySelectorAll<HTMLElement>("button, input, select, textarea, a[href], summary"))
        .filter(el => !el.matches(":disabled") && el.getClientRects().length);
      const first = controls[0], end = controls.at(-1);
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); end?.focus(); }
      else if (!e.shiftKey && document.activeElement === end) { e.preventDefault(); first?.focus(); }
    }
    document.addEventListener("keydown", keyboard);
    if (mobile?.matches) close.current?.focus();
    return () => {
      document.removeEventListener("keydown", keyboard);
      if (mobile?.matches && previous instanceof HTMLElement) previous.focus();
    };
  }, [canvasOpen, setRightRailMode]);

  function handleRestore() {
    if (!item || !last) return;
    const res = session.restoreArtifactVersion(
      { kind, artifact_id: item.artifact_id, version: item.version },
      last.version,
    );
    setRestoreNotice(
      res.ok ? `已将 v${item.version} 恢复为最新副本 v${res.version}，原历史版本均保留。` : RESTORE_ERROR_MSG[res.reason],
    );
  }

  if (!canvasOpen) return null;
  return (
    <>
      <button type="button" aria-label="收起任务画布" className="aw-scrim" onClick={() => session.setRightRailMode("closed")} />
      <aside className="aw-rail aw-canvas" aria-label="任务画布">
        <div className="aw-tabs">
          {artifactKinds.map(k => (
            <button type="button" key={k} aria-pressed={k === kind} onClick={() => session.setActiveArtifactKind(k)}>
              {CANVAS_TAB_TITLES[k]}{!!(history[k]?.length) && <i />}
            </button>
          ))}
          <button type="button" className="aw-icon-btn" title="返回学业快照" aria-label="返回学业快照" onClick={() => setCanvasOpen(false)}>
            <Compass size={15} />
          </button>
          <button type="button" ref={close} className="aw-icon-btn" aria-label="关闭任务画布" onClick={() => session.setRightRailMode("closed")}>
            <X size={16} />
          </button>
        </div>
        {item && (
          <div className="aw-version-bar">
            <span className="aw-ver-badge">草稿 v{item.version}</span>
            <select
              className="aw-version"
              aria-label="选择版本（最近 12 个版本）"
              title="保留最近 12 个版本"
              value={item.version}
              onChange={e => session.selectVersion(kind, Number(e.target.value))}
            >
              {stack.map(a => (
                <option value={a.version} key={`${a.artifact_id}-${a.version}`}>
                  v{a.version} · {a.revision_note || (a.version === 1 ? "初稿" : "修订稿")}
                </option>
              ))}
            </select>
            <small className="aw-ver-cap">最近 12 个版本</small>
            {canDiff && (
              <button type="button" className="aw-diff-toggle" aria-pressed={diff} onClick={() => setDiff(!diff)}>
                {diff ? "返回草稿" : "版本对比 Diff"}
              </button>
            )}
            <ReportActions session={session} />
          </div>
        )}
        <div className="aw-sheet" key={session.currentSessionId + kind + item?.version}>
          {session.storageWarning && <small role="alert">本机存储不可用，请及时复制或导出。</small>}
          {restoreNotice && <p className="aw-restore-toast" role="status">{restoreNotice}</p>}
          {readOnly && item && (
            <div className="aw-readonly-bar">
              <small className="aw-readonly-tip">正在回看历史版本 v{item.version}。恢复将作为新副本追加，不删除后续版本。</small>
              <button
                type="button"
                className="aw-tint"
                disabled={session.isStreaming || Boolean(session.pendingClarification)}
                onClick={handleRestore}
              >
                <RotateCcw size={13} />恢复此版为最新副本
              </button>
            </div>
          )}
          {!item ? (
            <div className="aw-blank">
              <span className="aw-blank-icon"><FilePlus2 size={26} /></span>
              <h2>{CANVAS_FULL_TITLES[kind]}</h2>
              <p>在对话中提出需求，或点下方按钮由参谋直接生成并持续迭代版本。</p>
              <button
                type="button"
                className="aw-tint"
                disabled={session.isStreaming || Boolean(session.pendingClarification)}
                onClick={() => void session.requestArtifactRevision(CANVAS_STARTER_PROMPTS[kind])}
              >
                <Sparkles size={14} />立即生成{CANVAS_FULL_TITLES[kind]}
              </button>
            </div>
          ) : diff && canDiff ? <ArtifactDiffView stack={stack} version={item.version} />
            : kind === "weekly_plan" ? <WeeklyPlanCanvas item={item} readOnly={readOnly} session={session} />
            : kind === "outreach_email" ? <OutreachCanvas item={item} readOnly={readOnly} session={session} />
            : kind === "decision_matrix" ? <DecisionMatrixPanel item={item} readOnly={readOnly} session={session} />
            : kind === "gpa_diagnostic" ? <GpaDiagnosticCanvas item={item} readOnly={readOnly} session={session} onOpenResource={props.onOpenResource} />
            : <AcademicChecklistCanvas {...props} item={item} readOnly={readOnly} />}
        </div>
      </aside>
    </>
  );
}
