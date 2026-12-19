"use client";

import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";
import { ArrowUpRight, CircleAlert, Database, MessageSquareWarning, RotateCw } from "lucide-react";
import { ProvenanceBadge } from "@/components/ProvenanceBadge";
import { goalOptions, httpUrl, majors, safeText } from "@/lib/workspace";
import type { GoalType } from "@/types/api";

export type CorrectionTarget = { type: "major" | "lab" | "competition" | "outlet" | "policy" | "other"; id: string };
export const CorrectionContext = createContext<(target?: CorrectionTarget) => void>(() => {});
export const disclaimer = "本系统聚合公开信息供学业规划参考，具体政策以苏州大学教务处、党委学生工作部及各学院当年正式通知为准。";

export function PageHeading({ title, description, aside }: { title: string; description: string; aside?: ReactNode }) {
  return (
    <header className="workspace-heading">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-1.5 text-sm leading-6 text-ink-secondary">{description}</p>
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
    <p className="text-sm text-ink-muted">{label}</p>
    <div className="h-3 w-2/5 animate-pulse rounded-sm bg-stone" />
    <div className="h-3 w-4/5 animate-pulse rounded-sm bg-stone/70" />
    <div className="h-3 w-3/5 animate-pulse rounded-sm bg-stone/70" />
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
  return <select className="studio-input" aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
    {allLabel && <option value="">{allLabel}</option>}
    {majors.filter((major) => major.id !== exclude).map((major) => <option value={major.id} key={major.id}>{major.name}</option>)}
  </select>;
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

export function Tags({ items, color = "neutral" }: { items: string[]; color?: "neutral" | "pine" | "lake" | "ginkgo" }) {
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
  return <div className="studio-meter" role="progressbar" aria-label={label} aria-valuenow={Math.round(clamped)}>
    <span className={{ pine: "bg-pine", lake: "bg-lake", ginkgo: "bg-ginkgo" }[tone]} style={{ width: `${clamped}%` }} />
  </div>;
}

export function Modal({ open, onClose, label, drawer = false, children }: {
  open: boolean; onClose: () => void; label: string; drawer?: boolean; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (open && dialog && !dialog.open) dialog.showModal();
    if (!open && dialog?.open) dialog.close();
  }, [open]);
  return <dialog ref={ref} aria-label={label} className={drawer ? "studio-dialog studio-drawer" : "studio-dialog"}
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={drawer ? "flex h-full min-h-0 flex-col" : ""}>{children}</div>
  </dialog>;
}
