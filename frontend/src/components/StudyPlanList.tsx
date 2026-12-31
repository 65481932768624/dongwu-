"use client";

import { useContext, useState } from "react";
import { weeklyProgress, weeklyReplanPrompt, type SavedWeeklyActionPlan } from "@/lib/core/weeklyPlanStore";
import { updateSavedWeeklyPlan } from "@/lib/state/weeklyPlan";
import { BookmarkContext, Empty } from "./WorkspaceUI";
import { bookmarkKey, bookmarkLabels, buildStudyPlanMarkdown, goalLabels, grades, safeStudentText, type BookmarkItem, type Profile } from "@/lib/workspace";

export interface StudyPlanProps {
  weekly?: SavedWeeklyActionPlan | null;
  onReplan?: (prompt: string) => void;
  profile: Profile;
  majorName: string;
  completedCount: number;
  totalCredits: number;
  onJump: (item: BookmarkItem) => void;
}

export function WeeklyChecklist({ plan, onReplan }: { plan: SavedWeeklyActionPlan; onReplan?: StudyPlanProps["onReplan"] }) {
  const [error, setError] = useState("");
  const { label, fraction, pending, remaining } = weeklyProgress(plan);
  function update(taskId: string | null) {
    if (taskId === null && !window.confirm("清空本周计划和打卡进度？收藏条目将保留。")) return;
    try {
      setError(updateSavedWeeklyPlan(plan, taskId) ? "" : "计划已变更，请核对最新清单后重试。");
    } catch {
      setError("本地存储不可用，进度未保存。请稍后重试。");
    }
  }
  return <section className="space-y-3 rounded-panel border border-stone p-4" aria-label="本周行动计划（执行打卡）">
    <h3 className="section-title">本周行动计划（执行打卡）</h3>
    <p className="text-sm font-semibold">{safeStudentText(plan.title)}</p>
    <div className="space-y-1 text-xs text-pine">
      <p className="tabular-nums" aria-live="polite">{label}</p>
      <progress className="block h-2 w-full accent-pine" aria-label="本周行动进度" value={fraction} max={1} />
    </div>
    <ul className="divide-y divide-stone">{plan.tasks.map(task => {
      const done = plan.completed_task_ids.includes(task.task_id);
      return <li key={task.task_id}>
        <label className="flex cursor-pointer items-start gap-2 py-2 text-sm">
          <input type="checkbox" className="mt-1 accent-pine" checked={done} onChange={() => update(task.task_id)} />
          <span className="min-w-0 flex-1">
            <span className={done ? "text-ink-muted line-through" : "text-ink"}>{safeStudentText(task.title)}</span>
            {task.deliverable && <span className="mt-1 block text-xs text-ink-muted">{safeStudentText(task.deliverable)}</span>}
          </span>
          <span className="shrink-0 text-xs tabular-nums">{task.minutes === null ? "待分配" : task.minutes + " 分钟"}</span>
        </label>
      </li>;
    })}</ul>
    <div className="flex flex-wrap gap-2">
      {onReplan && <button className="studio-primary text-xs" type="button" disabled={!pending.length || remaining === 0}
        onClick={() => onReplan(weeklyReplanPrompt(plan))}>带回对话按剩余时间重排</button>}
      <button className="studio-button text-xs" type="button" onClick={() => update(null)}>清空本周计划</button>
    </div>
    {!!pending.length && remaining === 0 && <p className="text-xs text-ink-muted">本周时间已用完，请先调整任务预算。</p>}
    {error && <p className="text-xs text-dongwu" role="alert">{error}</p>}
  </section>;
}

export function StudyPlanList({ weekly, onReplan, profile, majorName, completedCount, totalCredits, onJump, drawer }: StudyPlanProps & { drawer?: boolean }) {
  const { bookmarks, onToggleBookmark } = useContext(BookmarkContext);
  const exportPlan = () => {
    const url = URL.createObjectURL(new Blob([buildStudyPlanMarkdown(profile, majorName, bookmarks, completedCount, totalCredits, weekly)],
      { type: "text/markdown;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "东吴学途学期作战计划.md";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return <div className="space-y-4 p-4">
    {!drawer && <div className="policy-editorial rounded-panel border border-stone p-4">
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
        <div><dt className="text-xs text-ink-muted">学籍</dt><dd className="font-semibold">{majorName} · {grades[profile.grade - 1]}</dd></div>
        <div><dt className="text-xs text-ink-muted">修读进度</dt><dd className="font-semibold tabular-nums">{completedCount} 门 · {totalCredits} 学分</dd></div>
        <div><dt className="text-xs text-ink-muted">本学期主线</dt><dd className="font-semibold">{planGoals(profile)}</dd></div>
      </dl>
    </div>}
    <div className="no-print flex flex-wrap gap-2">
      <button type="button" className="studio-primary" onClick={exportPlan}>{drawer ? "下载规划书 (.md)" : "下载 Markdown 规划书"}</button>
      <button type="button" className="studio-button" onClick={() => window.print()}>{drawer ? "打印 / 导出 PDF" : "打印 / 保存 PDF"}</button>
    </div>
    {weekly && <WeeklyChecklist plan={weekly} onReplan={onReplan} />}
    {!weekly && !bookmarks.length && <Empty>收藏岗位、方向、课题组、竞赛或政策后，可在这里集中查看。</Empty>}
    {Object.entries(bookmarkLabels).map(([type, label]) => {
      const rows = bookmarks.filter((item) => item.type === type);
      return rows.length ? <section key={type} className="space-y-1">
        <h3 className="text-xs font-semibold text-ink-muted">{label} · {rows.length}</h3>
        <ul className="divide-y divide-stone border-y border-stone">{rows.map((item) =>
          <li key={bookmarkKey(item)} className="flex items-center justify-between gap-3 py-2">
            <button type="button" className="text-link text-left" onClick={() => onJump(item)}>{item.title}
              {item.subtitle && <span className="block text-xs font-normal text-ink-muted">{item.subtitle}</span>}</button>
            <button type="button" className="studio-button shrink-0" aria-label={`移除 ${item.title}`} onClick={() => onToggleBookmark(item)}>移除</button>
          </li>)}</ul>
      </section> : null;
    })}
  </div>;
}

function planGoals(profile: Profile) {
  return [...profile.goals.map((goal) => goalLabels[goal]), ...(profile.competition ? ["竞赛冲刺"] : [])].join("、") || "探索中";
}

export function PrintStudyPlan({ weekly, profile, majorName, completedCount, totalCredits }: Omit<StudyPlanProps, "onJump">) {
  const { bookmarks } = useContext(BookmarkContext);
  const profileSkills = (profile.knownSkills ?? []).slice(0, 8).map((skill) => safeStudentText(skill));
  return <article className="study-plan-print">
    <header>
      <p>苏州大学 · 东吴学途参谋</p>
      <h1>我的学期作战一页纸</h1>
    </header>
    <dl className="print-plan-summary">
      <div><dt>学籍</dt><dd>{safeStudentText(majorName)} · {grades[profile.grade - 1] ?? "本科"}</dd></div>
      <div><dt>修读进度</dt><dd>{completedCount} 门 · {totalCredits} 学分</dd></div>
      <div><dt>本学期主线</dt><dd>{planGoals(profile)}</dd></div>
    </dl>
    {!!profileSkills.length && <p className="print-plan-skills"><strong>已有技能</strong> · {profileSkills.join("、")}</p>}
    <div className="print-plan-grid">{Object.entries(bookmarkLabels).map(([type, label]) => {
      const rows = bookmarks.filter((item) => item.type === type);
      return <section key={type}>
        <h2>{label}</h2>
        {rows.length ? <ul>{rows.slice(0, 3).map((item) => <li key={bookmarkKey(item)}>{safeStudentText(item.title)}</li>)}</ul>
          : <p>待选</p>}
        {rows.length > 3 && <p>另有 {rows.length - 3} 项见 Markdown 清单</p>}
      </section>;
    })}</div>
    {weekly ? <section className="print-plan-notes">
      <h2>本周行动计划 · {safeStudentText(weekly.title)}</h2>
      <p>{weeklyProgress(weekly).label}</p>
      <ul>{weekly.tasks.map(task => <li key={task.task_id}>
        {weekly.completed_task_ids.includes(task.task_id) ? "☑ 已完成" : "☐ 待完成"} · {safeStudentText(task.title)} · {task.minutes === null ? "时长待分配" : task.minutes + " 分钟"}
      </li>)}</ul>
    </section> : <section className="print-plan-notes"><h2>本周首要行动与完成时间</h2><div /><div /></section>}
  </article>;
}
