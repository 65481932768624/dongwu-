"use client";

import { useMemo, useState } from "react";
import { Download, GitFork, Lock, Microscope, ShieldAlert, ShieldCheck, Unlock } from "lucide-react";
import { safeText } from "@/lib/workspace";
import type {
  CampusResearchGapItem,
  CounselorGovernanceSpec,
  CounselorOverviewResponse,
  PrerequisiteBottleneckItem,
} from "@/types/api";
import { Empty } from "../WorkspaceUI";

export const COUNSELOR_DEMO_PASSPHRASE = "SUDA-COUNSELOR-DEMO";

export function buildGovernanceBriefMarkdown(data: CounselorOverviewResponse): string {
  const bottlenecks = (data.prerequisite_bottlenecks ?? [])
    .slice(0, 6)
    .map(
      (row) =>
        `- ${row.college} · ${row.major_name}｜${row.course_name}（传递阻塞 ${row.transitive_blocked_count} 门，模拟样本 n=${row.simulated_sample_size}，采集日 ${row.collected_at}）`,
    );
  const gaps = (data.campus_research_gaps ?? [])
    .filter((row) => row.has_direct_gap)
    .slice(0, 10)
    .map(
      (row) =>
        `- ${row.campus} × ${row.direction}：直接命中 ${row.direct_hit_count} / 邻近过渡 ${row.adjacent_hit_count}（${row.gap_status}，采集日 ${row.collected_at}）`,
    );
  return [
    "# 东吴学途参谋 · 辅导员脱敏治理简报（模拟演示快照）",
    "",
    `- 学院范围：${data.selected_college || "全校 29 学院"}`,
    `- 模拟学生场景数：${data.total_simulated_students}`,
    `- 生成时间：${data.generated_at}`,
    `- 数据声明：本简报仅含脱敏模拟聚合指标，严禁包含聊天原文、个人成绩与联系方式。`,
    "",
    "## 一、培养方案先修课卡点洞察（模拟场景）",
    ...(bottlenecks.length ? bottlenecks : ["- 当前筛选范围内无卡点记录。"]),
    "",
    "## 二、各校区 × 前沿科研方向直接证据缺口（模拟场景）",
    ...(gaps.length ? gaps : ["- 当前筛选范围内无直接证据缺口。"]),
    "",
  ].join("\n");
}

export interface CounselorGovernanceState {
  roleView: "public" | "governance";
  setRoleView: (next: "public" | "governance") => void;
  passphraseInput: string;
  setPassphraseInput: (next: string) => void;
  governanceUnlocked: boolean;
  gateMessage: string;
  setGateMessage: (next: string) => void;
  exportNote: string;
  gapDirection: string;
  setGapDirection: (next: string) => void;
  onlyDirectGaps: boolean;
  setOnlyDirectGaps: (next: boolean) => void;
  allGaps: CampusResearchGapItem[];
  gapDirections: string[];
  filteredGaps: CampusResearchGapItem[];
  unlockGovernance: () => void;
  exitGovernance: () => void;
  exportBrief: () => void;
}

export function useCounselorGovernanceState(data?: CounselorOverviewResponse): CounselorGovernanceState {
  const [roleView, setRoleView] = useState<"public" | "governance">("public");
  const [passphraseInput, setPassphraseInput] = useState("");
  const [governanceUnlocked, setGovernanceUnlocked] = useState(false);
  const [gateMessage, setGateMessage] = useState("");
  const [gapDirection, setGapDirection] = useState("");
  const [onlyDirectGaps, setOnlyDirectGaps] = useState(false);
  const [exportNote, setExportNote] = useState("");

  const allGaps = data?.campus_research_gaps ?? [];
  const gapDirections = useMemo(
    () => Array.from(new Set(allGaps.map((row) => row.direction))),
    [allGaps],
  );
  const filteredGaps = useMemo(
    () =>
      allGaps.filter(
        (row) => (!gapDirection || row.direction === gapDirection) && (!onlyDirectGaps || row.has_direct_gap),
      ),
    [allGaps, gapDirection, onlyDirectGaps],
  );

  function unlockGovernance() {
    if (passphraseInput.trim() === COUNSELOR_DEMO_PASSPHRASE) {
      setGovernanceUnlocked(true);
      setRoleView("governance");
      setGateMessage("已切换至辅导员治理视角（前端演示态），真实校内部署由服务端 CAS + RBAC 鉴权接管。");
    } else {
      setGovernanceUnlocked(false);
      setGateMessage(`演示口令不匹配，请输入 ${COUNSELOR_DEMO_PASSPHRASE}（仅用于前端演示门禁体验）。`);
    }
  }

  function exitGovernance() {
    setGovernanceUnlocked(false);
    setPassphraseInput("");
    setRoleView("public");
    setGateMessage("已退出辅导员治理演示视角，回到公开脱敏演示视角。");
  }

  function exportBrief() {
    if (!data) return;
    try {
      const content = buildGovernanceBriefMarkdown(data);
      const url = URL.createObjectURL(new Blob([content], { type: "text/markdown;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `东吴学途_辅导员脱敏治理简报_${data.generated_at.slice(0, 10)}.md`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setExportNote("已本地导出脱敏模拟聚合简报（真实校内落地将由服务端记录操作者、时间与学院范围审计日志）。");
    } catch {
      setExportNote("本地导出未能启动，请检查浏览器下载权限。");
    }
  }

  return {
    roleView,
    setRoleView,
    passphraseInput,
    setPassphraseInput,
    governanceUnlocked,
    gateMessage,
    setGateMessage,
    exportNote,
    gapDirection,
    setGapDirection,
    onlyDirectGaps,
    setOnlyDirectGaps,
    allGaps,
    gapDirections,
    filteredGaps,
    unlockGovernance,
    exitGovernance,
    exportBrief,
  };
}

export function renderCounselorRoleGateBar(gov: CounselorGovernanceState, hasData: boolean) {
  return (
    <section className="studio-panel counselor-gate-bar" aria-label="辅导员角色演示门禁">
      <div className="counselor-gate-head">
        <div className="flex flex-wrap items-center gap-2 text-sm text-pine">
          <ShieldCheck size={18} aria-hidden="true" />
          <strong>脱敏演示视图 · 符合数智学工隐私保护规范</strong>
          <span className="studio-tag studio-tag-ginkgo">公开版仅展示模拟聚合数据</span>
        </div>
        <div className="role-switch" role="group" aria-label="看板视角切换">
          <button
            type="button"
            aria-pressed={gov.roleView === "public"}
            onClick={() => {
              gov.setRoleView("public");
              gov.setGateMessage("");
            }}
          >
            公开脱敏演示视角
          </button>
          <button
            type="button"
            aria-pressed={gov.roleView === "governance"}
            onClick={() => gov.setRoleView("governance")}
          >
            {gov.governanceUnlocked ? <Unlock size={13} className="mr-1 inline" /> : <Lock size={13} className="mr-1 inline" />}
            辅导员治理视角（演示门禁）
          </button>
        </div>
      </div>

      <p className="text-xs leading-5 text-ink-secondary">
        边界披露：此处角色门禁<strong>仅为前端演示门禁</strong>（演示口令：<code className="font-mono">{COUNSELOR_DEMO_PASSPHRASE}</code>
        ），方便评审体验辅导员视角；真实校内落地时由服务端 <strong>CAS 统一身份认证与 RBAC 学院范围校验</strong>
        接管，学生端始终保持免登录访问。
      </p>

      {gov.roleView === "governance" && !gov.governanceUnlocked && (
        <div className="counselor-gate-controls">
          <label className="text-xs font-medium text-ink">
            输入辅导员演示口令
            <input
              type="password"
              autoComplete="off"
              className="studio-input ml-2"
              placeholder={COUNSELOR_DEMO_PASSPHRASE}
              value={gov.passphraseInput}
              onChange={(event) => gov.setPassphraseInput(event.target.value)}
            />
          </label>
          <button type="button" className="studio-primary text-xs" onClick={gov.unlockGovernance}>
            验证进入治理视角
          </button>
          <button
            type="button"
            className="studio-button text-xs"
            onClick={() => gov.setPassphraseInput(COUNSELOR_DEMO_PASSPHRASE)}
          >
            填入演示口令
          </button>
        </div>
      )}

      {gov.roleView === "governance" && gov.governanceUnlocked && (
        <div className="counselor-gate-unlocked">
          <span className="studio-tag studio-tag-pine">已开启辅导员治理演示视角（模拟范围：全校/所选学院）</span>
          <button type="button" className="studio-button text-xs" disabled={!hasData} onClick={gov.exportBrief}>
            <Download size={13} aria-hidden="true" /> 导出脱敏治理简报 (.md)
          </button>
          <button type="button" className="text-link text-xs" onClick={gov.exitGovernance}>
            退出治理视角
          </button>
        </div>
      )}

      {gov.gateMessage && (
        <p className="text-xs text-lake" role="status">
          {gov.gateMessage}
        </p>
      )}
      {gov.exportNote && (
        <p className="text-xs text-pine" role="status">
          {gov.exportNote}
        </p>
      )}
    </section>
  );
}

export function renderPrerequisiteBottlenecksPanel(bottlenecks: PrerequisiteBottleneckItem[]) {
  return (
    <section className="studio-panel" aria-label="培养方案先修课卡点洞察">
      <div className="section-bar flex-wrap gap-2">
        <h2 className="section-title flex items-center gap-2">
          <GitFork size={16} className="text-dongwu" aria-hidden="true" />
          培养方案先修课卡点洞察
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <span className="studio-tag studio-tag-ginkgo">模拟场景</span>
          <span className="studio-tag studio-tag-lake tabular-nums">{bottlenecks.length} 个关键卡点</span>
        </div>
      </div>
      <p className="px-4 pt-3 text-xs text-ink-secondary">
        按目录培养方案中的先修关系，统计每门前置课程影响的后续课程数量和依赖深度。部分方案来源待核实，以下数据不代表学生实际挂科或延误情况。
      </p>
      {bottlenecks.length > 0 ? (
        <div className="table-scroll max-h-96 mt-2" tabIndex={0}>
          <table className="studio-table tabular-nums">
            <thead>
              <tr>
                <th scope="col">专业 / 学院</th>
                <th scope="col">卡点先修课</th>
                <th scope="col">受阻下游课数</th>
                <th scope="col">受阻下游课示例</th>
                <th scope="col">模拟样本</th>
                <th scope="col">采集日 / 标签</th>
              </tr>
            </thead>
            <tbody>
              {bottlenecks.map((row) => (
                <tr key={`${row.major_id}:${row.course_id}`}>
                  <th scope="row">
                    <span className="block font-semibold">{safeText(row.major_name)}</span>
                    <span className="block text-xs font-normal text-ink-muted">{safeText(row.college)}</span>
                  </th>
                  <td>
                    <span className="font-semibold text-dongwu">{safeText(row.course_name)}</span>
                    <span className="block text-xs text-ink-muted">
                      第 {row.recommended_semester} 学期 · {row.credits} 学分
                    </span>
                  </td>
                  <td>
                    <strong>传递阻塞 {row.transitive_blocked_count} 门</strong>
                    <span className="block text-xs text-ink-muted">
                      直接 {row.direct_blocked_count} 门 · 核心 {row.core_blocked_count} 门 · 链深 {row.max_chain_depth}
                    </span>
                  </td>
                  <td className="text-xs text-ink-secondary">
                    {row.blocked_course_names.slice(0, 4).map((n) => safeText(n)).join("、") || "—"}
                  </td>
                  <td>n = {row.simulated_sample_size}</td>
                  <td>
                    <span className="block text-xs">{row.collected_at}</span>
                    {row.is_simulated && <span className="studio-tag studio-tag-ginkgo mt-1">模拟场景</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="p-4">
          <Empty>当前学院的目录培养方案中暂无可统计的先修依赖记录。</Empty>
        </div>
      )}
    </section>
  );
}

export function renderCampusResearchGapsPanel(gov: CounselorGovernanceState) {
  return (
    <section className="studio-panel" aria-label="各校区前沿科研方向证据缺口洞察">
      <div className="section-bar flex-wrap gap-2">
        <h2 className="section-title flex items-center gap-2">
          <Microscope size={16} className="text-lake" aria-hidden="true" />
          各校区 × 前沿科研方向证据缺口洞察
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <span className="studio-tag studio-tag-ginkgo">模拟场景</span>
          <span className="studio-tag studio-tag-dongwu tabular-nums">
            直接缺口 {gov.allGaps.filter((r) => r.has_direct_gap).length} / {gov.allGaps.length}
          </span>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="前沿方向筛选">
          <button
            type="button"
            className="filter-chip"
            aria-pressed={gov.gapDirection === ""}
            onClick={() => gov.setGapDirection("")}
          >
            全部方向
          </button>
          {gov.gapDirections.map((dir) => (
            <button
              key={dir}
              type="button"
              className="filter-chip"
              aria-pressed={gov.gapDirection === dir}
              onClick={() => gov.setGapDirection(gov.gapDirection === dir ? "" : dir)}
            >
              {safeText(dir)}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-1.5 text-xs text-ink-secondary">
          <input
            type="checkbox"
            checked={gov.onlyDirectGaps}
            onChange={(event) => gov.setOnlyDirectGaps(event.target.checked)}
          />
          仅看无直接命中的缺口组合
        </label>
      </div>
      {gov.filteredGaps.length > 0 ? (
        <div className="table-scroll max-h-96 mt-2" tabIndex={0}>
          <table className="studio-table tabular-nums">
            <thead>
              <tr>
                <th scope="col">校区</th>
                <th scope="col">前沿方向</th>
                <th scope="col">本校区直接命中</th>
                <th scope="col">本校区邻近覆盖</th>
                <th scope="col">全校直接命中</th>
                <th scope="col">缺口状态</th>
                <th scope="col">采集日 / 标签</th>
              </tr>
            </thead>
            <tbody>
              {gov.filteredGaps.map((row) => (
                <tr key={`${row.campus}:${row.direction}`}>
                  <th scope="row">{safeText(row.campus)}</th>
                  <td className="font-semibold">{safeText(row.direction)}</td>
                  <td className={row.direct_hit_count === 0 ? "font-semibold text-dongwu" : "text-pine"}>
                    {row.direct_hit_count}
                  </td>
                  <td>{row.adjacent_hit_count}</td>
                  <td>{row.university_direct_hit_count}</td>
                  <td>
                    <span className={`studio-tag studio-tag-${row.has_direct_gap ? "dongwu" : "pine"}`}>
                      {safeText(row.gap_status)}
                    </span>
                  </td>
                  <td>
                    <span className="block text-xs">{row.collected_at}</span>
                    {row.is_simulated && <span className="studio-tag studio-tag-ginkgo mt-1">模拟场景</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="p-4">
          <Empty>当前筛选条件下没有对应的校区科研缺口条目。</Empty>
        </div>
      )}
    </section>
  );
}

export function renderGovernanceComplianceSpecCard(governanceSpec?: CounselorGovernanceSpec) {
  if (!governanceSpec) return null;
  return (
    <section className="studio-panel" aria-label="数智学工真实部署与隐私合规规范卡">
      <div className="section-bar flex-wrap gap-2">
        <h2 className="section-title flex items-center gap-2">
          <ShieldAlert size={16} className="text-pine" aria-hidden="true" />
          数智学工真实部署与隐私合规规范卡
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <span className="studio-tag studio-tag-pine">
            最小样本阈值 k &gt;= {governanceSpec.real_deployment_requirements.k_anonymity_threshold}
          </span>
          <span className="studio-tag studio-tag-ginkgo">{safeText(governanceSpec.data_mode)}</span>
        </div>
      </div>
      <div className="space-y-4 p-4">
        <p className="studio-callout lake text-xs leading-6">
          {safeText(governanceSpec.public_pages_notice)}
        </p>
        <dl className="counselor-spec-grid">
          <div className="counselor-spec-item">
            <dt>统一身份鉴权（CAS）</dt>
            <dd>{safeText(governanceSpec.real_deployment_requirements.authentication)}</dd>
          </div>
          <div className="counselor-spec-item">
            <dt>角色与学院数据范围隔离（RBAC）</dt>
            <dd>{safeText(governanceSpec.real_deployment_requirements.role_and_college_isolation)}</dd>
          </div>
          <div className="counselor-spec-item">
            <dt>
              小样本抑制（k &gt;= {governanceSpec.real_deployment_requirements.k_anonymity_threshold}）
            </dt>
            <dd>{safeText(governanceSpec.real_deployment_requirements.small_sample_suppression)}</dd>
          </div>
          <div className="counselor-spec-item">
            <dt>学生知情同意与汇总原则</dt>
            <dd>{safeText(governanceSpec.real_deployment_requirements.consent_and_opt_in)}</dd>
          </div>
          <div className="counselor-spec-item">
            <dt>默认严禁上传字段</dt>
            <dd className="flex flex-wrap gap-1.5 pt-1">
              {governanceSpec.real_deployment_requirements.prohibited_uploads.map((item) => (
                <span key={item} className="studio-tag studio-tag-dongwu">
                  {safeText(item)}
                </span>
              ))}
            </dd>
          </div>
          <div className="counselor-spec-item">
            <dt>导出审计与操作留痕</dt>
            <dd>{safeText(governanceSpec.real_deployment_requirements.export_audit)}</dd>
          </div>
        </dl>
      </div>
    </section>
  );
}

export function CounselorRoleGateBar({ gov, hasData }: { gov: CounselorGovernanceState; hasData: boolean }) {
  return renderCounselorRoleGateBar(gov, hasData);
}

export function PrerequisiteBottlenecksPanel({ bottlenecks }: { bottlenecks: PrerequisiteBottleneckItem[] }) {
  return renderPrerequisiteBottlenecksPanel(bottlenecks);
}

export function CampusResearchGapsPanel({ gov }: { gov: CounselorGovernanceState }) {
  return renderCampusResearchGapsPanel(gov);
}

export function GovernanceComplianceSpecCard({ governanceSpec }: { governanceSpec?: CounselorGovernanceSpec }) {
  return renderGovernanceComplianceSpecCard(governanceSpec);
}
