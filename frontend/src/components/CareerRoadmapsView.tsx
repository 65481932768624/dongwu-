"use client";

import { useEffect, useState } from "react";
import { ArrowRight, CalendarDays, ClipboardCheck } from "lucide-react";
import { api } from "@/lib/api";
import { safeText, useDebounced, useRemote, useStoredState, type Profile } from "@/lib/workspace";
import { skillTokens } from "@/lib/matching";
import { ScenarioFilters, matchesScenario } from "./ScenarioFilters";
import { CompareButton, CompareTray, outletCompare, type CompareState } from "./CompareTray";
import { BookmarkButton, BulletList, DataNote, Empty, Failure, Loading, MajorPicker, Meter, Source, Tags } from "./WorkspaceUI";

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

const matrixLabels = {
  must_have: "必备硬技能", tools_and_frameworks: "工具与框架", bonus_skills: "进阶加分", campus_foundations: "校内基础课",
};

export function CareerRoadmapsView({ profile, skills, initialId, onAsk, onContext, compare }: {
  profile: Profile; skills: string[]; initialId?: string; onAsk: (text: string) => void; onContext: (text: string) => void; compare: CompareState;
}) {
  const [major, setMajor] = useState(initialId === "major" ? profile.major : "");
  const majorMatches = useRemote(profile.major, () => api.listOutlets({ major_id: profile.major }));
  const [selected, setSelected] = useState(initialId ?? "");
  const [sector, setSector] = useState("");
  const [industry, setIndustry] = useState("");
  const [scenario, setScenario] = useState("");
  const [keyword, setKeyword] = useState("");
  const [skill, setSkill] = useState("");
  const [progress, setProgress] = useStoredState<Record<string, string[]>>("soopath-roadmap-progress", {});
  const filters = { major_id: major, industry_sector: industry, q: useDebounced(keyword), skill: useDebounced(skill) };
  const results = useRemote(JSON.stringify(filters), () => api.listOutlets(filters));
  const all = useRemote("outlet-sectors", () => api.listOutlets());
  const pattern = sectors.find(([label]) => label === sector)?.[1];
  const outlets = (results.data ?? []).filter((row) => (!pattern || pattern.test(row.category)) && matchesScenario(scenario, row));
  const industries = Array.from(new Set((all.data ?? []).filter((row) => !pattern || pattern.test(row.category))
    .map((row) => row.industry_sector).filter(Boolean))).sort();
  const categories = Array.from(new Set(outlets.map((item) => item.category)));
  const outlet = outlets.find((item) => item.outlet_id === selected) ??
    outlets.find((item) => profile.direction && item.title.includes(profile.direction)) ?? outlets[0];
  const title = outlet?.title;
  useEffect(() => { if (title) onContext(title); }, [onContext, title]);
  const owned = new Set([...(profile.knownSkills ?? []), ...skills].flatMap((skill) => skillTokens(skill)));
  const required = outlet?.must_have_skills ?? [];
  const matched = required.filter((skill) => skillTokens(skill).some((token) => owned.has(token)));
  const missing = required.filter((skill) => !matched.includes(skill));
  const done = outlet ? progress[outlet.outlet_id] ?? [] : [];
  const topicKey = (stage: string, topic: string) => `${stage}|${topic}`;
  const topics = outlet?.learning_roadmap.flatMap((stage) => stage.topics.map((topic) => topicKey(stage.stage, topic))) ?? [];
  const checked = topics.filter((key) => done.includes(key)).length;

  function mark(outletId: string, key: string, completed: boolean) {
    setProgress((previous) => ({
      ...previous,
      [outletId]: completed ? Array.from(new Set([...(previous[outletId] ?? []), key]))
        : (previous[outletId] ?? []).filter((item) => item !== key),
    }));
  }

  return <>
    <section className="studio-panel space-y-3 p-4" aria-label="岗位筛选">
      <ScenarioFilters value={scenario} onChange={setScenario} />
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <select className="studio-input min-w-0" aria-label="行业板块" value={sector} onChange={(event) => { setSector(event.target.value); setIndustry(""); }}>
          <option value="">全部行业板块</option>{sectors.map(([label]) => <option key={label}>{label}</option>)}
        </select>
        <select className="studio-input min-w-0" aria-label="细分行业" value={industry} onChange={(event) => setIndustry(event.target.value)}>
          <option value="">全部细分行业</option>{industries.map((entry) => <option key={entry}>{entry}</option>)}
        </select>
        <input className="studio-input min-w-0" aria-label="岗位关键词" placeholder="搜索岗位或 JD 关键词" value={keyword}
          onChange={(event) => setKeyword(event.target.value)} />
        <input className="studio-input min-w-0" aria-label="岗位技能" list="roadmap-skills" placeholder="筛选技能，如 Python" value={skill}
          onChange={(event) => setSkill(event.target.value)} />
        <datalist id="roadmap-skills">{["Python", "SQL", "Java", "Unity", "FPGA", "Figma", "计量经济学", "法律检索"].map((item) =>
          <option key={item} value={item} />)}</datalist>
      </div>
      <button className="studio-button" type="button" aria-pressed={major === profile.major} onClick={() => setMajor(major === profile.major ? "" : profile.major)}>
        仅看本专业对口岗位{majorMatches.data ? `（${majorMatches.data.length}）` : ""}
      </button>
      <details open={major ? true : undefined}><summary className="mb-2 cursor-pointer text-sm font-medium">按关联专业筛选</summary>
        <MajorPicker label="岗位关联专业" value={major} onChange={setMajor} allowAll />
      </details>
    </section>
    {results.loading && <Loading label="正在加载就业方向…" />}
    {results.error && <Failure message={results.error} retry={results.retry} />}
    {results.data && !outlet && <Empty>暂无匹配岗位。可缩短关键词或调整行业、技能与专业筛选。</Empty>}
    {outlet && <div className="master-grid career-grid studio-panel">
      <nav aria-label="就业方向" className="master-list">
        <div className="section-bar"><h2 className="section-title">岗位目录</h2><span className="text-xs text-ink-muted">{outlets.length} 个岗位</span></div>
        <div className="master-scroll">
          {categories.map((category) => <div key={category}>
            <h3 className="border-b border-stone bg-canvas px-4 py-2 text-xs font-medium text-ink-muted">{safeText(category)}</h3>
            {outlets.filter((item) => item.category === category).map((item) =>
              <button className="master-option" aria-current={outlet.outlet_id === item.outlet_id ? "true" : undefined} key={item.outlet_id}
                type="button" onClick={() => { setSelected(item.outlet_id); onContext(item.title); }}>
                <span className="flex items-center justify-between gap-2"><span>{safeText(item.title)}</span><ArrowRight size={14} className="shrink-0" /></span>
              </button>)}
          </div>)}
        </div>
      </nav>
      <article className="min-w-0 divide-y divide-stone">
        <header className="space-y-3 p-5 lg:p-6">
          <h2 className="text-xl font-semibold">{safeText(outlet.title)}</h2>
          <Tags items={[outlet.category, outlet.industry_sector].filter(Boolean)} color="lake" />
          <p className="max-w-[72ch] text-sm leading-6 text-ink-secondary">{safeText(outlet.role_summary)}</p>
          <Source value={outlet} />
          <div className="flex flex-wrap gap-2">
            <BookmarkButton item={{ type: "outlet", id: outlet.outlet_id, title: outlet.title, subtitle: outlet.category }} />
            <CompareButton item={outletCompare(outlet)} compare={compare} />
          <button type="button" className="studio-button" onClick={() => onAsk("我想为「" + outlet.title + "」这个岗位做进一步规划，应该先补哪些能力？")}>
            去 AI 参谋规划此岗位 <ArrowRight size={15} />
          </button></div>
        </header>
        <section className="space-y-3 p-5 lg:p-6">
          <h3 className="section-title">与我已会技能的匹配进度</h3>
          <p className="text-sm tabular-nums text-ink-secondary">{matched.length} / {required.length} 项必备技能</p>
          {required.length ? <>
            <div className="skill-match-progress" role="progressbar" aria-label="必备技能匹配率" aria-valuemin={0} aria-valuemax={100}
              aria-valuenow={Math.round(matched.length / required.length * 100)}><span style={{ width: `${matched.length / required.length * 100}%` }} /></div>
            <div className="flex flex-wrap gap-2"><Tags items={matched} color="pine" /><Tags items={missing} color="ginkgo" /></div>
          </> : <p className="text-sm text-ink-muted">暂无公开必备技能条目。</p>}
          <h3 className="section-title">高频 JD 核心要求</h3>
          <ol className="list-decimal space-y-1 pl-5 text-sm leading-6 text-ink-secondary">{outlet.jd_core_requirements.map((line, index) =>
            <li key={index}>{safeText(line.replace(/^\d+[.、]\s*/, ""))}</li>)}</ol>
          <h3 className="section-title pt-2">四维硬技能矩阵</h3>
          <dl className="studio-definition">
            {Object.entries(matrixLabels).map(([key, label]) => <div key={key}><dt>{label}</dt>
              <dd><Tags items={outlet.hard_skills_matrix[key] ?? (key === "must_have" ? outlet.must_have_skills : key === "bonus_skills" ? outlet.bonus_skills : [])} /></dd>
            </div>)}
          </dl>
        </section>
        <section className="space-y-4 p-5 lg:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="section-title">大一到大四成长路线</h3>
            <span className="inline-flex items-center gap-1.5 text-xs text-pine"><ClipboardCheck size={15} /> 已掌握 {checked} / {topics.length} 项</span>
          </div>
          <Meter value={topics.length ? checked / topics.length * 100 : 0} label="路线知识点进度" />
          <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {outlet.learning_roadmap.map((stage) => <li key={stage.stage} className="min-w-0 rounded-panel border border-stone border-t-2 border-t-lake p-3">
              <h4 className="font-semibold">{safeText(stage.stage)} <span className="ml-2 text-sm font-normal text-lake">{safeText(stage.focus)}</span></h4>
              <div className="my-3 flex flex-wrap gap-2">{stage.topics.map((topic) => {
                const key = topicKey(stage.stage, topic);
                return <label className="filter-chip" key={key}><input type="checkbox" checked={done.includes(key)}
                  onChange={(event) => mark(outlet.outlet_id, key, event.target.checked)} /> {safeText(topic)}</label>;
              })}</div>
              <p className="mb-1 text-xs font-semibold text-ink-muted">阶段成果</p>
              <BulletList items={stage.deliverables} />
            </li>)}
          </ol>
        </section>
        <div className="grid gap-5 p-5 lg:grid-cols-2 lg:p-6">
          <section><h3 className="section-title mb-2">简历实战项目</h3><BulletList items={outlet.recommended_projects} /></section>
          <section><h3 className="section-title mb-2">工具与证书</h3><Tags items={outlet.recommended_certs_or_tools} /></section>
          <section className="lg:col-span-2"><h3 className="section-title mb-2">代表雇主类型</h3><Tags items={outlet.typical_employers} /></section>
          <section className="lg:col-span-2">
            <h3 className="section-title mb-2 flex items-center gap-2"><CalendarDays size={17} className="text-lake" /> 实习与秋招时间线</h3>
            <ol className="vertical-timeline">{outlet.internship_timeline.split(/\s*(?:→|；|;)\s*/).filter(Boolean).map((item, index) =>
              <li key={index} className="text-sm leading-6 text-ink-secondary">{safeText(item)}</li>)}</ol>
          </section>
        </div>
        <DataNote target={{ type: "outlet", id: outlet.outlet_id }}><Source value={outlet} /></DataNote>
      </article>
    </div>}
    <CompareTray compare={compare} kind="outlet" />
    {!outlet && <DataNote target={{ type: "outlet", id: "" }} />}
  </>;
}
