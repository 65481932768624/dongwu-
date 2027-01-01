"use client";

import { useEffect, useState } from "react";
import { Download, Layers, Play, ShieldCheck, Sparkles, X } from "lucide-react";
import type { AgentArtifactKind, AgentBackendMode, AgentTaskLaunch } from "@/types/agentStream";
import { api } from "@/lib/api";
import { usesServerAgent } from "@/lib/adapter/agentClient";
import { browserAgentMode } from "@/lib/adapter/agentStreamClient";
import { ACADEMIC_SKILLS } from "@/lib/core/academicSkills";
import { buildSanitizedAudit, serializeSanitizedAudit } from "@/lib/core/agentAuditExport";
import { artifactKinds } from "@/lib/core/artifactStore";
import { V22_ARTIFACT_TOOLS, V22_OPENAI_TOOLS, V22_READ_TOOLS, V22_TOOL_LABELS } from "@/lib/core/toolSchemas";
import { loadSessionLlmConfig } from "@/lib/llmClient";
import type { AgentSession } from "@/lib/state/useAgentSession";
import { Modal } from "../WorkspaceUI";
import { exportFile } from "./ArtifactActions";
import { ENGINE_MODE_LABELS } from "./agentUiTypes";

type TransparencyTab = "capabilities" | "compliance" | "scenarios";

const CANVAS_LABELS: Record<AgentArtifactKind, string> = {
  weekly_plan: "周行动计划（分钟守恒 + .ics）",
  outreach_email: "导师套磁信（核验邮箱 · 仅草稿）",
  academic_checklist: "学分核对单（先修 DAG + 转专业差额）",
  gpa_diagnostic: "GPA 冲刺与四轨资格诊断",
  decision_matrix: "多方案加权决策矩阵",
};

const FIVE_PATHS = [
  { name: "路径 1 · 提示词设计", detail: "分层防注入指令 + 8 大声明式 /技能工作流 + 封闭长期记忆注入边界" },
  { name: "路径 2 · 工作流编排", detail: "有界 ReAct（≤3 轮工具 + 1 轮汇总）+ 主动澄清中断恢复 + 5 阶段实时执行计划" },
  { name: "路径 3 · 知识库构建", detail: "61 份数据及索引 JSON · 2,695 条检索文档 · 本轮绑定 [E#] 溯源浮卡" },
  { name: "路径 4 · 插件调用", detail: "11 项三端同步原生工具（5 只读查证 + 1 主动澄清 + 5 确定性产物引擎）" },
  { name: "路径 5 · 多智能体协同", detail: "并行 Scout 校本侦察员 → Strategist 学业参谋长 → Critic 审校官三角色接力" },
];

export const DEMO_SCENARIOS: ReadonlyArray<{
  id: string;
  title: string;
  subtitle: string;
  verifiable: string;
  task: AgentTaskLaunch;
}> = [
  {
    id: "clarify_weekly_plan",
    title: "剧本 ① · 模糊目标 → 主动澄清 → 周计划 → 时间缩减",
    subtitle: "展示主动澄清卡、约束继承、周计划分钟守恒与任意版本 Diff",
    verifiable: "可验证：澄清约束生效、周计划画布生成、后续可缩短时间并查看 Diff 与恢复版本",
    task: {
      message: "【演示示例】我大二想为将来升学和科研早点做准备，但还不确定每周能抽多少时间、先主攻哪块，请先通过澄清卡确认关键条件，再为我排定行动周计划。",
      active_skill_id: null,
      collaboration_mode: "fast",
      pinned_entities: [],
    },
  },
  {
    id: "deep_decision_matrix",
    title: "剧本 ② · 多方案决策 → 三角色深度协同 → 权重重排",
    subtitle: "展示 Scout 并行查证 + Strategist 推理 + Critic 审校官与可调权重矩阵",
    verifiable: "可验证：三角色状态接力、校本 [E#] 溯源浮卡、画布内拖动权重确定性重排",
    task: {
      message: "【演示示例】请结合我的专业与苏大校内政策，使用加权决策矩阵对比保研、考研与直接就业三条路径，明确假设、代价、风险与核验依据，不预测录取概率。",
      active_skill_id: "decision_compare",
      collaboration_mode: "deep_multi_agent",
      pinned_entities: [],
    },
  },
  {
    id: "gpa_credit_simulation",
    title: "剧本 ③ · 虚构成绩示例 → 学分排雷 + GPA 情景推演",
    subtitle: "展示苏大 4.0 抛物线公式反推、四轨资格诊断与本地滑块实时推演",
    verifiable: "可验证：确定性数学公式计算、四轨资格核查、画布内 75–98 分本地情景估算滑块",
    task: {
      message: "【虚构演示示例】假设我当前累计 GPA 3.40、已修计绩学分 45、剩余计绩学分 40、无挂科、六级 510 分，目标冲刺 3.65 争取推免与校奖，请用苏大 4.0 公式做 GPA 反推与四轨资格诊断，并放入诊断画布。",
      active_skill_id: "baoyan_checkup",
      collaboration_mode: "deep_multi_agent",
      pinned_entities: [],
    },
  },
];

export interface AgentTransparencyModalProps {
  open: boolean;
  session: AgentSession;
  onClose: () => void;
  onNavigateAgent?: () => void;
}

export function AgentTransparencyModal({
  open,
  session,
  onClose,
  onNavigateAgent,
}: AgentTransparencyModalProps) {
  const [tab, setTab] = useState<TransparencyTab>("capabilities");
  const [ragMeta, setRagMeta] = useState<{ document_count: number; vector_mode: string } | null>(null);
  const [probedMode, setProbedMode] = useState<AgentBackendMode | null>(null);
  const [exportedNote, setExportedNote] = useState("");

  useEffect(() => {
    if (!open) return;
    let alive = true;
    const cfg = loadSessionLlmConfig();
    setProbedMode(null);
    void api.getRagMeta()
      .then(meta => { if (alive) setRagMeta({ document_count: meta.document_count, vector_mode: meta.vector_mode }); })
      .catch(() => undefined);
    if (process.env.NEXT_PUBLIC_STATIC_DEMO !== "1" && usesServerAgent(cfg)) {
      void api.agentStatus(true)
        .then(status => { if (alive && status.backend_mode) setProbedMode(status.backend_mode); })
        .catch(() => undefined);
    }
    return () => { alive = false; };
  }, [open]);

  useEffect(() => {
    if (!exportedNote) return;
    const timer = setTimeout(() => setExportedNote(""), 4000);
    return () => clearTimeout(timer);
  }, [exportedNote]);

  if (!open) return null;

  const audit = buildSanitizedAudit(session.turns);
  const lastAssistant = [...session.turns].reverse().find(t => t.role === "assistant");
  const cfg = loadSessionLlmConfig();
  const configuredMode: AgentBackendMode =
    process.env.NEXT_PUBLIC_STATIC_DEMO !== "1" && usesServerAgent(cfg) && probedMode
      ? probedMode
      : browserAgentMode(cfg);
  const readTools = V22_OPENAI_TOOLS.filter(t => V22_READ_TOOLS.has(t.function.name));
  const artifactTools = V22_OPENAI_TOOLS.filter(t => V22_ARTIFACT_TOOLS.has(t.function.name));
  const clarifyTool = V22_OPENAI_TOOLS.find(t => t.function.name === "request_student_clarification");
  const enabledFacts = session.longTermMemory.enabled
    ? session.longTermMemory.facts.filter(f => f.enabled).length
    : 0;
  const redactionCategories = Array.from(
    new Set(session.turns.flatMap(t => t.redaction?.categories ?? [])),
  );
  const docCountText = (ragMeta?.document_count ?? 2695).toLocaleString();
  const vectorModeText = ragMeta?.vector_mode || "deterministic_concept_512";
  const scenarioDisabled = session.isStreaming || Boolean(session.pendingClarification);

  function handleExportAudit() {
    const json = serializeSanitizedAudit(session.turns);
    exportFile(json, "soopath-sanitized-audit-v25.json", "application/json");
    setExportedNote(`已导出脱敏审计包（${audit.turn_count} 轮，schema ${audit.schema_version}，零个人隐私与原文）。`);
  }

  function handleLaunchScenario(task: AgentTaskLaunch) {
    if (scenarioDisabled) return;
    onClose();
    onNavigateAgent?.();
    if (window.matchMedia?.("(max-width: 1180px)").matches) session.setRightRailMode("closed");
    void session.launchTask(task);
  }

  return (
    <Modal open={open} wide label="透明舱 · 架构与合规" onClose={onClose}>
      <div className="aw-transparency">
        <div className="aw-meter aw-drawer-head">
          <div className="aw-drawer-title">
            <Layers size={18} />
            <div>
              <h2>透明舱 · 智能体架构与合规实况</h2>
              <small>61 份数据及索引 JSON · {docCountText} 条检索文档 · {V22_OPENAI_TOOLS.length} 项原生工具</small>
            </div>
          </div>
          <button type="button" className="aw-icon-btn" aria-label="关闭透明舱" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="aw-trans-tabs" role="tablist" aria-label="透明舱分类">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "capabilities"}
            onClick={() => setTab("capabilities")}
          >
            五大路径与能力实况
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "compliance"}
            onClick={() => setTab("compliance")}
          >
            合规脱敏与数智学工对接
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "scenarios"}
            onClick={() => setTab("scenarios")}
          >
            一键典型场景演示剧本
          </button>
        </div>

        <div className="aw-trans-body">
          {tab === "capabilities" && (
            <div className="aw-trans-panel" role="tabpanel">
              <div className="aw-trans-tier-grid">
                <section className="aw-trans-card">
                  <h3>一、已支持能力</h3>
                  <ul className="aw-trans-list">
                    {FIVE_PATHS.map(p => (
                      <li key={p.name}><b>{p.name}</b>：<span>{p.detail}</span></li>
                    ))}
                  </ul>
                </section>

                <section className="aw-trans-card">
                  <h3>二、当前服务配置</h3>
                  <dl className="aw-trans-kv">
                    <dt>推理引擎模式</dt>
                    <dd>{ENGINE_MODE_LABELS[configuredMode] || configuredMode}</dd>
                    <dt>校本索引规模</dt>
                    <dd className="tabular-nums">61 份数据及索引 JSON · {docCountText} 条检索文档</dd>
                    <dt>当前检索向量模式</dt>
                    <dd><code>{vectorModeText}</code></dd>
                    <dt>跨会话长期记忆</dt>
                    <dd>{session.longTermMemory.enabled ? `已启用（${enabledFacts} 条生效，本机保存）` : "已关闭（默认）"}</dd>
                    <dt>默认协同模式</dt>
                    <dd>{session.collaborationMode === "deep_multi_agent" ? "深度协同（三角色）" : "极速参谋"}</dd>
                  </dl>
                </section>

                <section className="aw-trans-card">
                  <h3>三、本轮实际执行</h3>
                  {lastAssistant ? (
                    <dl className="aw-trans-kv">
                      <dt>最近一轮引擎</dt>
                      <dd>{lastAssistant.mode ? ENGINE_MODE_LABELS[lastAssistant.mode] : "进行中"}</dd>
                      <dt>原生工具执行</dt>
                      <dd className="tabular-nums">
                        {lastAssistant.steps.length} 次
                        {lastAssistant.steps.length > 0 && `（${lastAssistant.steps.map(s => V22_TOOL_LABELS[s.tool_name] || s.tool_name).join("、")}）`}
                      </dd>
                      <dt>本轮校本证据</dt>
                      <dd className="tabular-nums">
                        共 {lastAssistant.evidence.length} 条（已核实 {lastAssistant.evidence.filter(e => e.confidence_status === "已核实").length} 条）
                      </dd>
                      <dt>多智能体接力</dt>
                      <dd>{lastAssistant.handoffs?.length ? `已执行 ${lastAssistant.handoffs.length} 个角色节点` : "本轮未启用三角色接力"}</dd>
                      <dt>审校复核实况</dt>
                      <dd>
                        {lastAssistant.criticReview
                          ? lastAssistant.criticReview.semantic_status === "completed"
                            ? "已完成确定性规则 + 语义复核"
                            : "仅确定性规则核验"
                          : lastAssistant.audit
                            ? "仅确定性规则核验"
                            : "尚未完成审校"}
                      </dd>
                    </dl>
                  ) : (
                    <p className="aw-snap-muted">本会话尚未发起对话。发送问题或启动右侧演示剧本后，将在此实时显示本轮实际执行轨迹。</p>
                  )}
                </section>
              </div>

              <section className="aw-trans-card">
                <h3>11 项原生工具契约（来自 <code>V22_OPENAI_TOOLS</code>）</h3>
                <div className="aw-trans-tool-groups">
                  <div>
                    <small>只读查证工具（{readTools.length} 项）</small>
                    <ul>
                      {readTools.map(t => (
                        <li key={t.function.name}>
                          <code>{t.function.name}</code> · {V22_TOOL_LABELS[t.function.name]}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <small>确定性产物工具（{artifactTools.length} 项）</small>
                    <ul>
                      {artifactTools.map(t => (
                        <li key={t.function.name}>
                          <code>{t.function.name}</code> · {V22_TOOL_LABELS[t.function.name]}
                        </li>
                      ))}
                    </ul>
                  </div>
                  {clarifyTool && (
                    <div>
                      <small>主动澄清中断（1 项）</small>
                      <ul>
                        <li>
                          <code>{clarifyTool.function.name}</code> · {V22_TOOL_LABELS[clarifyTool.function.name]}
                        </li>
                      </ul>
                    </div>
                  )}
                </div>
              </section>

              <div className="aw-trans-two-col">
                <section className="aw-trans-card">
                  <h3>{ACADEMIC_SKILLS.length} 大声明式学业技能</h3>
                  <div className="aw-trans-chips">
                    {ACADEMIC_SKILLS.map(s => (
                      <span key={s.id} className="aw-mem-chip" data-cat="focus">{s.command}</span>
                    ))}
                  </div>
                </section>
                <section className="aw-trans-card">
                  <h3>{artifactKinds.length} 类可演进任务画布</h3>
                  <ul className="aw-trans-list">
                    {artifactKinds.map(k => <li key={k}>{CANVAS_LABELS[k]}</li>)}
                  </ul>
                </section>
              </div>
            </div>
          )}

          {tab === "compliance" && (
            <div className="aw-trans-panel" role="tabpanel">
              <div className="aw-trans-two-col">
                <section className="aw-trans-card">
                  <h3><ShieldCheck size={15} />本会话脱敏与核验实况</h3>
                  <dl className="aw-trans-kv">
                    <dt>已审计助理轮次</dt>
                    <dd className="tabular-nums">{audit.turn_count} 轮</dd>
                    <dt>发生脱敏的轮次</dt>
                    <dd className="tabular-nums">{audit.totals.redacted_turns} 轮</dd>
                    <dt>命中脱敏类别</dt>
                    <dd>{redactionCategories.length ? redactionCategories.join("、") : "本会话暂未触发出站脱敏"}</dd>
                    <dt>已核实引用计数</dt>
                    <dd className="tabular-nums">{audit.totals.verified_citations} 条</dd>
                    <dt>规则提示轮次</dt>
                    <dd className="tabular-nums">{audit.totals.warning_turns} 轮</dd>
                  </dl>
                  <ul className="aw-trans-list">
                    <li>成绩单与简历 100% 浏览器端本地解析，原件不出浏览器，仅确认后的受控摘要入模。</li>
                    <li>长期学业记忆采用封闭规范事实语法、仅本机保存，禁止自由文本写入与敏感信息留存。</li>
                    <li>套磁信仅作草稿供人工确认，绝不代发；L3 心理危机跳过模型直出官方求助热线。</li>
                  </ul>
                </section>

                <section className="aw-trans-card">
                  <h3><Download size={15} />导出封闭脱敏审计包</h3>
                  <p>
                    采用封闭 DTO（<code>{audit.schema_version}</code>）导出当前会话结构化审计统计。
                    绝不含对话原文、工具参数、GPA/专业/年级、附件摘要、密钥或任何个人身份信息。
                  </p>
                  <button type="button" className="aw-primary" onClick={handleExportAudit}>
                    <Download size={14} />导出脱敏会话审计包 (.json)
                  </button>
                  {exportedNote && <p className="aw-restore-toast" role="status">{exportedNote}</p>}
                  <small>
                    当前汇总：工具调用 {audit.totals.tool_calls} 次（异常 {audit.totals.tool_errors} 次）· 核实引用 {audit.totals.verified_citations} 条。
                  </small>
                </section>
              </div>

              <section className="aw-trans-card">
                <h3>数智学工 CAS / OAuth2 最小权限对接蓝图（未来校园集成架构设计）</h3>
                <p>
                  注：当前公开演示版尚未接入校园统一身份认证，以下为面向苏州大学「数智学工」平台的最小权限对接设计方案：
                </p>
                <ul className="aw-trans-list">
                  <li><b>身份认证边界</b>：通过校内 CAS / OAuth2 授权码流换取短期匿名会话令牌，前端不持久化真实学号与姓名。</li>
                  <li><b>最小权限数据流</b>：仅读取经学生授权的脱敏字段（专业代码、年级、公开培养方案标识）；原始成绩单与联系方式停留在校内受信网关。</li>
                  <li><b>存储隔离与合规审计</b>：按学生匿名哈希分桶隔离本地记忆，退出登录立即清空会话缓存；后台仅留存零 PII 封闭审计指标（<code>soopath.audit.v1</code>）。</li>
                </ul>
              </section>
            </div>
          )}

          {tab === "scenarios" && (
            <div className="aw-trans-panel" role="tabpanel">
              <p className="aw-trans-note">
                <Sparkles size={14} />
                以下为预设典型场景演示剧本（包含明确标注的虚构示例条件），点击后将关闭透明舱并由智能体实时执行，绝非预录回放。
              </p>
              <div className="aw-scenario-cards">
                {DEMO_SCENARIOS.map(sc => (
                  <article key={sc.id} className="aw-trans-card aw-demo-card">
                    <h3>{sc.title}</h3>
                    <p>{sc.subtitle}</p>
                    <small>{sc.verifiable}</small>
                    <button
                      type="button"
                      className="aw-tint"
                      disabled={scenarioDisabled}
                      onClick={() => handleLaunchScenario(sc.task)}
                    >
                      <Play size={13} />
                      {scenarioDisabled ? "当前对话进行中或等待澄清" : "立即实测此剧本"}
                    </button>
                  </article>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
