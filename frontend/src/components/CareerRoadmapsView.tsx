"use client";

import { useState } from "react";
import { ArrowRight, CalendarDays, ClipboardCheck } from "lucide-react";
import { api } from "@/lib/api";
import { safeText, useRemote, useStoredState, type Profile } from "@/lib/workspace";
import { BulletList, DataNote, Empty, Failure, Loading, MajorSelect, Meter, PageHeading, Source, Tags } from "./WorkspaceUI";

export function CareerRoadmapsView({ profile }: { profile: Profile }) {
  const [major, setMajor] = useState("");
  const [selected, setSelected] = useState("");
  const [progress, setProgress] = useStoredState<Record<string, string[]>>("soopath-roadmap-progress", {});
  const results = useRemote(major, () => api.listOutlets({ major_id: major }));
  const outlets = results.data ?? [];
  const categories = Array.from(new Set(outlets.map((item) => item.category)));
  const outlet = outlets.find((item) => item.outlet_id === selected) ??
    outlets.find((item) => profile.direction && item.title.includes(profile.direction)) ?? outlets[0];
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
    <PageHeading title="就业能力路线" description="从岗位要求倒推四年准备，把课程、项目与实习安排放在同一条路线里。"
      aside={<MajorSelect value={major} onChange={(value) => { setMajor(value); setSelected(""); }} allLabel="全部专业方向" />} />
    {results.loading && <Loading label="正在加载就业方向…" />}
    {results.error && <Failure message={results.error} retry={results.retry} />}
    {results.data && !outlet && <Empty>该专业暂无匹配方向，可切换到全部专业查看。</Empty>}
    {outlet && <div className="master-grid career-grid studio-panel">
      <nav aria-label="就业方向" className="master-list">
        <div className="section-bar"><h2 className="section-title">方向目录</h2><span className="text-xs text-ink-muted">{outlets.length} 个方向</span></div>
        <div className="master-scroll">
          {categories.map((category) => <div key={category}>
            <h3 className="border-b border-stone bg-canvas px-4 py-2 text-xs font-medium text-ink-muted">{safeText(category)}</h3>
            {outlets.filter((item) => item.category === category).map((item) =>
              <button className="master-option" aria-current={outlet.outlet_id === item.outlet_id ? "true" : undefined} key={item.outlet_id}
                type="button" onClick={() => setSelected(item.outlet_id)}>
                <span className="flex items-center justify-between gap-2"><span>{safeText(item.title)}</span><ArrowRight size={14} className="shrink-0" /></span>
              </button>)}
          </div>)}
        </div>
      </nav>
      <article className="min-w-0 divide-y divide-stone">
        <header className="space-y-3 p-5 lg:p-6">
          <h2 className="text-xl font-semibold">{safeText(outlet.title)}</h2>
          <p className="max-w-[72ch] text-sm leading-6 text-ink-secondary">{safeText(outlet.role_summary)}</p>
          <Source value={outlet} />
        </header>
        <section className="space-y-3 p-5 lg:p-6">
          <h3 className="section-title">高频岗位核心能力</h3><Tags items={outlet.jd_core_requirements} color="lake" />
          <dl className="studio-definition">
            <div><dt>必备技能</dt><dd><Tags items={outlet.must_have_skills} /></dd></div>
            <div><dt>加分技能</dt><dd><Tags items={outlet.bonus_skills} color="pine" /></dd></div>
          </dl>
        </section>
        <section className="space-y-4 p-5 lg:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="section-title">大一到大四成长路线</h3>
            <span className="inline-flex items-center gap-1.5 text-xs text-pine"><ClipboardCheck size={15} /> 已掌握 {checked} / {topics.length} 项</span>
          </div>
          <Meter value={topics.length ? checked / topics.length * 100 : 0} label="路线知识点进度" />
          <ol className="vertical-timeline">
            {outlet.learning_roadmap.map((stage) => <li key={stage.stage}>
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
          <section className="lg:col-span-2">
            <h3 className="section-title mb-2 flex items-center gap-2"><CalendarDays size={17} className="text-lake" /> 实习与秋招时间线</h3>
            <ol className="vertical-timeline">{outlet.internship_timeline.split(/\s*(?:→|；|;)\s*/).filter(Boolean).map((item, index) =>
              <li key={index} className="text-sm leading-6 text-ink-secondary">{safeText(item)}</li>)}</ol>
          </section>
        </div>
        <DataNote target={{ type: "outlet", id: outlet.outlet_id }}><Source value={outlet} /></DataNote>
      </article>
    </div>}
    {!outlet && <DataNote target={{ type: "outlet", id: "" }} />}
  </>;
}
