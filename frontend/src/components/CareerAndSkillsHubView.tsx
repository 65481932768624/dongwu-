"use client";

import { useState } from "react";
import type { CourseItem } from "@/types/api";
import type { Profile } from "@/lib/workspace";
import type { ResourceTarget } from "./ConversationalHubView";
import { CareerRoadmapsView } from "./CareerRoadmapsView";
import { useCompare } from "./CompareTray";
import { DirectionsCatalogView } from "./DirectionsCatalogView";
import { PageHeading } from "./WorkspaceUI";

export function CareerAndSkillsHubView({ profile, majorName, courses, target, onContext, onOpen, onAsk }: {
  profile: Profile; majorName: string; courses: CourseItem[]; target?: ResourceTarget; onContext: (text: string) => void;
  onOpen: (target: ResourceTarget) => void; onAsk: (text: string) => void;
}) {
  const [tab, setTab] = useState(target?.view === "directions" ? "directions" : "outlets");
  const comparedOutlets = useCompare("outlets");
  const comparedDirections = useCompare("directions");
  return <>
    <PageHeading title="工作岗位与能力库" description="对照真实岗位要求制定四年路线，也可以从跨专业兴趣开始探索。" />
    <nav className="section-tabs studio-panel" aria-label="岗位与技能视图">
      <button type="button" aria-pressed={tab === "outlets"} onClick={() => setTab("outlets")}>工作岗位与能力图谱（260 岗位）</button>
      <button type="button" aria-pressed={tab === "directions"} onClick={() => setTab("directions")}>跨专业课外技能方向（60 方向）</button>
    </nav>
    {tab === "outlets"
      ? <CareerRoadmapsView profile={profile} majorName={majorName} courses={courses} compare={comparedOutlets} initialId={target?.view === "outlets" ? target.id : undefined} onContext={onContext} onAsk={onAsk} onOpen={onOpen} />
      : <DirectionsCatalogView profile={profile} compare={comparedDirections} initialId={target?.view === "directions" ? target.id : undefined}
          onContext={onContext} onOpen={onOpen} onAsk={onAsk} />}
  </>;
}
