"use client";

import { useEffect, useState } from "react";
import type { CourseItem } from "@/types/api";
import type { Profile } from "@/lib/workspace";
import type { AdvisorContext, AskAdvisor, ResourceTarget } from "@/types/navigation";
import { CareerRoadmapsView } from "./CareerRoadmapsView";
import { useCompare } from "./CompareTray";
import { DirectionsCatalogView } from "./DirectionsCatalogView";
import { PageHeading } from "./WorkspaceUI";
import { DisciplinePlaybooksView } from "./DisciplinePlaybooksView";
import { YrdCompaniesView } from "./YrdCompaniesView";

const careerTabs = [
  ["outlets", "工作岗位与 AI 预警（306 岗位）"],
  ["career_playbooks", "分专业差异化求职与冷门破局（6 大赛道）"],
  ["companies", "江浙沪优质实习企业库（235 家）"],
  ["directions", "跨专业课外技能方向（60 方向）"],
] as const;

export function CareerAndSkillsHubView({ profile, majorName, courses, target, onContext, onOpen, onAsk }: {
  profile: Profile; majorName: string; courses: CourseItem[]; target?: ResourceTarget; onContext: AdvisorContext;
  onOpen: (target: ResourceTarget) => void; onAsk: AskAdvisor;
}) {
  const [tab, setTab] = useState(() => careerTabs.find(([id]) => target?.view === id)?.[0] ?? "outlets");
  const comparedOutlets = useCompare("outlets");
  const comparedDirections = useCompare("directions");
  useEffect(() => {
    const title = careerTabs.find(([id]) => tab === id)?.[1];
    if ((tab === "companies" || tab === "career_playbooks") && title) onContext(title);
  }, [onContext, tab]);
  return <>
    <PageHeading title="工作岗位与能力库" description="对照真实岗位要求制定四年路线，也可以从跨专业兴趣开始探索。" />
    <nav className="section-tabs studio-panel" aria-label="岗位与技能视图">
      {careerTabs.map(([id, label]) => <button type="button" key={id} aria-pressed={tab === id} onClick={() => { if (id !== tab) { onContext(""); setTab(id); } }}>{label}</button>)}
    </nav>
    <div className="v10-tab-stage space-y-4" key={"career-tab-" + tab}>
      {tab === "outlets" && <CareerRoadmapsView key={profile.major} profile={profile} majorName={majorName} courses={courses} compare={comparedOutlets}
        initialId={target?.view === "outlets" ? target.id : undefined} initialRisk={target?.view === "outlets" ? target.risk : undefined}
        onContext={onContext} onAsk={onAsk} onOpen={onOpen} />}
      {tab === "career_playbooks" && <DisciplinePlaybooksView key={profile.major} majorId={profile.major} initialId={target?.view === "career_playbooks" ? target.id : undefined}
        onOpc={() => onOpen({ view: "awards_academies", id: "opc_startup" })} />}
      {tab === "companies" && <YrdCompaniesView majorId={profile.major} majorName={majorName}
        initialId={target?.view === "companies" ? target.id : undefined} initialCity={target?.view === "companies" ? target.city : undefined} />}
      {tab === "directions" && <DirectionsCatalogView profile={profile} compare={comparedDirections} initialId={target?.view === "directions" ? target.id : undefined}
        onContext={onContext} onOpen={onOpen} onAsk={onAsk} />}
    </div>
  </>;
}
