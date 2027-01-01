import {
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  Circle,
  CircleAlert,
  FileSearch,
  MinusCircle,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";
import { V22_ARTIFACT_TOOLS, V22_READ_TOOLS, V22_TOOL_LABELS } from "@/lib/core/toolSchemas";
import { academicSkill } from "@/lib/core/academicSkills";
import type {
  AgentChatTurn,
  AgentPlanState,
  AgentPlanStepId,
  AgentPlanStepPayload,
  AgentToolStep,
  CriticReview,
  RedlineAudit,
  RedlineNotice,
} from "@/types/agentStream";

const roles = [
  ["scout", "校本侦察员", "Scout"],
  ["strategist", "学业参谋长", "Strategist"],
  ["critic", "审校官", "Critic"],
] as const;

const PLAN_STEP_ORDER: AgentPlanStepId[] = [
  "plan_context",
  "scout_retrieve",
  "strategist_reason",
  "deliver_canvas",
  "critic_audit",
];

const PLAN_STEP_SHORT: Record<AgentPlanStepId, string> = {
  plan_context: "规划",
  scout_retrieve: "查证",
  strategist_reason: "推理",
  deliver_canvas: "交付",
  critic_audit: "审校",
};

const PLAN_STATE_LABELS: Record<AgentPlanState, string> = {
  pending: "待执行",
  running: "进行中",
  completed: "已完成",
  skipped: "已跳过",
  failed: "未完成",
};

const SCOPE_LABELS: Record<string, string> = {
  competition: "竞赛目录",
  grad: "研招目录",
  outlet: "岗位方向",
  company: "企业目录",
  both: "综合目录",
};

function safePositiveInt(value: unknown, max: number): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= max ? value : null;
}

function countActiveFilters(args: Record<string, unknown>, keys: string[]): number {
  let count = 0;
  for (const key of keys) {
    const val = args[key];
    if (typeof val === "string" && val.trim()) count++;
    else if (typeof val === "number" && Number.isFinite(val)) count++;
    else if (typeof val === "boolean") count++;
    else if (Array.isArray(val) && val.length > 0) count++;
  }
  return count;
}

// Strict per-tool whitelisted preview (ADR-07 §7.2): never serialize raw tool arguments.
export function formatSafeToolPreview(toolName: string, args?: Record<string, unknown>): string {
  if (!args || typeof args !== "object") return "";
  switch (toolName) {
    case "search_suda_labs": {
      const parts = ["课题组检索"];
      const topK = safePositiveInt(args.top_k, 5);
      if (topK) parts.push(`top_k=${topK}`);
      const filters = countActiveFilters(args, ["campus", "college", "expanded_queries"]);
      if (filters) parts.push(`${filters} 项筛选条件`);
      return parts.join(" · ");
    }
    case "query_major_plan": {
      const parts = ["培养方案查证"];
      const sem = safePositiveInt(args.current_semester, 10);
      if (sem) parts.push(`第 ${sem} 学期`);
      if (typeof args.target_transfer_major_id === "string" && args.target_transfer_major_id.trim()) {
        parts.push("含转专业对比");
      }
      return parts.join(" · ");
    }
    case "lookup_suda_policies": {
      const parts = ["校本政策查证"];
      const filters = countActiveFilters(args, ["month", "grade"]);
      if (filters) parts.push(`${filters} 项限定条件`);
      return parts.join(" · ");
    }
    case "search_competitions_and_grad": {
      const scope = typeof args.scope === "string" && SCOPE_LABELS[args.scope] ? SCOPE_LABELS[args.scope] : "竞赛与研招";
      const parts = [scope];
      const topK = safePositiveInt(args.top_k, 5);
      if (topK) parts.push(`top_k=${topK}`);
      const filters = countActiveFilters(args, ["tier", "uses_408"]);
      if (filters) parts.push(`${filters} 项筛选条件`);
      return parts.join(" · ");
    }
    case "search_career_and_companies": {
      const scope = typeof args.scope === "string" && SCOPE_LABELS[args.scope] ? SCOPE_LABELS[args.scope] : "就业与企业";
      const parts = [scope];
      const topK = safePositiveInt(args.top_k, 5);
      if (topK) parts.push(`top_k=${topK}`);
      const filters = countActiveFilters(args, ["city"]);
      if (filters) parts.push(`${filters} 项筛选条件`);
      return parts.join(" · ");
    }
    case "upsert_weekly_plan": {
      const taskCount = Array.isArray(args.tasks) ? args.tasks.length : 0;
      return taskCount > 0 ? `结构化周计划 · ${taskCount} 项任务` : "更新周行动计划草稿";
    }
    case "draft_outreach_email":
      return "生成待确认草稿";
    case "build_academic_checklist":
      return "按已修课程核算学分与先修缺口";
    case "evaluate_gpa_and_eligibility":
      return "已提供必要计算参数";
    case "request_student_clarification":
    case "build_decision_matrix":
    default:
      return "";
  }
}

export interface CriticReviewProps {
  review: CriticReview;
}

export function CriticReviewCard({ review }: CriticReviewProps) {
  const semantic = review.semantic_status;
  const incomplete = semantic
    ? review.status === "skipped" || semantic === "timeout" || semantic === "unavailable" || semantic === "failed"
    : review.status === "skipped" || review.notes.some(n => /语义复核未完成|复核超时/.test(n));
  const passed = review.status === "passed" && review.deterministic_checks.length > 0 && !incomplete;

  let subtitle: string;
  if (semantic === "timeout") subtitle = "语义复核超时 · 保留确定性规则核验";
  else if (semantic === "unavailable") subtitle = "仅确定性规则核验（语义复核暂不可用）";
  else if (semantic === "failed") subtitle = "自动语义复核未完成 · 保留规则核验";
  else if (incomplete) subtitle = "自动语义复核未完成";
  else if (passed && semantic === "not_required") subtitle = "仅确定性规则核验 · 已通过";
  else if (passed && semantic === "completed") subtitle = "确定性规则与语义复核已通过";
  else if (passed) subtitle = "确定性硬校验已通过";
  else subtitle = "审校提示 / 风险补漏";

  return (
    <details className="aw-critic" data-passed={passed} open={!passed}>
      <summary>
        {passed ? <ShieldCheck size={16} /> : <ShieldAlert size={16} />}
        <b>审校官复核</b>
        <span>{subtitle}</span>
        <ChevronDown size={14} />
      </summary>
      {!!review.deterministic_checks.length && (
        <p>已执行规则核验 · {review.deterministic_checks.join("、")}</p>
      )}
      {review.notes.map((note, i) => <p key={i}>{note}</p>)}
      <small className="tabular-nums">复核用时 {Math.round(review.latency_ms)} ms</small>
    </details>
  );
}

function PlanStepIcon({ state }: { state: AgentPlanState }) {
  if (state === "completed") return <CheckCircle2 size={13} />;
  if (state === "running") return <i className="aw-pulse" />;
  if (state === "failed") return <XCircle size={13} />;
  if (state === "skipped") return <MinusCircle size={13} />;
  return <Circle size={13} />;
}

function PlanChecklist({ steps }: { steps: AgentPlanStepPayload[] }) {
  if (!steps.length) return null;
  const byId = new Map(steps.map(s => [s.step_id, s]));
  const ordered = PLAN_STEP_ORDER.flatMap(id => (byId.has(id) ? [byId.get(id)!] : []));
  if (!ordered.length) return null;

  return (
    <ol className="aw-plan-strip" aria-label="实时执行计划">
      {ordered.map(step => (
        <li key={step.step_id} data-state={step.state} title={step.detail || step.label}>
          <div className="aw-plan-step-head">
            <PlanStepIcon state={step.state} />
            <b>{PLAN_STEP_SHORT[step.step_id] || step.label}</b>
            <span className="aw-plan-state">{PLAN_STATE_LABELS[step.state]}</span>
            {typeof step.elapsed_ms === "number" && step.elapsed_ms > 0 && (
              <small className="tabular-nums">{Math.round(step.elapsed_ms)}ms</small>
            )}
          </div>
          {step.detail && <p className="aw-plan-detail">{step.detail}</p>}
        </li>
      ))}
    </ol>
  );
}

function AnalysisProcessSummary({ turn, live }: { turn: AgentChatTurn; live: boolean }) {
  const planSteps = turn.planSteps ?? [];
  const toolSteps = turn.steps ?? [];
  if (!planSteps.length && !toolSteps.length && !turn.criticReview) return null;

  const okTools = toolSteps.filter(s => s.status === "ok").length;
  const verifiedEvidence = turn.evidence.filter(e => e.confidence_status === "已核实").length;
  const completedPlans = planSteps.filter(s => s.state === "completed").length;
  const artifactsCount = turn.artifactRefs?.length ?? 0;

  return (
    <details className="aw-analysis-summary">
      <summary>
        <FileSearch size={14} />
        <span>分析与查证过程</span>
        <small className="tabular-nums">
          {live ? "执行中" : `工具 ${okTools}/${toolSteps.length} · 证据 ${turn.evidence.length} 条`}
        </small>
        <ChevronDown size={13} className="aw-steps-caret" />
      </summary>
      <div className="aw-analysis-body">
        <ul>
          {planSteps.length > 0 && (
            <li>
              执行计划：已完成 {completedPlans} / {planSteps.length} 个阶段（
              {planSteps.map(s => `${PLAN_STEP_SHORT[s.step_id] || s.label}：${PLAN_STATE_LABELS[s.state]}`).join(" → ")}）
            </li>
          )}
          <li>
            校本查证：本轮调用 {toolSteps.length} 次原生工具，获取 {turn.evidence.length} 条校本依据（其中已核实 {verifiedEvidence} 条）。
          </li>
          {artifactsCount > 0 && (
            <li>画布产物：已交付或更新 {artifactsCount} 份结构化草稿。</li>
          )}
          {turn.criticReview ? (
            <li>
              审校状态：{turn.criticReview.semantic_status === "completed"
                ? "已完成确定性规则与语义复核"
                : "已执行确定性规则核验"}（{turn.criticReview.deterministic_checks.length} 项硬规则）。
            </li>
          ) : (
            <li>审校状态：{turn.audit ? "已完成基础红线与出处规则核验" : live ? "等待进入审校阶段" : "本轮未触发独立审校官"}。</li>
          )}
        </ul>
      </div>
    </details>
  );
}

export interface TimelineProps {
  turn: AgentChatTurn;
  context?: AgentChatTurn["context"];
  live: boolean;
}

export function ToolStepTimeline({ turn, context, live }: TimelineProps) {
  const skill = academicSkill(context?.active_skill_id);
  const handoffs = turn.handoffs ?? [];
  const deep = context?.collaboration_mode === "deep_multi_agent" || handoffs.length > 0;
  const planSteps = turn.planSteps ?? [];

  return (
    <>
      {skill && (
        <div className="aw-skill-path">
          <b>{skill.command}</b>
          {skill.tools.map(name => V22_TOOL_LABELS[name] ?? name).join(" → ")}
        </div>
      )}
      <PlanChecklist steps={planSteps} />
      {deep && (
        <ol className="aw-relay" aria-label="三角色协同接力">
          {roles.map(([role, title, name]) => {
            const event = handoffs.filter(h => h.role === role).at(-1);
            const skipped = event?.state === "skipped" || (role === "critic" && turn.criticReview?.status === "skipped");
            const finished = !skipped && (event?.state === "completed"
              || (role === "strategist" && handoffs.some(h => h.role === "critic"))
              || (role === "critic" && !!turn.criticReview));
            const state = skipped ? "已跳过" : finished ? "已完成"
              : event && live ? "进行中" : live ? "等待中" : event ? "已暂停" : "未执行";
            return (
              <li key={role} data-state={state} title={event?.summary}>
                <small>{name} · {state}</small>
                <b>{title}</b>
              </li>
            );
          })}
        </ol>
      )}
      <ToolSteps steps={turn.steps} audited={!!turn.audit} waiting={!!turn.clarification} />
      <AnalysisProcessSummary turn={turn} live={live} />
      {turn.criticReview && <CriticReviewCard review={turn.criticReview} />}
    </>
  );
}

function ToolSteps({ steps, audited, waiting }: { steps: AgentToolStep[]; audited: boolean; waiting: boolean }) {
  if (!steps.length) return null;
  const running = steps.find(s => s.status === "running");
  const errors = steps.filter(s => s.status === "error").length;
  const totalMs = Math.round(steps.reduce((sum, s) => sum + (s.latency_ms ?? 0), 0));
  const hasRag = steps.some(s => V22_READ_TOOLS.has(s.tool_name));
  const hasArtifact = steps.some(s => V22_ARTIFACT_TOOLS.has(s.tool_name));
  const label = (s: AgentToolStep) => V22_TOOL_LABELS[s.tool_name] || s.tool_name;
  const summary = steps.map(s => label(s) + (s.status === "error" ? "失败" :
    s.summary?.startsWith("v") ? " " + s.summary.split(" ")[0] : `（${s.hit_count ?? 0} 条）`)).join(" · ");

  const stages = [
    { key: "intent", text: "意图编排", state: "done" },
    ...(hasRag ? [{ key: "rag", text: "校本 RAG 查证", state: running && V22_READ_TOOLS.has(running.tool_name) ? "active" : "done" }] : []),
    ...(hasArtifact ? [{ key: "art", text: "确定性画布交付", state: running && V22_ARTIFACT_TOOLS.has(running.tool_name) ? "active" : "done" }] : []),
    ...(audited ? [{ key: "audit", text: "红线审校", state: "done" }] : []),
  ];

  return (
    <details className="aw-steps" data-running={Boolean(running)}>
      <summary title={summary}>
        {running ? <i className="aw-pulse" /> : errors ? <CircleAlert size={15} /> : <CheckCheck size={15} />}
        <span className="aw-steps-title">
          {running
            ? `正在${label(running)}…`
            : `${waiting ? "澄清条件" : errors || !audited ? "已执行" : "工作流完成"} · ${steps.length} 步操作`}
        </span>
        <span className="aw-stage-pills" aria-hidden="true">
          {stages.map(st => (
            <em key={st.key} data-state={st.state}>{st.text}</em>
          ))}
        </span>
        {!running && totalMs > 0 && <small className="tabular-nums">{totalMs} ms</small>}
        <ChevronDown size={13} className="aw-steps-caret" />
      </summary>
      <ol className="aw-steps-list">
        {steps.map(s => {
          const safePreview = formatSafeToolPreview(s.tool_name, s.arguments);
          return (
            <li key={s.step_index} data-status={s.status}>
              <div className="aw-step-head">
                <b>{s.step_index}. {label(s)}</b>
                <small className="tabular-nums">
                  {s.status === "running"
                    ? "执行中…"
                    : (s.status === "ok" ? "已完成" : "未完成") + ` · ${Math.round(s.latency_ms ?? 0)} ms`}
                </small>
              </div>
              {safePreview && <code className="aw-step-preview">{safePreview}</code>}
              {s.summary && <p>{s.summary}</p>}
            </li>
          );
        })}
      </ol>
    </details>
  );
}

export interface AuditBadgeProps {
  audit?: RedlineAudit;
  notices: RedlineNotice[];
  sourceCount: number;
}

export function RedlineAuditBadge({ audit, notices, sourceCount }: AuditBadgeProps) {
  const effectiveNotices = audit?.notices?.length ? audit.notices : notices;
  const status = audit?.status ?? (effectiveNotices.length ? "sanitized" : "passed");
  const passed = status === "passed" && !effectiveNotices.length;

  return (
    <details className="aw-audit-badge" data-status={passed ? "passed" : status}>
      <summary>
        {passed ? <ShieldCheck size={14} /> : <ShieldAlert size={14} />}
        <span>
          {passed
            ? `本轮规则核验未发现异常 · 校本溯源 ${sourceCount} 条`
            : `安全红线已自动修正 ${effectiveNotices.length} 处 · 详情`}
        </span>
        <ChevronDown size={12} />
      </summary>
      <div className="aw-audit-panel">
        <div className="aw-audit-checks">
          <span><Sparkles size={12} />个人隐私脱敏：规则已核验</span>
          <span><Sparkles size={12} />商业薪资红线：规则已核验</span>
          <span><Sparkles size={12} />官方域名与公开邮箱：规则已核验</span>
          <span><Sparkles size={12} />无保研/免修承诺：{status === "warning" ? "已追加提醒" : "规则已核验"}</span>
        </div>
        {effectiveNotices.length > 0 && (
          <ul className="aw-audit-notices">
            {effectiveNotices.map((n, idx) => (
              <li key={idx}><b>{n.action_taken}</b>：{n.message}</li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}
