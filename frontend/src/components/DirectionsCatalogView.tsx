"use client";

import { useEffect, useState } from "react";
import { ChevronRight, Search, Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import { safeText, useDebounced, useRemote, type Profile } from "@/lib/workspace";
import type { DirectionDetailResponse, DirectionWhatToLearn } from "@/types/api";
import type { AdvisorContext, AskAdvisor } from "@/types/navigation";
import { directionQuestion, ResourceButton, Tier, type ResourceTarget } from "./shared/NavigationUI";
import { rankDirectionsForMajor } from "@/lib/matching";
import { ScenarioFilters, matchesScenario } from "./ScenarioFilters";
import { CompareButton, CompareTray, directionCompare, type CompareState } from "./CompareTray";
import { BookmarkButton, BulletList, DataNote, Empty, Failure, Loading, PageHeading, Source, Tags } from "./WorkspaceUI";

const learning: [keyof DirectionWhatToLearn, string][] = [
  ["extracurricular_core", "课外核心知识"], ["campus_foundations", "校内基础课"], ["advanced_topics", "进阶拓展"],
  ["extracurricular_skills", "课外实操技能"], ["recommended_resources", "推荐资源"],
];

export function DirectionsCatalogView({ profile, initialId, onContext, onOpen, onAsk, compare }: {
  profile: Profile;
  initialId?: string;
  onContext: AdvisorContext;
  onOpen: (target: ResourceTarget) => void;
  onAsk: AskAdvisor;
  compare: CompareState;
}) {
  const [prioritize, setPrioritize] = useState(false);
  const majors = useRemote("directions-majors", () => api.getMajorsCatalog(), prioritize);
  const [scenario, setScenario] = useState("");
  const [group, setGroup] = useState("");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(initialId);
  const q = useDebounced(query.trim());
  const result = useRemote(JSON.stringify([group, q]), () => api.listDirections({ domain_group: group, q }));
  const catalog = result.data;
  const filtered = (catalog?.directions ?? []).filter((item) => matchesScenario(scenario, item));
  const rows = prioritize ? rankDirectionsForMajor(filtered, majors.data?.majors.find((item) => item.major_id === profile.major))
    : filtered;
  const row = rows.find((item) => item.direction_id === selected) ?? rows[0];
  const detail = useRemote(row?.direction_id ?? "", () => api.getDirectionDetail(row!.direction_id), Boolean(row));
  const target = detail.data?.direction.direction_id === row?.direction_id ? detail.data : undefined;
  const title = row?.name;
  const candidateId = row && "cand_dir_" + row.direction_id;
  useEffect(() => { onContext(title ?? "", candidateId); }, [onContext, title, candidateId]);

  return <>
    <PageHeading title="全景方向与技能" description="按兴趣跨专业探索课内基础、课外技能和可以动手做的项目。" 
      aside={catalog && <span className="studio-tag studio-tag-lake">{catalog.domain_groups.length} 大领域</span>} />
    <div className="studio-panel">
      <nav className="section-tabs" aria-label="方向领域">
        {["", ...(catalog?.domain_groups ?? [])].map((item) =>
          <button type="button" key={item} aria-pressed={group === item} onClick={() => setGroup(item)}>{item || "全部方向"}</button>)}
      </nav>
      <div className="border-t border-stone p-3"><ScenarioFilters value={scenario} onChange={setScenario} /></div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone p-3">
        <label className="search-field"><Search size={16} /><input value={query} aria-label="搜索方向或技能"
          placeholder="搜索方向、语言、工具或课程" onChange={(event) => setQuery(event.target.value)} /></label>
        <button className="studio-button" type="button" aria-pressed={prioritize} onClick={() => setPrioritize(!prioritize)}>优先显示本专业适配方向</button>
        {majors.error && <Failure message={majors.error} retry={majors.retry} />}
        {catalog && <span className="text-xs text-ink-muted">{rows.length} 个方向</span>}
      </div>
    </div>
    {result.loading && <Loading label="正在检索学习方向…" />}
    {result.error && <Failure message={result.error} retry={result.retry} />}
    {catalog && !row && <Empty>没有匹配的方向，试试其他技能或切换领域。</Empty>}
    {row && <div className="master-grid studio-panel">
      <nav className="master-list" aria-label="方向名录">
        <div className="section-bar"><h2 className="section-title">方向名录</h2></div>
        <div className="master-scroll">
          {rows.map((item) => <div key={item.direction_id} className="border-b border-stone"><button type="button" className="master-option border-b-0"
            aria-current={row.direction_id === item.direction_id ? "true" : undefined} onClick={() => setSelected(item.direction_id)}>
            <span className="flex items-center justify-between gap-2">
              <span className="font-semibold">{safeText(item.name)}</span><ChevronRight size={14} className="shrink-0" />
            </span>
            <span className="block text-xs text-ink-secondary">{item.domain_group}</span>
          </button><div className="px-4 pb-3"><Source value={item} compact /></div></div>)}
        </div>
      </nav>
      <div className="min-w-0">
        {detail.loading && <div className="p-4"><Loading label="正在匹配苏大课题组和竞赛…" /></div>}
        {detail.error && <div className="p-4"><Failure message={detail.error} retry={detail.retry} /></div>}
        {target && <DirectionDetails compare={compare} detail={target} onOpen={onOpen} onAsk={onAsk} />}
      </div>
    </div>}
    <CompareTray compare={compare} kind="direction" />
    <DataNote target={{ type: "other", id: row?.direction_id ?? "" }} />
  </>;
}

function DirectionDetails({ compare, detail, onOpen, onAsk }: {
  compare: CompareState;
  detail: DirectionDetailResponse;
  onOpen: (target: ResourceTarget) => void;
  onAsk: AskAdvisor;
}) {
  const { direction, matched_labs: labs, matched_competitions: competitions, matched_outlets: outlets } = detail;
  return <article className="divide-y divide-stone">
    <header className="space-y-3 p-4 lg:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="studio-tag studio-tag-lake">{direction.domain_group}</span>
        {direction.not_limited_to_major && <span className="studio-tag studio-tag-neutral">不限专业</span>}
      </div>
      <h2 className="text-xl font-semibold tracking-tight">{safeText(direction.name)}</h2>
      <p className="max-w-prose text-sm leading-6">{safeText(direction.summary)}</p>
      <p className="text-sm text-ink-secondary"><strong className="font-medium">适合人群</strong> {safeText(direction.suitable_for)}</p>
      {!!direction.suitable_majors?.length && <div><h3 className="mb-1 text-xs font-semibold">适配专业</h3><Tags items={direction.suitable_majors} /></div>}
      {!!direction.suitable_disciplines?.length && <div><h3 className="mb-1 text-xs font-semibold">适配学科</h3><Tags items={direction.suitable_disciplines} color="lake" /></div>}
      <Tags items={direction.languages_and_tools} />
      <Source value={direction} />
      <div className="flex flex-wrap gap-2">
        <BookmarkButton item={{ type: "direction", id: direction.direction_id, title: direction.name, subtitle: direction.domain_group }} />
        <CompareButton compare={compare} item={directionCompare(direction)} />
        <button type="button" className="studio-primary" onClick={() => onAsk(directionQuestion(direction.name), "cand_dir_" + direction.direction_id)}>
        <Sparkles size={16} /> 围绕此方向向 AI 参谋继续提问
      </button></div>
    </header>
    <section className="space-y-3 p-4 lg:p-5">
      <h3 className="section-title">该学什么</h3>
      <div className="direction-learning">
        {learning.filter(([field]) => direction.what_to_learn[field]?.length).map(([field, label]) => <div key={field}><h4>{label}</h4><BulletList items={direction.what_to_learn[field] ?? []} /></div>)}
      </div>
    </section>
    <section className="space-y-3 p-4 lg:p-5">
      <h3 className="section-title">大概要做什么</h3>
      <ol className="vertical-timeline max-w-prose text-sm leading-6">
        {direction.what_to_do.map((step) => <li key={step}>{safeText(step)}</li>)}
      </ol>
    </section>
    <section className="space-y-3 p-4 lg:p-5">
      <h3 className="section-title">苏大跨学院课题组</h3>
      {!labs.length && <Empty>暂未找到匹配的公开课题组。</Empty>}
      <div className="resource-list">
        {labs.map((lab) => <div key={lab.lab_id}>
          <div><h4>{safeText(lab.lab_name)}</h4><p>{safeText(lab.advisor_name)} · {safeText(lab.college)}</p>
            <Tags items={lab.required_skills.core_tech.slice(0, 4)} /><Source value={lab} compact /></div>
          <ResourceButton onClick={() => onOpen({ view: "labs", id: lab.lab_id })}>查看课题组 / 写自荐信</ResourceButton>
        </div>)}
      </div>
    </section>
    <section className="space-y-3 p-4 lg:p-5">
      <h3 className="section-title">推荐竞赛</h3>
      {!competitions.length && <Empty>暂未找到匹配的竞赛。</Empty>}
      <div className="resource-list">
        {competitions.map((item) => <div key={item.comp_id}>
          <div><h4><Tier tier={item.tier} /> {safeText(item.name)}</h4>
            <p>企业认可度 {safeText(item.enterprise_recognition)} · 保研认可度 {safeText(item.postgrad_recognition)}</p>
            <Source value={item} compact /></div>
          <ResourceButton onClick={() => onOpen({ view: "competitions", id: item.comp_id })}>查看竞赛详情</ResourceButton>
        </div>)}
      </div>
    </section>
    {outlets.length > 0 && <section className="space-y-3 p-4 lg:p-5">
      <h3 className="section-title">相关就业路线</h3>
      <div className="resource-list">
        {outlets.map((item) => <details key={item.outlet_id} className="border-b border-stone py-2">
          <summary className="cursor-pointer text-sm font-medium">{safeText(item.title)}</summary>
          <div className="mt-2 space-y-2 text-sm leading-6">
            <p>{safeText(item.role_summary)}</p><Tags items={item.must_have_skills} />
            <ol className="vertical-timeline">
              {item.learning_roadmap.map((stage) => <li key={stage.stage}>
                <h4>{safeText(stage.stage)} · {safeText(stage.focus)}</h4>
                <BulletList items={[...stage.topics, ...stage.deliverables]} />
              </li>)}
            </ol>
            <Source value={item} />
          </div>
        </details>)}
      </div>
    </section>}
  </article>;
}
