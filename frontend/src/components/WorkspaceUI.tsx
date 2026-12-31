"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, Bookmark, CircleAlert, Database, MessageSquareWarning, RotateCw } from "lucide-react";
import { JiangnanBannerBackdrop } from "@/components/JiangnanArt";
import { ProvenanceBadge } from "@/components/ProvenanceBadge";
import { api } from "@/lib/api";
import { bookmarkKey, goalOptions, httpUrl, majors, safeText, useRemote, type BookmarkItem } from "@/lib/workspace";
import { searchKey } from "@/lib/matching";
import type { GoalType } from "@/types/api";

export const AchievementContext = createContext({
  unlocked: [] as string[], unlockBadge: (_id: string) => {}, visitPolicy: (_id: string) => {}, visitedCount: 0,
});

export const BookmarkContext = createContext<{
  bookmarks: BookmarkItem[];
  onToggleBookmark: (item: BookmarkItem) => void;
}>({ bookmarks: [], onToggleBookmark: () => {} });

export function BookmarkButton({ item }: { item: BookmarkItem }) {
  const { bookmarks, onToggleBookmark } = useContext(BookmarkContext);
  const saved = bookmarks.some((row) => bookmarkKey(row) === bookmarkKey(item));
  return <button className="studio-button bookmark-button" type="button" aria-pressed={saved}
    aria-label={`${saved ? "取消收藏" : "收藏"} ${item.title}`} onClick={() => onToggleBookmark(item)}>
    <Bookmark size={14} fill={saved ? "currentColor" : "none"} />{saved ? "已收藏" : "收藏"}
  </button>;
}

export type CorrectionTarget = { type: "major" | "lab" | "competition" | "outlet" | "policy" | "other"; id: string };
export const CorrectionContext = createContext<(target?: CorrectionTarget) => void>(() => {});
export const disclaimer = "本系统聚合公开信息供学业规划参考，具体政策以苏州大学教务处、党委学生工作部及各学院当年正式通知为准。";

export function PageHeading({ title, description, aside }: { title: string; description: string; aside?: ReactNode }) {
  return (
    <header className="workspace-heading">
      <JiangnanBannerBackdrop />
      <div>
        <h1 className="font-serif text-2xl font-bold tracking-tight">{title}</h1>
        <p className="mt-1.5 max-w-[68ch] text-sm leading-6 text-ink-secondary">{description}</p>
      </div>
      {aside}
    </header>
  );
}

export function Source({ value, compact }: { value?: { confidence_status?: string; source_url?: string; collected_at?: string; stale_warning?: boolean }; compact?: boolean }) {
  return <ProvenanceBadge status={value?.confidence_status} sourceUrl={value?.source_url}
    collectedAt={value?.collected_at} staleWarning={value?.stale_warning} compact={compact} />;
}

export function DataNote({ target, children }: { target: CorrectionTarget; children?: ReactNode }) {
  const correct = useContext(CorrectionContext);
  return (
    <div className="data-note">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {children}
        <button type="button" className="text-link inline-flex items-center gap-1" onClick={() => correct(target)}>
          <MessageSquareWarning size={14} /> 反馈纠错
        </button>
      </div>
      <p>{disclaimer}</p>
    </div>
  );
}

export function Loading({ label = "正在加载资料…" }: { label?: string }) {
  return <div className="studio-panel space-y-3 p-5" role="status">
    <p className="text-sm font-medium text-ink-secondary">{label}</p>
    <div className="jn-skeleton h-3 w-2/5 rounded-sm" />
    <div className="jn-skeleton h-3 w-4/5 rounded-sm" />
    <div className="jn-skeleton h-3 w-3/5 rounded-sm" />
  </div>;
}

export function Failure({ message, retry }: { message: string; retry?: () => void }) {
  return <div className="flex flex-wrap items-center gap-3 border border-ginkgo-border bg-ginkgo-soft p-3 text-sm text-ink" role="alert">
    <CircleAlert size={17} className="shrink-0 text-ginkgo" />
    <span className="flex-1">{message}</span>
    {retry && <button type="button" className="studio-button" onClick={retry}><RotateCw size={14} /> 重试</button>}
  </div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="flex items-center gap-3 border border-dashed border-stone-strong bg-surface p-5 text-sm leading-6 text-ink-secondary">
    <Database size={18} className="shrink-0 text-ink-muted" /> {children}
  </div>;
}

export function MajorSelect({ value, onChange, allLabel, exclude, label = "专业" }: {
  value: string; onChange: (value: string) => void; allLabel?: string; exclude?: string; label?: string;
}) {
  const catalog = useRemote("majors-catalog", () => api.getMajorsCatalog());
  const options = catalog.data?.majors.map((row) => ({ id: row.major_id, name: row.major_name })) ?? majors;
  return <select className="studio-input" aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
    {allLabel && <option value="">{allLabel}</option>}
    {options.filter((major) => major.id !== exclude).map((major) => <option value={major.id} key={major.id}>{major.name}</option>)}
  </select>;
}

export function MajorPicker({ value, onChange, disabled = false, allowAll = false, exclude, label = "专业", compact = false }: {
  value: string; onChange: (id: string) => void; disabled?: boolean; allowAll?: boolean; exclude?: string; label?: string; compact?: boolean;
}) {
  const result = useRemote("majors-catalog", () => api.getMajorsCatalog());
  const [college, setCollege] = useState("");
  const [discipline, setDiscipline] = useState("");
  const [query, setQuery] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  if (result.error) return <Failure message={result.error} retry={result.retry} />;
  if (!result.data) return <Loading label="正在加载全校专业目录…" />;
  const { majors: entries, colleges, discipline_categories } = result.data;
  const picked = entries.find((row) => row.major_id === value);
  const matches = entries.filter((row) => row.major_id !== exclude && (!college || row.college === college)
    && (!discipline || row.discipline_category === discipline)
    && [row.major_name, row.major_code, row.college, row.major_id].some((field) => searchKey(field).includes(searchKey(query))))
    .sort((a, b) => Number(b.has_detailed_dag) - Number(a.has_detailed_dag));
  const activeFilterCount = Number(Boolean(query.trim())) + Number(Boolean(college)) + Number(Boolean(discipline));
  const filterControls = (
    <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
      <input className="studio-input min-w-0" value={query} onChange={(event) => setQuery(event.target.value)}
        aria-label={label + "关键词"} placeholder="搜索专业名称或代码" />
      <select className="studio-input min-w-0" aria-label={label + "所属学院"} value={college} onChange={(event) => setCollege(event.target.value)}>
        <option value="">全部学院（{colleges.length}）</option>{colleges.map((entry) => <option key={entry}>{entry}</option>)}
      </select>
      <select className="studio-input min-w-0" aria-label={label + "学科门类"} value={discipline} onChange={(event) => setDiscipline(event.target.value)}>
        <option value="">全部学科门类</option>{discipline_categories.map((entry) => <option key={entry}>{entry}</option>)}
      </select>
    </div>
  );
  const selectEl = (
    <select aria-label={label} className={compact ? "studio-input min-w-0 flex-1" : "studio-input w-full min-w-0"} value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="" disabled={!allowAll}>{allowAll ? "全部关联专业" : "请选择专业"} · {matches.length} 个</option>
      {picked && !matches.includes(picked) && <option value={picked.major_id}>{picked.major_name}（当前选择）</option>}
      {matches.map((row) => <option key={row.major_id} value={row.major_id}>
        {row.major_name} · {row.college}{row.has_detailed_dag ? " · 精确学期 DAG" : ""}
      </option>)}
    </select>
  );
  if (compact) {
    return <fieldset disabled={disabled} className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {selectEl}
        <button type="button" className="studio-button shrink-0 text-xs" aria-expanded={filtersOpen}
          onClick={() => setFiltersOpen((prev) => !prev)}>
          {filtersOpen ? "收起筛选" : activeFilterCount > 0 ? `筛选专业 (${activeFilterCount})` : "按学院/搜索"}
        </button>
      </div>
      {filtersOpen && filterControls}
      {!matches.length && <p className="text-xs text-ink-muted">没有符合当前筛选条件的专业。</p>}
    </fieldset>;
  }
  return <fieldset disabled={disabled} className="space-y-2">
    {filterControls}
    {selectEl}
    {!matches.length && <p className="text-xs text-ink-muted">没有符合当前筛选条件的专业。</p>}
  </fieldset>;
}

export function GoalChecks({ goals, competition, onChange }: {
  goals: GoalType[]; competition: boolean; onChange: (goals: GoalType[], competition: boolean) => void;
}) {
  return <div className="flex flex-wrap gap-2">
    {goalOptions.map(([id, label]) => <label className="filter-chip" key={id}>
      <input type="checkbox" checked={goals.includes(id)} onChange={(event) => onChange(
        event.target.checked ? [...goals, id] : goals.filter((goal) => goal !== id), competition,
      )} /> {label}
    </label>)}
    <label className="filter-chip"><input type="checkbox" checked={competition}
      onChange={(event) => onChange(goals, event.target.checked)} /> 竞赛冲刺</label>
  </div>;
}

export function Tags({ items, color = "neutral" }: { items: string[]; color?: "neutral" | "pine" | "lake" | "ginkgo" | "dongwu" }) {
  if (!items.length) return <span className="text-sm text-ink-muted">暂无记录</span>;
  return <span className="flex flex-wrap gap-1.5">{items.map((item, index) =>
    <span className={`studio-tag studio-tag-${color}`} key={`${item}-${index}`}>{safeText(item)}</span>
  )}</span>;
}

export function BulletList({ items }: { items: string[] }) {
  if (!items.length) return <p className="text-sm text-ink-muted">暂无记录</p>;
  return <ul className="list-disc space-y-1 pl-5 text-sm leading-6 text-ink-secondary">
    {items.map((item, index) => <li key={`${item}-${index}`}>{safeText(item)}</li>)}
  </ul>;
}

export function External({ url, children }: { url?: string; children: ReactNode }) {
  const href = httpUrl(url);
  if (!href) return null;
  return <a className="text-link inline-flex items-start gap-1" href={href} target="_blank" rel="noopener noreferrer">
    {children} <ArrowUpRight size={14} className="mt-0.5 shrink-0" />
  </a>;
}

export function Meter({ value, label, tone = "pine" }: { value: number; label: string; tone?: "pine" | "lake" | "ginkgo" }) {
  const clamped = Math.max(0, Math.min(100, value));
  return <div className="studio-meter" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(clamped)}>
    <span className={{ pine: "bg-pine", lake: "bg-lake", ginkgo: "bg-ginkgo" }[tone]} style={{ width: `${clamped}%` }} />
  </div>;
}

export function Modal({ open, onClose, label, drawer = false, wide = false, children }: {
  open: boolean; onClose: () => void; label: string; drawer?: boolean; wide?: boolean; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (open && dialog && !dialog.open) dialog.showModal();
    if (!open && dialog?.open) dialog.close();
  }, [open]);
  return <dialog ref={ref} aria-label={label} className={drawer ? "studio-dialog studio-drawer" : wide ? "studio-dialog studio-dialog-wide" : "studio-dialog"}
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={drawer ? "flex h-full min-h-0 flex-col" : ""}>{children}</div>
  </dialog>;
}
