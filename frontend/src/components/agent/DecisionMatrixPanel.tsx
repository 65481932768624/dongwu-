"use client";

import { useEffect, useState } from "react";
import { CalendarPlus, Plus, SlidersHorizontal } from "lucide-react";
import { rankDecisionOptions } from "@/lib/core/artifactStore";
import type { AgentArtifact, DecisionCriterion, DecisionOption } from "@/types/agentStream";
import type { AgentSession } from "@/lib/state/useAgentSession";

const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

export function DecisionMatrixPanel({ item, readOnly, session }: {
  item: AgentArtifact; readOnly: boolean; session: AgentSession;
}) {
  const initial = (Array.isArray(item.data.criteria) ? item.data.criteria : []) as DecisionCriterion[];
  const [weightsByKey, setWeightsByKey] = useState<Record<string, number>>(() =>
    Object.fromEntries(initial.map(c => [c.key, c.weight])));
  useEffect(() => {
    setWeightsByKey(Object.fromEntries(initial.map(c => [c.key, c.weight])));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.artifact_id, item.version]);
  const criteria = initial.map(c => ({ ...c, weight: weightsByKey[c.key] ?? c.weight }));
  const disabled = readOnly || session.isStreaming;
  const actionDisabled = disabled || Boolean(session.pendingClarification);
  let options: ReturnType<typeof rankDecisionOptions>;
  try {
    options = rankDecisionOptions(criteria, (Array.isArray(item.data.options) ? item.data.options : []) as DecisionOption[]);
  } catch {
    return <p role="alert">维度或评分不完整，请重新生成矩阵。此版本暂不计算排名。</p>;
  }
  const dirty = initial.some(c => (weightsByKey[c.key] ?? c.weight) !== c.weight);
  const best = options[0];
  const weights = criteria.map(c => c.label + " × " + c.weight).join("、");
  const plan = `按当前首选方案「${best.name}」生成周行动计划，更新周计划画布。当前权重为${weights}。请列出可执行任务、时长与验收标准，留出应对风险的时间。`;
  return <section className="aw-matrix">
    <h2>{String(item.data.decision_question || item.title)}</h2>
    <p>分数仅反映当前偏好，不代表保研或录取概率。按 1–5 分评分，加权后换算为百分制。</p>
    <div className="aw-first" aria-live="polite">
      <small>当前首选{options[1] && options[1].weighted_score === best.weighted_score ? " · 同分按原序" : ""}</small>
      <b>{best.name}</b><strong>{best.weighted_score} <small>/ 100</small></strong>
    </div>
    <h3><SlidersHorizontal size={15} />维度权重 · 1 至 5</h3>
    <div className="aw-weights">
      {criteria.map(c => <label key={c.key}>
        <span>{c.label}</span>
        <input type="range" min={1} max={5} step={1} value={c.weight} aria-label={c.label + "权重"} disabled={disabled}
          onChange={e => {
            const weight = e.currentTarget.valueAsNumber;
            setWeightsByKey(prev => ({ ...prev, [c.key]: weight }));
          }} />
        <output>{c.weight}</output>
      </label>)}
    </div>
    {!readOnly && <div className="aw-actions">
      <button type="button" disabled={!dirty || disabled}
        onClick={() => setWeightsByKey(Object.fromEntries(initial.map(c => [c.key, c.weight])))}>重置</button>
      <button type="button" disabled={!dirty || disabled} onClick={() => session.saveDecisionWeights(item, criteria)}>
        {dirty ? "保存为新版本" : "权重已保存"}
      </button>
    </div>}
    <table>
      <caption>按当前权重排序</caption>
      <thead><tr><th scope="col">维度</th>{options.map(o => <th scope="col" key={o.name}>{o.name}</th>)}</tr></thead>
      <tbody>{criteria.map(c => <tr key={c.key}><th scope="row">{c.label}</th>
        {options.map(o => <td key={o.name}>{o.scores[c.key]}</td>)}</tr>)}</tbody>
      <tfoot><tr><th scope="row">加权总分</th>{options.map(o => <td key={o.name}>{o.weighted_score}</td>)}</tr></tfoot>
    </table>
    {!readOnly && <div className="aw-actions">
      <button type="button" disabled={actionDisabled}
        onClick={() => void session.requestArtifactRevision(`请基于当前决策矩阵（artifactId=${item.artifact_id}，expectedVersion=${item.version}）补充 1 个关键对比维度（如时间成本、科研积累或容错空间），保留现有方案并重新计算加权排名，不预测录取概率。`)}>
        <Plus size={13} />补充对比维度
      </button>
      <button type="button" disabled={actionDisabled}
        onClick={() => void session.requestArtifactRevision(`请基于当前决策矩阵（artifactId=${item.artifact_id}，expectedVersion=${item.version}）新增 1 个可行的备选方案并按现有维度评分比较，标明假设、代价和风险，不预测录取概率。`)}>
        <Plus size={13} />新增备选方案
      </button>
    </div>}
    {!readOnly && <button type="button" className="aw-primary" disabled={actionDisabled}
      onClick={() => void session.requestArtifactRevision(plan)}>
      <CalendarPlus size={15} />按当前首选方案生成周行动计划
    </button>}
    {!dirty && <p>{String(item.data.recommendation_summary || item.summary)}</p>}
    {options.map(o => {
      const pros = strings(o.pros), cons = strings(o.cons), risks = strings(o.risks), refs = strings(o.evidence_ids);
      return <article key={o.name} data-top={o.rank === 1}>
        <header><b>{o.rank} · {o.name}</b><strong>{o.weighted_score} 分</strong></header>
        <p>{o.tagline}</p>
        <dl>
          <dt>适合</dt><dd>{o.fit_for}</dd>
          <dt>优势</dt><dd>{pros.join("、") || "待补充"}</dd>
          <dt>代价</dt><dd>{cons.join("、") || "待补充"}</dd>
          <dt>风险</dt><dd>{risks.join("、") || "待核实"}</dd>
        </dl>
        {!!refs.length && <small>参考依据 {refs.map(id => "[" + id + "]").join(" ")}</small>}
      </article>;
    })}
  </section>;
}
