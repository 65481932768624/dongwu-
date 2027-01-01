"use client";

import { useEffect, useRef, useState } from "react";
import {
  Calendar,
  CheckCircle2,
  Compass,
  ExternalLink,
  FilePlus2,
  HelpCircle,
  ShieldCheck,
  Sparkles,
  X,
  XCircle,
} from "lucide-react";
import type { AgentArtifact, AgentArtifactKind } from "@/types/agentStream";
import type { CourseItem, ModuleGapItem, TransferDiffResult } from "@/types/api";
import { artifactKinds, buildWeeklyPlanIcs, buildWeeklyPlanMarkdown, weeklyTasks } from "@/lib/core/artifactStore";
import type { EligibilityTrackDiagnosis, GpaProjection } from "@/lib/core/gpaEligibility";
import { safeSourceUrl } from "@/lib/privacy";
import type { AgentSession } from "@/lib/state/useAgentSession";
import { AgentMarkdown } from "./AgentMarkdown";
import { CopyButton, exportFile, ReportActions } from "./ArtifactActions";
import { ArtifactDiffView } from "./ArtifactDiffView";
import { DecisionMatrixPanel } from "./DecisionMatrixPanel";

const titles: Record<AgentArtifactKind, string> = {
  weekly_plan: "周计划",
  outreach_email: "套磁信",
  academic_checklist: "学分单",
  gpa_diagnostic: "GPA与资格",
  decision_matrix: "方案权衡",
};
const fullTitles: Record<AgentArtifactKind, string> = {
  weekly_plan: "周行动计划",
  outreach_email: "导师套磁信",
  academic_checklist: "学分核对单",
  decision_matrix: "多方案加权决策矩阵",
  gpa_diagnostic: "GPA 冲刺与四轨资格诊断",
};
const prompts: Record<AgentArtifactKind, string> = {
  weekly_plan: "请根据我们聊到的目标制定每周 6 小时的行动计划，放进任务画布。",
  outreach_email: "请根据对话中的研究方向查证合适的苏大课题组，为我起草一封导师套磁信。缺少经历时留空让我补充。",
  academic_checklist: "请核对我的培养方案和已修课，生成学分核对单，标注先修缺口。",
  decision_matrix: "请比较备选方案并生成加权决策矩阵。",
  gpa_diagnostic: "请用苏大 4.0 绩点公式帮我测算 GPA 冲刺目标并诊断推免、奖学金、转专业与选调四轨资格，生成诊断画布。",
};

interface CanvasProps {
  session: AgentSession;
  major: string;
  completed: string[];
  courses: CourseItem[];
  toggleCourse: (id: string) => void;
  openCourses: (major: string) => void;
}
type PanelProps = { item: AgentArtifact; session: AgentSession; readOnly: boolean };
const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter(v => typeof v === "string") : [];

function buildGpaMarkdown(item: AgentArtifact): string {
  const proj = item.data.gpa_projection as GpaProjection | undefined;
  const tracks = (Array.isArray(item.data.tracks) ? item.data.tracks : []) as EligibilityTrackDiagnosis[];
  const lines = [`# ${item.title}（v${item.version}）`, "", item.summary, ""];
  if (proj?.has_projection) {
    lines.push(
      "## GPA 目标反推",
      `- 当前累计 GPA：${proj.current_gpa?.toFixed(2)}（已修 ${proj.completed_gpa_credits} 学分）`,
      `- 目标累计 GPA：${proj.target_gpa?.toFixed(2)}（剩余 ${proj.remaining_gpa_credits} 学分）`,
      `- 判定：${proj.difficulty}`,
      proj.achievable && proj.required_future_score != null
        ? `- 剩余课程需均绩 ${proj.required_future_gpa?.toFixed(2)}（折合苏大百分制均分约 ${proj.required_future_score} 分）`
        : `- 剩余满绩最高可达 ${proj.max_possible_gpa?.toFixed(2)}`,
      "",
    );
  }
  if (tracks.length) {
    lines.push("## 四轨资格诊断");
    for (const t of tracks) {
      lines.push(`- **${t.title}**（${t.status}）：${t.note}`);
    }
    lines.push("");
  }
  const actions = strings(item.data.priority_actions);
  if (actions.length) {
    lines.push("## 优先行动", ...actions.map((a, i) => `${i + 1}. ${a}`));
  }
  return lines.join("\n");
}

function WeeklyPlan({ item, session, readOnly }: PanelProps) {
  const tasks = weeklyTasks(item);
  const markdown = buildWeeklyPlanMarkdown(item);
  return <>
    <div className="aw-meter">
      <b className="tabular-nums">每周 {String(item.data.total_minutes)} 分钟</b>
      <span className="tabular-nums">已完成 {tasks.filter(t => t.done).length} / {tasks.length}</span>
    </div>
    <h2>{item.title}</h2>
    <p>{String(item.data.focus_summary || item.summary)}</p>
    <div className="aw-checks">{tasks.map((t, i) => {
      const index = t.evidence_id ? item.evidence_ids.indexOf(t.evidence_id) : -1;
      const url = index >= 0 && item.evidence_ids.length === item.source_urls.length && safeSourceUrl(item.source_urls[index]).url;
      return <div className="aw-task" key={i}><label>
        <input type="checkbox" checked={!!t.done} disabled={readOnly} onChange={() => session.toggleWeeklyTaskDone(item.artifact_id, i)} />
        <span><small>{[t.day_hint, t.category].filter(Boolean).join(" · ")}</small>
          <b>{t.title}</b><span>{String(t.deliverable ?? "")}</span></span>
        <strong className="tabular-nums">{t.minutes} 分钟</strong>
      </label>{t.evidence_id && (url ? <a className="aw-cite" target="_blank" rel="noopener noreferrer" href={url}>[{t.evidence_id}]</a>
        : <small>[{t.evidence_id}]</small>)}</div>;
    })}</div>
    <div className="aw-actions">
      <CopyButton value={markdown} label="复制 Markdown" />
      <button type="button" onClick={() => exportFile(markdown, "周行动计划.md", "text/markdown")}>导出 .md</button>
      <button type="button" title="下周起，各日默认 19:00（北京时间）" disabled={!tasks.some(t => t.minutes)}
        onClick={() => exportFile(buildWeeklyPlanIcs(item), "周行动计划.ics", "text/calendar")}><Calendar size={14} />导出 .ics 日历</button>
      <button type="button" disabled={readOnly || session.isStreaming} className="aw-tint"
        onClick={() => session.requestArtifactRevision("请按剩余未完成任务重排本周计划，保留每周总时长并更新画布。")}><Sparkles size={14} />按剩余任务重排</button>
    </div>
    <small>日历按下周安排，每天从北京时间 19:00 开始。</small>
  </>;
}

function Outreach({ item, session, readOnly }: PanelProps) {
  const { data, artifact_id } = item;
  const subject = String(data.subject ?? ""), body = String(data.body ?? "");
  const done = Array.isArray(data.prep_done) ? data.prep_done : [];
  const disabled = readOnly || session.isStreaming;
  return <>
    <small className="aw-safety"><ShieldCheck size={15} />仅草稿 · 人工确认后自行发送，绝不代发</small>
    <h2>{String(data.advisor_name || "待核对导师")}</h2>
    <p>{String(data.lab_name ?? "")}</p>
    <p className="aw-email">{String(data.recipient_email || "请以学院官网公开邮箱为准")}</p>
    <label className="aw-field">主题<input value={subject} readOnly={readOnly}
      onChange={e => session.editOutreachDraft(artifact_id, { subject: e.target.value })} /></label>
    <label className="aw-field">正文<textarea rows={11} value={body} readOnly={readOnly}
      onChange={e => session.editOutreachDraft(artifact_id, { body: e.target.value })} /></label>
    <h3>面试准备清单</h3>
    {strings(data.prep_checklist).map((v, i) => <label className="aw-check" key={i}>
      <input type="checkbox" checked={done.includes(i)} disabled={readOnly} onChange={() =>
        session.editOutreachDraft(artifact_id, { prep_done: done.includes(i) ? done.filter(n => n !== i) : [...done, i] })} />{v}
    </label>)}
    <div className="aw-actions">
      <CopyButton label="一键复制全文" value={subject + "\n\n" + body} />
      <button type="button" disabled={disabled} onClick={() => session.requestArtifactRevision("请把画布中的套磁信语气改得更谦虚诚恳，保留具体经历。")}>语气更谦虚</button>
      <button type="button" disabled={disabled} onClick={() => session.requestArtifactRevision("请在套磁信中补充我做过的项目。若我还没介绍项目，请先追问，不要虚构。")}>补充项目经历</button>
    </div>
  </>;
}

function Academic({ item, session, major, completed, courses, openCourses, toggleCourse, readOnly }: CanvasProps & PanelProps) {
  const d = item.data;
  const same = d.major_id === major;
  const checked = same && !readOnly ? completed : strings(d.completed_course_ids);
  const gaps: ModuleGapItem[] = Array.isArray(d.module_gaps) ? d.module_gaps.filter(Boolean) : [];
  const transfer = d.transfer_diff as TransferDiffResult | undefined;
  const blocked = Array.isArray(d.blocked_courses) ? d.blocked_courses.filter(Boolean) : [];
  const pending = Array.isArray(d.pending_core_courses) ? d.pending_core_courses.filter(Boolean) : [];
  const core: CourseItem[] = same && courses.length ? courses.filter(c => c.is_core) : pending;
  const course = (c: CourseItem) => <label key={String(c.course_id)} className="aw-check">
    <input type="checkbox" disabled={readOnly || !same} checked={checked.includes(c.course_id)} onChange={() => toggleCourse(c.course_id)} />
    {String(c.name)}<small className="tabular-nums">{Number(c.credits)} 学分</small>
  </label>;
  return <>
    <h2>{item.title}</h2>
    <div className="aw-meter">
      <b className="tabular-nums">已修 {Number(d.completed_credits)} / {Number(d.total_credits_required)} 学分</b>
      <span className="tabular-nums">尚缺 {Number(d.remaining_credits)}</span>
    </div>
    <progress aria-label="学分完成度" max={100} value={Number(d.completion_pct) || 0} />
    {!d.plan_verified && <p>请核对入学年份的正式培养方案和先修要求。</p>}
    {!same && <p>当前所选专业与本单不同，请切换到对应专业再勾选。</p>}
    {same && !checked.length && <p>尚未录入课程，请勾选你已修完的课程。</p>}
    {session.creditError && <button type="button" role="alert" onClick={session.retryCredit}>{session.creditError} 点击重试</button>}
    <h3>模块缺口</h3>
    {gaps.map((g, i) => <div key={i} className="aw-meter"><span>{String(g.module_name)}</span><span className="tabular-nums">缺 {Number(g.remaining_credits)} 学分</span></div>)}
    <h3>核心课 · 待修 {pending.length} 门</h3>
    {core.map(course)}
    {same && <details><summary>其他课程</summary>{courses.filter(c => !c.is_core).map(course)}</details>}
    {!!blocked.length && <details open><summary>先修未满足 · {blocked.length} 门</summary>
      {blocked.map(c => <p key={String(c.course_id)}>{String(c.name)} · 先修 {strings(c.missing_prereq_names).join("、")}</p>)}</details>}
    {transfer && <><h3>转入 {String(transfer.target_major_name)}</h3>
      <p>可认定 {Number(transfer.recognized_credits)} 学分，需补修 {Number(transfer.makeup_credits)} 学分</p>
      <p>{strings(transfer.required_makeup_courses).join("、")}</p></>}
    <h3>学业建议与优先行动</h3>
    <AgentMarkdown text={String(d.advisor_notes || "")} />
    {strings(d.priority_actions).map((v, i) => <p key={i}>{i + 1}. {v}</p>)}
    <div className="aw-actions"><button type="button" onClick={() => openCourses(String(d.major_id))}><ExternalLink size={14} />培养方案学分图谱</button></div>
  </>;
}

function GpaDiagnostic({ item, session, readOnly }: PanelProps) {
  const proj = item.data.gpa_projection as GpaProjection | undefined;
  const tracks = (Array.isArray(item.data.tracks) ? item.data.tracks : []) as EligibilityTrackDiagnosis[];
  const disabled = readOnly || session.isStreaming;
  const markdown = buildGpaMarkdown(item);

  const statusTone = (status: EligibilityTrackDiagnosis["status"]) =>
    status === "高度匹配" ? "celadon" : status === "冲刺边缘" ? "gilt" : status === "暂不满足" ? "crimson" : "indigo";

  return <>
    <small className="aw-safety"><ShieldCheck size={14} />确定性苏大 4.0 抛物线公式测算 · 零大模型口算误差</small>
    <h2>{item.title}</h2>
    <p>{item.summary}</p>

    {proj?.has_projection ? (
      <>
        <dl className="aw-gpa-kpis">
          <div data-tone="indigo">
            <dt>当前 GPA</dt>
            <dd className="tabular-nums">{proj.current_gpa?.toFixed(2)}</dd>
            <small>{proj.completed_gpa_credits} 学分</small>
          </div>
          <div data-tone="crimson">
            <dt>目标 GPA</dt>
            <dd className="tabular-nums">{proj.target_gpa?.toFixed(2)}</dd>
            <small>剩余 {proj.remaining_gpa_credits} 学分</small>
          </div>
          <div data-tone="celadon">
            <dt>所需未来均绩</dt>
            <dd className="tabular-nums">{proj.achievable ? proj.required_future_gpa?.toFixed(2) : "超 4.0"}</dd>
            <small>{proj.difficulty}</small>
          </div>
          <div data-tone="gilt">
            <dt>折合百分制均分</dt>
            <dd className="tabular-nums">{proj.required_future_score != null ? `${proj.required_future_score} 分` : "需重修"}</dd>
            <small>满绩上限 {proj.max_possible_gpa?.toFixed(2)}</small>
          </div>
        </dl>

        {!!proj.scenarios?.length && (
          <div className="aw-gpa-scenarios">
            <h3>剩余学分情景推演</h3>
            <div className="aw-scenario-grid">
              {proj.scenarios.map(s => (
                <div key={s.avg_score} className="aw-scenario-tile" data-hit={s.reaches_target}>
                  <span>均分 {s.avg_score}</span>
                  <strong className="tabular-nums">{s.projected_gpa.toFixed(2)}</strong>
                  <small>{s.reaches_target ? "达成目标" : `距目标差 ${(Number(proj.target_gpa) - s.projected_gpa).toFixed(2)}`}</small>
                </div>
              ))}
            </div>
          </div>
        )}
      </>
    ) : (
      <div className="aw-gpa-missing">
        <b>尚未提供完整 GPA 参数</b>
        <p>在对话中补充「{proj?.missing_fields?.join("、") || "当前 GPA、已修学分、剩余学分、目标 GPA"}」，即可精确反推所需均分。</p>
      </div>
    )}

    {!!tracks.length && (
      <div className="aw-track-list">
        <h3>四轨资格确定性诊断</h3>
        {tracks.map(t => (
          <article key={t.track_id} className="aw-track-card" data-tone={statusTone(t.status)}>
            <div className="aw-track-head">
              <b>{t.title}</b>
              <span className="aw-track-status">{t.status}</span>
            </div>
            {t.met.map((m, i) => <p key={"m" + i} className="aw-track-row" data-kind="met"><CheckCircle2 size={13} />{m}</p>)}
            {t.unmet.map((u, i) => <p key={"u" + i} className="aw-track-row" data-kind="unmet"><XCircle size={13} />{u}</p>)}
            {t.unknown.map((k, i) => <p key={"k" + i} className="aw-track-row" data-kind="unknown"><HelpCircle size={13} />待核实：{k}</p>)}
            <small>{t.note}</small>
          </article>
        ))}
      </div>
    )}

    <h3>参谋策略与优先行动</h3>
    <AgentMarkdown text={String(item.data.advisor_notes || "")} />
    {strings(item.data.priority_actions).map((v, i) => <p key={i}>{i + 1}. {v}</p>)}

    <div className="aw-actions">
      <CopyButton value={markdown} label="复制诊断报告" />
      <button type="button" disabled={disabled} className="aw-tint"
        onClick={() => session.requestArtifactRevision("请根据刚才的 GPA 冲刺目标，把提分重点排进我的每周行动计划并更新画布。")}>
        <Sparkles size={14} />转为周冲刺计划
      </button>
      {proj?.has_projection && proj.target_gpa && proj.target_gpa > 1.2 && (
        <button type="button" disabled={disabled}
          onClick={() => session.requestArtifactRevision(`如果我把目标 GPA 调整为 ${Math.max(1.5, Number((proj.target_gpa! - 0.1).toFixed(2)))}，请重新用公式测算并更新 GPA 诊断画布。`)}>
          下调 0.1 重算
        </button>
      )}
    </div>
    <small>{String(item.data.formula_note || "")}</small>
  </>;
}

export function ArtifactCanvasPanel(props: CanvasProps) {
  const { session } = props;
  const { activeArtifactKind: kind, artifactHistory: history, selectedVersions, setCanvasOpen, canvasOpen } = session;
  const stack = history[kind] ?? [];
  const last = stack.at(-1);
  const item = stack.find(a => a.version === selectedVersions[kind]) ?? last;
  const readOnly = item !== last;
  const [diff, setDiff] = useState(false);
  const canDiff = !!item && stack.some(a => a.artifact_id === item.artifact_id && a.version === item.version - 1);
  useEffect(() => { setDiff(false); }, [kind, item?.version, canvasOpen, session.currentSessionId]);
  const close = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!canvasOpen) return;
    const mobile = window.matchMedia?.("(max-width: 980px)");
    const previous = document.activeElement;
    const canvas = close.current?.closest("aside");
    function keyboard(e: KeyboardEvent) {
      if (document.querySelector("dialog[open]")) return;
      if (e.key === "Escape" && !e.defaultPrevented) session.setRightRailMode("closed");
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
  }, [canvasOpen, setCanvasOpen]);

  if (!canvasOpen) return null;
  return <>
    <button type="button" aria-label="收起任务画布" className="aw-scrim" onClick={() => session.setRightRailMode("closed")} />
    <aside className="aw-rail aw-canvas" aria-label="任务画布">
      <div className="aw-tabs">
        {artifactKinds.map(k => (
          <button type="button" key={k} aria-pressed={k === kind} onClick={() => session.setActiveArtifactKind(k)}>
            {titles[k]}{!!(history[k]?.length) && <i />}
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
          <select className="aw-version" aria-label="选择版本" value={item.version}
            onChange={e => session.selectVersion(kind, Number(e.target.value))}>
            {stack.map(a => <option value={a.version} key={a.version}>v{a.version} · {a.revision_note || (a.version === 1 ? "初稿" : "修订稿")}</option>)}
          </select>
          {canDiff && <button type="button" className="aw-diff-toggle" aria-pressed={diff} onClick={() => setDiff(!diff)}>
            {diff ? "返回草稿" : "对比上一版 Diff"}
          </button>}
          <ReportActions session={session} />
        </div>
      )}
      <div className="aw-sheet" key={session.currentSessionId + kind + item?.version}>
        {session.storageWarning && <small role="alert">本机存储不可用，请及时复制或导出。</small>}
        {readOnly && <small className="aw-readonly-tip">正在回看历史版本。切回最新版可继续编辑与修订。</small>}
        {!item ? (
          <div className="aw-blank">
            <span className="aw-blank-icon"><FilePlus2 size={26} /></span>
            <h2>{fullTitles[kind]}</h2>
            <p>在对话中提出需求，或点下方按钮由参谋直接生成并持续迭代版本。</p>
            <button type="button" className="aw-tint" disabled={session.isStreaming} onClick={() => session.requestArtifactRevision(prompts[kind])}>
              <Sparkles size={14} />立即生成{fullTitles[kind]}
            </button>
          </div>
        ) : diff && canDiff ? <ArtifactDiffView stack={stack} version={item.version} />
          : kind === "weekly_plan" ? <WeeklyPlan {...{ item, readOnly, session }} />
          : kind === "outreach_email" ? <Outreach {...{ item, readOnly, session }} />
          : kind === "decision_matrix" ? <DecisionMatrixPanel {...{ item, readOnly, session }} />
          : kind === "gpa_diagnostic" ? <GpaDiagnostic {...{ item, readOnly, session }} />
          : <Academic {...props} item={item} readOnly={readOnly} />}
      </div>
    </aside>
  </>;
}
