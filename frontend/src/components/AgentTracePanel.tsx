import type { AgentTurnResponse } from "@/types/api";

const labels: Record<string,string> = {
  guardrail_in:"隐私检查", planner:"理解问题", hop2_expand:"邻近扩展检索", hybrid_rerank:"综合排序", synthesizer:"整理建议", critic:"核对出处",
  query_major_plan:"培养方案", search_labs_hybrid:"课题组", search_outlets_hybrid:"岗位",
  search_companies_hybrid:"实习企业", search_competitions_hybrid:"竞赛", search_grad_programs:"研招目录",
  lookup_policy_clauses:"政策条款", check_gpa_and_calendar:"学分与日历",
};
const verdict = { passed:"核验通过", patched_locally:"已移除未核实内容", fallback_evidence:"已改用证据摘要", repaired_by_llm:"已修正" };

export function AgentTracePanel({ answer }: { answer: AgentTurnResponse }) {
  const audit = answer.grounding_audit;
  return <details className="agent-trace">
    <summary>
      <span>{answer.backend_mode === "offline_hybrid" ? "离线混合检索" : answer.model_used} · 查看检索过程</span>
      {answer.action_taken === "call_tools" && <span className="agent-verdict" data-clean={audit.status === "passed"}>
        {verdict[audit.status]} · {audit.critic_latency_ms.toFixed(1)} ms
      </span>}
    </summary>
    <ol>{answer.tool_trace.map(s => <li key={s.step_index}>
      <strong>{s.stage === "hop2_expand" ? labels.hop2_expand : labels[s.tool_name || s.stage] || s.tool_name}</strong>
      <span>{s.summary}{s.stage === "tool_exec" && " · "+s.hit_count+" 条"}{s.status === "fallback" && " · 已用本地规则"}</span>
      {s.stage === "hop2_expand" && <span>
        {["expanded_queries","matches"].map(k => Array.isArray(s.arguments_preview?.[k]) ?
          s.arguments_preview[k].join("、") : "").filter(Boolean).join(" · ")}
      </span>}
      <small>{s.latency_ms} ms</small>
    </li>)}</ol>
    {!!audit.issues.length && <p>本轮核对了 {audit.checked_evidence_count} 条依据，{Array.from(new Set(audit.issues.map(i => i.action_taken))).join("、")}。</p>}
  </details>;
}
