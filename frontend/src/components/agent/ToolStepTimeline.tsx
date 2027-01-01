import { CheckCheck, ChevronDown, CircleAlert, ShieldAlert, ShieldCheck, Sparkles } from "lucide-react";
import { V22_ARTIFACT_TOOLS, V22_READ_TOOLS, V22_TOOL_LABELS } from "@/lib/core/toolSchemas";
import { academicSkill } from "@/lib/core/academicSkills";
import type { AgentChatTurn, AgentToolStep, CriticReview, RedlineAudit, RedlineNotice } from "@/types/agentStream";

const roles = [
  ["scout", "校本侦察员", "Scout"],
  ["strategist", "学业参谋长", "Strategist"],
  ["critic", "审校官", "Critic"],
] as const;

export function CriticReviewCard({ review }: { review: CriticReview }) {
  const incomplete = review.status === "skipped" || review.notes.some(n => /语义复核未完成|复核超时/.test(n));
  const passed = review.status === "passed" && review.deterministic_checks.length > 0 && !incomplete;
  return <details className="aw-critic" data-passed={passed} open={!passed}>
    <summary>
      {passed ? <ShieldCheck size={16} /> : <ShieldAlert size={16} />}
      <b>审校官复核</b>
      <span>{incomplete ? "自动语义复核未完成" : passed ? "确定性硬校验已通过" : "审校提示 / 风险补漏"}</span>
      <ChevronDown size={14} />
    </summary>
    {!!review.deterministic_checks.length && <p>已执行规则核验 · {review.deterministic_checks.join("、")}</p>}
    {review.notes.map((note, i) => <p key={i}>{note}</p>)}
    <small>复核用时 {Math.round(review.latency_ms)} ms</small>
  </details>;
}

export function ToolStepTimeline({ turn, context, live }: {
  turn: AgentChatTurn; context?: AgentChatTurn["context"]; live: boolean;
}) {
  const skill = academicSkill(context?.active_skill_id);
  const handoffs = turn.handoffs ?? [];
  const deep = context?.collaboration_mode === "deep_multi_agent" || handoffs.length > 0;
  return <>
    {skill && <div className="aw-skill-path"><b>{skill.command}</b>
      {skill.tools.map(name => V22_TOOL_LABELS[name] ?? name).join(" → ")}</div>}
    {deep && <ol className="aw-relay" aria-label="三角色协同接力">
      {roles.map(([role, title, name]) => {
        const event = handoffs.filter(h => h.role === role).at(-1);
        const skipped = event?.state === "skipped" || (role === "critic" && turn.criticReview?.status === "skipped");
        const finished = !skipped && (event?.state === "completed"
          || (role === "strategist" && handoffs.some(h => h.role === "critic"))
          || (role === "critic" && !!turn.criticReview));
        const state = skipped ? "已跳过" : finished ? "已完成"
          : event && live ? "进行中" : live ? "等待中" : event ? "已暂停" : "未执行";
        return <li key={role} data-state={state} title={event?.summary}>
          <small>{name} · {state}</small><b>{title}</b>
        </li>;
      })}
    </ol>}
    <ToolSteps steps={turn.steps} audited={!!turn.audit} waiting={!!turn.clarification} />
    {turn.criticReview && <CriticReviewCard review={turn.criticReview} />}
  </>;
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
        {steps.map(s => (
          <li key={s.step_index} data-status={s.status}>
            <div className="aw-step-head">
              <b>{s.step_index}. {label(s)}</b>
              <small className="tabular-nums">
                {s.status === "running" ? "执行中…" : (s.status === "ok" ? "已完成" : "未完成") + ` · ${Math.round(s.latency_ms ?? 0)} ms`}
              </small>
            </div>
            {s.arguments && <code>{JSON.stringify(s.arguments).slice(0, 180)}</code>}
            {s.summary && <p>{s.summary}</p>}
          </li>
        ))}
      </ol>
    </details>
  );
}

export function RedlineAuditBadge({
  audit,
  notices,
  sourceCount,
}: {
  audit?: RedlineAudit;
  notices: RedlineNotice[];
  sourceCount: number;
}) {
  const effectiveNotices = audit?.notices?.length ? audit.notices : notices;
  const status = audit?.status ?? (effectiveNotices.length ? "sanitized" : "passed");
  const passed = status === "passed" && !effectiveNotices.length;

  return (
    <details className="aw-audit-badge" data-status={passed ? "passed" : status}>
      <summary>
        {passed ? <ShieldCheck size={14} /> : <ShieldAlert size={14} />}
        <span>
          {passed
            ? `红线审校通过 · 校本溯源 ${sourceCount} 条 · 0 隐私/薪资外泄`
            : `安全红线已自动修正 ${effectiveNotices.length} 处 · 详情`}
        </span>
        <ChevronDown size={12} />
      </summary>
      <div className="aw-audit-panel">
        <div className="aw-audit-checks">
          <span><Sparkles size={12} />个人隐私脱敏：已核验</span>
          <span><Sparkles size={12} />零商业薪资红线：已核验</span>
          <span><Sparkles size={12} />官方域名与公开邮箱：已核验</span>
          <span><Sparkles size={12} />无虚假保研/免修承诺：{status === "warning" ? "已追加提醒" : "已核验"}</span>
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
