"use client";

import { useContext, useEffect, useRef, useState } from "react";
import { ChevronDown, ListFilter, Search } from "lucide-react";
import { entityQuestion, type AdvisorContext, type AskAdvisor } from "@/types/navigation";
import { api } from "@/lib/api";
import { safeText, useDebounced, useRemote, type Profile } from "@/lib/workspace";
import type { CompetitionItem, CompetitionTier } from "@/types/api";
import { CompareButton, CompareTray, competitionCompare, useCompare } from "./CompareTray";
import { AchievementContext, BookmarkButton, BulletList, DataNote, External, Empty, Failure, Loading, MajorSelect, PageHeading, Source, Tags } from "./WorkspaceUI";

const tiers: { id: "" | CompetitionTier; label: string; detail?: string }[] = [
  { id: "", label: "全部" }, { id: "T0", label: "顶尖硬核", detail: "企业与保研王牌" },
  { id: "T1", label: "国家级白名单核心" }, { id: "T2", label: "省部级进阶" }, { id: "T3", label: "校级新生练手" },
];
const tierStyles = { T0: "bg-dongwu text-white border-dongwu", T1: "bg-lake-soft text-lake border-lake-border",
  T2: "bg-pine-soft text-pine border-pine-border", T3: "bg-canvas text-ink-secondary border-stone" };

const tracks = ["算法与程序设计", "硬件电路与智能车", "机器人与智能制造", "芯片与网络安全", "科研双创与数理建模", "医学人文艺体与专业技能"];
const quickFilters = ["西门子杯", "电赛", "智能车", "中国机器人大赛", "码蹄杯", "百度之星", "嵌入式", "集创赛", "工训赛", "信息安全", "CCF CSP", "数学建模", "挑战杯", "国创赛", "师范教学", "医学技能", "天梯赛", "广告艺术"]
  .map((label) => [label, { "CCF CSP": "CSP", 师范教学: "师范", 医学技能: "医学技术技能" }[label] ?? label] as const);

export function CompetitionsView({ profile, initialId, onContext, onAsk }: { profile: Profile; initialId?: string; onContext: AdvisorContext; onAsk?: AskAdvisor }) {
  const [view, setView] = useState<"list" | "gantt">(initialId === "gantt" ? "gantt" : "list");
  const [focused, setFocused] = useState(initialId);
  const compare = useCompare("competitions");
  const { unlockBadge } = useContext(AchievementContext);
  useEffect(() => { if (view === "gantt") unlockBadge("contest_scout"); }, [view, unlockBadge]);
  const [tier, setTier] = useState<"" | CompetitionTier>(initialId === "freshman" ? "T3" : initialId === "t0" ? "T0" : "");
  const [major, setMajor] = useState("");
  const [query, setQuery] = useState("");
  const [quick, setQuick] = useState("");
  const [track, setTrack] = useState("");
  const [routeOpen, setRouteOpen] = useState(false);
  const top = useRemote("competition-t0-count", () => api.listCompetitions({ tier: "T0" }));
  const route = useRemote("competition-route:" + profile.major, () => api.listCompetitions({ major_id: profile.major }), routeOpen);
  const q = useDebounced(query.trim());
  const result = useRemote(JSON.stringify([tier, major, q, track]), () => api.listCompetitions({ tier, major_id: major, q, hard_tech_track: track }));

  useEffect(() => {
    if (tier === "T0" && result.data?.some((row) => row.tier === "T0")) unlockBadge("t0_hunter");
  }, [tier, result.data, unlockBadge]);

  function openRoute(row: CompetitionItem) {
    setTier(row.tier); setMajor(""); setQuery(""); setTrack(""); setQuick(""); setView("list"); setFocused(row.comp_id);
  }

  return <>
    <PageHeading title="竞赛分档与甘特作战图" description="从校招与保研综测两个维度比较赛事，核对参赛窗口和跨专业组队分工。"
      aside={<a className="studio-button" href="#competition-whitelist"><ListFilter size={16} /> 查看 84 项白名单</a>} />
    <nav className="section-tabs studio-panel" aria-label="竞赛视图">
      <button type="button" aria-pressed={view === "list"} onClick={() => setView("list")}>分档列表视图</button>
      <button type="button" aria-pressed={view === "gantt"} onClick={() => setView("gantt")}>12 个月甘特作战图与报名倒计时</button>
    </nav>
    <div className="studio-panel">
      <div className="tier-tabs" aria-label="竞赛分档">
        {tiers.map((item) => <button key={item.id} type="button" aria-pressed={item.id === tier} onClick={() => setTier(item.id)}>
          {item.id && <span className={`studio-tag ${tierStyles[item.id]}`}>{item.id}</span>} <span>{item.label}</span>
          {item.detail && <small>{top.data ? "T0 顶尖硬核 · " + top.data.length + " 项" : item.detail}</small>}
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
      <div className="flex flex-wrap gap-2 border-t border-stone p-3" role="group" aria-label="硬核赛道">
        {["", ...tracks].map((value) => <button className="filter-chip" type="button" key={value}
          aria-pressed={value === track} onClick={() => setTrack(value)}>{value || "全部赛道"}</button>)}
      </div>
      <div className="flex flex-wrap gap-2 border-t border-stone p-3" aria-label="常见赛事">
        {quickFilters.map(([label, value]) => <button type="button" className="filter-chip" key={label} aria-pressed={quick === label}
          onClick={() => { setQuick(quick === label ? "" : label); setQuery(quick === label ? "" : value); }}>{label}</button>)}
      </div>
    </div>
    <details className="studio-panel v7-stack" onToggle={(event) => setRouteOpen(event.currentTarget.open)}>
      <summary className="section-title cursor-pointer">本专业 T3 → T1 → T0 进阶打怪路线</summary>
      {route.loading && <Loading />}
      {route.error && <Failure message={route.error} retry={route.retry} />}
      {route.data && <div className="studio-v7-grid">{([["T3", "新生练手"], ["T1", "国家级核心"], ["T0", "硬核旗舰"]] as const).map(([level, label]) => {
        const matches = route.data?.filter((row) => row.tier === level).slice(0, 2) ?? [];
        return <section className="studio-v7-card" key={level}><h3 className="section-title">{level} · {label}</h3>
          {matches.map((row) => <button className="text-link text-left" type="button" key={row.comp_id}
            onClick={() => openRoute(row)}>{safeText(row.name)}</button>)}
          {!matches.length && <p>该档暂无本专业适配条目。</p>}
        </section>;
      })}</div>}
    </details>
    {result.loading && <Loading label="正在检索竞赛…" />}
    {result.error && <Failure message={result.error} retry={result.retry} />}
    {result.data && !result.data.length && <Empty>没有符合条件的赛事，请调整分档、专业或关键词。</Empty>}
    {view === "gantt" && result.data && <CompetitionGantt items={result.data} onSelect={(id) => { setFocused(id); setView("list"); }} />}
    {view === "list" && Boolean(result.data?.length) && <div className="studio-panel divide-y divide-stone">
      {result.data?.map((item) => <CompetitionRow onAsk={onAsk} item={item} key={item.comp_id} initialOpen={item.comp_id === focused} onContext={onContext} />)}
    </div>}
    <details className="studio-panel" id="competition-whitelist" open>
      <summary className="section-bar cursor-pointer">
        <h2 className="section-title flex items-center gap-2"><ListFilter size={17} className="text-lake" /> 高教学会 84 项白名单全表检索</h2>
        <ChevronDown size={17} />
      </summary>
      <Whitelist />
    </details>
    <CompareTray compare={compare} kind="competition" />
    <DataNote target={{ type: "competition", id: "" }} />
  </>;
}

function CompetitionRow({ item, initialOpen, onContext, onAsk }: { item: CompetitionItem; initialOpen: boolean; onContext: AdvisorContext; onAsk?: AskAdvisor }) {
  const row = useRef<HTMLElement>(null);
  const compare = useCompare("competitions");
  const { unlockBadge } = useContext(AchievementContext);
  const [expanded, setExpanded] = useState(initialOpen);
  useEffect(() => { if ((expanded || initialOpen) && item.tier === "T0") unlockBadge("t0_hunter"); }, [expanded, initialOpen, item.tier, unlockBadge]);
  useEffect(() => {
    if (!initialOpen) return;
    onContext(item.name, "cand_comp_" + item.comp_id);
    row.current?.scrollIntoView({ block: "start" });
  }, [initialOpen, item.name, item.comp_id, onContext]);
  return <article className="competition-row" ref={row}>
    <details open={initialOpen || undefined} onToggle={(event) => {
      setExpanded(event.currentTarget.open);
      if (event.currentTarget.open) onContext(item.name, "cand_comp_" + item.comp_id);
    }}>
    <summary className="cursor-pointer px-4 py-4 lg:px-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`studio-tag ${tierStyles[item.tier]}`}>{item.tier}</span>
        <h3 className="mr-auto font-semibold">{safeText(item.name)}</h3>
        {item.hard_tech_track && <span className="studio-tag studio-tag-lake">{safeText(item.hard_tech_track)}</span>}
        <span className={`studio-tag studio-tag-${(item.in_cahe_whitelist ?? item.in_84_whitelist) ? "pine" : "neutral"}`}>
          {(item.in_cahe_whitelist ?? item.in_84_whitelist) ? "列入 84 项白名单" : "未列入 84 项白名单"}
        </span>
        <ChevronDown size={16} className="row-chevron text-ink-muted" />
      </div>
      <div className="competition-recognition">
        <div><span>名企校招认可度</span><span className="studio-tag studio-tag-lake">{safeText(item.enterprise_recognition)}</span></div>
        <div><span>苏大保研 / 综测认可度</span><span className="studio-tag studio-tag-ginkgo">{safeText(item.postgrad_recognition)}</span></div>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {[["报名时间", item.registration_window, "lake"], ["校选/培训", item.school_selection_window, "ginkgo"],
          ["省赛/初赛", item.preliminary_window, "dongwu"], ["全国决赛", item.final_window, "pine"], ["办赛周期", item.frequency, "neutral"]]
          .map(([label, value, color]) => <span className={`studio-tag studio-tag-${color}`} key={label}>{label} · {value || "核对当年通知"}</span>)}
      </div>
      {item.tier_reason && <p className={"studio-callout mt-2 text-sm " + (item.tier === "T0" ? "amber" : "lake")}>
        <strong>定级依据</strong> · {safeText(item.tier_reason)}</p>}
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
      {!!item.cross_major_team_blueprint?.length && <div className="studio-callout lake space-y-2">
        <h4 className="section-title">跨专业黄金组队阵型</h4><BulletList items={item.cross_major_team_blueprint} />
      </div>}
      <h4 className="font-semibold">跨专业组队分工</h4>
      {item.cross_major_roles.length ? <div className="table-scroll"><table className="studio-table">
        <thead><tr><th>角色</th><th>适合专业</th><th>职责</th></tr></thead>
        <tbody>{item.cross_major_roles.map((role, index) => <tr key={index}>
          <th scope="row">{safeText(role.role)}</th><td>{safeText(role.recommended_majors.join("、"))}</td><td>{safeText(role.responsibilities)}</td>
        </tr>)}</tbody>
      </table></div> : <p className="text-sm text-ink-muted">暂无公开分工建议。</p>}
    </div>
    </details>
    <div className="flex flex-wrap gap-2 px-4 pb-3 lg:px-5">
      {onAsk && <button type="button" className="studio-button" onClick={() =>
        onAsk(entityQuestion(item.name, "cand_comp_" + item.comp_id), "cand_comp_" + item.comp_id)}>问参谋 · 备赛与日程</button>}
      <BookmarkButton item={{ type: "competition", id: item.comp_id, title: item.name, tier: item.tier, subtitle: item.tier }} />
      <CompareButton item={competitionCompare(item)} compare={compare} label="竞赛" />
    </div>
    <DataNote target={{ type: "competition", id: item.comp_id }}><Source value={item} /></DataNote>
  </article>;
}

const phases = [["reg", "报名期", "lake"], ["prep", "备赛冲刺", "ginkgo"], ["prelim", "省赛初赛", "dongwu"], ["final", "国赛决赛", "pine"]] as const;
const months = Array.from({ length: 12 }, (_, index) => index + 1);

export function upcomingRegistrations(items: CompetitionItem[], now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "numeric", day: "numeric" }).formatToParts(now);
  const part = (name: "year" | "month" | "day") => Number(parts.find((item) => item.type === name)?.value);
  const year = part("year");
  const month = part("month");
  const next = month % 12 + 1;
  const nextYear = year + Number(next === 1);
  const daysToNext = (Date.UTC(nextYear, next - 1, 1) - Date.UTC(year, month - 1, part("day"))) / 86400000;
  const canRegister = (row: CompetitionItem, targetYear: number, targetMonth: number) =>
    row.timeline_months?.reg?.includes(targetMonth) &&
    (!row.frequency?.includes("奇数年") || targetYear % 2 === 1) &&
    (!row.frequency?.includes("偶数年") || targetYear % 2 === 0);
  const ranked = [...items].sort((a, b) => a.tier.localeCompare(b.tier));
  const upcoming = [{ targetYear: year, targetMonth: month, days: 0 }, { targetYear: nextYear, targetMonth: next, days: daysToNext }]
    .flatMap((window) => ranked.filter((row) => canRegister(row, window.targetYear, window.targetMonth) &&
      (window.days === 0 || !canRegister(row, year, month))).slice(0, 4).map((row) => ({ row, ...window })));
  return { month, upcoming };
}

function CompetitionGantt({ items, onSelect }: { items: CompetitionItem[]; onSelect: (id: string) => void }) {
  const { month, upcoming } = upcomingRegistrations(items);
  return <section className="studio-panel space-y-4 p-4">
    <h2 className="section-title">本月/下月即将开启报名的重点竞赛</h2>
    {upcoming.length ? <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">{upcoming.map(({ row, targetYear, targetMonth, days }) =>
      <button className="gantt-highlight text-left" type="button" key={row.comp_id} onClick={() => onSelect(row.comp_id)}>
        <span className="studio-tag studio-tag-lake tabular-nums">{targetYear}年{targetMonth}月报名 · {days ? `距报名月份 ${days} 天` : "本月报名窗口"}</span>
        <strong className="block text-sm">{row.name}</strong><span className="block text-xs text-ink-secondary">{row.registration_window}</span>
      </button>)}</div> : <Empty>当前筛选下，本月和下月暂无报名窗口。</Empty>}
    <p className="text-xs text-ink-muted">按上海时间及资料所列月份估算，具体开放日和当年是否举办请核对赛事通知。</p>
    <div className="flex flex-wrap gap-2" aria-label="赛程图例">{phases.map(([key, label, tone]) =>
      <span className={`studio-tag studio-tag-${tone}`} key={key}>{label}</span>)}</div>
    <div className="table-scroll gantt-scroll" tabIndex={0} aria-label="竞赛 12 个月甘特表，可横向滚动">
      <table className="studio-table gantt-table">
        <thead><tr><th scope="col">赛事</th>{months.map((value) => <th scope="col" key={value} data-current={value === month}>
          {value} 月{value === month && <span className="sr-only">（本月）</span>}
        </th>)}</tr></thead>
        <tbody>{items.map((item) => <tr key={item.comp_id}>
          <th scope="row"><button type="button" className="text-link text-left" onClick={() => onSelect(item.comp_id)}>{item.name}</button></th>
          {months.map((value) => {
            const active = phases.filter(([key]) => item.timeline_months?.[key]?.includes(value));
            return <td key={value} data-current={value === month}>{active.length > 0 &&
              <span className="gantt-cell" title={active.map(([, label]) => label).join("、")}>
                {active.map(([key, label, tone]) => <span key={key} className={`gantt-phase studio-tag-${tone}`}>{label}</span>)}
              </span>}</td>;
          })}
        </tr>)}</tbody>
      </table>
    </div>
  </section>;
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
