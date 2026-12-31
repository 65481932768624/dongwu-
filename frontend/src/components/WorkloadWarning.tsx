"use client";

import { useContext } from "react";
import { api } from "@/lib/api";
import { workloadClash } from "@/lib/core/workloadClash";
import { grades, useRemote } from "@/lib/workspace";
import type { MajorPlan } from "@/types/api";
import { BookmarkContext } from "./WorkspaceUI";

export function WorkloadWarning({ majorId, grade, competitionIds, plan }: {
  majorId: string; grade: number; competitionIds?: string[]; plan?: MajorPlan;
}) {
  const { bookmarks } = useContext(BookmarkContext);
  const ids = new Set([...(competitionIds ?? []), ...bookmarks.filter(b => b.type === "competition").map(b => b.id)]);
  const enabled = Boolean(majorId && grades[grade - 1] && ids.size);
  const major = useRemote(majorId, () => api.getMajorPlan(majorId), enabled && !plan);
  const competitions = useRemote("workload-competitions", () => api.listCompetitions(), enabled);
  const policies = useRemote("workload-calendar", api.getPolicies, enabled);
  const curriculum = plan ?? major.data;
  if (!enabled || !curriculum || !competitions.data || !policies.data) return null;
  // Use the same semester as the major guide and credit checklist.
  const semester = Math.min(grade * 2 - 1, curriculum.duration_years * 2);
  const clash = workloadClash(curriculum, semester, competitions.data.filter(c => ids.has(c.comp_id)),
    policies.data.campus_calendar.events ?? [], new Date(), grades[grade - 1]);
  return clash && <p className="rounded-lg bg-ginkgo-soft px-3 py-2 text-xs leading-5 text-ink" role="status">{clash.message}</p>;
}
