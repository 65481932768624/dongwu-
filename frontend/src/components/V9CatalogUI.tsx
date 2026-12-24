import { useEffect, useRef, type ReactNode } from "react";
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

