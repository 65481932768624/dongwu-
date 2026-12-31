import { CheckCheck, ChevronDown, CircleAlert, ShieldAlert, ShieldCheck, Sparkles } from "lucide-react";
import { V22_ARTIFACT_TOOLS, V22_READ_TOOLS, V22_TOOL_LABELS } from "@/lib/core/toolSchemas";
import type { AgentToolStep, RedlineAudit, RedlineNotice } from "@/types/agentStream";

export function ToolStepTimeline({ steps }: { steps: AgentToolStep[] }) {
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
    { key: "audit", text: "红线审校", state: running ? "pending" : "done" },
  ];

  return (
    <details className="aw-steps" data-running={Boolean(running)}>
      <summary title={summary}>
        {running ? <i className="aw-pulse" /> : errors ? <CircleAlert size={15} /> : <CheckCheck size={15} />}
        <span className="aw-steps-title">
          {running
            ? `正在${label(running)}…`
            : `${errors ? "已执行" : "工作流完成"} · ${steps.length} 步操作`}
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
