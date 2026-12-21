"use client";

import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowRight, CalendarDays } from "lucide-react";
import { api } from "@/lib/api";
import { copyStudentCard, majorName as defaultMajorName, safeText, toggleStoredCheck, useDebounced, useInterviewMastery, usePortfolioChecks, useRemote, useStoredState, type Profile } from "@/lib/workspace";
import { explainOutletSkillMatches, freshGradReference, majorFit, majorKey, outletRequiredSkills } from "@/lib/matching";
import { safeSourceUrl } from "@/lib/privacy";
import type { CourseItem, OutletItem } from "@/types/api";
import type { ResourceTarget } from "./ConversationalHubView";
import { ScenarioFilters, matchesScenario } from "./ScenarioFilters";
import { CompareButton, CompareTray, outletCompare, type CompareState } from "./CompareTray";
import { AchievementContext, BookmarkButton, BulletList, DataNote, Empty, Failure, Loading, MajorPicker, Meter, Source, Tags } from "./WorkspaceUI";

const sectors: ReadonlyArray<readonly [string, RegExp]> = [
  ["软件互联网", /软件与后端/],
  ["AI 算法与游戏", /AI与算法|游戏/],
  ["电子、单片机、IC、光电与机器人", /硬件与嵌入式|芯片与半导体|光电|机器人/],
  ["材料、化工与能源", /材料与新能源/],
  ["临床、医药与生命科学", /临床|医药|生命科学/],
  ["金融、财会与咨询", /金融|财会|咨询|人力|市场|运营与供应链/],
  ["法学、体制与考公", /法学|合规|公共管理/],
  ["产品、设计、建筑、传媒与教育", /视觉|建筑|传媒|教育|外语|产品/],
];
const decisionLabels = {
  degree_preference: "学历定位", cross_major_difficulty: "跨专业门槛", suzhou_ecosystem_fit: "区域生态",
};
const matrixLabels = {
  must_have: "必备硬技能", tools_and_frameworks: "工具与框架", bonus_skills: "进阶加分", campus_foundations: "校内基础课",
};
const jobTabs = ["岗位全景与差距", "四年路线与作品集", "校招笔面试实战", "晋升通道与苏大资源联动"];
type OpenResource = (target: ResourceTarget) => void;

function DecisionBadges({ row, compact = false }: { row: OutletItem; compact?: boolean }) {
  const degree = compact && row.degree_preference === "建议读研深造" ? "建议读研" : row.degree_preference;
  const region = compact && row.suzhou_ecosystem_fit === "苏州优势集群" ? "苏州集群" : row.suzhou_ecosystem_fit;
  return <span className="job-decision-strip">
    {degree && <span className="studio-tag studio-tag-lake">{degree}</span>}
    {row.cross_major_difficulty && (!compact || row.cross_major_difficulty === "跨专业友好") &&
      <span className="studio-tag studio-tag-ginkgo">{row.cross_major_difficulty}</span>}
    {region && (!compact || region === "苏州集群") && <span className="studio-tag studio-tag-pine">{region}</span>}
  </span>;
}

function disciplineFit(row: OutletItem, id: string, name: string) {
  const fit = majorFit(row.related_majors, id, name);
  if (fit === 2 && majorKey(name) === "临床医学" && /^临床医疗/.test(row.category)) return 3;
  return fit;
}

function lawRoleGroup(row: OutletItem) {
  if (/公务员|公检法|法律与体制/.test(row.title + row.category)) return "public";
  if (/企业法务|企业法务与合规/.test(row.title + row.category)) return "inhouse";
  if (/律所|律师/.test(row.title)) return "firm";
  return row.category;
}

export function careerRadar(outlets: OutletItem[], id: string, name: string, score: (row: OutletItem) => number) {
  const fit = (row: OutletItem) => disciplineFit(row, id, name);
  const ranked = outlets.filter((row) => fit(row) || score(row) > 0).sort((a, b) =>
    (score(b) - score(a)) * 0.7 + (fit(b) - fit(a)) * 10 || fit(b) - fit(a));
  if (majorKey(name) !== "法学" || ranked.some((row) => score(row) > 0)) return ranked.slice(0, 3);
  // Spread equal-fit options across the main legal career paths.
  const seen = new Set<string>();
  const diverse = ranked.filter((row) => {
    const group = lawRoleGroup(row);
    if (seen.has(group)) return false;
    seen.add(group);
    return fit(row) === 3;
  });
  const core = diverse.filter((row) => ["firm", "inhouse", "public"].includes(lawRoleGroup(row)));
  return Array.from(new Set([...core, ...ranked])).slice(0, 3);
}

const noCourses: CourseItem[] = [];
const noSkills: string[] = [];

export function CareerRoadmapsView({ profile, majorName = defaultMajorName(profile.major), courses = noCourses, skills = noSkills, initialId, onAsk, onContext, onOpen, compare }: {
  profile: Profile; majorName?: string; courses?: CourseItem[]; skills?: string[]; initialId?: string; onAsk: (text: string) => void; onContext: (text: string) => void;
  onOpen: OpenResource; compare: CompareState;
}) {
  const [major, setMajor] = useState(initialId === "major" ? profile.major : "");
  const [selected, setSelected] = useState(initialId ?? "");
  const [sector, setSector] = useState("");
  const [industry, setIndustry] = useState("");
  const [scenario, setScenario] = useState("");
  const [keyword, setKeyword] = useState("");
  const [skill, setSkill] = useState("");
  const [sort, setSort] = useState<"match" | "industry">("match");
  const [decisions, setDecisions] = useState({ degree_preference: "", cross_major_difficulty: "", suzhou_ecosystem_fit: "" });
  const detail = useRef<HTMLElement>(null);
  const [focusId, setFocusId] = useState("");
  const filters = { ...decisions, major_id: major, industry_sector: industry, q: useDebounced(keyword), skill: useDebounced(skill) };
  const filtered = Object.values(filters).some(Boolean);
  const results = useRemote(JSON.stringify(filters), () => api.listOutlets(filters), filtered);
  const all = useRemote("outlet-sectors", () => api.listOutlets());
  const listing = filtered ? results : all;
  const pattern = sectors.find(([label]) => label === sector)?.[1];
  const outlets = (listing.data ?? []).filter((row) => (!pattern || pattern.test(row.category)) && matchesScenario(scenario, row));
  const industries = Array.from(new Set((all.data ?? []).filter((row) => !pattern || pattern.test(row.category))
    .map((row) => row.industry_sector).filter(Boolean))).sort();
  const sources = useMemo(() => {
    const labels = new Map<string, Set<string>>();
    const track = (skill: string, label: string) => {
      if (!labels.has(skill)) labels.set(skill, new Set());
      labels.get(skill)!.add(label);
    };
    profile.knownSkills?.forEach((skill) => track(skill, "已填写技能 · " + skill));
    skills.forEach((skill) => track(skill, skill));
    courses.forEach((course) => course.skills_gained.forEach((skill) => track(skill, course.name + " · " + skill)));
    return labels;
  }, [courses, profile.knownSkills, skills]);
  const scores = useMemo(() => {
    const skills = Array.from(sources.keys());
    return new Map((all.data ?? []).map((row) => [row.outlet_id, explainOutletSkillMatches(row, skills)]));
  }, [all.data, sources]);
  const fit = (row: OutletItem) => disciplineFit(row, profile.major, majorName);
  const score = (row: OutletItem) => scores.get(row.outlet_id)?.percent ?? 0;
  const compositeScore = (row: OutletItem) => score(row) * 0.70 + fit(row) * 10;
  const rank = (a: OutletItem, b: OutletItem) => compositeScore(b) - compositeScore(a) || fit(b) - fit(a);
  const qualifies = (row: OutletItem) => fit(row) > 0 || score(row) > 0;
  const radar = careerRadar(all.data ?? [], profile.major, majorName, score);
  const matchingFilter = Boolean(filtered || sector || scenario);
  const ranked = outlets.filter((row) => matchingFilter || qualifies(row) || row.outlet_id === selected).sort(rank);
  const groups = sort === "match" ? [["", ranked] as const] :
    Array.from(new Set(outlets.map((item) => item.category))).map((category) => [category, outlets.filter((row) => row.category === category)] as const);
  const { unlockBadge } = useContext(AchievementContext);
  const [milestones, updateMilestones, milestonesReady] = useStoredState<string[]>("soopath-career-milestones", []);
  function recordMilestone(id: string) {
    updateMilestones((prior) => prior.includes(id) ? prior : [...prior, id]);
  }
  useEffect(() => {
    if (milestonesReady && matchingFilter && outlets.length && !milestones.includes("filtered")) {
      updateMilestones((prior) => prior.includes("filtered") ? prior : [...prior, "filtered"]);
    }
  }, [matchingFilter, milestones, milestonesReady, outlets.length, updateMilestones]);
  useEffect(() => {
    if (milestones.includes("filtered") && milestones.includes("interview")) unlockBadge("career_ready");
  }, [milestones, unlockBadge]);
  const outlet = outlets.find((row) => row.outlet_id === selected) ??
    groups.flatMap(([, rows]) => rows).find((row) => profile.direction && row.title.includes(profile.direction)) ?? groups[0]?.[1][0];
  const title = outlet?.title;
  useEffect(() => { if (title) onContext(title); }, [onContext, title]);

  useEffect(() => {
    if (!focusId || focusId !== outlet?.outlet_id || !detail.current) return;
    detail.current.focus({ preventScroll: true });
    detail.current.scrollIntoView({ block: "start" });
    setFocusId("");
  }, [focusId, outlet?.outlet_id]);

  function pick(row: OutletItem, reset = false) {
    if (reset) {
      setMajor(""); setSector(""); setIndustry(""); setScenario(""); setKeyword(""); setSkill("");
      setDecisions({ degree_preference: "", cross_major_difficulty: "", suzhou_ecosystem_fit: "" });
    }
    setSelected(row.outlet_id);
    setFocusId(row.outlet_id);
  }

  return <>
    <section className="studio-panel space-y-3 p-4" aria-label="岗位筛选">
      <div className="flex flex-wrap gap-2" role="group" aria-label="岗位排序">
        <button type="button" className="filter-chip" aria-pressed={sort === "match"} onClick={() => setSort("match")}>按我的技能匹配度排序</button>
        <button type="button" className="filter-chip" aria-pressed={sort === "industry"} onClick={() => setSort("industry")}>按行业分类浏览</button>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="岗位快筛">
        <button className="filter-chip" type="button" aria-pressed={major === profile.major} onClick={() => setMajor(major === profile.major ? "" : profile.major)}>
          仅看本专业对口{all.data ? "（" + all.data.filter((row) => fit(row) >= 2).length + "）" : ""}
        </button>
        {([["degree_preference", "本科直通"], ["cross_major_difficulty", "跨专业友好"], ["suzhou_ecosystem_fit", "苏州优势集群"]] as const).map(([key, label]) =>
          <button className="filter-chip" type="button" key={key} aria-pressed={decisions[key] === label}
            onClick={() => setDecisions({ ...decisions, [key]: decisions[key] === label ? "" : label })}>{label}</button>)}
      </div>
      <ScenarioFilters value={scenario} onChange={setScenario} />
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <select className="studio-input min-w-0" aria-label="行业板块" value={sector} onChange={(event) => { setSector(event.target.value); setIndustry(""); }}>
          <option value="">全部行业板块</option>{sectors.map(([label]) => <option key={label}>{label}</option>)}
        </select>
        <select className="studio-input min-w-0" aria-label="细分行业" value={industry} onChange={(event) => setIndustry(event.target.value)}>
          <option value="">全部细分行业</option>{industries.map((entry) => <option key={entry}>{entry}</option>)}
        </select>
        {(Object.keys(decisionLabels) as Array<keyof typeof decisions>).map((key) => <select key={key} className="studio-input min-w-0"
          aria-label={decisionLabels[key]} value={decisions[key]} onChange={(event) => setDecisions({ ...decisions, [key]: event.target.value })}>
          <option value="">全部{decisionLabels[key]}</option>
          {Array.from(new Set((all.data ?? []).map((row) => row[key]).filter(Boolean))).map((value) => <option key={value}>{value}</option>)}
        </select>)}
        <input className="studio-input min-w-0" aria-label="岗位关键词" placeholder="搜索岗位、JD 或工作日常" value={keyword}
          onChange={(event) => setKeyword(event.target.value)} />
        <input className="studio-input min-w-0" aria-label="岗位技能" list="roadmap-skills" placeholder="筛选技能，如 Python" value={skill}
          onChange={(event) => setSkill(event.target.value)} />
        <datalist id="roadmap-skills">{["Python", "SQL", "Java", "Unity", "FPGA", "Figma", "计量经济学", "法律检索"].map((item) =>
          <option key={item} value={item} />)}</datalist>
      </div>
      <details open={major ? true : undefined}><summary className="mb-2 cursor-pointer text-sm font-medium">按关联专业筛选</summary>
        <MajorPicker label="岗位关联专业" value={major} onChange={setMajor} allowAll />
      </details>
    </section>
    {radar.length > 0 && <section className="studio-panel v7-stack">
      <div><h2 className="section-title">我的岗位雷达 · Top 3</h2>
        {!sources.size && <p className="text-sm text-ink-muted">当前优先展示本专业对口岗位，可勾修课程或在 AI 参谋中补充已会技能。</p>}</div>
      <div className="studio-v7-grid">{radar.map((row) => <button className="studio-v7-card text-left" type="button" key={row.outlet_id} onClick={() => pick(row, true)}>
        <strong>{safeText(row.title)} <span className="studio-tag studio-tag-pine">{score(row)}% 技能匹配</span></strong>
        <DecisionBadges row={row} />
      </button>)}</div>
    </section>}
    {listing.loading && <Loading label="正在加载就业方向…" />}
    {(listing.error || all.error) && <Failure message={listing.error ?? all.error ?? ""} retry={listing.error ? listing.retry : all.retry} />}
    {listing.data && !outlet && <Empty>暂无匹配岗位。可缩短关键词或调整行业、技能与专业筛选。</Empty>}
    {outlet && <div className="master-grid career-grid studio-panel">
      <nav aria-label="就业方向" className="master-list">
        <div className="section-bar"><h2 className="section-title">岗位目录</h2><span className="text-xs text-ink-muted">{groups.reduce((total, [, rows]) => total + rows.length, 0)} 个岗位</span></div>
        <div className="master-scroll">{groups.map(([category, rows]) => <div key={category}>
          {category && <h3 className="border-b border-stone bg-canvas px-4 py-2 text-xs font-medium text-ink-muted">{safeText(category)}</h3>}
          {rows.map((row) => <button className="master-option" aria-current={outlet.outlet_id === row.outlet_id ? "true" : undefined} key={row.outlet_id}
            type="button" onClick={() => pick(row)}>
            <span className="flex flex-wrap items-center justify-between gap-2"><span>{safeText(row.title)}</span>
              {sources.size > 0 && <span className="studio-tag studio-tag-pine" aria-label={score(row) + "% 技能匹配，" + outletRequiredSkills(row).length + " 项必备技能"}>{score(row)}%</span>}</span>
            <DecisionBadges row={row} compact />
          </button>)}
        </div>)}</div>
      </nav>
      <article ref={detail} tabIndex={-1} className="job-detail min-w-0 divide-y divide-stone">
        <header className="v7-stack">
          <h2 className="text-xl font-semibold">{safeText(outlet.title)}</h2>
          <Tags items={[outlet.category, outlet.industry_sector].filter(Boolean)} color="lake" />
          <DecisionBadges row={outlet} />
          <div className="flex flex-wrap gap-2">
            <BookmarkButton item={{ type: "outlet", id: outlet.outlet_id, title: outlet.title, subtitle: outlet.category }} />
            <CompareButton item={outletCompare(outlet)} compare={compare} />
            <button type="button" className="studio-button" onClick={() => onAsk("我想为「" + outlet.title + "」做岗位规划，应该先补哪些能力？")}>
              去 AI 参谋规划此岗位 <ArrowRight size={15} /></button>
          </div>
        </header>
        <JobCockpit key={outlet.outlet_id} outlet={outlet} match={scores.get(outlet.outlet_id) ?? explainOutletSkillMatches(outlet, Array.from(sources.keys()))} sources={sources}
          onOpen={onOpen} onInterview={() => recordMilestone("interview")} />
        <DataNote target={{ type: "outlet", id: outlet.outlet_id }}><Source value={outlet} /></DataNote>
      </article>
    </div>}
    <CompareTray compare={compare} kind="outlet" />
    {!outlet && <DataNote target={{ type: "outlet", id: "" }} />}
  </>;
}

export function FreshGradCard({ requirements }: { requirements: NonNullable<OutletItem["fresh_grad_requirements"]> }) {
  return <section className="studio-panel policy-editorial v8-panel space-y-4" aria-label="应届生校招要求">
    <header className="space-y-2">
      <h3 className="section-title">应届生校招核心备考参考</h3>
      <p>{freshGradReference.slice(freshGradReference.indexOf("（") + 1, -1)}。</p>
      <div className="flex flex-wrap gap-2" aria-label="官方招聘核验入口">
        {requirements.recruitment_source_links.map(({ name, url }) => {
          const href = safeSourceUrl(url).url;
          return href ? <a key={href} href={href} target="_blank" rel="noreferrer" className="studio-tag studio-tag-lake text-link">{name}</a> : null;
        })}
      </div>
    </header>
    <dl className="grid gap-3 lg:grid-cols-2">
      <div className="v8-action"><dt className="font-semibold">常见专业与证书背景</dt><dd>{safeText(requirements.target_grad_profile)}</dd></div>
      <div className="v8-action"><dt className="font-semibold">典型校招笔面试形式</dt><dd>{safeText(requirements.campus_exam_format)}</dd></div>
    </dl>
    <div className="grid gap-3 lg:grid-cols-2">
      <div className="v8-kpi space-y-3" data-tone="pine">
        <section><h4 className="font-semibold text-pine">核心备考主题</h4><BulletList items={requirements.must_pass_core} /></section>
        <section><h4 className="font-semibold text-lake">简历准备参考</h4><BulletList items={requirements.resume_plus_points} /></section>
      </div>
      <div className="v8-kpi" data-tone="ginkgo">
        <h4 className="font-semibold">可后续深入的内容</h4>
        <BulletList items={requirements.not_required_for_fresh_grad} />
      </div>
    </div>
  </section>;
}

function JobCockpit({ outlet, match, sources, onOpen, onInterview }: {
  outlet: OutletItem; match: ReturnType<typeof explainOutletSkillMatches>; sources: Map<string, Set<string>>; onOpen: OpenResource; onInterview: () => void;
}) {
  const [tab, setTab] = useState(0);
  const [portfolio, setPortfolio] = usePortfolioChecks();
  const [mastery, setMastery] = useInterviewMastery();
  const id = outlet.outlet_id;
  const portfolioDone = portfolio[id] ?? [];
  const masteryDone = mastery[id] ?? [];
  const { required, matched, missing, percent } = match;
  const questions = outlet.interview_rounds ?? [];
  const totalQuestions = questions.reduce((sum, stage) => sum + stage.sample_questions.length, 0);
  const insights = [
    ["本硕门槛与本科突围", outlet.degree_note],
    ["跨专业转入桥梁", outlet.cross_major_bridge],
    ["苏州/长三角产业生态", outlet.suzhou_cluster_note],
  ];
  return <>
    <nav className="section-tabs job-tabs" aria-label="岗位备战视图">{jobTabs.map((label, index) =>
      <button type="button" aria-pressed={tab === index} key={label} onClick={() => {
        setTab(index);
        if (index === 2 && totalQuestions > 0) onInterview();
      }}>{label}</button>)}</nav>
    {tab === 0 && <section className="v7-stack">
      <p className="text-sm leading-6">{safeText(outlet.role_summary)}</p>
      <h3 className="section-title">必备技能匹配 · {matched.length} / {required.length}</h3>
      <Meter value={percent} label="必备技能匹配率" />
      <div className="grid gap-3">
        <div><strong className="text-sm">已掌握</strong>
          {matched.length ? <ul className="mt-2 space-y-2">{matched.map(({ skill, matchedBy }) =>
            <li key={skill} className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="studio-tag studio-tag-pine">{safeText(skill)}</span>
              <span className="min-w-0 break-words text-xs text-ink-secondary">依据 · {safeText(Array.from(new Set(matchedBy.flatMap((item) =>
                Array.from(sources.get(item) ?? [item])))).join("、"))}</span>
            </li>)}</ul> : <p className="text-sm text-ink-muted">暂无可确认的技能命中。</p>}
        </div>
        <div><strong className="text-sm">待补齐</strong><Tags items={missing} color="ginkgo" /></div>
      </div>
      {outlet.fresh_grad_requirements && <FreshGradCard requirements={outlet.fresh_grad_requirements} />}
      <div className="studio-v7-grid">{insights.map(([label, value]) => value && <section className="studio-v7-card" key={label}>
        <h3 className="section-title">{label}</h3><p>{safeText(value)}</p></section>)}</div>
      {!!outlet.daily_workflow?.length && <section><h3 className="section-title mb-2">真实工作一天</h3><ol className="vertical-timeline">
        {outlet.daily_workflow.map((entry, i) => <li key={i}>{safeText(entry)}</li>)}
      </ol></section>}
      <section><h3 className="section-title mb-2">高频 JD 核心要求</h3><BulletList items={outlet.jd_core_requirements} /></section>
      <section><h3 className="section-title mb-2">四维硬技能矩阵</h3><dl className="studio-definition">
        {Object.entries(matrixLabels).map(([key, label]) => <div key={key}><dt>{label}</dt>
          <dd><Tags items={key === "must_have" ? required : outlet.hard_skills_matrix[key] ?? (key === "bonus_skills" ? outlet.bonus_skills : [])} /></dd>
        </div>)}
      </dl></section>
      {!!outlet.reality_check_pitfalls?.length && <section className="studio-callout amber debate-warning">
        <h3 className="section-title">真实劝退与入行避坑预警</h3><BulletList items={outlet.reality_check_pitfalls} /></section>}
    </section>}
    {tab === 1 && <section className="v7-stack">
      <Roadmap outlet={outlet} />
      {!!outlet.portfolio_checklist?.length && <fieldset><legend className="section-title mb-2">作品集验收 · {portfolioDone.length} / {outlet.portfolio_checklist.length}</legend>
        <div className="grid gap-2">{outlet.portfolio_checklist.map((value, index) => <label className="studio-check" key={value}>
          <input type="checkbox" checked={portfolioDone.includes("item_" + index)} onChange={() =>
            setPortfolio((previous) => toggleStoredCheck(previous, id, "item_" + index))} />{safeText(value)}</label>)}</div>
      </fieldset>}
      {!!outlet.resume_star_examples?.length && <section className="space-y-2"><h3 className="section-title">STAR 简历示范</h3>
        {outlet.resume_star_examples.map((value) => <ResumeExample value={value} key={value} />)}</section>}
      <div className="grid gap-4 sm:grid-cols-2">
        <section><h3 className="section-title mb-2">简历实战项目</h3><BulletList items={outlet.recommended_projects} /></section>
        <section><h3 className="section-title mb-2">工具与证书</h3><Tags items={outlet.recommended_certs_or_tools} /></section>
        <section className="sm:col-span-2"><h3 className="section-title mb-2">代表雇主类型</h3><Tags items={outlet.typical_employers} /></section>
        <section className="sm:col-span-2"><h3 className="section-title mb-2 flex items-center gap-2"><CalendarDays size={17} className="text-lake" /> 实习与秋招时间线</h3>
          <ol className="vertical-timeline">{outlet.internship_timeline.split(/\s*(?:→|；|;)\s*/).filter(Boolean).map((item, index) =>
            <li key={index}>{safeText(item)}</li>)}</ol>
        </section>
      </div>
    </section>}
    {tab === 2 && <section className="v7-stack">
      <h3 className="section-title">本岗位面试模拟题进度 {masteryDone.length} / {totalQuestions}</h3>
      <Meter value={100 * masteryDone.length / Math.max(1, totalQuestions)} label="本岗位面试模拟题进度" />
      {!questions.length && <Empty>暂无公开面试练习。</Empty>}
      {questions.map((stage, index) => <section className="space-y-2" key={stage.round}>
        <h4 className="section-title">{safeText(stage.round)}</h4><p className="text-sm">{safeText(stage.focus)}</p>
        {stage.sample_questions.map((question, position) => {
          const key = "round_" + index + "_q" + position;
          return <article className="studio-v7-card interview-drill" key={key}>
            <h5 className="font-semibold">{safeText(question.q)}</h5>
            <details><summary className="cursor-pointer text-link">查看考官意图与高分思路</summary><p className="mt-2">{safeText(question.tip)}</p></details>
            <label className="studio-check"><input type="checkbox" checked={masteryDone.includes(key)} onChange={() =>
              setMastery((previous) => toggleStoredCheck(previous, id, key))} />已掌握此题</label>
          </article>;
        })}
      </section>)}
    </section>}
    {tab === 3 && <JobResources outlet={outlet} onOpen={onOpen} />}
  </>;
}

function Roadmap({ outlet }: { outlet: OutletItem }) {
  const [progress, setProgress] = useStoredState<Record<string, string[]>>("soopath-roadmap-progress", {});
  const id = outlet.outlet_id;
  const done = progress[id] ?? [];
  const topicKey = (stage: string, topic: string) => stage + "|" + topic;
  const topics = outlet.learning_roadmap.flatMap((stage) => stage.topics.map((topic) => topicKey(stage.stage, topic)));
  const checked = topics.filter((key) => done.includes(key)).length;
  return <section className="space-y-3">
    <h3 className="section-title">大一到大四成长路线 · {checked} / {topics.length} 项</h3>
    <Meter value={100 * checked / Math.max(topics.length, 1)} label="路线知识点进度" />
    <ol className="studio-v7-grid">{outlet.learning_roadmap.map((stage) => <li className="studio-v7-card" key={stage.stage}>
      <h4 className="font-semibold">{safeText(stage.stage)} <span className="text-lake">{safeText(stage.focus)}</span></h4>
      {stage.topics.map((topic) => {
        const key = topicKey(stage.stage, topic);
        return <label className="studio-check" key={key}><input type="checkbox" checked={done.includes(key)}
          onChange={() => setProgress((previous) => toggleStoredCheck(previous, id, key))} />{safeText(topic)}</label>;
      })}
      <strong>阶段成果</strong><BulletList items={stage.deliverables} />
    </li>)}</ol>
  </section>;
}

function ResumeExample({ value }: { value: string }) {
  const [status, setStatus] = useState("");
  return <div className="studio-v7-card"><p>{safeText(value)}</p>
    <div className="flex flex-wrap items-center gap-2"><button type="button" className="studio-button" onClick={() =>
      void copyStudentCard(value).then(() => setStatus("已复制"), () => setStatus("无法访问剪贴板"))}>复制示范</button><span role="status">{status}</span></div>
  </div>;
}

function JobResources({ outlet, onOpen }: { outlet: OutletItem; onOpen: OpenResource }) {
  const links = useRemote("outlet-resources:" + outlet.outlet_id, () => api.getOutletResources(outlet.outlet_id));
  const cards = (title: string, children: ReactNode[]) => <section className="space-y-2" key={title}>
    <h3 className="section-title">{title}</h3>{children.length ? <div className="studio-v7-grid">{children}</div> : <Empty>暂无相关条目。</Empty>}
  </section>;
  return <section className="v7-stack">
    {!!outlet.career_ladder?.length && <><h3 className="section-title">职业晋升与横向发展</h3><ol className="studio-v7-grid">
      {outlet.career_ladder.map((stage) => <li className="studio-v7-card" key={stage}>{safeText(stage)}</li>)}
    </ol></>}
    {links.loading && <Loading label="正在匹配苏大资源…" />}
    {links.error && <Failure message={links.error} retry={links.retry} />}
    {links.data && <>
      {cards("推荐冲刺竞赛", links.data.matched_competitions.map((row) =>
        <button className="studio-v7-card text-left" key={row.comp_id} type="button" onClick={() => onOpen({ view: "competitions", id: row.comp_id })}>
          <strong>{safeText(row.name)}</strong><Tags items={[row.tier, row.hard_tech_track ?? ""].filter(Boolean)} color={row.tier === "T0" ? "dongwu" : "lake"} />
        </button>))}
      {cards("推荐进组课题组", links.data.matched_labs.map((row) =>
        <button className="studio-v7-card text-left" key={row.lab_id} type="button" onClick={() => onOpen({ view: "labs", id: row.lab_id })}>
          <strong>{safeText(row.lab_name)}</strong><Tags items={[row.campus, ...(row.secondary_campuses ?? [])].filter((value): value is string => Boolean(value))} color="pine" />
        </button>))}
      {cards("推荐课外方向", links.data.matched_directions.map((row) =>
        <button className="studio-v7-card text-left" key={row.direction_id} type="button" onClick={() => onOpen({ view: "directions", id: row.direction_id })}>
          <strong>{safeText(row.name)}</strong><span>{safeText(row.domain_group)}</span>
        </button>))}
    </>}
  </section>;
}
