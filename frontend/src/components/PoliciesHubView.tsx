"use client";

import { useState } from "react";
import { BookOpenCheck } from "lucide-react";
import { api } from "@/lib/api";
import { httpUrl, safeText, useRemote } from "@/lib/workspace";
import { BulletList, DataNote, Empty, External, Failure, Loading, PageHeading, Source } from "./WorkspaceUI";

const tabs = [
  ["postgrad_recommendation", "保研推免"], ["postgrad_entrance_exam", "考研路线"],
  ["civil_service_and_xuandiao", "考公与选调"], ["student_work_and_volunteer_strategy", "学生干部与志愿时长"],
  ["scholarships", "苏大奖学金政策"], ["entrepreneurship", "大创与创新创业"],
] as const;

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
};

const metadata = new Set(["version", "source_url", "official_url", "collected_at", "confidence_status", "stale_warning", "policy_name", "scholarship_id"]);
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
  return Object.entries(record).filter(([key, value]) => !metadata.has(key) && value !== null && value !== "");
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
    if (value.every((item) => typeof item === "string")) return <BulletList items={value} />;
    const rows = value.map(asRecord);
    if (rows.every((row): row is PolicyObject => row !== undefined)) {
      if (["timeline", "prep_timeline", "party_membership_timeline", "workflow"].includes(field)) {
        return <ol className="vertical-timeline">{rows.map((row, index) => {
          const key = ["period", "stage", "step"].find((name) => typeof row[name] === "string");
          const provenance = policySource(row, source);
          return <li key={index}><h4 className="font-semibold text-ink">{safeText(String(key ? row[key] : "阶段安排"))}</h4>
            <RecordFields record={row} source={provenance} omit={key} />
            <Source value={provenance} />
          </li>;
        })}</ol>;
      }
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

export function PoliciesHubView() {
  const [tab, setTab] = useState<(typeof tabs)[number][0]>(tabs[0][0]);
  const result = useRemote("policies", () => api.getPolicies());
  const title = tabs.find(([key]) => tab === key)?.[1] ?? "";
  const bundle = result.data;
  const scope = tab === "scholarships" || tab === "entrepreneurship" ? tab : "advancement";
  const parent = bundle?.metadata[scope];
  const record = tab === "entrepreneurship" ? bundle?.entrepreneurship : asRecord(bundle?.advancement[tab]);
  const source = record ? policySource(record, parent) : parent;
  const entrepreneurship = values(bundle?.entrepreneurship ?? {});
  return <>
    <PageHeading title="保研奖助与双创" description="对照申请条件、材料与时间节点，定位需要向学院核验的政策条款。" />
    <nav className="section-tabs studio-panel" aria-label="政策主题">
      {tabs.map(([key, name]) => <button type="button" aria-pressed={tab === key} key={key} onClick={() => setTab(key)}>{name}</button>)}
    </nav>
    {result.loading && <Loading label="正在加载苏大政策手册…" />}
    {result.error && <Failure message={result.error} retry={result.retry} />}
    {bundle && <section className="studio-panel divide-y divide-stone">
      <div className="section-bar"><h2 className="section-title flex items-center gap-2"><BookOpenCheck size={18} className="text-lake" />{title}</h2></div>
      {tab === "scholarships" ? (
        bundle.scholarships.length ? <div className="divide-y divide-stone">
          {bundle.scholarships.map((item, index) => <details key={String(item.scholarship_id ?? index)} open={index === 0}>
            <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-4 py-4 font-semibold">
              <span className="studio-tag studio-tag-ginkgo">{safeText(String(item.category ?? "奖学金"))}</span>
              {safeText(String(item.name ?? "奖学金条目"))}
            </summary>
            <div className="space-y-3 px-4 pb-4">
              <RecordFields record={Object.fromEntries(values(item).filter(([key]) => key !== "category"))} source={policySource(item, parent)} omit="name" />
              <Source value={policySource(item, parent)} />
            </div>
          </details>)}
        </div> : <div className="p-4"><Empty>暂无奖学金政策条目。</Empty></div>
      ) : tab === "entrepreneurship" ? (
        entrepreneurship.length ? <div className="divide-y divide-stone">{entrepreneurship.map(([key, value]) => <section key={key} className="space-y-3 p-4">
          <h3 className="section-title">{fieldLabel(key)}</h3>
          <PolicyValue value={value} source={source} field={key} />
          {!asRecord(value) && <Source value={source} />}
        </section>)}</div> : <div className="p-4"><Empty>暂无公开的双创政策条目。</Empty></div>
      ) : record ? (
        <div className="space-y-3 p-4 lg:p-5">
          {typeof record.policy_name === "string" && <h3 className="font-semibold">{safeText(record.policy_name)}</h3>}
          <Source value={policySource(record, parent)} />
          <RecordFields record={record} source={policySource(record, parent)} />
        </div>
      ) : <div className="p-4">
        {Array.isArray(bundle.advancement.items) ? <PolicyValue value={bundle.advancement.items} source={parent} field="items" />
          : <Empty>当前政策专题暂无公开条目。</Empty>}
      </div>}
      <DataNote target={{ type: "policy", id: tab }}><Source value={source} /></DataNote>
    </section>}
    {!bundle && <DataNote target={{ type: "policy", id: tab }} />}
  </>;
}
