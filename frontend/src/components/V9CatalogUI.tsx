import { useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { catalogMajorRank } from "@/lib/matching";
import { useRemote } from "@/lib/workspace";

export function useCatalogMajorRank(majorId: string, displayName: string) {
  const names = useRemote("catalog-ranking-names", () => Promise.all([api.getMajorsCatalog(), api.listMajors()]));
  const [catalog, summaries] = names.data ?? [];
  return catalogMajorRank(majorId, catalog?.majors ?? [], summaries?.find((row) => row.major_id === majorId)?.major_name ?? displayName);
}

export function CatalogChips<Value extends string>({ label, value, options, onChange }: {
  label: string; value: Value; options: ReadonlyArray<readonly [Value, string]>; onChange: (value: Value) => void;
}) {
  return <fieldset className="v9-chip-group"><legend>{label}</legend>
    <div className="flex flex-wrap gap-2">{options.map(([key, text]) => <button type="button" className="filter-chip"
      key={key} aria-pressed={value === key} onClick={() => onChange(key)}>{text}</button>)}</div>
  </fieldset>;
}

export function CatalogFacts({ fields }: { fields: ReadonlyArray<readonly [string, ReactNode]> }) {
  return <dl className="v9-facts">{fields.map(([label, value]) =>
    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>;
}

export function useCatalogFocus(id: string | undefined, ready: boolean) {
  const focused = useRef<string>();
  useEffect(() => {
    if (!id || !ready || focused.current === id) return;
    const card = document.getElementById(id);
    if (card) {
      focused.current = id;
      card.focus({ preventScroll: true });
      card.scrollIntoView({ block: "start" });
    }
  }, [id, ready]);
}


const pageSize = 24;

export function CatalogGrid<Row>({ rows, initialId, getId, label, unit, children }: {
  rows: Row[];
  initialId?: string;
  getId: (row: Row) => string;
  label: string;
  unit: string;
  children: (row: Row) => ReactNode;
}) {
  const [limit, setLimit] = useState(pageSize);
  const target = initialId ? rows.findIndex((row) => getId(row) === initialId) : -1;
  const visibleCount = Math.max(limit, target + 1);
  const remaining = rows.length - visibleCount;

  return <>
    <div className="v9-card-grid v9-resource-grid">{rows.slice(0, visibleCount).map(children)}</div>
    {remaining > 0 && <div className="flex flex-wrap justify-center gap-3">
      <button type="button" className="studio-primary" onClick={() => setLimit(visibleCount + pageSize)}>
        加载更多{label}（还剩 {remaining} {unit}）
      </button>
      <button type="button" className="studio-button" onClick={() => setLimit(rows.length)}>全部展开</button>
    </div>}
  </>;
}
