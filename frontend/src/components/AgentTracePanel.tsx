"use client";

import { useState, type SyntheticEvent } from "react";
import { api } from "@/lib/api";
import type { AgentStatus, ToolDescriptor } from "@/lib/adapter/agentClient";
import { ACTION_PLUGIN_DESCRIPTORS, type ActionPluginDescriptor } from "@/lib/core/actionProposals";
import type { AgentTurnResponse } from "@/types/api";

const labels: Record<string, string> = {
  guardrail_in: "隐私检查",
  planner: "理解问题",
  hop2_expand: "邻近扩展检索",
  hybrid_rerank: "综合排序",
  synthesizer: "整理建议",
  critic: "核对出处",
  query_major_plan: "培养方案",
  search_labs_hybrid: "课题组",
  search_outlets_hybrid: "岗位",
  search_companies_hybrid: "实习企业",
  search_competitions_hybrid: "竞赛",
  search_grad_programs: "研招目录",
  lookup_policy_clauses: "政策条款",
  check_gpa_and_calendar: "学分与日历",
};

const verdict = {
  passed: "核验通过",
  patched_locally: "已移除未核实内容",
  fallback_evidence: "反查兜底（已改用证据摘要）",
  repaired_by_llm: "已修正",
};

const FALLBACK_TOOL_DESCRIPTORS: ToolDescriptor[] = [
  {
    name: "query_major_plan",
    entity_type: "major",
    title: "培养方案与转专业查证",
    description: "按专业 ID、学期或转专业目标检索苏大 143 个本科专业培养方案与先修依赖。",
    requires_confirmation: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "search_labs_hybrid",
    entity_type: "lab",
    title: "课题组混合检索",
    description: "支持导师点名、技术缩写精确匹配与邻近二跳扩展，按校区/学院过滤 1,105 个课题组。",
    requires_confirmation: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "search_outlets_hybrid",
    entity_type: "outlet",
    title: "细分岗位与 AI 冲击检索",
    description: "检索 306 个细分就业岗位画像、技能要求及 AI 冲击等级。",
    requires_confirmation: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "search_companies_hybrid",
    entity_type: "company",
    title: "长三角实习企业检索",
    description: "按城市与行业检索 235+ 长三角实习企业招聘渠道与通勤提示。",
    requires_confirmation: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "search_competitions_hybrid",
    entity_type: "competition",
    title: "学科竞赛检索",
    description: "按分档（T0–T3）与全国 84 项白名单检索苏大重点学科竞赛与备赛节奏。",
    requires_confirmation: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "search_grad_programs",
    entity_type: "grad",
    title: "苏大研招目录检索",
    description: "检索 227 个苏大研究生招生方向，支持 408 / 自命题与数学等级过滤。",
    requires_confirmation: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "lookup_policy_clauses",
    entity_type: "policy",
    title: "校内政策条款查证",
    description: "查证推免保研、奖助学金、征兵入伍、选调考公与学籍管理原文条款。",
    requires_confirmation: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "check_gpa_and_calendar",
    entity_type: "calendar",
    title: "学分绩点与校园日历查证",
    description: "按月份与年级检索苏大全学年关键节点、选课与办理清单。",
    requires_confirmation: false,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
];

function schemaKeys(schema?: Record<string, unknown>): string[] {
  if (!schema || typeof schema !== "object") return [];
  const props = (schema as { properties?: Record<string, unknown> }).properties;
  return props && typeof props === "object" ? Object.keys(props) : [];
}

export function AgentTracePanel({
  answer,
  initialStatus,
}: {
  answer: AgentTurnResponse;
  initialStatus?: AgentStatus;
}) {
  const audit = answer.grounding_audit;
  const [status, setStatus] = useState<AgentStatus | undefined>(initialStatus);
  const [loaded, setLoaded] = useState(Boolean(initialStatus));

  const toolList: ToolDescriptor[] = status?.tool_descriptors?.length
    ? status.tool_descriptors
    : FALLBACK_TOOL_DESCRIPTORS;
  const actionList: ActionPluginDescriptor[] = status?.action_descriptors?.length
    ? status.action_descriptors
    : ACTION_PLUGIN_DESCRIPTORS;

  function handleToggleContracts(event: SyntheticEvent<HTMLDetailsElement>) {
    if (!event.currentTarget.open || loaded) return;
    setLoaded(true);
    void api
      .agentStatus()
      .then((res) => setStatus(res))
      .catch(() => {
        // Keep built-in contract snapshot when offline probe is unavailable.
      });
  }

  return (
    <details className="agent-trace">
      <summary>
        <span>
          {answer.backend_mode === "offline_hybrid" ? "离线混合检索" : answer.model_used} · 查看检索过程
        </span>
        {answer.action_taken === "call_tools" && (
          <span className="agent-verdict" data-clean={audit.status === "passed"}>
            {verdict[audit.status]} · {audit.critic_latency_ms.toFixed(1)} ms
          </span>
        )}
      </summary>
      <ol className="agent-trace-list">
        {answer.tool_trace.map((s) => {
          const hop2Meta = s.stage === "hop2_expand"
            ? ["expanded_queries", "matches"]
                .map((k) => (Array.isArray(s.arguments_preview?.[k]) ? s.arguments_preview[k].join("、") : ""))
                .filter(Boolean)
                .join(" · ")
            : "";
          return (
            <li key={s.step_index}>
              <strong>{s.stage === "hop2_expand" ? labels.hop2_expand : labels[s.tool_name || s.stage] || s.tool_name}</strong>
              <span>
                {s.summary}
                {s.stage === "tool_exec" && " · " + s.hit_count + " 条"}
                {s.status === "fallback" && " · 已用本地规则"}
              </span>
              <small>{s.latency_ms} ms</small>
              {hop2Meta && <span className="agent-trace-hop2-meta">{hop2Meta}</span>}
            </li>
          );
        })}
      </ol>
      {!!audit.issues.length && (
        <p>
          {answer.backend_mode === "offline_hybrid" &&
            audit.status === "fallback_evidence" &&
            answer.tool_trace.some((s) => s.stage === "synthesizer" && s.status === "ok")
            ? `云端模型已生成回答，但反查护栏核对 ${audit.checked_evidence_count} 条依据时触发兜底（${Array.from(new Set(audit.issues.map((i) => i.action_taken))).join("、")}），已改用离线证据摘要以防幻觉。`
            : `本轮核对了 ${audit.checked_evidence_count} 条依据，${Array.from(new Set(audit.issues.map((i) => i.action_taken))).join("、")}。`}
        </p>
      )}
      <details className="agent-contracts" onToggle={handleToggleContracts}>
        <summary>
          查看已注册插件合同（{toolList.length} 查证 + {actionList.length} 动作）
        </summary>
        <div className="agent-contracts-grid">
          <div>
            <h5>目录查证工具（{toolList.length} · 只读免确认）</h5>
            <ul>
              {toolList.map((tool) => (
                <li key={tool.name}>
                  <div className="agent-contract-head">
                    <code>{tool.name}</code>
                    <span className="studio-tag studio-tag-pine">只读查证</span>
                    <span className="studio-tag studio-tag-neutral">
                      requires_confirmation: {String(Boolean(tool.requires_confirmation))}
                    </span>
                  </div>
                  <p>{tool.title} — {tool.description}</p>
                  {schemaKeys(tool.inputSchema).length > 0 && (
                    <small>参数合同：{schemaKeys(tool.inputSchema).join(" / ")}</small>
                  )}
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h5>可执行动作插件（{actionList.length} · 分级确认）</h5>
            <ul>
              {actionList.map((act) => (
                <li key={act.kind}>
                  <div className="agent-contract-head">
                    <code>{act.kind}</code>
                    <span className={`studio-tag studio-tag-${act.requires_confirmation ? "dongwu" : "lake"}`}>
                      {act.requires_confirmation ? "需用户确认" : "幂等/白名单直达"}
                    </span>
                    <span className="studio-tag studio-tag-neutral">
                      requires_confirmation: {String(act.requires_confirmation)}
                    </span>
                  </div>
                  <p>{act.title} — {act.description}</p>
                  {schemaKeys(act.inputSchema).length > 0 && (
                    <small>参数合同：{schemaKeys(act.inputSchema).join(" / ")}</small>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </details>
    </details>
  );
}
