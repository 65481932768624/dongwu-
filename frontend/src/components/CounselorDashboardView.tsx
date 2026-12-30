"use client";

import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Download, GitFork, Lock, Microscope, ShieldAlert, ShieldCheck, Unlock, UsersRound } from "lucide-react";
import { api } from "@/lib/api";
import { safeText, useRemote } from "@/lib/workspace";
import type { CounselorOverviewResponse } from "@/types/api";
import { DataNote, Empty, Failure, Loading, PageHeading, Source } from "./WorkspaceUI";

export const COUNSELOR_DEMO_PASSPHRASE = "SUDA-COUNSELOR-DEMO";

const colors = { pine: "#1F6E5C", lake: "#255C99", ginkgo: "#B4691E", dongwu: "#9B1B30" };

const reviewSegmentLabels: Record<string, string> = {
  curriculum_credit_rules: "培养方案学分细则",
  general_education_required: "通识教育必修",
  general_education_electives: "通识教育选修",
  mandatory_category_requirements: "限定类别要求",
  college_foreign_language: "大学外语",
  physical_education_and_health: "体育与健康",
  ideological_and_political_courses: "思政理论课",
  military_and_national_defense: "军事与国防教育",
  mental_health_career_safety: "心理与安全教育",
  computing_and_ai_literacy: "计算与人工智能素养",
  labor_education: "劳动教育",
  freshman_seminar: "新生研讨课",
  innovation_and_practice: "双创与实践环节",
  graduation_and_credit_system: "毕业与学分制",
  campus_calendar: "全学年校园日历",
  party_youth_league: "入团入党政策",
  career_and_campus_impact: "校园与升学就业影响",
  financial_aid: "贫困助学金与资助",
  military_service: "征兵入伍与退役优待",
  scholarships: "苏大奖学金政策",
  study_abroad: "海外交流与留学",
  entrepreneurship: "大创与双创孵化",
  all_advancement: "升学与学业全政策",
  advancement: "升学与考公政策",
  policy_decoders: "政策白话图解",
  detailed_summary: "政策详尽细则",
  sections: "政策专题",
};

function formatReviewTitle(raw: string): string {
  const text = safeText(raw);
  if (!/[a-z]+_[a-z]+/i.test(text)) return text;
  const parts = text.split(".").map((segment) => {
    const match = segment.match(/^([a-z0-9_]+)(?:\[(\d+)\])?$/i);
    if (!match) return segment;
    const base = reviewSegmentLabels[match[1]] ?? match[1].replace(/_/g, " ");
    return match[2] !== undefined ? `${base}（第 ${Number(match[2]) + 1} 项）` : base;
  });
  return parts.join(" · ");
}

function buildGovernanceBriefMarkdown(data: CounselorOverviewResponse): string {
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

export function CounselorDashboardView({ initialData }: { initialData?: CounselorOverviewResponse } = {}) {
  const [college, setCollege] = useState("");
  const [roleView, setRoleView] = useState<"public" | "governance">("public");
  const [passphraseInput, setPassphraseInput] = useState("");
  const [governanceUnlocked, setGovernanceUnlocked] = useState(false);
  const [gateMessage, setGateMessage] = useState("");
  const [gapDirection, setGapDirection] = useState("");
  const [onlyDirectGaps, setOnlyDirectGaps] = useState(false);
  const [exportNote, setExportNote] = useState("");

  const result = useRemote(`counselor-${college}`, () => api.getCounselorOverview(college), !initialData);
  const data = initialData ?? result.data;
  const colleges = data?.colleges ?? result.previous?.colleges ?? [];

  const workload = data
    ? [
        { name: "健康", value: data.workload_alert_stats.healthy_pct, color: colors.pine },
        { name: "需关注", value: data.workload_alert_stats.watch_pct, color: colors.ginkgo },
        { name: "超载", value: data.workload_alert_stats.overload_pct, color: colors.dongwu },
      ]
    : [];
  const freshness = data
    ? [
        { name: "已核实", value: data.data_freshness_summary.verified_count, color: colors.pine },
        { name: "待核查", value: data.data_freshness_summary.pending_count, color: colors.ginkgo },
        { name: "逾期需复核", value: data.data_freshness_summary.stale_count, color: colors.lake },
      ]
    : [];
  const audit = data
    ? [
        { name: "敏感内容拦截", value: data.guardrail_audit_summary.salary_blocked },
        {
          name: "联系方式拦截",
          value: data.guardrail_audit_summary.phone_blocked + data.guardrail_audit_summary.email_blocked,
        },
        {
          name: "姓名与学号拦截",
          value: data.guardrail_audit_summary.name_blocked + data.guardrail_audit_summary.student_id_blocked,
        },
        { name: "无依据输出预警", value: data.guardrail_audit_summary.hallucination_flagged },
      ]
    : [];

  const bottlenecks = data?.prerequisite_bottlenecks ?? [];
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
  const governanceSpec = data?.governance_spec;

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

  return (
    <>
      <PageHeading
        title="辅导员脱敏看板"
        description="查看模拟学生群体的目标、学业进度、先修课卡点、校区科研证据缺口及数智学工合规治理规范。"
      />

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
              aria-pressed={roleView === "public"}
              onClick={() => {
                setRoleView("public");
                setGateMessage("");
              }}
            >
              公开脱敏演示视角
            </button>
            <button
              type="button"
              aria-pressed={roleView === "governance"}
              onClick={() => setRoleView("governance")}
            >
              {governanceUnlocked ? <Unlock size={13} className="mr-1 inline" /> : <Lock size={13} className="mr-1 inline" />}
              辅导员治理视角（演示门禁）
            </button>
          </div>
        </div>

        <p className="text-xs leading-5 text-ink-secondary">
          边界披露：此处角色门禁<strong>仅为前端演示门禁</strong>（演示口令：<code className="font-mono">{COUNSELOR_DEMO_PASSPHRASE}</code>
          ），方便评审体验辅导员视角；真实校内落地时由服务端 <strong>CAS 统一身份认证与 RBAC 学院范围校验</strong>
          接管，学生端始终保持免登录访问。
        </p>

        {roleView === "governance" && !governanceUnlocked && (
          <div className="counselor-gate-controls">
            <label className="text-xs font-medium text-ink">
              输入辅导员演示口令
              <input
                type="password"
                autoComplete="off"
                className="studio-input ml-2"
                placeholder={COUNSELOR_DEMO_PASSPHRASE}
                value={passphraseInput}
                onChange={(event) => setPassphraseInput(event.target.value)}
              />
            </label>
            <button type="button" className="studio-primary text-xs" onClick={unlockGovernance}>
              验证进入治理视角
            </button>
            <button
              type="button"
              className="studio-button text-xs"
              onClick={() => setPassphraseInput(COUNSELOR_DEMO_PASSPHRASE)}
            >
              填入演示口令
            </button>
          </div>
        )}

        {roleView === "governance" && governanceUnlocked && (
          <div className="counselor-gate-unlocked">
            <span className="studio-tag studio-tag-pine">已开启辅导员治理演示视角（模拟范围：全校/所选学院）</span>
            <button type="button" className="studio-button text-xs" disabled={!data} onClick={exportBrief}>
              <Download size={13} aria-hidden="true" /> 导出脱敏治理简报 (.md)
            </button>
            <button
              type="button"
              className="text-link text-xs"
              onClick={() => {
                setGovernanceUnlocked(false);
                setPassphraseInput("");
                setRoleView("public");
                setGateMessage("已退出辅导员治理演示视角，回到公开脱敏演示视角。");
              }}
            >
              退出治理视角
            </button>
          </div>
        )}

        {gateMessage && (
          <p className="text-xs text-lake" role="status">
            {gateMessage}
          </p>
        )}
        {exportNote && (
          <p className="text-xs text-pine" role="status">
            {exportNote}
          </p>
        )}
      </section>

      <label className="studio-panel flex flex-wrap items-center gap-3 p-4 text-sm font-semibold">
        按学院筛选
        <select className="studio-input font-normal" value={college} onChange={(event) => setCollege(event.target.value)}>
          <option value="">全部学院</option>
          {colleges.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </label>

      {!initialData && result.loading && <Loading label="正在汇总脱敏演示数据…" />}
      {!initialData && result.error && <Failure message={result.error} retry={result.retry} />}

      {data && (
        <>
          <div className="studio-panel flex flex-wrap items-center gap-4 p-4">
            <span className="feature-icon">
              <UsersRound size={19} />
            </span>
            <span className="font-mono text-2xl font-semibold">{data.total_simulated_students}</span>
            <div>
              <strong className="block text-sm">模拟学生场景</strong>
              <p className="mt-1 text-xs text-ink-muted">{safeText(data.anonymization_note)}</p>
            </div>
            <time dateTime={data.generated_at} className="ml-auto font-mono text-xs text-ink-muted">
              生成于 {data.generated_at.slice(0, 16).replace("T", " ")} UTC
            </time>
          </div>

          <div className="counselor-grid">
            <section className="studio-panel min-w-0">
              <div className="section-bar">
                <h2 className="section-title">脱敏专业分布</h2>
                {data.major_distribution.length > 12 && (
                  <span className="text-xs text-ink-muted">图表展示前 12 项，选上方学院看全院</span>
                )}
              </div>
              <div className="chart-frame">
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={data.major_distribution.slice(0, 12)} margin={{ left: 0, right: 12, top: 12, bottom: 8 }}>
                    <CartesianGrid vertical={false} stroke="#E2E6EC" />
                    <XAxis
                      dataKey="major"
                      interval={0}
                      tick={{ fontSize: 11, fill: "#425066" }}
                      tickFormatter={(v: string) => (v.length > 4 ? v.slice(0, 4) : v)}
                    />
                    <YAxis allowDecimals={false} width={38} />
                    <Tooltip formatter={(value) => [value, "模拟学生"]} />
                    <Bar dataKey="count" name="模拟学生" fill={colors.lake} maxBarSize={38} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="table-scroll max-h-72">
                <table className="studio-table">
                  <thead>
                    <tr>
                      <th>专业</th>
                      <th>人数</th>
                      <th>平均学分进度</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.major_distribution.map((row) => (
                      <tr key={row.major}>
                        <th scope="row">{safeText(row.major)}</th>
                        <td>{row.count}</td>
                        <td>{row.avg_progress_pct}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="studio-panel min-w-0">
              <div className="section-bar">
                <h2 className="section-title">学生高频困惑主题</h2>
              </div>
              <div className="chart-frame">
                <ResponsiveContainer width="100%" height={280}>
                  <BarChart data={data.top_student_concerns} layout="vertical" margin={{ right: 20, top: 10 }}>
                    <CartesianGrid horizontal={false} stroke="#E2E6EC" />
                    <XAxis type="number" domain={[0, 100]} unit="%" tick={{ fontSize: 11 }} />
                    <YAxis dataKey="topic" type="category" width={92} interval={0} tick={{ fontSize: 11 }} />
                    <Tooltip formatter={(value) => [`${value}%`, "场景占比"]} />
                    <Bar dataKey="share_pct" fill={colors.lake} maxBarSize={17} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <ul className="divide-y divide-stone text-sm">
                {data.top_student_concerns.map((row) => (
                  <li className="flex justify-between gap-3 px-4 py-2" key={row.topic}>
                    <span>{safeText(row.topic)}</span>
                    <span className="text-ink-muted">
                      {safeText(row.trend)} · {row.share_pct}%
                    </span>
                  </li>
                ))}
              </ul>
            </section>

            <section className="studio-panel min-w-0">
              <div className="section-bar">
                <h2 className="section-title">学业负荷预警分布</h2>
              </div>
              <div className="chart-frame">
                <ResponsiveContainer width="100%" height={210}>
                  <PieChart>
                    <Pie
                      data={workload}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={51}
                      outerRadius={79}
                      isAnimationActive={false}
                    >
                      {workload.map((row) => (
                        <Cell key={row.name} fill={row.color} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(value) => [`${value}%`, "场景占比"]} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="flex flex-wrap justify-center gap-3 px-4 pb-4 text-sm">
                {workload.map((row) => (
                  <span className="flex items-center gap-1.5" key={row.name}>
                    <i className="h-2.5 w-2.5 rounded-sm" style={{ background: row.color }} /> {row.name} {row.value}%
                  </span>
                ))}
              </div>
            </section>

            <section className="studio-panel min-w-0">
              <div className="section-bar">
                <h2 className="section-title">知识库新鲜度</h2>
              </div>
              <div className="chart-frame">
                <ResponsiveContainer width="100%" height={210}>
                  <BarChart data={freshness} margin={{ top: 12, right: 12 }}>
                    <CartesianGrid vertical={false} stroke="#E2E6EC" />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis width={38} allowDecimals={false} />
                    <Tooltip />
                    <Bar dataKey="value" name="资料条目" maxBarSize={44} isAnimationActive={false}>
                      {freshness.map((row) => (
                        <Cell key={row.name} fill={row.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <p className="px-4 pb-4 text-xs text-ink-muted">
                {freshness.map((row) => `${row.name} ${row.value} 条`).join(" · ")}。逾期条目可同时计入核验状态。
              </p>
            </section>
          </div>

          {/* 1. 培养方案先修课卡点洞察 */}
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
              基于已核验培养方案 DAG 计算某专业学生最容易触发连锁滞后的前置课程，供辅导员与学业导师开展前置学业预警。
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
                <Empty>当前筛选学院暂无精确 DAG 先修卡点记录。</Empty>
              </div>
            )}
          </section>

          {/* 2. 各校区 × 前沿科研方向证据缺口洞察 */}
          <section className="studio-panel" aria-label="各校区前沿科研方向证据缺口洞察">
            <div className="section-bar flex-wrap gap-2">
              <h2 className="section-title flex items-center gap-2">
                <Microscope size={16} className="text-lake" aria-hidden="true" />
                各校区 × 前沿科研方向证据缺口洞察
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <span className="studio-tag studio-tag-ginkgo">模拟场景</span>
                <span className="studio-tag studio-tag-dongwu tabular-nums">
                  直接缺口 {allGaps.filter((r) => r.has_direct_gap).length} / {allGaps.length}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3">
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="前沿方向筛选">
                <button
                  type="button"
                  className="filter-chip"
                  aria-pressed={gapDirection === ""}
                  onClick={() => setGapDirection("")}
                >
                  全部方向
                </button>
                {gapDirections.map((dir) => (
                  <button
                    key={dir}
                    type="button"
                    className="filter-chip"
                    aria-pressed={gapDirection === dir}
                    onClick={() => setGapDirection(gapDirection === dir ? "" : dir)}
                  >
                    {safeText(dir)}
                  </button>
                ))}
              </div>
              <label className="flex items-center gap-1.5 text-xs text-ink-secondary">
                <input
                  type="checkbox"
                  checked={onlyDirectGaps}
                  onChange={(event) => setOnlyDirectGaps(event.target.checked)}
                />
                仅看无直接命中的缺口组合
              </label>
            </div>
            {filteredGaps.length > 0 ? (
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
                    {filteredGaps.map((row) => (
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

          {/* 3. 数智学工真实部署与隐私合规规范卡 */}
          {governanceSpec && (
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
          )}

          <section className="studio-panel">
            <div className="section-bar">
              <h2 className="section-title">护栏脱敏合规日报</h2>
              <span className="studio-tag studio-tag-pine">{safeText(data.guardrail_audit_summary.status)}</span>
            </div>
            <p className="px-4 pt-3 text-xs text-ink-muted">
              统计截至 {data.generated_at.slice(0, 10)} · 当前服务或演示快照累计计数
            </p>
            <dl className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-4">
              {audit.map((row) => (
                <div className="rounded-panel border border-stone border-t-2 border-t-pine p-3" key={row.name}>
                  <dt className="text-sm text-ink-secondary">{row.name}</dt>
                  <dd className="font-mono text-xl font-semibold">{row.value}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="studio-panel">
            <div className="section-bar">
              <h2 className="section-title">90 天数据复核与待核实清单</h2>
              <span className="studio-tag studio-tag-ginkgo tabular-nums">{data.stale_review_items?.length ?? 0} 条</span>
            </div>
            {data.stale_review_items?.length ? (
              <div className="table-scroll max-h-96" tabIndex={0} aria-label="资料复核清单">
                <table className="studio-table tabular-nums">
                  <thead>
                    <tr>
                      <th scope="col">资料</th>
                      <th scope="col">距采集日</th>
                      <th scope="col">复核原因</th>
                      <th scope="col">来源</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.stale_review_items.map((row) => (
                      <tr key={`${row.collection}/${row.record_id}`}>
                        <th scope="row">{formatReviewTitle(row.title)}</th>
                        <td>{row.age_days == null ? "日期待核实" : `${row.age_days} 天`}</td>
                        <td>
                          {row.reasons
                            .map((reason) =>
                              reason === "pending_verification"
                                ? "待核实"
                                : reason === "stale"
                                  ? "超过 90 天"
                                  : reason === "due_soon"
                                    ? "即将满 90 天"
                                    : "需刷新来源",
                            )
                            .join("、")}
                        </td>
                        <td>
                          <Source value={row} compact />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-4">
                <Empty>当前没有待复核条目。</Empty>
              </div>
            )}
          </section>
        </>
      )}

      <DataNote target={{ type: "other", id: "counselor_anonymized" }}>
        {data && (
          <>
            <Source value={{ confidence_status: "脱敏演示" }} compact />
            <span>来源为模拟场景与服务审计统计 · 生成日期 {data.generated_at.slice(0, 10)}</span>
          </>
        )}
      </DataNote>
    </>
  );
}
