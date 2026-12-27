"use client";

import { useCallback, useEffect } from "react";
import type { ManualCredits } from "../core/profileConstants";
import { useIndependentChecks, useStoredState } from "./storage";

function storedIds(value: string[]) {
  return Array.isArray(value)
    ? Array.from(new Set(value.filter((id) => typeof id === "string" && /^[a-z0-9_]+$/.test(id))))
    : [];
}

function storedChecks(value: Record<string, string[]>) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value)
      .filter(([id, checks]) => /^[a-z0-9_]+$/.test(id) && Array.isArray(checks))
      .map(([id, checks]) => [id, storedIds(checks)]),
  );
}

export const useUnlockedEndings = () => useStoredState<string[]>("soopath-unlocked-endings", [], storedIds);
export const usePortfolioChecks = () => useStoredState<Record<string, string[]>>("soopath-portfolio-checks", {}, storedChecks);
export const useInterviewMastery = () => useStoredState<Record<string, string[]>>("soopath-interview-mastery", {}, storedChecks);
export const useDebateExperiments = () => useStoredState<Record<string, string[]>>("soopath-debate-experiments", {}, storedChecks);
export const usePolicyMaterials = () => useIndependentChecks("soopath-policy-materials");
export const useCalendarChecks = () => useIndependentChecks("soopath-calendar-checks");

export interface GpaGradeRow {
  id: number;
  courseId?: string;
  name: string;
  credits: string;
  score: string;
  gradeOnly?: boolean;
}

export interface GpaStudioState {
  rows: GpaGradeRow[];
  historicalCredits: string;
  historicalGpa: string;
}

const emptyGpaStudio: GpaStudioState = {
  rows: [{ id: 0, name: "", credits: "", score: "" }],
  historicalCredits: "",
  historicalGpa: "",
};

function storedGpaStudios(value: Record<string, GpaStudioState>) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value)
      .filter(([major, state]) => /^[a-z0-9_]+(?::(?:[1-9]|10))?$/i.test(major) && state && Array.isArray(state.rows))
      .map(([major, state]) => [
        major,
        {
          historicalCredits: typeof state.historicalCredits === "string" ? state.historicalCredits : "",
          historicalGpa: typeof state.historicalGpa === "string" ? state.historicalGpa : "",
          rows: state.rows.filter(
            (row) =>
              row &&
              Number.isSafeInteger(row.id) &&
              typeof row.name === "string" &&
              typeof row.credits === "string" &&
              typeof row.score === "string",
          ),
        },
      ]),
  );
}

export function updateGpaTerm(
  studios: Record<string, GpaStudioState>,
  major: string,
  term: number,
  change: (state: GpaStudioState) => GpaStudioState = (state) => state,
) {
  const key = major + ":" + term;
  const previous = studios[key] ?? studios[major] ?? emptyGpaStudio;
  const next = change(previous);
  if (!studios[major] && next === previous) return studios;
  const migrated = { ...studios, [key]: next };
  delete migrated[major];
  return migrated;
}

export function useGpaStudio(major: string, term: number) {
  const [studios, update, ready] = useStoredState<Record<string, GpaStudioState>>("soopath-gpa-studio", {}, storedGpaStudios);
  const legacy = studios[major];
  useEffect(() => {
    if (ready && legacy) update((prior) => updateGpaTerm(prior, major, term));
  }, [ready, legacy, update, major, term]);
  return [
    studios[major + ":" + term] ?? legacy ?? emptyGpaStudio,
    (change: (state: GpaStudioState) => GpaStudioState) => update((prior) => updateGpaTerm(prior, major, term, change)),
    ready,
  ] as const;
}

export function useAchievements() {
  const [unlocked, setUnlocked, ready] = useStoredState<string[]>("soopath-achievements", [], storedIds);
  const [visited, setVisited, visitsReady] = useStoredState<string[]>("soopath-policy-tabs", [], storedIds);
  const unlockBadge = useCallback(
    (id: string) => {
      if (ready) setUnlocked((items) => (items.includes(id) ? items : [...items, id]));
    },
    [ready, setUnlocked],
  );
  const visitPolicy = useCallback(
    (id: string) => {
      if (visitsReady) setVisited((items) => (items.includes(id) ? items : [...items, id]));
    },
    [visitsReady, setVisited],
  );
  useEffect(() => {
    if (visited.length >= 3) unlockBadge("policy_decoder");
  }, [visited, unlockBadge]);
  return { unlocked, unlockBadge, visitPolicy, visitedCount: visited.length };
}

export function useManualCredits() {
  return useStoredState<Record<string, ManualCredits>>("soopath-manual-credits", {});
}
