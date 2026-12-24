"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { policyDisplayText } from "@/lib/policyNavigation";
import { safeText, useDebounced, useRemote } from "@/lib/workspace";
import type { GraduateProgramItem, GraduateProgramFilters } from "@/types/api";
import { BulletList, Empty, External, Failure, Loading, Source, Tags } from "./WorkspaceUI";
import { CatalogGrid, CatalogChips, CatalogFacts, useCatalogFocus, useCatalogMajorRank } from "./V9CatalogUI";

const degrees = [["", "全部"], ["学术学位", "学术学位"], ["专业学位", "专业学位"]] as const;
const modes = [["", "全部"], ["全日制", "全日制"], ["非全日制", "非全日制"]] as const;
const examOptions = ["", "考408统考", "不考数学", "数学一", "数学二", "数学三", "管综/经综"].map((label) => [label, label || "全部"] as const);

export function GraduateProgramsView({ majorId, majorName, initialId, initial408 }: {
  majorId: string; majorName: string; initialId?: string; initial408?: boolean;
}) {
  const [keyword, setKeyword] = useState("");
  const [college, setCollege] = useState("");
  const [category, setCategory] = useState("");
  const [degree, setDegree] = useState<"" | GraduateProgramItem["degree_type"]>("");
  const [mode, setMode] = useState<"" | "全日制" | "非全日制">("");
  const [exam, setExam] = useState(initial408 ? "考408统考" : "");
  const [strict, setStrict] = useState(false);
  const full = useRemote("graduate-programs", () => api.listGraduatePrograms());
  const params: GraduateProgramFilters = { q: useDebounced(keyword), college, discipline_category: category, degree_type: degree,
    study_mode: mode, math_level: exam === "考408统考" ? "" : exam, uses_408: exam === "考408统考" || undefined,
    major_id: majorId, strict_major: strict };
  const query = JSON.stringify(params);
  const filtered = Object.entries(params).some(([key, value]) => key !== "strict_major" && Boolean(value)) || strict;
  const results = useRemote(query, () => api.listGraduatePrograms(params), filtered);
  const listing = filtered ? results : full;
  const base = full.data ?? listing.data;
  const categories = Array.from(new Set((full.data?.programs ?? []).map((row) => row.discipline_category))).sort();
  const rank = useCatalogMajorRank(majorId, majorName);
  const focused = initialId ? "graduate-" + initialId : undefined;
  const rows = listing.data?.programs ?? [];
  useCatalogFocus(focused, Boolean(listing.data));

  return <section className="v8-editorial space-y-4" aria-label="苏大研究生招生专业全库">
    <header className="studio-panel v8-panel v9-catalog-header space-y-3">
      <h2 className="v8-headline">苏大研究生招生专业全库（227 方向）</h2>
      <p className="text-sm">本专业相关置顶 · 全校 227 方向均可见</p>
      <div className="flex flex-wrap items-center gap-3"><span className="studio-tag studio-tag-pine">{majorName}</span>
        <External url={base?.official_url}>苏州大学研究生院</External><Source value={base} compact /></div>
    </header>
    <div className="studio-panel v8-panel space-y-4">
      <div className="v9-filters">
        <label className="v9-field">检索研究生方向<input className="studio-input" value={keyword}
          placeholder="专业代码、名称、学院、初试科目或方向" onChange={(event) => setKeyword(event.target.value)} /></label>
        <label className="v9-field">学院<select className="studio-input" aria-label="学院" value={college} onChange={(event) => setCollege(event.target.value)}>
          <option value="">全部 29 个学院</option>{base?.colleges.map((value) => <option key={value}>{value}</option>)}</select></label>
        <label className="v9-field">学科门类<select className="studio-input" aria-label="学科门类" value={category} onChange={(event) => setCategory(event.target.value)}>
          <option value="">全部学科门类</option>{categories.map((value) => <option key={value}>{value}</option>)}</select></label>
      </div>
      <CatalogChips label="学位类型" value={degree} options={degrees} onChange={setDegree} />
      <CatalogChips label="学习方式" value={mode} options={modes} onChange={setMode} />
      <CatalogChips label="数学与408快筛" value={exam} options={examOptions} onChange={setExam} />
      <label className="v8-check"><input type="checkbox" checked={strict} disabled={!majorId}
        onChange={(event) => setStrict(event.target.checked)} /> 仅看本专业相关</label>
    </div>

    {!!base?.doctoral_disciplines_overview.length && <details className="studio-panel v8-details">
      <summary className="font-semibold">苏州大学 {base.doctoral_disciplines_overview.length} 项博士学位授权点总览</summary>
      <div className="v8-panel space-y-3">
        {typeof base.overview.summary === "string" && <p className="text-sm leading-6">{safeText(policyDisplayText(base.overview.summary), true)}</p>}
        <div className="table-scroll" tabIndex={0} role="region" aria-label="博士学位授权点明细">
          <table className="studio-table v9-doctoral-table">
            <thead><tr>{["学科代码", "学科名称", "学位类型", "学院", "说明"].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
            <tbody>{base.doctoral_disciplines_overview.map((row) => <tr key={row.discipline_code}>
              <td>{row.discipline_code}</td><th scope="row">{row.discipline_name}</th><td>{row.degree_type}</td><td>{row.college}</td><td>{safeText(row.note, true)}</td>
            </tr>)}</tbody>
          </table>
        </div>
      </div>
    </details>}
    {listing.loading && <Loading label="正在载入研究生招生方向…" />}
    {(listing.error || full.error) && <Failure message={listing.error ?? full.error ?? ""} retry={listing.error ? listing.retry : full.retry} />}
    {listing.data && <p className="text-sm text-ink-secondary" role="status">共 {listing.data.total} 个方向</p>}
    {listing.data && !rows.length && <Empty>暂无匹配方向。可调整关键词或筛选条件。</Empty>}
    <CatalogGrid key={query} rows={rows} getId={(row) => row.program_id} initialId={initialId} label="方向" unit="个">
      {(row) => <ProgramCard key={row.program_id} row={row}
        aligned={rank(row.related_undergrad_majors) > 0} officialUrl={base?.official_url} focused={focused === "graduate-" + row.program_id} />}
    </CatalogGrid>
  </section>;
}

function ProgramCard({ row, aligned, officialUrl, focused }: { row: GraduateProgramItem; aligned: boolean; officialUrl?: string; focused: boolean }) {
  return <article className="studio-panel v8-panel v9-resource-card space-y-3 v8-anchor" data-aligned={aligned ? "true" : undefined} tabIndex={-1} id={"graduate-" + row.program_id}>
    <header className="space-y-2">
      <div className="flex flex-wrap items-center gap-2"><span className="studio-tag studio-tag-lake">{row.program_code}</span>
        {aligned && <span className="studio-tag studio-tag-pine">本专业相关</span>}</div>
      <h3 className="section-title">{row.program_name}</h3>
      <p className="text-sm text-ink-secondary">{row.college} · {row.discipline_category}</p>
      <Tags color="lake" items={[row.degree_type, row.study_mode, row.duration_years, row.math_level, ...(row.uses_national_408 ? ["408 全国统考"] : [])]} />
    </header>
    <section><h4 className="v9-field-title">初试科目</h4><ul className="v9-subjects">{row.preliminary_subjects.map((subject, index) =>
      <li className="studio-tag studio-tag-neutral" key={index}>{subject}</li>)}</ul></section>
    <details open={focused || undefined} className="v8-details v9-card-details"><summary>复试、研究方向与报考要求</summary>
      <CatalogFacts fields={[
        ["复试科目与考察重点", safeText(row.reexam_subjects_or_focus, true)],
        ["研究方向", <BulletList items={row.research_directions} />],
        ["学费", safeText(row.tuition_note, true, true)],
        ["推免与直博", safeText(row.exemption_baoyan_note, true)],
        ["跨专业报考要求", safeText(row.cross_major_requirements, true)],
        ["近期分数线参考", safeText(row.recent_scoreline_note, true)],
        ["相关本科专业", row.related_undergrad_majors.join("、")],
      ]} />
    </details>
    <footer className="v9-card-footer"><External url={officialUrl}>苏大研究生院</External><Source value={row} /></footer>
  </article>;
}
