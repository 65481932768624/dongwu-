"use client";

import { useMemo } from "react";
import type { ShortcutCatalogSets } from "@/lib/core/actionProposals";
import type { Profile } from "@/lib/workspace";
import type { ActionProposal, AgentTurnResponse } from "@/types/api";
import type { ResourceTarget } from "@/types/navigation";
import {
  CompareAddArtifactCard,
  ToolShortcutArtifactCard,
  shortcutToResourceTarget,
} from "./artifacts/CompareAndShortcutCards";
import { CompetitionIcsArtifactCard } from "./artifacts/CompetitionIcsCard";
import { CreditChecklistArtifactCard } from "./artifacts/CreditChecklistCard";
import { OutreachEmailArtifactCard, extractPlaceholders } from "./artifacts/OutreachEmailCard";
import {
  WEEKLY_PLAN_STORAGE_KEY,
  WeeklyPlanArtifactCard,
  formatWeeklyPlanMarkdown,
} from "./artifacts/WeeklyPlanCard";

export {
  WEEKLY_PLAN_STORAGE_KEY,
  extractPlaceholders,
  formatWeeklyPlanMarkdown,
  shortcutToResourceTarget,
};

export function ActionArtifactCards({
  proposals,
  answer,
  profile,
  completedCourseIds,
  completedCourseNames = [],
  knownMajorIds = [],
  catalogSetsOverride,
  onToggleCompletedCourse,
  onOpen,
}: {
  proposals: ActionProposal[];
  answer?: Pick<
    AgentTurnResponse,
    | "recommended_labs"
    | "recommended_competitions"
    | "recommended_directions"
    | "recommended_outlets"
    | "matched_companies"
    | "matched_playbook"
  >;
  profile: Profile;
  completedCourseIds?: string[];
  completedCourseNames?: string[];
  knownMajorIds?: string[];
  catalogSetsOverride?: Partial<ShortcutCatalogSets>;
  onToggleCompletedCourse?: (courseId: string, majorId?: string) => void;
  onOpen?: (target: ResourceTarget) => void;
}) {
  const catalogSets = useMemo<ShortcutCatalogSets>(() => {
    const majors = new Set<string>([
      ...(profile.major ? [profile.major] : []),
      ...knownMajorIds,
      ...(catalogSetsOverride?.majors ? Array.from(catalogSetsOverride.majors) : []),
    ]);
    const labs = new Set<string>([
      ...(answer?.recommended_labs ?? []).map((l) => l.lab_id),
      ...(catalogSetsOverride?.labs ? Array.from(catalogSetsOverride.labs) : []),
    ]);
    const competitions = new Set<string>([
      ...(answer?.recommended_competitions ?? []).map((c) => c.comp_id),
      ...(catalogSetsOverride?.competitions ? Array.from(catalogSetsOverride.competitions) : []),
    ]);
    const directions = new Set<string>([
      ...(answer?.recommended_directions ?? []).map((d) => d.direction_id),
      ...(catalogSetsOverride?.directions ? Array.from(catalogSetsOverride.directions) : []),
    ]);
    const outlets = new Set<string>([
      ...(answer?.recommended_outlets ?? []).map((o) => o.outlet_id),
      ...(catalogSetsOverride?.outlets ? Array.from(catalogSetsOverride.outlets) : []),
    ]);
    const companies = new Set<string>([
      ...(answer?.matched_companies ?? []).map((c) => c.company_id),
      ...(catalogSetsOverride?.companies ? Array.from(catalogSetsOverride.companies) : []),
    ]);
    const playbooks = new Set<string>([
      ...(answer?.matched_playbook ? [answer.matched_playbook.playbook_id] : []),
      ...(catalogSetsOverride?.playbooks ? Array.from(catalogSetsOverride.playbooks) : []),
    ]);
    return {
      majors,
      labs,
      competitions,
      directions,
      outlets,
      companies,
      playbooks,
      calendarEvents: catalogSetsOverride?.calendarEvents,
    };
  }, [answer, profile.major, knownMajorIds, catalogSetsOverride]);

  if (!proposals?.length) return null;

  return (
    <section className="advisor-artifacts" aria-label="可执行产物与动作闭环">
      <div className="advisor-subsection-head">
        <h3>可执行产物与动作提议（预览 → 确认 → 执行）</h3>
        <span className="text-xs text-ink-muted">确定性核算 · 未经确认不覆盖个人数据、不外发邮件</span>
      </div>
      <div className="advisor-artifact-grid">
        {proposals.map((proposal) => {
          const sameMajor = proposal.parameters?.major_id === profile.major &&
            (!proposal.preview?.major_id || proposal.preview.major_id === profile.major);
          switch (proposal.kind) {
            case "weekly_plan":
              return (
                <WeeklyPlanArtifactCard
                  competitionIds={answer?.recommended_competitions?.map(c => c.comp_id)}
                  key={proposal.proposal_id}
                  proposal={proposal}
                  majorId={profile.major}
                />
              );
            case "outreach_email":
              return (
                <OutreachEmailArtifactCard
                  key={proposal.proposal_id}
                  proposal={proposal}
                  profile={profile}
                  completedCourseNames={completedCourseNames}
                />
              );
            case "credit_checklist":
              return (
                <CreditChecklistArtifactCard
                  key={proposal.proposal_id}
                  proposal={proposal}
                  completedCourseIds={sameMajor ? completedCourseIds : undefined}
                  onToggleCompletedCourse={sameMajor ? onToggleCompletedCourse : undefined}
                  onOpen={onOpen}
                />
              );
            case "compare_add":
              return (
                <CompareAddArtifactCard
                  key={proposal.proposal_id}
                  proposal={proposal}
                  recommendedLabs={answer?.recommended_labs ?? []}
                />
              );
            case "competition_ics":
              return <CompetitionIcsArtifactCard key={proposal.proposal_id} proposal={proposal} />;
            case "tool_shortcut":
              return (
                <ToolShortcutArtifactCard
                  key={proposal.proposal_id}
                  proposal={proposal}
                  catalogSets={catalogSets}
                  onOpen={onOpen}
                />
              );
            default:
              return null;
          }
        })}
      </div>
    </section>
  );
}
