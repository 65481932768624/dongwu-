"use client";

import { useEffect, useState } from "react";
import { BookOpenCheck } from "lucide-react";
import { api } from "@/lib/api";
import { httpUrl, safeText, useRemote } from "@/lib/workspace";
import type { PolicyBundleKey, PolicyTab } from "@/types/api";
import { BulletList, DataNote, Empty, External, Failure, Loading, PageHeading, Source } from "./WorkspaceUI";

const tabs: ReadonlyArray<readonly [PolicyTab, string]> = [
  ["all_advancement", "升学全政策全景"], ["postgrad_recommendation", "保研推免"],
  ["exams", "考研考公与选调"], ["party_youth_league", "入团与入党流程"], ["study_abroad", "海外留学与交流"],
  ["student_work_and_volunteer_strategy", "学生干部与志愿"], ["scholarships", "苏大奖学金"], ["entrepreneurship", "大创与双创"],
];

const labels: Record<string, string> = {
  academic_subjects: "学硕科目", professional_subjects: "专硕科目", key_diff: "报考差异", subject: "考试科目",
  subjects: "考试科目", academic_threshold: "排名与学业门槛", amount_reference: "奖学金标准参考",
  basic_eligibility: "基本门槛", eligibility: "参评资格", bonus_requirements: "综测、志愿与成果要求",
  stacking_rules: "兼得规则", typical_schedule: "申报时间", category: "类别", name: "名称",
  authority: "主管单位", university: "适用学校", note: "备注", best_for: "适合学生", pros: "主要收益",
  cadre_role_comparison: "学生干部与社团岗位对比", role: "岗位", time_cost: "投入时间",
  college: "学院", college_ratio_note: "学院比例说明", college_reference_ranges: "各学院推免比例参考",
  overall_ratio_reference: "全校推免比例参考", reference_range: "参考范围", foreign_language_threshold: "外语门槛",
  moral_score_and_volunteer_rules: "综测德育分及志愿时长", platform: "记录平台", structure: "综测构成",
  scholarship_volunteer_threshold: "评奖志愿时长", star_volunteer_note: "志愿记录说明",
  scoring_framework: "综合评价与加分框架", research_and_competition_rules: "科研与竞赛加分",
  key_advice: "准备建议", timeline: "推免与夏令营时间轴", prep_timeline: "全年备考时间轴",
  party_membership_timeline: "入党申请与培养阶段", period: "时间", stage: "阶段", timing: "时间节点",
  step: "流程", actions: "行动", action: "行动", detail: "说明",
  subjects_by_major: "六专业初试科目对照", major: "专业", tracks: "招录方向与报考条件",
  university_eligibility: "院校资格", hard_requirements: "硬性条件",
  dachuang_program: "大创申报与结题", levels: "立项层级", types: "项目类型", priority_domains: "重点支持领域",
  workflow: "申报与验收流程", innovation_credits: "双创学分认定与置换", max_credits: "最高学分",
  eligible_activities: "可认定成果", substitution_rules: "选修课置换规则", application_cycles: "申报周期",
  incubation_and_spaces: "创业孵化与校内空间", platforms: "孵化平台", type: "类型", support: "支持内容",
  brand_competitions_link: "赛事与孵化衔接", micro_major: "创新创业微专业", target_audience: "选拔对象",
  modules: "培养模块", credit_recognition: "学分互认", closed_loop_pathway: "大一至大四双创路径",
  impact_chain: "综测与发展路径", items: "政策条目",
  title: "政策专题", institution: "适用学校", sections: "政策通道", overview: "概览", description: "说明",
  baoyan_tuimian: "保研推免全通道", domestic_kaoyan: "国内考研全通道", campus_elevation_and_selection: "校内学业跃升与二次选拔",
  hk_macau_tw_and_joint_master: "港澳台与境外升学", public_sector_and_grassroots: "体制内与基层服务",
  academic_baseline_and_graduation: "学业底线与毕业学位", policy_basis: "政策依据", regulation_basis: "制度依据",
  channels: "推免通道", national_timeline_rules: "全国推免时间轴", key_rules: "关键规则", quota_detail_status: "名额核验状态",
  annual_class_list_status: "班级清单核验状态", window: "时间窗口", official_platform: "官方平台", registration_portal: "报名入口",
  followup_policy_benefits: "后续政策衔接", project_breakdown: "项目对比", key_tip: "要点", key_warnings: "注意事项",
  red_lines: "学位授予红线", thresholds: "学业门槛", nuance: "适用范围与区别",
  youth_league: "入团申请与团内推优", party_membership: "入党五阶段流程", freshman_timeline: "本科各年级党团准备",
  career_and_campus_impact: "校园与升学就业影响", eligibility_conditions: "资格条件", application_process: "申请流程",
  zhihui_tuanjian_transfer: "智慧团建与组织关系转接", platform_url: "申请平台", steps: "操作步骤",
  honors_and_push_to_party: "团内评优与推优入党", core_role: "政策作用", key_process: "主要流程", campus_honors: "团内荣誉",
  detail_note: "学院细则", five_stages: "发展党员阶段", stage_name: "阶段名称", stage_number: "阶段序号",
  key_requirements: "核心要求", typical_duration: "时间参考", suda_specific_note: "苏大院系实施说明",
  college_quota_status: "学院名额核验状态", why_apply_in_freshman_fall: "大一准备说明", milestones: "各年级里程碑",
  grade: "年级", recommended_actions: "建议行动", scenario: "适用场景", impact: "影响",
  official_portals: "官方入口", url: "官方网站", responsibility: "职责", suda_exchange_programs: "苏大校际交换与研修",
  program_types: "交流项目类型", typical_grade: "适合年级", general_selection_criteria: "选拔条件",
  credit_transfer_policy: "课程认定与学分转换", regulation_name: "管理办法", principles: "转换原则",
  funding_and_csc: "交流资助与 CSC 公派", csc_programs: "CSC 公派项目", application_mode: "申请方式",
  eligibility_summary: "资格条件", duration_and_scope: "交流期限与范围", funding_coverage: "资助范围",
  suda_funding_overview: "苏大交流资助", eligibility_overview: "资助条件", evaluation_method: "评定方式",
  tier_categories: "资助等级", exact_amount_note: "金额核对说明", latest_amount_status: "金额核验状态",
  overseas_grad_tracks: "地区与申研路线对比", region: "地区", degree_types: "学位类型", core_dimensions: "申请要点",
  gpa: "绩点", language: "语言要求", standardized_tests: "标准化考试", soft_background: "实践与科研经历",
  admission_mechanism: "录取机制", prep_timeline_by_grade: "留学准备时间轴", focus: "准备重点",
};

const metadata = new Set(["version", "source_url", "official_url", "collected_at", "confidence_status", "stale_warning", "policy_name"]);
const timelines = new Set(["timeline", "prep_timeline", "party_membership_timeline", "workflow", "five_stages", "milestones",
  "prep_timeline_by_grade", "national_timeline_rules", "application_process", "key_process", "steps"]);
const tables = new Set(["subjects_by_major", "college_reference_ranges", "cadre_role_comparison", "overseas_grad_tracks",
  "career_and_campus_impact", "official_portals"]);
type PolicyObject = Record<string, unknown>;
type PolicySource = Parameters<typeof Source>[0]["value"];

function asRecord(value: unknown): PolicyObject | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as PolicyObject : undefined;
}

function policySource(value: PolicyObject, parent?: PolicySource): PolicySource {
  const field = (key: string) => typeof value[key] === "string" && value[key] ? String(value[key]) : undefined;
  return {
    confidence_status: field("confidence_status") ?? parent?.confidence_status,
    source_url: [field("source_url"), field("official_url"), parent?.source_url].find((url) => httpUrl(url)),
    collected_at: field("collected_at") ?? parent?.collected_at,
    stale_warning: typeof value.stale_warning === "boolean" ? value.stale_warning : field("collected_at") ? undefined : parent?.stale_warning,
  };
}

function fieldLabel(key: string) {
  return labels[key] ?? key.replace(/_/g, " ");
}

function values(record: PolicyObject) {
  return Object.entries(record).filter(([key, value]) => !metadata.has(key) && !key.endsWith("_id") && value !== null && value !== "");
}

function RecordFields({ record, source, omit }: { record: PolicyObject; source: PolicySource; omit?: string }) {
  return <dl className="policy-fields">{values(record).filter(([key]) => key !== omit).map(([key, value]) =>
    <div className={typeof value === "object" ? "policy-complex" : "policy-line"} key={key}>
      <dt>{fieldLabel(key)}</dt><dd><PolicyValue value={value} source={source} field={key} /></dd>
    </div>)}</dl>;
}

function PolicyValue({ value, source, field }: { value: unknown; source: PolicySource; field: string }) {
  if (Array.isArray(value)) {
    if (!value.length) return <span className="text-ink-muted">暂无记录</span>;
    if (value.every((item) => typeof item === "string")) return timelines.has(field)
      ? <ol className="vertical-timeline">{value.map((item, index) => <li key={index}>{safeText(item)}</li>)}</ol>
      : <BulletList items={value} />;
    const rows = value.map(asRecord);
    if (rows.every((row): row is PolicyObject => row !== undefined)) {
      if (timelines.has(field)) {
        return <ol className="vertical-timeline">{rows.map((row, index) => {
          const key = ["period", "stage_name", "stage", "step", "grade"].find((name) => typeof row[name] === "string");
          const provenance = policySource(row, source);
          return <li key={index}><h4 className="font-semibold text-ink">{safeText(String(key ? row[key] : "阶段安排"))}</h4>
            <RecordFields record={row} source={provenance} omit={key} />
            <Source value={provenance} />
          </li>;
        })}</ol>;
      }
      if (!tables.has(field)) return <div className="policy-card-list">{rows.map((row, index) => {
        const key = ["name", "title", "type", "role"].find((name) => typeof row[name] === "string");
        const provenance = policySource(row, source);
        return <article key={index} className="policy-summary-card">
          {key && <h4 className="font-semibold">{safeText(String(row[key]))}</h4>}
          <RecordFields record={row} source={provenance} omit={key} />
          <Source value={provenance} />
        </article>;
      })}</div>;
      const columns = Array.from(new Set(rows.flatMap((row) => values(row).map(([key]) => key))));
      return <div className="table-scroll"><table className="studio-table policy-table">
        <thead><tr>{columns.map((key) => <th key={key}>{fieldLabel(key)}</th>)}<th>资料来源</th></tr></thead>
        <tbody>{rows.map((row, index) => <tr key={index}>
          {columns.map((key) => <td key={key}><PolicyValue value={row[key]} source={policySource(row, source)} field={key} /></td>)}
          <td className="min-w-32"><Source value={policySource(row, source)} /></td>
        </tr>)}</tbody>
      </table></div>;
    }
    return <ul className="list-disc space-y-2 pl-4">{value.map((item, index) =>
      <li key={index}><PolicyValue value={item} source={source} field={field} /></li>)}</ul>;
  }
  const record = asRecord(value);
  if (record) {
    const provenance = policySource(record, source);
    return <div className="space-y-2"><RecordFields record={record} source={provenance} /><Source value={provenance} /></div>;
  }
  if (typeof value === "boolean") return value ? "是" : "否";
  if (typeof value === "number") return <span className="font-mono">{value}{field === "max_credits" ? " 学分" : ""}</span>;
  if (typeof value === "string") {
    return /^https?:\/\//i.test(value) ? <External url={value}>查看链接</External> : safeText(value);
  }
  return <span className="text-ink-muted">—</span>;
}

export function PoliciesHubView({ initialTab = "all_advancement", onContext }: {
  initialTab?: PolicyTab; onContext: (title: string) => void;
}) {
  const [tab, setTab] = useState<PolicyTab>(initialTab);
  const result = useRemote("policies", () => api.getPolicies());
  const title = tabs.find(([key]) => tab === key)?.[1] ?? "全量升学与校园政策";
  useEffect(() => onContext(title), [onContext, title]);
  const bundle = result.data;
  const sections = asRecord(bundle?.all_advancement.sections);
  const bundleKey: PolicyBundleKey = tab === "exams" || tab === "postgrad_recommendation"
    || tab === "student_work_and_volunteer_strategy" ? "advancement" : tab;
  const parent = bundle?.metadata[bundleKey];
  const blocks: Array<{ label: string; record: PolicyObject; source?: PolicySource }> = [];

  function add(label: string, value: unknown, parentSource?: PolicySource) {
    const record = asRecord(value);
    if (record && values(record).length) blocks.push({ label, record, source: policySource(record, parentSource) });
  }

  if (bundle) {
    if (tab === "all_advancement" && sections) {
      for (const [key, section] of values(sections)) add(fieldLabel(key), section, parent);
    } else if (tab === "postgrad_recommendation") {
      add("各学院推免与综合评价参考", bundle.advancement.postgrad_recommendation, parent);
      add("专项推免与全国时间轴", sections?.baoyan_tuimian, bundle.metadata.all_advancement);
    } else if (tab === "exams") {
      add("六专业初试科目对比", bundle.advancement.postgrad_entrance_exam, parent);
      add("国内考研全通道", sections?.domestic_kaoyan, bundle.metadata.all_advancement);
      add("考公与选调参考", bundle.advancement.civil_service_and_xuandiao, parent);
      add("体制内与基层服务发展", sections?.public_sector_and_grassroots, bundle.metadata.all_advancement);
    } else if (tab === "student_work_and_volunteer_strategy") {
      add(title, bundle.advancement.student_work_and_volunteer_strategy, parent);
    } else if (tab !== "scholarships") {
      for (const [key, value] of values(bundle[tab]).filter(([key]) => !["title", "institution", "authority"].includes(key))) {
        const record = asRecord(value);
        add(fieldLabel(key), record ?? { [key]: value }, parent);
      }
    }
  }

  return <>
    <PageHeading title="全量升学与校园政策" description="按专题比较条件、材料与时间节点，直接查阅官方来源。" />
    <nav className="section-tabs studio-panel" aria-label="政策主题">
      {tabs.map(([key, name]) => <button type="button" aria-pressed={tab === key} key={key} onClick={() => setTab(key)}>{name}</button>)}
    </nav>
    {result.loading && <Loading label="正在加载苏大政策手册…" />}
    {result.error && <Failure message={result.error} retry={result.retry} />}
    {bundle && <section className="studio-panel divide-y divide-stone">
      <div className="section-bar"><h2 className="section-title flex items-center gap-2"><BookOpenCheck size={18} className="text-lake" />{title}</h2></div>
      {tab === "scholarships" ? <>
        {bundle.scholarships_note && <p className="px-4 py-3 text-sm text-ink-muted">{safeText(bundle.scholarships_note)}</p>}
        {bundle.scholarships.length ? <div className="divide-y divide-stone">
          {bundle.scholarships.map((item, index) => <details key={String(item.scholarship_id ?? index)} open={index === 0}>
            <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-4 py-4 font-semibold">
              <span className="studio-tag studio-tag-ginkgo">{safeText(String(item.category ?? "奖学金"))}</span>
              {safeText(String(item.name ?? "奖学金条目"))}
            </summary>
            <div className="space-y-3 px-4 pb-4">
              <RecordFields record={Object.fromEntries(values(item).filter(([key]) => key !== "category"))}
                source={policySource(item, parent)} omit="name" />
              <Source value={policySource(item, parent)} />
            </div>
          </details>)}
        </div> : <div className="p-4"><Empty>暂无奖学金政策条目。</Empty></div>}
      </> : blocks.length ? (
        <div className="divide-y divide-stone">{blocks.map(({ label, record, source }, index) => {
          const fields = values(record);
          const single = fields.length === 1 ? fields[0] : undefined;
          return <details key={tab + label} open={index === 0} className="policy-section">
            <summary><span>{label}</span></summary>
            <div className="space-y-3 px-4 pb-4 lg:px-5">
              {typeof record.policy_name === "string" && <h3 className="font-medium">{safeText(record.policy_name)}</h3>}
              {single ? <PolicyValue field={single[0]} value={single[1]} source={source} />
                : <RecordFields record={record} source={source} omit="title" />}
              <Source value={source} />
            </div>
          </details>;
        })}</div>
      ) : <div className="p-4"><Empty>当前专题暂无公开条目。</Empty></div>}
      <DataNote target={{ type: "policy", id: tab }} />
    </section>}
    {!bundle && <DataNote target={{ type: "policy", id: tab }} />}
  </>;
}
