"use client";

import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { UsersRound } from "lucide-react";
import { api } from "@/lib/api";
import { safeText, useRemote } from "@/lib/workspace";
import type { CounselorOverviewResponse } from "@/types/api";
import { DataNote, Empty, Failure, Loading, PageHeading, Source } from "./WorkspaceUI";
import {
  COUNSELOR_DEMO_PASSPHRASE,
  CampusResearchGapsPanel,
  CounselorRoleGateBar,
  GovernanceComplianceSpecCard,
  PrerequisiteBottlenecksPanel,
  buildGovernanceBriefMarkdown,
  renderCampusResearchGapsPanel,
  renderCounselorRoleGateBar,
  renderGovernanceComplianceSpecCard,
  renderPrerequisiteBottlenecksPanel,
  useCounselorGovernanceState,
} from "./counselor/CounselorGovernancePanels";

export {
  COUNSELOR_DEMO_PASSPHRASE,
  buildGovernanceBriefMarkdown,
  CounselorRoleGateBar,
  PrerequisiteBottlenecksPanel,
  CampusResearchGapsPanel,
  GovernanceComplianceSpecCard,
};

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

export function CounselorDashboardView({ initialData }: { initialData?: CounselorOverviewResponse } = {}) {
  const [college, setCollege] = useState("");
  const result = useRemote(`counselor-${college}`, () => api.getCounselorOverview(college), !initialData);
  const data = initialData ?? result.data;
  const colleges = data?.colleges ?? result.previous?.colleges ?? [];
  const governance = useCounselorGovernanceState(data);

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

  return (
    <>
      <PageHeading
        title="辅导员脱敏看板"
        description="查看模拟学生群体的目标、学业进度、先修课卡点、校区科研证据缺口及数智学工合规治理规范。"
      />

      {renderCounselorRoleGateBar(governance, Boolean(data))}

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

          {renderPrerequisiteBottlenecksPanel(data.prerequisite_bottlenecks ?? [])}
          {renderCampusResearchGapsPanel(governance)}
          {renderGovernanceComplianceSpecCard(data.governance_spec)}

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
