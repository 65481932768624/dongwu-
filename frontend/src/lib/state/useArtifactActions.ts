"use client";

import { useCallback, useEffect, useRef, useState, type SetStateAction } from "react";
import type {
  AcademicRevisionMode, AgentArtifact, AgentArtifactKind, ArtifactHistory, ArtifactVersionRef,
  DecisionCriterion, DecisionOption, RestoreResult,
} from "@/types/agentStream";
import { api } from "../api";
import { restoreArtifactCheckpoint } from "../core/artifactCheckpoint";
import { academicData, buildWeeklyPlanMarkdown, pushArtifactVersion, rankDecisionOptions, weeklyTasks } from "../core/artifactStore";
import { cleanAgentData, publicLabEmail } from "../core/redlineGuardrail";
import type { AgentPersistence, AgentWorkspace, RightRailMode } from "./useAgentPersistence";

export function revealArtifact(w: AgentWorkspace, a: AgentArtifact): AgentWorkspace {
  return { ...w, activeArtifactKind: a.kind, rightRailMode: "canvas",
    selectedVersions: { ...w.selectedVersions, [a.kind]: a.version } };
}

function withHistory(w: AgentWorkspace, history: ArtifactHistory) {
  return { ...w, stream: { ...w.stream, history } };
}

export function useArtifactActions(persistence: AgentPersistence, major: string, completedCourseIds: string[]) {
  const { live, state, update } = persistence;
  const { id, stream, selectedVersions, rightRailMode, activeArtifactKind } = state;
  const { history } = stream;
  const [creditError, setCreditError] = useState("");
  const [creditRetry, setCreditRetry] = useState(0);
  const previewEpoch = useRef(0);
  const academic = history.academic_checklist.at(-1);
  const academicRevisionMode: AcademicRevisionMode = academic?.academicRevisionMode ?? "follow_profile";
  const courseKey = JSON.stringify(completedCourseIds);
  const labs = useRef<Awaited<ReturnType<typeof api.listLabs>>>([]);
  const outreach = history.outreach_email.at(-1);

  useEffect(() => {
    if (!stream.done || !outreach?.data.lab_id) return;
    let active = true;
    const stack = history.outreach_email;
    void api.listLabs().then(rows => {
      if (!active || live.current.id !== id || live.current.stream.history.outreach_email !== stack ||
          !live.current.stream.done) return;
      labs.current = rows;
      let changed = false;
      const checked = stack.map(item => {
        const lab = rows.find(l => l.lab_id === item.data.lab_id);
        const recipient_email = lab && publicLabEmail(lab) || "请以学院官网公开邮箱为准";
        if (item.data.recipient_email === recipient_email && item.data.auto_send === false &&
            item.data.requires_confirmation === true && (!lab || item.data.advisor_name === lab.advisor_name &&
              item.data.lab_name === lab.lab_name)) return item;
        changed = true;
        return { ...item, data: { ...item.data, recipient_email, requires_confirmation: true, auto_send: false,
          ...(lab && { advisor_name: lab.advisor_name, lab_name: lab.lab_name }) } };
      });
      if (changed) update(w => withHistory(w, { ...w.stream.history, outreach_email: checked }), true);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [id, outreach, stream.done]);

  useEffect(() => {
    const epoch = ++previewEpoch.current;
    setCreditError("");
    if (!stream.done || !academic || academicRevisionMode !== "follow_profile" ||
        academic.data.major_id !== major || JSON.stringify(academic.data.completed_course_ids) === courseKey) return;
    const ids: string[] = JSON.parse(courseKey);
    const current = () => {
      const ws = live.current;
      const latest = ws.stream.history.academic_checklist.at(-1);
      return previewEpoch.current === epoch && ws.id === id && ws.stream.done && latest === academic &&
        latest.artifact_id === academic.artifact_id && latest.version === academic.version;
    };
    void api.previewAcademic(cleanAgentData({
      major_id: major, current_semester: Number(academic.data.current_semester), completed_course_ids: ids,
      target_transfer_major_id: String(academic.data.target_transfer_major_id || "") || null,
    })).then(result => {
      if (!current()) return;
      const values = academicData(result);
      const summary = `已修 ${values.completed_credits} / ${values.total_credits_required} 学分，尚缺 ${values.remaining_credits} 学分。`;
      const item = { ...academic, summary, data: { ...academic.data, ...values, completed_course_ids: ids } };
      update(w => withHistory(w, pushArtifactVersion(w.stream.history, item)), true);
    }).catch(() => { if (current()) setCreditError("学分更新失败，当前显示上次结果。"); });
    return () => { previewEpoch.current++; };
  }, [id, academic, academicRevisionMode, selectedVersions.academic_checklist, major, courseKey, creditRetry, stream.done]);

  function selectVersion(kind: AgentArtifactKind, version: number) {
    update(w => ({ ...w, selectedVersions: { ...w.selectedVersions, [kind]: version } }));
  }
  const setRightRailMode = useCallback((mode: SetStateAction<RightRailMode>) => {
    update(w => ({ ...w, rightRailMode: typeof mode === "function" ? mode(w.rightRailMode) : mode }));
  }, [update]);
  const setCanvasOpen = useCallback((open: boolean) => setRightRailMode(open ? "canvas" : "snapshot"), [setRightRailMode]);
  function setActiveArtifactKind(kind: SetStateAction<AgentArtifactKind>) {
    update(w => ({ ...w, activeArtifactKind: typeof kind === "function" ? kind(w.activeArtifactKind) : kind }));
  }
  function openArtifactKind(kind: AgentArtifactKind) {
    update(w => ({ ...w, activeArtifactKind: kind, rightRailMode: "canvas" }));
  }

  function restoreArtifactVersion(ref: ArtifactVersionRef, expectedLatestVersion: number): RestoreResult {
    const w = live.current;
    if (w.id !== id) return { ok: false, reason: "stale" };
    if (!w.stream.done || w.stream.turns.at(-1)?.waitingForInput) return { ok: false, reason: "busy" };
    const stack = w.stream.history[ref.kind];
    if (!stack) return { ok: false, reason: "invalid" };
    const result = restoreArtifactCheckpoint(stack, ref, expectedLatestVersion, new Date().toISOString(), labs.current);
    if (!result.ok) return result;
    if (ref.kind === "academic_checklist") previewEpoch.current++;
    const next = pushArtifactVersion(w.stream.history, result.artifact);
    update(prev => revealArtifact(withHistory(prev, next), result.artifact), true);
    return { ok: true, version: result.version };
  }

  function updateLatest(kind: AgentArtifactKind, artifactId: string, edit: (a: AgentArtifact) => AgentArtifact) {
    const w = live.current;
    const item = w.stream.history[kind].at(-1);
    if (w.id !== id || !w.stream.done || !item || item.artifact_id !== artifactId) return;
    const edited = { ...edit(item), updated_at: new Date().toISOString() };
    update(prev => withHistory(prev, pushArtifactVersion(prev.stream.history, edited)), true);
  }
  function recalculateAcademicSnapshot() {
    if (!academic || academic !== live.current.stream.history.academic_checklist.at(-1) || academic.data.major_id !== major) return;
    updateLatest("academic_checklist", academic.artifact_id, a => ({ ...a, academicRevisionMode: "follow_profile" }));
  }
  function toggleWeeklyTaskDone(artifactId: string, taskIndex: number) {
    updateLatest("weekly_plan", artifactId, item => {
      const tasks = weeklyTasks(item).map((t, i) => i === taskIndex ? { ...t, done: !t.done } : t);
      const next = { ...item, data: { ...item.data, tasks } };
      return { ...next, data: { ...next.data, markdown: buildWeeklyPlanMarkdown(next) } };
    });
  }
  function moveWeeklyTaskDayHint(artifactId: string, taskIndex: number, dayHint = "周末") {
    updateLatest("weekly_plan", artifactId, item => {
      const tasks = weeklyTasks(item).map((t, i) => i === taskIndex ? { ...t, day_hint: dayHint } : t);
      const next = { ...item, data: { ...item.data, tasks } };
      return { ...next, data: { ...next.data, markdown: buildWeeklyPlanMarkdown(next) } };
    });
  }
  function editOutreachDraft(artifactId: string, patch: { subject?: string; body?: string; prep_done?: number[] }) {
    updateLatest("outreach_email", artifactId, item => ({
      ...item, title: patch.subject ?? item.title,
      data: { ...item.data, ...patch, requires_confirmation: true, auto_send: false },
    }));
  }
  function saveDecisionWeights(item: AgentArtifact, criteria: DecisionCriterion[]) {
    const w = live.current;
    if (w.id !== id || !w.stream.done || item !== w.stream.history.decision_matrix.at(-1)) return;
    const options = rankDecisionOptions(criteria, item.data.options as DecisionOption[]);
    const summary = `当前权重下首选「${options[0].name}」，偏好分 ${options[0].weighted_score} / 100。`;
    const next = { ...item, version: item.version + 1, revision_note: "手动调整权重", updated_at: new Date().toISOString(),
      summary, data: { ...item.data, criteria, options, recommendation_summary: summary, requires_confirmation: true } };
    update(prev => revealArtifact(withHistory(prev, pushArtifactVersion(prev.stream.history, next)), next), true);
  }

  return {
    artifactHistory: history, selectedVersions, selectVersion, activeArtifactKind, setActiveArtifactKind,
    rightRailMode, setRightRailMode, canvasOpen: rightRailMode === "canvas", openArtifactKind,
    setCanvasOpen,
    restoreArtifactVersion, toggleWeeklyTaskDone, moveWeeklyTaskDayHint, editOutreachDraft, saveDecisionWeights, academicRevisionMode,
    creditError, retryCredit: () => setCreditRetry(v => v + 1), recalculateAcademicSnapshot,
  };
}
