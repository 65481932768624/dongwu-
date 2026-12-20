"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, ListFilter, Search } from "lucide-react";
import { api } from "@/lib/api";
import { safeText, useDebounced, useRemote, type Profile } from "@/lib/workspace";
import type { CompetitionItem, CompetitionTier } from "@/types/api";
import { BookmarkButton, DataNote, External, Empty, Failure, Loading, MajorSelect, PageHeading, Source, Tags } from "./WorkspaceUI";

const tiers: { id: "" | CompetitionTier; label: string; detail?: string }[] = [
  { id: "", label: "全部" }, { id: "T0", label: "顶尖硬核", detail: "企业与保研王牌" },
  { id: "T1", label: "国家级白名单核心" }, { id: "T2", label: "省部级进阶" }, { id: "T3", label: "校级新生练手" },
];
const tierStyles = { T0: "bg-dongwu text-white border-dongwu", T1: "bg-lake-soft text-lake border-lake-border",
  T2: "bg-pine-soft text-pine border-pine-border", T3: "bg-canvas text-ink-secondary border-stone" };

const quickFilters = [["码蹄杯", "码蹄杯"], ["百度之星", "百度之星"], ["CCF CSP", "CSP"], ["天梯赛", "天梯赛"],
  ["数学建模", "数学建模"], ["电子设计", "电子设计"], ["师范教学", "师范"], ["医学技能", "医学技术技能"], ["广告艺术", "广告艺术"]] as const;

export function CompetitionsView({ profile, initialId, onContext }: { profile: Profile; initialId?: string; onContext: (title: string) => void }) {
  const [tier, setTier] = useState<"" | CompetitionTier>(initialId === "freshman" ? "T3" : "");
  const [major, setMajor] = useState("");
  const [query, setQuery] = useState("");
  const [quick, setQuick] = useState("");
  const q = useDebounced(query.trim());
  const result = useRemote(JSON.stringify([tier, major, q]), () => api.listCompetitions({ tier, major_id: major, q }));

  return <>
    <PageHeading title="竞赛分档与算法名赛" description="从校招与保研综测两个维度比较赛事，核对参赛窗口和跨专业组队分工。"
      aside={<a className="studio-button" href="#competition-whitelist"><ListFilter size={16} /> 查看 84 项白名单</a>} />
    <div className="studio-panel">
      <div className="tier-tabs" aria-label="竞赛分档">
        {tiers.map((item) => <button key={item.id} type="button" aria-pressed={item.id === tier} onClick={() => setTier(item.id)}>
          {item.id && <span className={`studio-tag ${tierStyles[item.id]}`}>{item.id}</span>} <span>{item.label}</span>
          {item.detail && <small>{item.detail}</small>}
        </button>)}
      </div>
      <div className="flex flex-wrap items-center gap-2 p-3">
        <button className="studio-button" type="button" aria-pressed={major === profile.major}
          onClick={() => setMajor(major === profile.major ? "" : profile.major)}>仅看本专业适配</button>
        <MajorSelect value={major} onChange={setMajor} allLabel="全部专业" />
        <label className="search-field"><Search size={16} /><input aria-label="搜索竞赛" placeholder="搜索赛事或所需技能" value={query}
          onChange={(event) => { setQuery(event.target.value); setQuick(""); }} /></label>
        {result.data && <span className="ml-auto text-xs text-ink-muted">{result.data.length} 项赛事</span>}
      </div>
      <div className="flex flex-wrap gap-2 border-t border-stone p-3" aria-label="常见赛事">
        {quickFilters.map(([label, value]) => <button type="button" className="filter-chip" key={label} aria-pressed={quick === label}
          onClick={() => { setQuick(quick === label ? "" : label); setQuery(quick === label ? "" : value); }}>{label}</button>)}
      </div>
    </div>
    {result.loading && <Loading label="正在检索竞赛…" />}
    {result.error && <Failure message={result.error} retry={result.retry} />}
    {result.data && !result.data.length && <Empty>没有符合条件的赛事，请调整分档、专业或关键词。</Empty>}
    {Boolean(result.data?.length) && <div className="studio-panel divide-y divide-stone">
      {result.data?.map((item) => <CompetitionRow item={item} key={item.comp_id} initialOpen={item.comp_id === initialId} onContext={onContext} />)}
    </div>}
    <details className="studio-panel" id="competition-whitelist" open>
      <summary className="section-bar cursor-pointer">
        <h2 className="section-title flex items-center gap-2"><ListFilter size={17} className="text-lake" /> 高教学会 84 项白名单全表检索</h2>
        <ChevronDown size={17} />
      </summary>
      <Whitelist />
    </details>
    <DataNote target={{ type: "competition", id: "" }} />
  </>;
}

function CompetitionRow({ item, initialOpen, onContext }: { item: CompetitionItem; initialOpen: boolean; onContext: (title: string) => void }) {
  const row = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!initialOpen) return;
    onContext(item.name);
    row.current?.scrollIntoView({ block: "start" });
  }, [initialOpen, item.name, onContext]);
  return <article className="competition-row" ref={row}>
    <details open={initialOpen} onToggle={(event) => { if (event.currentTarget.open) onContext(item.name); }}>
    <summary className="cursor-pointer px-4 py-4 lg:px-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`studio-tag ${tierStyles[item.tier]}`}>{item.tier}</span>
        <h3 className="mr-auto font-semibold">{safeText(item.name)}</h3>
        <span className={`studio-tag studio-tag-${(item.in_cahe_whitelist ?? item.in_84_whitelist) ? "pine" : "neutral"}`}>
          {(item.in_cahe_whitelist ?? item.in_84_whitelist) ? "列入 84 项白名单" : "未列入 84 项白名单"}
        </span>
        <ChevronDown size={16} className="row-chevron text-ink-muted" />
      </div>
      <div className="competition-recognition">
        <div><span>名企校招认可度</span><span className="studio-tag studio-tag-lake">{safeText(item.enterprise_recognition)}</span></div>
        <div><span>苏大保研 / 综测认可度</span><span className="studio-tag studio-tag-ginkgo">{safeText(item.postgrad_recognition)}</span></div>
      </div>
      <p className="mt-2 text-xs leading-5 text-ink-muted">适合年级 {safeText(item.suitable_grades.join("、")) || "未检索到公开信息"}</p>
    </summary>
    <div className="space-y-4 border-t border-stone bg-canvas/50 px-4 py-4 lg:px-5">
      <dl className="studio-definition">
        <div><dt>主办方</dt><dd>{safeText(item.organizer)}</dd></div>
        <div><dt>典型赛程</dt><dd>{safeText(item.schedule || item.typical_schedule)}</dd></div>
        <div><dt>所需技能</dt><dd><Tags items={item.required_skills} /></dd></div>
        <div><dt>苏大备赛建议</dt><dd>{safeText(item.prep_strategy || item.suda_prep_tips)}</dd></div>
      </dl>
      {item.suda_bonus_reference && <p className="studio-callout amber text-sm">{safeText(item.suda_bonus_reference)}</p>}
      {item.official_url && <External url={item.official_url}>竞赛官网</External>}
      <h4 className="font-semibold">跨专业组队分工</h4>
      {item.cross_major_roles.length ? <div className="table-scroll"><table className="studio-table">
        <thead><tr><th>角色</th><th>适合专业</th><th>职责</th></tr></thead>
        <tbody>{item.cross_major_roles.map((role, index) => <tr key={index}>
          <th scope="row">{safeText(role.role)}</th><td>{safeText(role.recommended_majors.join("、"))}</td><td>{safeText(role.responsibilities)}</td>
        </tr>)}</tbody>
      </table></div> : <p className="text-sm text-ink-muted">暂无公开分工建议。</p>}
    </div>
    </details>
    <div className="px-4 pb-3 lg:px-5"><BookmarkButton item={{ type: "competition", id: item.comp_id, title: item.name, subtitle: item.tier }} /></div>
    <DataNote target={{ type: "competition", id: item.comp_id }}><Source value={item} /></DataNote>
  </article>;
}

function Whitelist() {
  const [query, setQuery] = useState("");
  const result = useRemote("whitelist-84", () => api.getWhitelist84());
  const q = query.trim().normalize("NFKC").toLowerCase();
  const items = result.data?.items.filter((item) =>
    [item.name, item.category, ...item.suitable_disciplines].some((value) => value.normalize("NFKC").toLowerCase().includes(q)));
  return <div className="space-y-3 px-4 py-4">
    {result.loading && <Loading label="正在加载高教学会白名单…" />}
    {result.error && <Failure message={result.error} retry={result.retry} />}
    {result.data && <>
      <p className="text-sm text-ink-secondary">{safeText(result.data.edition)}</p>
      <div className="flex flex-wrap items-center gap-3">
        <label className="search-field"><Search size={16} /><input aria-label="检索白名单" placeholder="按赛事名称、类别或学科检索"
          value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        <span className="text-xs text-ink-muted">匹配 {items?.length} / {result.data.total_count} 项</span>
      </div>
      {items?.length ? <div className="table-scroll catalog-scroll"><table className="studio-table">
        <thead><tr><th>目录序号</th><th>赛事名称</th><th>类别</th><th>适用学科</th></tr></thead>
        <tbody>{items.map((item) => <tr key={`${item.index}-${item.name}`}>
          <td className="font-mono">{item.index}</td><th scope="row">{safeText(item.name)}</th>
          <td>{safeText(item.category)}</td><td>{safeText(item.suitable_disciplines.join("、"))}</td>
        </tr>)}</tbody>
      </table></div> : <Empty>白名单中没有匹配的赛事。</Empty>}
      <DataNote target={{ type: "competition", id: "whitelist-84" }}><Source value={result.data} /></DataNote>
    </>}
  </div>;
}
