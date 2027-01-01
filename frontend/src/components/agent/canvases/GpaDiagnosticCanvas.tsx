"use client";

import { useState } from "react";
import { CheckCircle2, HelpCircle, ShieldCheck, SlidersHorizontal, Sparkles, XCircle } from "lucide-react";
import type { AgentArtifact } from "@/types/agentStream";
import {
  sudaGpaFromScore,
  type EligibilityTrackDiagnosis,
  type GpaProjection,
} from "@/lib/core/gpaEligibility";
import { AgentMarkdown } from "../AgentMarkdown";
import { CopyButton } from "../ArtifactActions";
import { buildCitationAskTask, resolveArtifactEvidence, type CanvasPanelProps } from "../agentUiTypes";

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

function formatGpaGap(targetGpa: number, projectedGpa: number): string {
  const diff = Math.round((targetGpa - projectedGpa) * 100) / 100;
  return diff <= 0 ? "略低于目标（差 <0.01）" : `距目标差 ${diff.toFixed(2)}`;
}

export function computeHypotheticalGpa(
  currentGpa: number,
  completedCredits: number,
  remainingCredits: number,
  uniformScore: number,
) {
  const clampedScore = Math.max(75, Math.min(98, Math.round(uniformScore)));
  const futureGpa = sudaGpaFromScore(clampedScore);
  const totalCredits = completedCredits + remainingCredits;
  const projectedRaw = totalCredits > 0
    ? (currentGpa * completedCredits + futureGpa * remainingCredits) / totalCredits
    : currentGpa;
  const projectedGpa = Math.round((projectedRaw + Number.EPSILON) * 100) / 100;
  return {
    score: clampedScore,
    futureGpa: Math.round((futureGpa + Number.EPSILON) * 100) / 100,
    projectedRaw,
    projectedGpa,
  };
}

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

export function GpaDiagnosticCanvas({ item, session, readOnly, onOpenResource }: CanvasPanelProps) {
  const proj = item.data.gpa_projection as GpaProjection | undefined;
  const tracks = (Array.isArray(item.data.tracks) ? item.data.tracks : []) as EligibilityTrackDiagnosis[];
  const disabled = readOnly || session.isStreaming;
  const actionDisabled = disabled || Boolean(session.pendingClarification);
  const citationDisabled = session.isStreaming || Boolean(session.pendingClarification);
  const advisorEvidence = resolveArtifactEvidence(item, session.turns);
  const markdown = buildGpaMarkdown(item);
  const [simScore, setSimScore] = useState(90);

  const canSimulate =
    Boolean(proj?.has_projection) &&
    typeof proj?.current_gpa === "number" && Number.isFinite(proj.current_gpa) &&
    typeof proj?.completed_gpa_credits === "number" && Number.isFinite(proj.completed_gpa_credits) &&
    typeof proj?.remaining_gpa_credits === "number" && Number.isFinite(proj.remaining_gpa_credits) &&
    proj.remaining_gpa_credits > 0;

  const sim = canSimulate
    ? computeHypotheticalGpa(
        proj!.current_gpa!,
        proj!.completed_gpa_credits!,
        proj!.remaining_gpa_credits!,
        simScore,
      )
    : null;
  const simReaches = Boolean(
    sim && typeof proj?.target_gpa === "number" && Number.isFinite(proj.target_gpa) && sim.projectedRaw + 1e-9 >= proj.target_gpa,
  );

  const statusTone = (status: EligibilityTrackDiagnosis["status"]) =>
    status === "高度匹配" ? "celadon" : status === "冲刺边缘" ? "gilt" : status === "暂不满足" ? "crimson" : "indigo";

  return (
    <>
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

          {sim && (
            <section className="aw-gpa-slider-card" aria-label="GPA 假设推演滑块">
              <div className="aw-gpa-slider-head">
                <h3><SlidersHorizontal size={14} />假设推演滑块</h3>
                <output className="tabular-nums" data-hit={simReaches}>
                  预计累计 GPA {sim.projectedGpa.toFixed(2)}
                </output>
              </div>
              <label className="aw-gpa-slider-control">
                <span>假设剩余计绩课程均取得 <strong className="tabular-nums">{sim.score}</strong> 分的情景估算</span>
                <input
                  type="range"
                  min={75}
                  max={98}
                  step={1}
                  value={simScore}
                  aria-label="假设剩余计绩课程均取得分数"
                  onChange={e => setSimScore(Number(e.currentTarget.value))}
                />
              </label>
              <div className="aw-gpa-slider-meta tabular-nums">
                <span>对应单科绩点 {sim.futureGpa.toFixed(2)}</span>
                <span data-hit={simReaches}>
                  {simReaches
                    ? "达到目标 GPA"
                    : typeof proj.target_gpa === "number" && Number.isFinite(proj.target_gpa)
                      ? formatGpaGap(proj.target_gpa, sim.projectedGpa)
                      : ""}
                </span>
              </div>
              <small>纯前端本地实时估算，不产生新版本或长期记忆。因 4.0 抛物线呈非线性，单科分布不同会导致实际累计 GPA 略有差异。</small>
            </section>
          )}

          {!!proj.scenarios?.length && (
            <div className="aw-gpa-scenarios">
              <h3>剩余学分情景推演</h3>
              <div className="aw-scenario-grid">
                {proj.scenarios.map(s => (
                  <div key={s.avg_score} className="aw-scenario-tile" data-hit={s.reaches_target}>
                    <span>均分 {s.avg_score}</span>
                    <strong className="tabular-nums">{s.projected_gpa.toFixed(2)}</strong>
                    <small>{s.reaches_target ? "达成目标" : formatGpaGap(Number(proj.target_gpa), s.projected_gpa)}</small>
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
      <AgentMarkdown
        text={String(item.data.advisor_notes || "")}
        evidence={advisorEvidence}
        disabled={citationDisabled}
        onOpenResource={onOpenResource}
        onCitationAsk={ev => {
          if (window.matchMedia?.("(max-width: 980px)").matches) session.setRightRailMode("closed");
          void session.launchTask(buildCitationAskTask(ev));
        }}
      />
      {strings(item.data.priority_actions).map((v, i) => <p key={i}>{i + 1}. {v}</p>)}

      <div className="aw-actions">
        <CopyButton value={markdown} label="复制诊断报告" />
        <button
          type="button"
          disabled={actionDisabled}
          className="aw-tint"
          onClick={() => void session.requestArtifactRevision("请根据刚才的 GPA 冲刺目标，把提分重点排进我的每周行动计划并更新画布。")}
        >
          <Sparkles size={14} />转为周冲刺计划
        </button>
        {proj?.has_projection && proj.target_gpa && proj.target_gpa > 1.2 && (
          <button
            type="button"
            disabled={actionDisabled}
            onClick={() => void session.requestArtifactRevision(
              `如果我把目标 GPA 调整为 ${Math.max(1.5, Number((proj.target_gpa! - 0.1).toFixed(2)))}，请重新用公式测算并更新 GPA 诊断画布。`,
            )}
          >
            下调 0.1 重算
          </button>
        )}
      </div>
      <small>{String(item.data.formula_note || "")}</small>
    </>
  );
}
