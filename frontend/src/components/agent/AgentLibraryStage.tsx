"use client";

import dynamic from "next/dynamic";
import type { MajorPlan, PolicyTab } from "@/types/api";
import type { ResourceTarget } from "@/types/navigation";
import type { PolicySection } from "@/lib/policyNavigation";
import { emptyManualCredits, useManualCredits, type Profile } from "@/lib/workspace";
import { Loading } from "../WorkspaceUI";

const loading = () => <Loading />;
const CourseDagView = dynamic(() => import("../CourseDagView").then(m => m.CourseDagView), { ssr: false, loading });
const ResearchLabsView = dynamic(() => import("../ResearchLabsView").then(m => m.ResearchLabsView), { loading });
const CompetitionsView = dynamic(() => import("../CompetitionsView").then(m => m.CompetitionsView), { loading });
const PoliciesHubView = dynamic(() => import("../PoliciesHubView").then(m => m.PoliciesHubView), { loading });
const CareerDetail = dynamic(() => import("../CareerAndSkillsHubView").then(m => m.CareerAndSkillsHubView), { loading });
const CounselorDashboardView = dynamic(() => import("../CounselorDashboardView").then(m => m.CounselorDashboardView), { loading });

export type LibraryStageView =
  | "courses"
  | "career"
  | "labs"
  | "competitions"
  | "grad_paths"
  | "public_party"
  | "awards_academies";

const policyViews = new Set<PolicySection>(["grad_paths", "public_party", "awards_academies"]);
const ignoreContext = () => undefined;

export interface AgentLibraryStageProps {
  counselor: boolean;
  view: LibraryStageView;
  target?: ResourceTarget;
  profile: Profile;
  majorName: string;
  planData?: MajorPlan;
  planError?: string;
  retryPlan: () => void;
  completed: string[];
  ready: boolean;
  onAsk: (text: string) => void;
  onOpenResource: (resource: ResourceTarget) => void;
  onToggleCourse: (id: string) => void;
  onMajorChange: (major: string) => void;
  onSetCompleted: (ids: string[]) => void;
}

export function AgentLibraryStage({
  counselor,
  view,
  target,
  profile,
  majorName,
  planData,
  planError,
  retryPlan,
  completed,
  ready,
  onAsk,
  onOpenResource,
  onToggleCourse,
  onMajorChange,
  onSetCompleted,
}: AgentLibraryStageProps) {
  const [manual, setManual, creditsReady] = useManualCredits();
  const studied = (planData?.courses ?? []).filter(c => completed.includes(c.course_id));
  return (
    <main className="aw-library" key={counselor ? "dashboard" : view + JSON.stringify(target)}>
      <div className="v10-view-stage space-y-4">
        {counselor ? (
          <CounselorDashboardView />
        ) : (
          <>
            {view === "courses" && ready && creditsReady && (
              <CourseDagView
                profile={profile}
                completed={completed}
                onAsk={onAsk}
                onOpen={onOpenResource}
                onToggle={onToggleCourse}
                onMajor={onMajorChange}
                focusCredits={target?.id === "credits"}
                focusSectionId={target && "sectionId" in target ? target.sectionId : undefined}
                onSetCompleted={onSetCompleted}
                manual={manual[profile.major] ?? emptyManualCredits}
                onManual={v => setManual(prev => ({ ...prev, [profile.major]: v }))}
              />
            )}
            {view === "career" && (
              <CareerDetail
                profile={profile}
                majorName={majorName}
                courses={studied}
                target={target}
                onContext={ignoreContext}
                onAsk={onAsk}
                onOpen={onOpenResource}
              />
            )}
            {view === "labs" && (
              <ResearchLabsView
                profile={profile}
                skills={Array.from(new Set(studied.flatMap(c => c.skills_gained)))}
                courses={studied.map(c => c.name)}
                initialId={target?.id}
                initialMode={target?.view === "labs" ? target.mode : undefined}
                onAsk={onAsk}
                onContext={ignoreContext}
                profileMajorName={majorName}
                profileCollege={planData?.college}
                profileReady={ready && !!planData}
                profileError={planError}
                retryProfile={retryPlan}
              />
            )}
            {view === "competitions" && (
              <CompetitionsView profile={profile} initialId={target?.id} onAsk={onAsk} onContext={ignoreContext} />
            )}
            {policyViews.has(view as PolicySection) && (
              <PoliciesHubView
                section={view as PolicySection}
                initialTab={target?.id as PolicyTab}
                grade={profile.grade}
                majorId={profile.major}
                majorName={majorName}
                initialSectionId={target && "sectionId" in target ? target.sectionId : undefined}
                initial408={target && "exam408" in target ? target.exam408 : undefined}
                initialJargon={target && "jargon" in target ? target.jargon : undefined}
                onContext={ignoreContext}
              />
            )}
          </>
        )}
      </div>
    </main>
  );
}
