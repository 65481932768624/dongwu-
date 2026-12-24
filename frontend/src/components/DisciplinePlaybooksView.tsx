"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { safeText, useRemote } from "@/lib/workspace";
import { BulletList, Empty, Failure, Loading, Source, Tags } from "./WorkspaceUI";
import { CatalogFacts } from "./V9CatalogUI";

export function DisciplinePlaybooksView({ majorId, initialId, onOpc }: { majorId: string; initialId?: string; onOpc: () => void }) {
  const [selected, setSelected] = useState(initialId ?? "");
  const result = useRemote("career-playbooks:" + majorId, () => api.getCareerPlaybooks(majorId));
  if (result.loading) return <Loading label="正在载入分专业求职攻略…" />;
  if (result.error) return <Failure message={result.error} retry={result.retry} />;
  const data = result.data;
  const match = data?.matched_playbook;
  const playbook = data?.playbooks.find((row) => row.playbook_id === selected) ?? match ?? data?.playbooks[0];
  if (!data || !playbook) return <Empty>暂无求职赛道资料。</Empty>;
  const breakthrough = playbook.cold_or_niche_major_breakthrough;

  return <section className="v8-editorial space-y-4">
    <header className="studio-panel v8-panel v9-catalog-header space-y-3">
      <h2 className="v8-headline">分专业差异化求职与冷门破局</h2>
      <p className="text-sm leading-6">{safeText(data.overview)}</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="浏览六大求职赛道">
        {data.playbooks.map((row) => <button type="button" className="filter-chip" aria-pressed={playbook.playbook_id === row.playbook_id}
          key={row.playbook_id} onClick={() => setSelected(row.playbook_id)}>
          {row.title}{match?.playbook_id === row.playbook_id && <span className="studio-tag studio-tag-pine">您当前专业所属赛道</span>}
        </button>)}
      </div>
    </header>
    <div className="space-y-4" key={playbook.playbook_id}>
      <section className="studio-panel v8-panel space-y-3">
        <div className="flex flex-wrap items-center gap-2"><h3 className="section-title">{playbook.title}</h3>
          <span className="studio-tag studio-tag-lake">{playbook.market_reality_tag}</span></div>
        <p className="text-sm">{playbook.subtitle}</p>
        <Tags items={playbook.covered_major_examples} color="pine" />
        <details className="v8-details"><summary>覆盖学院</summary><BulletList items={playbook.covered_colleges} /></details>
        <div className="studio-callout lake"><h4>为什么不能照搬热门工科求职模板</h4><p>{safeText(playbook.why_standard_tech_flow_fails)}</p></div>
      </section>
      <section className="studio-panel v8-panel space-y-3">
        <h3 className="section-title">核心出路路径对比</h3>
        <div className="v9-card-grid">{playbook.core_graduation_paths.map((path) => <article className="v8-action space-y-3" key={path.path_name}>
          <h4 className="font-semibold">{path.path_name}</h4>
          <CatalogFacts fields={[["适合人群", safeText(path.suitability)], ["入门门槛", safeText(path.entry_hurdle)], ["关键动作", safeText(path.action_key)]]} />
        </article>)}</div>
      </section>
      <section className="studio-panel v8-panel space-y-3">
        <h3 className="section-title">大一至大四定制时间轴</h3>
        <ol className="v9-card-grid">{playbook.four_year_custom_timeline.map((year) => <li className="v8-action space-y-2" key={year.grade}>
          <span className="studio-tag studio-tag-lake">{year.grade}</span><h4 className="font-semibold">{year.focus_theme}</h4>
          <BulletList items={year.concrete_actions} /><p className="studio-callout ginkgo">{safeText(year.avoid_trap)}</p>
        </li>)}</ol>
      </section>
      <section className="studio-panel v8-panel space-y-3">
        <h3 className="section-title">冷门 / 不好找工作专业破局 4 招 + AI 与 OPC 一人公司杠杆</h3>
        <p className="text-sm">{breakthrough.headline}</p>
        <ol className="v9-card-grid">{breakthrough.tactics.map((tactic) => <li className="v8-action space-y-3" key={tactic.tactic_title}>
          <h4 className="font-semibold">{tactic.tactic_title}</h4><p>{safeText(tactic.how_to_execute)}</p>
          <Tags items={tactic.real_pivot_roles} color="pine" />
        </li>)}</ol>
        <div className="studio-callout pine space-y-2"><h4>AI 与 OPC 一人公司杠杆</h4><p>{safeText(breakthrough.opc_and_ai_angle)}</p>
          <button type="button" className="studio-button" onClick={onOpc}>查看校内创业与苏州 OPC 政策</button></div>
      </section>
      <section className="studio-panel v8-panel space-y-4">
        <div className="v9-card-grid">
          <section><h3 className="section-title">必备证书与作品集</h3><BulletList items={playbook.key_certifications_or_portfolios} /></section>
          <section><h3 className="section-title">长三角重点就业城市集群</h3><BulletList items={playbook.recommended_yrd_cities_and_hubs} /></section>
        </div>
        <div className="studio-callout lake"><h3>反焦虑现实校准</h3><p>{safeText(playbook.anti_anxiety_reality_check)}</p></div>
        <Source value={playbook} />
      </section>
    </div>
  </section>;
}
