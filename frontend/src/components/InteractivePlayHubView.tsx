"use client";

import { useEffect, useState } from "react";
import { Gamepad2, Scale, Sparkles } from "lucide-react";
import { completeExperiences, experienceError } from "@/lib/experienceValidation";
import { api } from "@/lib/api";
import { useRemote, type Profile } from "@/lib/workspace";
import type { ResourceTarget } from "./ConversationalHubView";
import { CrossroadsDebateView } from "./CrossroadsDebateView";
import { LifeSimulator } from "./LifeSimulatorView";
import { PersonaQuiz } from "./PersonaQuiz";
import { Failure, Loading, PageHeading } from "./WorkspaceUI";

const tabs = [["simulator", "东吴四年人生模拟器", Gamepad2], ["quiz", "30 秒学途破冰实验室", Sparkles],
  ["debates", "人生十字路口 AI 辩论台", Scale]] as const;
type PlayTab = (typeof tabs)[number][0];

export function InteractivePlayHubView({ profile, active, initialTab, debateId, archetypeId, navigationVersion, onOpen, onPersona, onAsk }: {
  profile: Profile; active: boolean; initialTab?: PlayTab; debateId?: string; archetypeId?: string; navigationVersion: number;
  onOpen: (target: ResourceTarget) => void; onPersona: (text: string) => void; onAsk: (text: string) => void;
}) {
  const [tab, setTab] = useState<PlayTab>(initialTab ?? "simulator");
  useEffect(() => { if (active && initialTab) setTab(initialTab); }, [active, initialTab, navigationVersion]);
  const experiences = useRemote("experiences", api.getExperiences, active);
  const payload = experiences.data ?? experiences.previous;
  const data = completeExperiences(payload) ? payload : undefined;
  return <div className={active ? "space-y-4 v10-view-stage" : "space-y-4"} hidden={!active}>
    <PageHeading title="东吴人生模拟器与辩论台" description="推演八个学期、认识你的学途原型，或拆解眼下的两难选择。" />
    <nav className="section-tabs studio-panel" aria-label="互动体验">
      {tabs.map(([id, label, Icon]) => <button type="button" key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>
        <Icon size={16} className="mr-2 inline" />{label}
      </button>)}
    </nav>
    {experiences.loading && !data && <Loading label="正在载入互动体验…" />}
    {(experiences.error || (!experiences.loading && active && !data)) &&
      <Failure message={experiences.error ?? experienceError} retry={experiences.retry} />}
    {data && <>
      <div hidden={tab !== "simulator"}><LifeSimulator data={data.life_simulator} profile={profile} onOpen={onOpen} retry={experiences.retry} visible={active && tab === "simulator"} /></div>
      <div hidden={tab !== "quiz"}><PersonaQuiz data={data.persona_quiz} onOpen={onOpen} onSync={onPersona}
        visible={active && tab === "quiz"} archetypeId={archetypeId} navigationVersion={navigationVersion} /></div>
      <div hidden={tab !== "debates"}><CrossroadsDebateView debates={data.crossroads_debates} profile={profile} active={active && tab === "debates"}
        onOpen={onOpen} onAsk={onAsk} debateId={debateId} navigationVersion={navigationVersion} /></div>
    </>}
  </div>;
}
