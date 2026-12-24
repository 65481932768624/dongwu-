"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { safeText, useDebounced, useRemote } from "@/lib/workspace";
import type { CompanyFilters, YrdCompanyItem } from "@/types/api";
import { BulletList, Empty, External, Failure, Loading, Source, Tags } from "./WorkspaceUI";
import { CatalogGrid, CatalogChips, CatalogFacts, useCatalogFocus, useCatalogMajorRank } from "./V9CatalogUI";

const cities = ["", "苏州", "上海", "杭州", "南京", "无锡", "宁波", "常州", "嘉兴", "南通"].map((city) => [city, city || "全部"] as const);
const clusters = [
  ["", "全部"], ["hot_tech_hardcore", "硬核工科与数字科技"], ["basic_science_traditional_eng", "基础理科与传统工科"],
  ["clinical_med_pharma", "临床医药与护理公卫"], ["biz_finance_law", "经管金融与法学"],
  ["humanities_social_edu_lang", "人文社科与教育外语"], ["arts_design_arch_sports", "艺术建筑与体育康养"],
] as const;
type Cluster = (typeof clusters)[number][0];

export function YrdCompaniesView({ majorId, majorName, initialId, initialCity }: {
  majorId: string; majorName: string; initialId?: string; initialCity?: string;
}) {
  const [city, setCity] = useState(initialCity ?? "");
  const [cluster, setCluster] = useState<Cluster>("");
  const [type, setType] = useState("");
  const [keyword, setKeyword] = useState("");
  const [strict, setStrict] = useState(false);
  const full = useRemote("yrd-company-types", () => api.listCompanies());
  const playbooks = useRemote("yrd-company-playbooks", () => api.getCareerPlaybooks());
  const params: CompanyFilters = { city, company_type: type, discipline_cluster: cluster, major_id: majorId,
    q: useDebounced(keyword), strict_major: strict };
  const query = JSON.stringify(params);
  const filtered = Object.values(params).some(Boolean);
  const results = useRemote(query, () => api.listCompanies(params), filtered);
  const listing = filtered ? results : full;
  const rank = useCatalogMajorRank(majorId, majorName);
  const playbookId = majorId ? playbooks.data?.major_to_playbook_map[majorId] : undefined;
  const companyTypes = Array.from(new Set(full.data?.map((company) => company.company_type))).sort();
  const focused = initialId ? "company-" + initialId : undefined;
  const rows = listing.data ?? [];
  useCatalogFocus(focused, Boolean(listing.data));

  return <section className="v8-editorial space-y-4" aria-label="江浙沪优质实习企业库">
    <header className="studio-panel v8-panel v9-catalog-header space-y-3">
      <h2 className="v8-headline">江浙沪优质实习企业库（{full.data?.length ?? 235} 家）</h2>
      <div className="flex flex-wrap items-center gap-3"><p className="text-sm">本专业适配优先置顶（全库 {full.data?.length ?? 235} 家可见）</p>
        <span className="studio-tag studio-tag-pine">{majorName}</span></div>
    </header>
    <div className="studio-panel v8-panel space-y-4">
      <div className="v9-filters">
        <label className="v9-field">检索企业<input className="studio-input" value={keyword} placeholder="企业名称、园区、适配专业或实习岗位"
          onChange={(event) => setKeyword(event.target.value)} /></label>
        <label className="v9-field">企业性质<select className="studio-input" aria-label="企业性质" value={type} onChange={(event) => setType(event.target.value)}>
          <option value="">全部企业性质</option>{companyTypes.map((label) => <option key={label}>{label}</option>)}
        </select></label>
      </div>
      <CatalogChips label="城市" options={cities} value={city} onChange={setCity} />
      <CatalogChips label="适配学科赛道" options={clusters} value={cluster} onChange={setCluster} />
      <label className="v8-check"><input type="checkbox" disabled={!majorId} checked={strict}
        onChange={(event) => setStrict(event.target.checked)} /> 仅看本专业适配</label>
    </div>
    {listing.loading && <Loading label="正在载入实习企业…" />}
    {(listing.error || full.error) && <Failure message={listing.error ?? full.error ?? ""} retry={listing.error ? listing.retry : full.retry} />}
    {listing.data && <p className="text-sm text-ink-secondary" role="status">共 {rows.length} 家企业</p>}
    {listing.data && !rows.length && <Empty>暂无匹配企业。可调整城市、学科赛道或关键词。</Empty>}
    <CatalogGrid key={query} rows={rows} getId={(row) => row.company_id} initialId={initialId} label="企业" unit="家">
      {(row) => <CompanyCard key={row.company_id} row={row}
        aligned={rank(row.suited_majors) > 0 || (playbookId !== undefined && row.discipline_clusters.includes(playbookId))}
        focused={focused === "company-" + row.company_id} />}
    </CatalogGrid>
  </section>;
}

function CompanyCard({ row, aligned, focused }: { row: YrdCompanyItem; aligned: boolean; focused: boolean }) {
  return <article className="studio-panel v8-panel v9-resource-card space-y-3 v8-anchor" data-aligned={aligned ? "true" : undefined} id={"company-" + row.company_id} tabIndex={-1}>
    <header className="space-y-2">
      {aligned && <span className="studio-tag studio-tag-pine">本专业适配</span>}
      <h3 className="section-title">{row.company_name}</h3>
      <p className="text-sm text-ink-secondary">{[row.short_name, row.city, row.district_or_park].filter(Boolean).join(" · ")}</p>
      <Tags color="lake" items={[row.company_type, row.industry_sector]} />
    </header>
    <p className="text-sm leading-6">{safeText(row.company_profile)}</p>
    <section><h4 className="v9-field-title">典型实习岗位</h4><Tags color="pine" items={row.typical_intern_roles} /></section>
    <details open={focused || undefined} className="v8-details v9-card-details"><summary>企业亮点、实习机制与投递渠道</summary>
      <CatalogFacts fields={[
        ["公开亮点", <BulletList items={row.public_highlights} />],
        ["适配专业", row.suited_majors.join("、")],
        ["实习培养与转正机制", safeText(row.internship_mechanism)],
        ["投递窗口", <BulletList items={row.application_windows} />],
        ["从苏大出发的通勤提示", safeText(row.commute_from_suda_note)],
        ["公开投递渠道", <BulletList items={row.public_channels} />],
      ]} />
    </details>
    <footer className="v9-card-footer"><External url={row.official_careers_url}>官方校招/实习入口</External><Source value={row} /></footer>
  </article>;
}
