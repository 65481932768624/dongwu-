"use client";

import { FilterX, SlidersHorizontal, X } from "lucide-react";
import type { SessionMemoryState } from "@/types/api";
import { safeText } from "@/lib/workspace";

export type ConstraintRemovalKind = "campus" | "query_term" | "excluded_term" | "weekly_hours";

export interface ConstraintRemoval {
  kind: ConstraintRemovalKind;
  value?: string;
}

export function removeConstraintFromMemory(
  memory: SessionMemoryState,
  kind: ConstraintRemovalKind,
  value?: string,
): SessionMemoryState {
  const target = (value ?? "").trim().toLowerCase();
  const contains = (term: string) => !!target && term.toLowerCase().includes(target);
  // Rebuild routing text from retained terms and the resource type. Free-form
  // history may contain several restrictions in the same clause.
  const subject = memory.active_topic?.match(/课题组|实验室|导师|竞赛|比赛|岗位|实习|企业|培养方案|考研|政策/)?.[0] ?? "";
  function retained(terms: string[] = []) {
    return dedupeTerms(terms.flatMap(term => {
      if (kind === "campus" && /校区|天赐庄|独墅湖|阳澄湖/.test(term)) return [];
      if (kind === "weekly_hours" && /每周|小时|\d\s*h\b/i.test(term)) return [];
      if (kind !== "query_term" || !contains(term)) return [term];
      return term.split(/以及|[和与及、,，/\s]+/).filter(part => !contains(part));
    }));
  }
  const next = {
    ...memory,
    active_query_terms: retained(memory.active_query_terms),
    active_interests: retained(memory.active_interests),
    interests: retained(memory.interests),
    last_shown_entities: [],
  };
  next.active_topic = [...next.active_query_terms, contains(subject) ? "" : subject].filter(Boolean).join(" ");
  if (kind === "campus") return { ...next, active_campus: "" };
  if (kind === "weekly_hours") {
    return {
      ...next, weekly_hours: "", weekly_hours_num: null,
      asked_slots: memory.asked_slots?.filter(slot => slot !== "weekly_hours") ?? [],
      skipped_slots: memory.skipped_slots?.filter(slot => slot !== "weekly_hours") ?? [],
    };
  }
  if (kind === "query_term") return next;
  return {
    ...next,
    excluded_terms: (memory.excluded_terms ?? []).filter(term => !contains(term)),
    excluded_preferences: (memory.excluded_preferences ?? []).filter(term => !contains(term)),
  };
}

export function clearAllConstraintsFromMemory(memory: SessionMemoryState): SessionMemoryState {
  return {
    ...removeConstraintFromMemory(memory, "weekly_hours"),
    interests: [],
    active_campus: "",
    active_query_terms: [],
    active_interests: [],
    active_topic: "",
    excluded_terms: [],
    excluded_preferences: [],
    weekly_hours: "",
    weekly_hours_num: null,
  };
}

function dedupeTerms(values?: string[]): string[] {
  if (!values?.length) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const clean = raw.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  }
  return out;
}

export function ActiveConstraintsBar({
  memory,
  disabled = false,
  onRemove,
  onClearAll,
}: {
  memory?: SessionMemoryState;
  disabled?: boolean;
  onRemove: (removal: ConstraintRemoval) => void;
  onClearAll?: () => void;
}) {
  if (!memory) return null;

  const campus = memory.active_campus?.trim() || "";
  const queryTerms = dedupeTerms(memory.active_query_terms);
  const excludedTerms = dedupeTerms(memory.excluded_terms);
  const weeklyHoursLabel =
    typeof memory.weekly_hours_num === "number" && Number.isFinite(memory.weekly_hours_num) && memory.weekly_hours_num > 0
      ? `${memory.weekly_hours_num} 小时/周`
      : memory.weekly_hours?.trim() || "";

  const totalCount =
    (campus ? 1 : 0) + queryTerms.length + excludedTerms.length + (weeklyHoursLabel ? 1 : 0);

  if (totalCount === 0) return null;

  return (
    <section className="advisor-constraints-bar" aria-label="当前生效会话约束">
      <div className="advisor-constraints-head">
        <span className="advisor-constraints-title">
          <SlidersHorizontal size={14} aria-hidden="true" />
          当前生效条件（{totalCount}）
        </span>
        <span className="text-xs text-ink-muted">点击 × 可随时取消校区、主题或排除项</span>
        {totalCount >= 2 && onClearAll && (
          <button
            type="button"
            className="text-link ml-auto inline-flex items-center gap-1 text-xs"
            disabled={disabled}
            onClick={onClearAll}
          >
            <FilterX size={13} aria-hidden="true" />
            清空全部条件
          </button>
        )}
      </div>
      <div className="advisor-constraints-chips">
        {campus && (
          <button
            type="button"
            className="advisor-constraint-chip"
            data-tone="lake"
            disabled={disabled}
            aria-label={`移除校区限制 ${safeText(campus)}`}
            onClick={() => onRemove({ kind: "campus", value: campus })}
          >
            <span>校区 · {safeText(campus)}</span>
            <X size={13} aria-hidden="true" />
          </button>
        )}
        {queryTerms.map((term) => (
          <button
            type="button"
            key={`q-${term}`}
            className="advisor-constraint-chip"
            data-tone="pine"
            disabled={disabled}
            aria-label={`移除主题条件 ${safeText(term)}`}
            onClick={() => onRemove({ kind: "query_term", value: term })}
          >
            <span>主题 · {safeText(term)}</span>
            <X size={13} aria-hidden="true" />
          </button>
        ))}
        {excludedTerms.map((term) => (
          <button
            type="button"
            key={`ex-${term}`}
            className="advisor-constraint-chip"
            data-tone="crimson"
            disabled={disabled}
            aria-label={`取消排除 ${safeText(term)}`}
            onClick={() => onRemove({ kind: "excluded_term", value: term })}
          >
            <span>已排除 · {safeText(term)}</span>
            <X size={13} aria-hidden="true" />
          </button>
        ))}
        {weeklyHoursLabel && (
          <button
            type="button"
            className="advisor-constraint-chip"
            data-tone="gilt"
            disabled={disabled}
            aria-label={`移除每周时间预算 ${safeText(weeklyHoursLabel)}`}
            onClick={() => onRemove({ kind: "weekly_hours", value: weeklyHoursLabel })}
          >
            <span>每周预算 · {safeText(weeklyHoursLabel)}</span>
            <X size={13} aria-hidden="true" />
          </button>
        )}
      </div>
    </section>
  );
}
