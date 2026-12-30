"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, Check, Clock, RotateCw } from "lucide-react";
import { rebalancePlanMinutes } from "@/lib/core/actionProposals";
import { safeText } from "@/lib/workspace";
import type { ActionProposal, WeeklyPlanTaskAllocation } from "@/types/api";
import { CopyInlineButton, asArray, asNumber, asString } from "./shared";

export const WEEKLY_PLAN_STORAGE_KEY = "soopath-weekly-action-plan";

interface SavedWeeklyActionPlan {
  saved_at: string;
  proposal_id: string;
  title: string;
  major_id: string;
  total_minutes: number | null;
  tasks: WeeklyPlanTaskAllocation[];
}

export function formatWeeklyPlanMarkdown(
  title: string,
  totalMinutes: number | null,
  tasks: WeeklyPlanTaskAllocation[],
): string {
  const sum = tasks.reduce((acc, item) => acc + (item.minutes ?? 0), 0);
  const budgetLine =
    totalMinutes !== null
      ? `**每周总预算**：${(totalMinutes / 60).toFixed(1).replace(/\.0$/, "")} 小时（严格合计 ${sum} / ${totalMinutes} 分钟）`
      : "**每周总预算**：待自行设定";
  const rows = tasks.map((task, idx) => {
    const mins = task.minutes !== null ? `${task.minutes} 分钟` : "待分配";
    const ev = task.evidence_id ? ` [${task.evidence_id}]` : "";
    return `${idx + 1}. **${safeText(task.title)}**（${safeText(task.category)} · ${mins}）${ev}\n   - 阶段产出：${safeText(task.deliverable)}`;
  });
  return [
    `# ${safeText(title)}`,
    "",
    budgetLine,
    "",
    ...rows,
    "",
    "> 由东吴学途参谋按整数分钟确定性核算生成，具体课程与时间节点请以苏州大学教务处及学院正式通知为准。",
  ].join("\n");
}

type ExistingPlan =
  | { kind: "valid"; existingRaw: string; title: string; savedAt: string }
  | { kind: "corrupt"; existingRaw: string };

function readSavedWeeklyPlan(): ExistingPlan | { kind: "empty" } | { kind: "unreadable" } {
  let existingRaw: string | null;
  try {
    existingRaw = window.localStorage.getItem(WEEKLY_PLAN_STORAGE_KEY);
  } catch {
    return { kind: "unreadable" };
  }
  if (existingRaw === null) return { kind: "empty" };
  try {
    const plan = JSON.parse(existingRaw);
    if (Array.isArray(plan?.tasks) && typeof plan.title === "string" && plan.title.trim() &&
        typeof plan.saved_at === "string" && Number.isFinite(Date.parse(plan.saved_at))) {
      return { kind: "valid", existingRaw, title: plan.title, savedAt: plan.saved_at };
    }
  } catch {
    // A malformed record still belongs to the user and requires confirmation.
  }
  return { kind: "corrupt", existingRaw };
}

function writeSavedWeeklyPlan(plan: SavedWeeklyActionPlan): void {
  window.localStorage.setItem(WEEKLY_PLAN_STORAGE_KEY, JSON.stringify(plan));
  window.dispatchEvent(new CustomEvent("soopath-storage", { detail: WEEKLY_PLAN_STORAGE_KEY }));
}

export function WeeklyPlanArtifactCard({
  proposal,
  majorId,
}: {
  proposal: ActionProposal;
  majorId: string;
}) {
  const preview = proposal.preview ?? {};
  const initialTotal = asNumber(preview.total_minutes);
  const initialTasks = useMemo(
    () =>
      asArray<WeeklyPlanTaskAllocation>(preview.tasks).map((task, idx) => ({
        task_id: task.task_id || `wk_${idx + 1}`,
        title: asString(task.title, `任务 ${idx + 1}`),
        category: asString(task.category, "课程与绩点"),
        minutes: typeof task.minutes === "number" && Number.isFinite(task.minutes) ? Math.round(task.minutes) : null,
        deliverable: asString(task.deliverable, "阶段性复盘记录"),
        evidence_id: asString(task.evidence_id, ""),
      })),
    [preview.tasks],
  );

  const [totalMinutes, setTotalMinutes] = useState<number | null>(initialTotal);
  const [tasks, setTasks] = useState<WeeklyPlanTaskAllocation[]>(initialTasks);
  const [customHoursInput, setCustomHoursInput] = useState(
    initialTotal !== null ? String(Math.round(initialTotal / 60)) : "6",
  );
  const [confirmOverwrite, setConfirmOverwrite] = useState<(ExistingPlan & { changed: boolean }) | null>(null);
  const [saveState, setSaveState] = useState<{ kind: "idle" | "saved" | "error"; message: string }>({
    kind: "idle",
    message: "",
  });

  const allocatedSum = tasks.reduce((sum, item) => sum + (item.minutes ?? 0), 0);
  const hoursLabel =
    totalMinutes !== null ? `${(totalMinutes / 60).toFixed(1).replace(/\.0$/, "")} 小时 = ${totalMinutes} 分钟` : "待设定预算";

  function applyBudgetHours(hours: number) {
    const clamped = Math.max(1, Math.min(84, Math.round(hours)));
    const nextTotal = clamped * 60;
    setTotalMinutes(nextTotal);
    setCustomHoursInput(String(clamped));
    setTasks((prev) => rebalancePlanMinutes(prev, nextTotal));
    setSaveState({ kind: "idle", message: "" });
  }

  function editTaskMinutes(index: number, nextMinutes: number) {
    if (totalMinutes === null) return;
    const safeVal = Number.isFinite(nextMinutes) ? Math.max(0, Math.min(totalMinutes, Math.round(nextMinutes))) : 0;
    setTasks((prev) => rebalancePlanMinutes(prev, totalMinutes, index, safeVal));
    setSaveState({ kind: "idle", message: "" });
  }

  function resetInitial() {
    setTotalMinutes(initialTotal);
    setTasks(initialTasks);
    setConfirmOverwrite(null);
    setSaveState({ kind: "idle", message: "" });
  }

  function commitSave(confirmedRaw?: string) {
    const existing = readSavedWeeklyPlan();
    setConfirmOverwrite(null);
    if (existing.kind === "unreadable") {
      setSaveState({ kind: "error", message: "浏览器本地存储读取失败，无法确认原计划，未写入。请重试或复制 Markdown。" });
      return;
    }
    if (existing.kind !== "empty" && existing.existingRaw !== confirmedRaw) {
      setConfirmOverwrite({ ...existing, changed: confirmedRaw !== undefined });
      setSaveState({ kind: "idle", message: "" });
      return;
    }
    if (existing.kind === "empty" && confirmedRaw !== undefined) {
      setSaveState({ kind: "error", message: "原计划已被移除，未写入。请重新确认保存。" });
      return;
    }
    try {
      writeSavedWeeklyPlan({
        saved_at: new Date().toISOString(),
        proposal_id: proposal.proposal_id,
        title: proposal.title,
        major_id: asString(proposal.parameters?.major_id, majorId),
        total_minutes: totalMinutes,
        tasks,
      });
      setConfirmOverwrite(null);
      setSaveState({
        kind: "saved",
        message:
          totalMinutes !== null
            ? `已保存到个人行动清单（共 ${tasks.length} 项任务，严格合计 ${allocatedSum} 分钟）。`
            : `已保存到个人行动清单（共 ${tasks.length} 项任务草案）。`,
      });
    } catch {
      setSaveState({
        kind: "error",
        message: "浏览器本地存储写入失败（可能处于无痕模式或存储空间不足），可点击重试或先复制 Markdown 保存。",
      });
    }
  }

  return (
    <article className="artifact-card" data-kind="weekly_plan">
      <header className="artifact-head">
        <div className="artifact-title-row">
          <Clock size={16} className="text-pine shrink-0" aria-hidden="true" />
          <h4>{safeText(proposal.title)}</h4>
        </div>
        <div className="artifact-badges">
          <span className="studio-tag studio-tag-pine tabular-nums">{hoursLabel}</span>
          <span className="studio-tag studio-tag-neutral">需确认写入</span>
        </div>
      </header>
      <p className="artifact-summary">{safeText(proposal.summary)}</p>

      {totalMinutes === null ? (
        <div className="artifact-budget-picker">
          <span className="text-xs text-ink-secondary">当前未设定每周预算，可选时长自动按整数分钟分配：</span>
          <div className="flex flex-wrap items-center gap-1.5">
            {[3, 6, 10].map((h) => (
              <button key={h} type="button" className="filter-chip" onClick={() => applyBudgetHours(h)}>
                每周 {h} 小时（{h * 60} 分钟）
              </button>
            ))}
            <input
              type="number"
              min={1}
              max={84}
              aria-label="自定义每周小时数"
              className="studio-input w-20 text-xs"
              value={customHoursInput}
              onChange={(event) => setCustomHoursInput(event.target.value)}
            />
            <button
              type="button"
              className="studio-button text-xs"
              onClick={() => applyBudgetHours(Number(customHoursInput) || 6)}
            >
              应用预算
            </button>
          </div>
        </div>
      ) : (
        <div className="artifact-conservation-bar" aria-live="polite">
          <span className="tabular-nums">
            整数分钟核算守恒：<strong>{allocatedSum}</strong> / {totalMinutes} 分钟
          </span>
          <button type="button" className="text-link text-xs" onClick={resetInitial}>
            恢复初始分配
          </button>
        </div>
      )}

      <ul className="artifact-plan-list">
        {tasks.map((task, idx) => (
          <li key={task.task_id} className="artifact-plan-item">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="studio-tag studio-tag-lake">{safeText(task.category)}</span>
                <strong className="text-sm text-ink">{safeText(task.title)}</strong>
                {task.evidence_id && <span className="text-xs font-mono text-ink-muted">[{task.evidence_id}]</span>}
              </div>
              <p className="text-xs text-ink-secondary">交付产出：{safeText(task.deliverable)}</p>
            </div>
            {totalMinutes !== null ? (
              <div className="artifact-minute-controls">
                <button
                  type="button"
                  className="studio-button"
                  aria-label={`减少任务 ${idx + 1} 时长 15 分钟`}
                  onClick={() => editTaskMinutes(idx, (task.minutes ?? 0) - 15)}
                >
                  -15
                </button>
                <input
                  type="number"
                  min={0}
                  max={totalMinutes}
                  step={5}
                  className="studio-input artifact-minute-input tabular-nums"
                  aria-label={`任务 ${idx + 1} 分钟数`}
                  value={task.minutes ?? 0}
                  onChange={(event) => editTaskMinutes(idx, Number(event.target.value))}
                />
                <span className="text-xs text-ink-muted">分</span>
                <button
                  type="button"
                  className="studio-button"
                  aria-label={`增加任务 ${idx + 1} 时长 15 分钟`}
                  onClick={() => editTaskMinutes(idx, (task.minutes ?? 0) + 15)}
                >
                  +15
                </button>
              </div>
            ) : (
              <span className="studio-tag studio-tag-neutral">时长待定</span>
            )}
          </li>
        ))}
      </ul>

      {confirmOverwrite && (
        <div className="artifact-confirm-box" role="alert">
          <p className="text-xs leading-5 text-ink">
            <AlertTriangle size={14} className="mr-1 inline text-ginkgo" aria-hidden="true" />
            {confirmOverwrite.changed && <strong>原计划已变更，请重新确认。</strong>}
            {confirmOverwrite.kind === "valid" ? (
              <>检测到个人行动清单中已有旧计划「{safeText(confirmOverwrite.title)}」（保存于{" "}
                {safeText(confirmOverwrite.savedAt.slice(0, 16).replace("T", " "))}），确认覆盖为当前计划吗？</>
            ) : "已存计划格式异常或缺少信息，无法预览。确认覆盖为当前计划吗？"}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="studio-primary text-xs" onClick={() => commitSave(confirmOverwrite.existingRaw)}>
              确认覆盖保存
            </button>
            <button type="button" className="studio-button text-xs" onClick={() => setConfirmOverwrite(null)}>
              取消保留原计划
            </button>
          </div>
        </div>
      )}

      <div className="artifact-actions">
        <button type="button" className="studio-primary" onClick={() => commitSave()}>
          <Check size={14} aria-hidden="true" /> 确认保存到个人行动清单
        </button>
        <CopyInlineButton
          label="一键复制 Markdown"
          getText={() => formatWeeklyPlanMarkdown(proposal.title, totalMinutes, tasks)}
        />
      </div>

      {saveState.kind !== "idle" && (
        <div className="artifact-status" data-tone={saveState.kind} role="status">
          <span>{saveState.message}</span>
          {saveState.kind === "error" && (
            <button type="button" className="studio-button text-xs" onClick={() => commitSave()}>
              <RotateCw size={12} aria-hidden="true" /> 重试保存
            </button>
          )}
        </div>
      )}
    </article>
  );
}
