"use client";

import { useMemo, useState } from "react";
import { ArrowRight, Compass, Scale } from "lucide-react";
import { validateToolShortcut, type ShortcutCatalogSets } from "@/lib/core/actionProposals";
import { safeText } from "@/lib/workspace";
import type { ActionProposal, LabItem, PolicyTab } from "@/types/api";
import type { ResourceTarget } from "@/types/navigation";
import { labCompare, useCompare, type CompareItem } from "../../CompareTray";
import { asArray } from "./shared";

export function shortcutToResourceTarget(validated: {
  view: string;
  entity_id: string;
  label: string;
  section_id?: string;
}): ResourceTarget | null {
  const { view, entity_id: id, section_id: sectionId } = validated;
  switch (view) {
    case "labs":
    case "courses":
    case "competitions":
    case "directions":
      return { view, id, ...(sectionId ? { sectionId } : {}) };
    case "outlets":
      return { view: "outlets", id };
    case "companies":
      return { view: "companies", id };
    case "career_playbooks":
      return { view: "career_playbooks", id };
    case "grad_paths":
    case "public_party":
    case "awards_academies":
      return { view, id: id as PolicyTab, ...(sectionId ? { sectionId } : {}) };
    case "gpa":
      return { view: "toolbox", id: "gpa" };
    case "planner":
      return { view: "toolbox", id: "plan" };
    case "calendar":
      return { view: "toolbox", id: "calendar" };
    default:
      return null;
  }
}

interface ComparePreviewRow {
  id: string;
  label: string;
  advisor_name: string;
  college: string;
  campus: string;
  match_level: string;
  research_directions: string[];
}

export function CompareAddArtifactCard({
  proposal,
  recommendedLabs,
}: {
  proposal: ActionProposal;
  recommendedLabs: LabItem[];
}) {
  const labPool = useCompare("labs");
  const rows = asArray<ComparePreviewRow>(proposal.preview?.items);
  const labById = useMemo(() => new Map(recommendedLabs.map((l) => [l.lab_id, l])), [recommendedLabs]);

  const [pendingReplace, setPendingReplace] = useState<CompareItem | null>(null);
  const [feedback, setFeedback] = useState<{ tone: "saved" | "info" | "warn"; message: string } | null>(null);

  function toCompareItem(row: ComparePreviewRow): CompareItem {
    const full = labById.get(row.id);
    if (full) return labCompare(full);
    return {
      id: row.id,
      title: row.label,
      summary: [row.advisor_name, row.college, row.campus].filter(Boolean).join(" · "),
      skills: [],
      projects: row.research_directions ?? [],
      majors: [],
      destinations: [],
    };
  }

  function handleAdd(row: ComparePreviewRow) {
    const item = toCompareItem(row);
    const result = labPool.add(item);
    if (result === "added") {
      setPendingReplace(null);
      setFeedback({
        tone: "saved",
        message: `已将「${safeText(item.title)}」加入课题组 PK 对比托盘。`,
      });
    } else if (result === "exists") {
      setPendingReplace(null);
      setFeedback({
        tone: "info",
        message: `「${safeText(item.title)}」已在 PK 对比中（未重复取消）。`,
      });
    } else {
      setPendingReplace(item);
      setFeedback({
        tone: "warn",
        message: `对比托盘已满（2/2），请选择替换第 1 项或第 2 项以放入「${safeText(item.title)}」。`,
      });
    }
  }

  function handleReplace(slotIndex: 0 | 1) {
    if (!pendingReplace) return;
    const replacedTitle = labPool.items[slotIndex]?.title ?? `第 ${slotIndex + 1} 项`;
    labPool.replaceAt(slotIndex, pendingReplace);
    setFeedback({
      tone: "saved",
      message: `已将第 ${slotIndex + 1} 项（${safeText(replacedTitle)}）替换为「${safeText(pendingReplace.title)}」。`,
    });
    setPendingReplace(null);
  }

  return (
    <article className="artifact-card" data-kind="compare_add">
      <header className="artifact-head">
        <div className="artifact-title-row">
          <Scale size={16} className="text-lake shrink-0" aria-hidden="true" />
          <h4>{safeText(proposal.title)}</h4>
        </div>
        <div className="artifact-badges">
          <span className="studio-tag studio-tag-lake tabular-nums">对比托盘 {labPool.items.length}/2</span>
          <span className="studio-tag studio-tag-pine">幂等加入</span>
        </div>
      </header>
      <p className="artifact-summary">{safeText(proposal.summary)}</p>

      <ul className="artifact-compare-list">
        {rows.map((row) => {
          const inPool = labPool.items.some((item) => item.id === row.id);
          const matchBadge =
            row.match_level === "exact" ? "直接命中" : row.match_level === "adjacent" ? "邻近过渡" : "仅条件匹配";
          return (
            <li key={row.id} className="artifact-compare-row">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <strong className="text-sm text-ink">{safeText(row.label)}</strong>
                  <span className={`studio-tag studio-tag-${row.match_level === "exact" ? "pine" : "ginkgo"}`}>
                    {matchBadge}
                  </span>
                  {inPool && <span className="studio-tag studio-tag-lake">已在对比中</span>}
                </div>
                <p className="text-xs text-ink-muted">
                  {[row.advisor_name, row.college, row.campus].filter(Boolean).map((v) => safeText(v)).join(" · ")}
                </p>
              </div>
              <button type="button" className={inPool ? "studio-button" : "studio-primary"} onClick={() => handleAdd(row)}>
                {inPool ? "已在 PK 对比中" : "加入 PK 对比"}
              </button>
            </li>
          );
        })}
      </ul>

      {pendingReplace && labPool.items.length >= 2 && (
        <div className="artifact-confirm-box" role="alert">
          <p className="text-xs font-medium text-ink">
            对比槽位已满（2/2），请选择要替换的课题组以加入「{safeText(pendingReplace.title)}」：
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="studio-primary text-xs" onClick={() => handleReplace(0)}>
              替换第 1 项 · {safeText(labPool.items[0].title)}
            </button>
            <button type="button" className="studio-primary text-xs" onClick={() => handleReplace(1)}>
              替换第 2 项 · {safeText(labPool.items[1].title)}
            </button>
            <button
              type="button"
              className="studio-button text-xs"
              onClick={() => {
                setPendingReplace(null);
                setFeedback(null);
              }}
            >
              取消
            </button>
          </div>
        </div>
      )}

      {feedback && (
        <div className="artifact-status" data-tone={feedback.tone === "warn" ? "error" : "saved"} role="status">
          <span>{feedback.message}</span>
        </div>
      )}
    </article>
  );
}

interface ShortcutPreviewRow {
  view: string;
  entity_id: string;
  label: string;
  section_id?: string;
}

export function ToolShortcutArtifactCard({
  proposal,
  catalogSets,
  onOpen,
}: {
  proposal: ActionProposal;
  catalogSets: ShortcutCatalogSets;
  onOpen?: (target: ResourceTarget) => void;
}) {
  const rawShortcuts = asArray<ShortcutPreviewRow>(proposal.preview?.shortcuts);
  const { validShortcuts, blockedCount } = useMemo(() => {
    const valid: Array<{ key: string; label: string; target: ResourceTarget }> = [];
    let blocked = 0;
    for (const sc of rawShortcuts) {
      const checked = validateToolShortcut(sc.view, sc.entity_id, catalogSets, {
        label: sc.label,
        sectionId: sc.section_id,
      });
      if (!checked) {
        blocked += 1;
        continue;
      }
      const target = shortcutToResourceTarget(checked);
      if (!target) {
        blocked += 1;
        continue;
      }
      valid.push({
        key: `${checked.view}:${checked.entity_id}:${checked.section_id ?? ""}`,
        label: checked.label,
        target,
      });
    }
    return { validShortcuts: valid, blockedCount: blocked };
  }, [rawShortcuts, catalogSets]);

  if (!validShortcuts.length && blockedCount === 0) return null;

  return (
    <article className="artifact-card" data-kind="tool_shortcut">
      <header className="artifact-head">
        <div className="artifact-title-row">
          <Compass size={16} className="text-indigo shrink-0" aria-hidden="true" />
          <h4>{safeText(proposal.title)}</h4>
        </div>
        <div className="artifact-badges">
          <span className="studio-tag studio-tag-pine">白名单站内校验</span>
        </div>
      </header>
      <p className="artifact-summary">{safeText(proposal.summary)}</p>
      {validShortcuts.length > 0 ? (
        <div className="artifact-actions">
          {validShortcuts.map((item) => (
            <button
              key={item.key}
              type="button"
              className="studio-button"
              onClick={() => onOpen?.(item.target)}
            >
              {safeText(item.label)} <ArrowRight size={14} aria-hidden="true" />
            </button>
          ))}
        </div>
      ) : (
        <p className="text-xs text-ink-muted">未通过白名单校验的跳转目标已被安全拦截。</p>
      )}
      {blockedCount > 0 && (
        <p className="text-xs text-ginkgo" role="status">
          已拦截 {blockedCount} 项非白名单或未核验实体跳转。
        </p>
      )}
    </article>
  );
}
