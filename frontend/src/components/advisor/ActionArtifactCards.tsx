"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CalendarPlus,
  Check,
  CheckSquare,
  Clock,
  Compass,
  Copy,
  Download,
  Mail,
  RotateCw,
  Scale,
  ShieldCheck,
} from "lucide-react";
import { api } from "@/lib/api";
import {
  rebalancePlanMinutes,
  validateToolShortcut,
  type ShortcutCatalogSets,
} from "@/lib/core/actionProposals";
import { campusCalendarIcs } from "@/lib/core/calendarIcs";
import { safeSourceUrl } from "@/lib/privacy";
import { requestError, safeText, type Profile } from "@/lib/workspace";
import type {
  AcademicEvaluateResponse,
  ActionProposal,
  AgentTurnResponse,
  CalendarEvent,
  LabItem,
  PolicyTab,
  WeeklyPlanTaskAllocation,
} from "@/types/api";
import type { ResourceTarget } from "@/types/navigation";
import { labCompare, useCompare, type CompareItem } from "../CompareTray";

export const WEEKLY_PLAN_STORAGE_KEY = "soopath-weekly-action-plan";

interface SavedWeeklyActionPlan {
  saved_at: string;
  proposal_id: string;
  title: string;
  major_id: string;
  total_minutes: number | null;
  tasks: WeeklyPlanTaskAllocation[];
}

export function extractPlaceholders(text: string): string[] {
  const matches = text.match(/\[[^\[\]\n]{1,24}\]/g) ?? [];
  return Array.from(new Set(matches));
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

export function shortcutToResourceTarget(validated: {
  view: string;
  entity_id: string;
  label: string;
  section_id?: string;
}): ResourceTarget | null {
  const { view, entity_id: id, section_id: sectionId } = validated;
  switch (view) {
    case "labs":
    case "courses":
    case "competitions":
    case "directions":
      return { view, id, ...(sectionId ? { sectionId } : {}) };
    case "outlets":
      return { view: "outlets", id };
    case "companies":
      return { view: "companies", id };
    case "career_playbooks":
      return { view: "career_playbooks", id };
    case "grad_paths":
    case "public_party":
    case "awards_academies":
      return { view, id: id as PolicyTab, ...(sectionId ? { sectionId } : {}) };
    case "gpa":
      return { view: "toolbox", id: "gpa" };
    case "planner":
      return { view: "toolbox", id: "plan" };
    case "calendar":
      return { view: "toolbox", id: "calendar" };
    default:
      return null;
  }
}

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readSavedWeeklyPlan(): SavedWeeklyActionPlan | null {
  try {
    const raw = window.localStorage.getItem(WEEKLY_PLAN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedWeeklyActionPlan>;
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.tasks)) return null;
    return parsed as SavedWeeklyActionPlan;
  } catch {
    return null;
  }
}

function writeSavedWeeklyPlan(plan: SavedWeeklyActionPlan): void {
  window.localStorage.setItem(WEEKLY_PLAN_STORAGE_KEY, JSON.stringify(plan));
  window.dispatchEvent(new CustomEvent("soopath-storage", { detail: WEEKLY_PLAN_STORAGE_KEY }));
}

function CopyInlineButton({ label, getText }: { label: string; getText: () => string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(getText());
      setState("done");
      window.setTimeout(() => setState("idle"), 2400);
    } catch {
      setState("failed");
    }
  }
  return (
    <div className="advisor-copy">
      <button type="button" className="studio-button" onClick={handleCopy}>
        {state === "done" ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
        {state === "done" ? "已复制" : label}
      </button>
      {state === "failed" && (
        <label className="mt-1 block text-xs text-dongwu">
          浏览器无法自动复制，请手动选中复制：
          <textarea
            readOnly
            rows={3}
            className="studio-input mt-1 w-full"
            value={getText()}
            onFocus={(event) => event.target.select()}
          />
        </label>
      )}
    </div>
  );
}

/* 1. Weekly Plan Card */
function WeeklyPlanArtifactCard({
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
  const [confirmOverwrite, setConfirmOverwrite] = useState<SavedWeeklyActionPlan | null>(null);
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

  function commitSave(forceOverwrite: boolean) {
    if (!forceOverwrite) {
      const existing = readSavedWeeklyPlan();
      if (existing) {
        setConfirmOverwrite(existing);
        return;
      }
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
            检测到个人行动清单中已有旧计划「{safeText(confirmOverwrite.title)}」（保存于{" "}
            {confirmOverwrite.saved_at.slice(0, 16).replace("T", " ")}），确认覆盖为当前计划吗？
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="studio-primary text-xs" onClick={() => commitSave(true)}>
              确认覆盖保存
            </button>
            <button type="button" className="studio-button text-xs" onClick={() => setConfirmOverwrite(null)}>
              取消保留原计划
            </button>
          </div>
        </div>
      )}

      <div className="artifact-actions">
        <button type="button" className="studio-primary" onClick={() => commitSave(false)}>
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
            <button type="button" className="studio-button text-xs" onClick={() => commitSave(true)}>
              <RotateCw size={12} aria-hidden="true" /> 重试保存
            </button>
          )}
        </div>
      )}
    </article>
  );
}

/* 2. Outreach Email Card */
function OutreachEmailArtifactCard({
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

/* 3. Credit & Prerequisite Checklist Card */
interface PendingCourseRow {
  course_id: string;
  name: string;
  credits: number;
  recommended_semester: number;
  module: string;
  is_core: boolean;
  prerequisites: string[];
  checked: boolean;
}

interface UnlockedCourseRow {
  course_id: string;
  name: string;
  credits: number;
  recommended_semester: number;
  module: string;
}

interface BlockedCourseRow {
  course_id: string;
  name: string;
  credits: number;
  recommended_semester: number;
  missing_prereqs: string[];
  missing_prereq_names: string[];
}

function CreditChecklistArtifactCard({
  proposal,
  completedCourseIds,
  onToggleCompletedCourse,
  onOpen,
}: {
  proposal: ActionProposal;
  completedCourseIds?: string[];
  onToggleCompletedCourse?: (courseId: string, majorId?: string) => void;
  onOpen?: (target: ResourceTarget) => void;
}) {
  const preview = proposal.preview ?? {};
  const majorId = asString(preview.major_id, asString(proposal.parameters?.major_id));
  const majorName = asString(preview.major_name, "本专业");
  const currentSemester = asNumber(preview.current_semester) ?? 1;
  const totalRequired = asNumber(preview.total_credits_required) ?? 0;
  const planVerified = Boolean(preview.plan_verified);
  const pendingCourses = asArray<PendingCourseRow>(preview.pending_check_courses);
  const previewDoneIds = asArray<string>(preview.completed_course_ids);

  const [localChecked, setLocalChecked] = useState<string[]>(() =>
    completedCourseIds?.length ? [...completedCourseIds] : [...previewDoneIds],
  );
  useEffect(() => {
    if (completedCourseIds) setLocalChecked(completedCourseIds);
  }, [completedCourseIds]);

  const [evaluated, setEvaluated] = useState<AcademicEvaluateResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<{ kind: "idle" | "saved" | "error"; message: string }>({
    kind: "idle",
    message: "",
  });

  const checkedSet = new Set(localChecked);
  const needsInput = localChecked.length === 0;

  const completedCredits = evaluated ? evaluated.completed_credits : asNumber(preview.completed_credits) ?? 0;
  const remainingCredits = evaluated
    ? Math.max(0, Math.round((evaluated.total_credits_required - evaluated.completed_credits) * 100) / 100)
    : asNumber(preview.remaining_credits) ?? totalRequired;
  const completionPct = evaluated ? evaluated.completion_pct : asNumber(preview.completion_pct) ?? 0;

  const unlockedCourses: UnlockedCourseRow[] = evaluated
    ? evaluated.unlocked_next_courses.slice(0, 8).map((c) => ({
        course_id: c.course_id,
        name: c.name,
        credits: c.credits,
        recommended_semester: c.recommended_semester,
        module: c.module,
      }))
    : asArray<UnlockedCourseRow>(preview.unlocked_courses);

  const courseNameLookup = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of pendingCourses) map.set(row.course_id, row.name);
    for (const node of evaluated?.course_nodes ?? []) map.set(node.course_id, node.name);
    return map;
  }, [pendingCourses, evaluated]);

  const blockedCourses: BlockedCourseRow[] = evaluated
    ? evaluated.course_nodes
        .filter((node) => node.status === "locked_by_prereq")
        .slice(0, 8)
        .map((node) => ({
          course_id: node.course_id,
          name: node.name,
          credits: node.credits,
          recommended_semester: node.recommended_semester,
          missing_prereqs: node.missing_prereqs,
          missing_prereq_names: node.missing_prereqs.map((pid) => courseNameLookup.get(pid) ?? pid),
        }))
    : asArray<BlockedCourseRow>(preview.blocked_courses);

  function toggleCourse(courseId: string) {
    setLocalChecked((prev) => (prev.includes(courseId) ? prev.filter((id) => id !== courseId) : [...prev, courseId]));
    onToggleCompletedCourse?.(courseId, majorId);
    setStatus({ kind: "idle", message: "" });
  }

  async function recalculate() {
    if (!majorId || loading) return;
    setLoading(true);
    setStatus({ kind: "idle", message: "" });
    try {
      const res = await api.evaluateAcademic({
        major_id: majorId,
        current_semester: currentSemester,
        completed_course_ids: localChecked,
      });
      setEvaluated(res);
      setStatus({
        kind: "saved",
        message:
          localChecked.length === 0
            ? "当前尚未勾选已修课程（已按 0 门已修重新核算学分与先修依赖）。"
            : `已按勾选的 ${localChecked.length} 门课程完成确定性核算：已修 ${res.completed_credits} 学分，尚缺 ${Math.max(
                0,
                Math.round((res.total_credits_required - res.completed_credits) * 100) / 100,
              )} 学分。`,
      });
    } catch (error) {
      setStatus({
        kind: "error",
        message: `学分缺口重算失败：${requestError(error)}`,
      });
    } finally {
      setLoading(false);
    }
  }

  return (
    <article className="artifact-card" data-kind="credit_checklist">
      <header className="artifact-head">
        <div className="artifact-title-row">
          <CheckSquare size={16} className="text-lake shrink-0" aria-hidden="true" />
          <h4>{safeText(proposal.title)}</h4>
        </div>
        <div className="artifact-badges">
          <span className="studio-tag studio-tag-lake">{safeText(majorName)}</span>
          {!planVerified && <span className="studio-tag studio-tag-ginkgo">待核对</span>}
        </div>
      </header>

      {needsInput && (
        <div className="artifact-confirm-box" role="status">
          <AlertTriangle size={14} className="mr-1 inline text-ginkgo" aria-hidden="true" />
          <strong>仅凭年级与专业无法确认修读完成。</strong>请先在下方勾选你已修完的核心课程，再点击「确认勾选并重算缺口」。
        </div>
      )}

      <dl className="artifact-kpi-strip tabular-nums">
        <div>
          <dt>已修学分</dt>
          <dd className="text-pine">{completedCredits}</dd>
        </div>
        <div>
          <dt>毕业总学分</dt>
          <dd>{totalRequired}</dd>
        </div>
        <div>
          <dt>尚缺学分</dt>
          <dd className="text-dongwu">{remainingCredits}</dd>
        </div>
        <div>
          <dt>完成进度</dt>
          <dd className="text-lake">{completionPct}%</dd>
        </div>
      </dl>

      {pendingCourses.length > 0 && (
        <div className="artifact-course-checklist">
          <p className="text-xs font-semibold text-ink-secondary">
            勾选已修课程（已选 {localChecked.length} 门 · 实时同步至培养方案进度）
          </p>
          <div className="artifact-course-grid">
            {pendingCourses.slice(0, 12).map((course) => {
              const checked = checkedSet.has(course.course_id);
              return (
                <label key={course.course_id} className="artifact-course-check" data-checked={checked}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleCourse(course.course_id)}
                  />
                  <span className="min-w-0 flex-1">
                    <strong>{safeText(course.name)}</strong>
                    <small className="block text-ink-muted">
                      第{course.recommended_semester}学期 · {course.credits}学分{course.is_core ? " · 核心" : ""}
                    </small>
                  </span>
                </label>
              );
            })}
          </div>
        </div>
      )}

      <div className="artifact-prereq-columns">
        <div>
          <h5 className="text-xs font-semibold text-pine">当前可修 / 已解锁课程（{unlockedCourses.length}）</h5>
          {unlockedCourses.length === 0 ? (
            <p className="text-xs text-ink-muted">暂无新增解锁课程</p>
          ) : (
            <ul className="mt-1 flex flex-wrap gap-1.5">
              {unlockedCourses.slice(0, 6).map((c) => (
                <li key={c.course_id} className="studio-tag studio-tag-pine">
                  {safeText(c.name)}（{c.credits}分）
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <h5 className="text-xs font-semibold text-dongwu">受先修阻塞课程（{blockedCourses.length}）</h5>
          {blockedCourses.length === 0 ? (
            <p className="text-xs text-ink-muted">当前无先修阻塞课程</p>
          ) : (
            <ul className="mt-1 space-y-1 text-xs text-ink-secondary">
              {blockedCourses.slice(0, 5).map((c) => (
                <li key={c.course_id}>
                  <strong>{safeText(c.name)}</strong> · 缺先修：{c.missing_prereq_names.map((n) => safeText(n)).join("、")}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="artifact-actions">
        <button type="button" className="studio-primary" disabled={loading || !majorId} onClick={() => void recalculate()}>
          <RotateCw size={13} aria-hidden="true" /> {loading ? "正在重算…" : "确认勾选并重算缺口"}
        </button>
        {onOpen && majorId && (
          <button
            type="button"
            className="studio-button"
            onClick={() => onOpen({ view: "courses", id: majorId })}
          >
            打开完整培养方案图谱 <ArrowRight size={13} aria-hidden="true" />
          </button>
        )}
      </div>

      {status.kind !== "idle" && (
        <div className="artifact-status" data-tone={status.kind} role="status">
          <span>{status.message}</span>
          {status.kind === "error" && (
            <button type="button" className="studio-button text-xs" onClick={() => void recalculate()}>
              <RotateCw size={12} aria-hidden="true" /> 重试重算
            </button>
          )}
        </div>
      )}
    </article>
  );
}

/* 4. Idempotent Lab Compare Add Card */
interface ComparePreviewRow {
  id: string;
  label: string;
  advisor_name: string;
  college: string;
  campus: string;
  match_level: string;
  research_directions: string[];
}

function CompareAddArtifactCard({
  proposal,
  recommendedLabs,
}: {
  proposal: ActionProposal;
  recommendedLabs: LabItem[];
}) {
  const labPool = useCompare("labs");
  const rows = asArray<ComparePreviewRow>(proposal.preview?.items);
  const labById = useMemo(() => new Map(recommendedLabs.map((l) => [l.lab_id, l])), [recommendedLabs]);

  const [pendingReplace, setPendingReplace] = useState<CompareItem | null>(null);
  const [feedback, setFeedback] = useState<{ tone: "saved" | "info" | "warn"; message: string } | null>(null);

  function toCompareItem(row: ComparePreviewRow): CompareItem {
    const full = labById.get(row.id);
    if (full) return labCompare(full);
    return {
      id: row.id,
      title: row.label,
      summary: [row.advisor_name, row.college, row.campus].filter(Boolean).join(" · "),
      skills: [],
      projects: row.research_directions ?? [],
      majors: [],
      destinations: [],
    };
  }

  function handleAdd(row: ComparePreviewRow) {
    const item = toCompareItem(row);
    const result = labPool.add(item);
    if (result === "added") {
      setPendingReplace(null);
      setFeedback({
        tone: "saved",
        message: `已将「${safeText(item.title)}」加入课题组 PK 对比托盘。`,
      });
    } else if (result === "exists") {
      setPendingReplace(null);
      setFeedback({
        tone: "info",
        message: `「${safeText(item.title)}」已在 PK 对比中（未重复取消）。`,
      });
    } else {
      setPendingReplace(item);
      setFeedback({
        tone: "warn",
        message: `对比托盘已满（2/2），请选择替换第 1 项或第 2 项以放入「${safeText(item.title)}」。`,
      });
    }
  }

  function handleReplace(slotIndex: 0 | 1) {
    if (!pendingReplace) return;
    const replacedTitle = labPool.items[slotIndex]?.title ?? `第 ${slotIndex + 1} 项`;
    labPool.replaceAt(slotIndex, pendingReplace);
    setFeedback({
      tone: "saved",
      message: `已将第 ${slotIndex + 1} 项（${safeText(replacedTitle)}）替换为「${safeText(pendingReplace.title)}」。`,
    });
    setPendingReplace(null);
  }

  return (
    <article className="artifact-card" data-kind="compare_add">
      <header className="artifact-head">
        <div className="artifact-title-row">
          <Scale size={16} className="text-lake shrink-0" aria-hidden="true" />
          <h4>{safeText(proposal.title)}</h4>
        </div>
        <div className="artifact-badges">
          <span className="studio-tag studio-tag-lake tabular-nums">对比托盘 {labPool.items.length}/2</span>
          <span className="studio-tag studio-tag-pine">幂等加入</span>
        </div>
      </header>
      <p className="artifact-summary">{safeText(proposal.summary)}</p>

      <ul className="artifact-compare-list">
        {rows.map((row) => {
          const inPool = labPool.items.some((item) => item.id === row.id);
          const matchBadge =
            row.match_level === "exact" ? "直接命中" : row.match_level === "adjacent" ? "邻近过渡" : "仅条件匹配";
          return (
            <li key={row.id} className="artifact-compare-row">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <strong className="text-sm text-ink">{safeText(row.label)}</strong>
                  <span className={`studio-tag studio-tag-${row.match_level === "exact" ? "pine" : "ginkgo"}`}>
                    {matchBadge}
                  </span>
                  {inPool && <span className="studio-tag studio-tag-lake">已在对比中</span>}
                </div>
                <p className="text-xs text-ink-muted">
                  {[row.advisor_name, row.college, row.campus].filter(Boolean).map((v) => safeText(v)).join(" · ")}
                </p>
              </div>
              <button type="button" className={inPool ? "studio-button" : "studio-primary"} onClick={() => handleAdd(row)}>
                {inPool ? "已在 PK 对比中" : "加入 PK 对比"}
              </button>
            </li>
          );
        })}
      </ul>

      {pendingReplace && labPool.items.length >= 2 && (
        <div className="artifact-confirm-box" role="alert">
          <p className="text-xs font-medium text-ink">
            对比槽位已满（2/2），请选择要替换的课题组以加入「{safeText(pendingReplace.title)}」：
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="studio-primary text-xs" onClick={() => handleReplace(0)}>
              替换第 1 项 · {safeText(labPool.items[0].title)}
            </button>
            <button type="button" className="studio-primary text-xs" onClick={() => handleReplace(1)}>
              替换第 2 项 · {safeText(labPool.items[1].title)}
            </button>
            <button
              type="button"
              className="studio-button text-xs"
              onClick={() => {
                setPendingReplace(null);
                setFeedback(null);
              }}
            >
              取消
            </button>
          </div>
        </div>
      )}

      {feedback && (
        <div className="artifact-status" data-tone={feedback.tone === "warn" ? "error" : "saved"} role="status">
          <span>{feedback.message}</span>
        </div>
      )}
    </article>
  );
}

/* 5. Competition / Campus Calendar ICS Export Card */
interface IcsPreviewEvent {
  event_id: string;
  title: string;
  month: number;
  occurrence_date: string | null;
  event_kind: "deadline" | "prep_reminder";
  period_label: string;
  source_url: string;
}

function CompetitionIcsArtifactCard({ proposal }: { proposal: ActionProposal }) {
  const preview = proposal.preview ?? {};
  const events = asArray<IcsPreviewEvent>(preview.events);
  const filename = asString(preview.filename, "东吴学途_竞赛与日程提醒.ics");
  const dateNote = asString(
    preview.date_accuracy_note,
    "精确日期标为截止事件，仅有月份的事项按该月 1 日生成筹备提醒；均请以当年正式通知为准。",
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
                  {ev.event_kind === "deadline" ? "精确截止日" : "月份筹备提醒"}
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

/* 6. Whitelist Tool Shortcut Card */
interface ShortcutPreviewRow {
  view: string;
  entity_id: string;
  label: string;
  section_id?: string;
}

function ToolShortcutArtifactCard({
  proposal,
  catalogSets,
  onOpen,
}: {
  proposal: ActionProposal;
  catalogSets: ShortcutCatalogSets;
  onOpen?: (target: ResourceTarget) => void;
}) {
  const rawShortcuts = asArray<ShortcutPreviewRow>(proposal.preview?.shortcuts);
  const { validShortcuts, blockedCount } = useMemo(() => {
    const valid: Array<{ key: string; label: string; target: ResourceTarget }> = [];
    let blocked = 0;
    for (const sc of rawShortcuts) {
      const checked = validateToolShortcut(sc.view, sc.entity_id, catalogSets, {
        label: sc.label,
        sectionId: sc.section_id,
      });
      if (!checked) {
        blocked += 1;
        continue;
      }
      const target = shortcutToResourceTarget(checked);
      if (!target) {
        blocked += 1;
        continue;
      }
      valid.push({
        key: `${checked.view}:${checked.entity_id}:${checked.section_id ?? ""}`,
        label: checked.label,
        target,
      });
    }
    return { validShortcuts: valid, blockedCount: blocked };
  }, [rawShortcuts, catalogSets]);

  if (!validShortcuts.length && blockedCount === 0) return null;

  return (
    <article className="artifact-card" data-kind="tool_shortcut">
      <header className="artifact-head">
        <div className="artifact-title-row">
          <Compass size={16} className="text-indigo shrink-0" aria-hidden="true" />
          <h4>{safeText(proposal.title)}</h4>
        </div>
        <div className="artifact-badges">
          <span className="studio-tag studio-tag-pine">白名单站内校验</span>
        </div>
      </header>
      <p className="artifact-summary">{safeText(proposal.summary)}</p>
      {validShortcuts.length > 0 ? (
        <div className="artifact-actions">
          {validShortcuts.map((item) => (
            <button
              key={item.key}
              type="button"
              className="studio-button"
              onClick={() => onOpen?.(item.target)}
            >
              {safeText(item.label)} <ArrowRight size={14} aria-hidden="true" />
            </button>
          ))}
        </div>
      ) : (
        <p className="text-xs text-ink-muted">未通过白名单校验的跳转目标已被安全拦截。</p>
      )}
      {blockedCount > 0 && (
        <p className="text-xs text-ginkgo" role="status">
          已拦截 {blockedCount} 项非白名单或未核验实体跳转。
        </p>
      )}
    </article>
  );
}

/* Container */
export function ActionArtifactCards({
  proposals,
  answer,
  profile,
  completedCourseIds,
  completedCourseNames = [],
  knownMajorIds = [],
  catalogSetsOverride,
  onToggleCompletedCourse,
  onOpen,
}: {
  proposals: ActionProposal[];
  answer?: Pick<
    AgentTurnResponse,
    | "recommended_labs"
    | "recommended_competitions"
    | "recommended_directions"
    | "recommended_outlets"
    | "matched_companies"
    | "matched_playbook"
  >;
  profile: Profile;
  completedCourseIds?: string[];
  completedCourseNames?: string[];
  knownMajorIds?: string[];
  catalogSetsOverride?: Partial<ShortcutCatalogSets>;
  onToggleCompletedCourse?: (courseId: string, majorId?: string) => void;
  onOpen?: (target: ResourceTarget) => void;
}) {
  const catalogSets = useMemo<ShortcutCatalogSets>(() => {
    const majors = new Set<string>([
      ...(profile.major ? [profile.major] : []),
      ...knownMajorIds,
      ...(catalogSetsOverride?.majors ? Array.from(catalogSetsOverride.majors) : []),
    ]);
    const labs = new Set<string>([
      ...(answer?.recommended_labs ?? []).map((l) => l.lab_id),
      ...(catalogSetsOverride?.labs ? Array.from(catalogSetsOverride.labs) : []),
    ]);
    const competitions = new Set<string>([
      ...(answer?.recommended_competitions ?? []).map((c) => c.comp_id),
      ...(catalogSetsOverride?.competitions ? Array.from(catalogSetsOverride.competitions) : []),
    ]);
    const directions = new Set<string>([
      ...(answer?.recommended_directions ?? []).map((d) => d.direction_id),
      ...(catalogSetsOverride?.directions ? Array.from(catalogSetsOverride.directions) : []),
    ]);
    const outlets = new Set<string>([
      ...(answer?.recommended_outlets ?? []).map((o) => o.outlet_id),
      ...(catalogSetsOverride?.outlets ? Array.from(catalogSetsOverride.outlets) : []),
    ]);
    const companies = new Set<string>([
      ...(answer?.matched_companies ?? []).map((c) => c.company_id),
      ...(catalogSetsOverride?.companies ? Array.from(catalogSetsOverride.companies) : []),
    ]);
    const playbooks = new Set<string>([
      ...(answer?.matched_playbook ? [answer.matched_playbook.playbook_id] : []),
      ...(catalogSetsOverride?.playbooks ? Array.from(catalogSetsOverride.playbooks) : []),
    ]);
    return {
      majors,
      labs,
      competitions,
      directions,
      outlets,
      companies,
      playbooks,
      calendarEvents: catalogSetsOverride?.calendarEvents,
    };
  }, [answer, profile.major, knownMajorIds, catalogSetsOverride]);

  if (!proposals?.length) return null;

  return (
    <section className="advisor-artifacts" aria-label="可执行产物与动作闭环">
      <div className="advisor-subsection-head">
        <h3>可执行产物与动作提议（预览 → 确认 → 执行）</h3>
        <span className="text-xs text-ink-muted">确定性核算 · 未经确认不覆盖个人数据、不外发邮件</span>
      </div>
      <div className="advisor-artifact-grid">
        {proposals.map((proposal) => {
          switch (proposal.kind) {
            case "weekly_plan":
              return (
                <WeeklyPlanArtifactCard
                  key={proposal.proposal_id}
                  proposal={proposal}
                  majorId={profile.major}
                />
              );
            case "outreach_email":
              return (
                <OutreachEmailArtifactCard
                  key={proposal.proposal_id}
                  proposal={proposal}
                  profile={profile}
                  completedCourseNames={completedCourseNames}
                />
              );
            case "credit_checklist":
              return (
                <CreditChecklistArtifactCard
                  key={proposal.proposal_id}
                  proposal={proposal}
                  completedCourseIds={completedCourseIds}
                  onToggleCompletedCourse={onToggleCompletedCourse}
                  onOpen={onOpen}
                />
              );
            case "compare_add":
              return (
                <CompareAddArtifactCard
                  key={proposal.proposal_id}
                  proposal={proposal}
                  recommendedLabs={answer?.recommended_labs ?? []}
                />
              );
            case "competition_ics":
              return <CompetitionIcsArtifactCard key={proposal.proposal_id} proposal={proposal} />;
            case "tool_shortcut":
              return (
                <ToolShortcutArtifactCard
                  key={proposal.proposal_id}
                  proposal={proposal}
                  catalogSets={catalogSets}
                  onOpen={onOpen}
                />
              );
            default:
              return null;
          }
        })}
      </div>
    </section>
  );
}
