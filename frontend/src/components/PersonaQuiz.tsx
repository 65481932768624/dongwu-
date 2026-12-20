"use client";

import { useContext, useEffect, useState } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { api } from "@/lib/api";
import { useRemote } from "@/lib/workspace";
import type { PersonaDimension, V6Experiences } from "@/types/api";
import type { ResourceTarget } from "./ConversationalHubView";
import { AchievementContext, Failure, Loading, Meter, Tags } from "./WorkspaceUI";

export function PersonaQuizLoader({ onOpen, onSync }: { onOpen: (target: ResourceTarget) => void; onSync: (text: string) => void }) {
  const experiences = useRemote("experiences", api.getExperiences);
  if (experiences.loading) return <Loading label="正在载入人格盲盒…" />;
  if (experiences.error) return <Failure message={experiences.error} retry={experiences.retry} />;
  return experiences.data ? <PersonaQuiz data={experiences.data.persona_quiz} onOpen={onOpen} onSync={onSync} /> : null;
}

export function PersonaQuiz({ data, onOpen, onSync }: {
  data: V6Experiences["persona_quiz"]; onOpen: (target: ResourceTarget) => void; onSync: (text: string) => void;
}) {
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const question = data.questions[step];
  const dimensions = Object.keys(data.dimensions) as PersonaDimension[];
  const scores = Object.fromEntries(dimensions.map((key) => [key, data.questions.reduce((sum, row) =>
    sum + (row.options.find((option) => option.option_id === answers[row.question_id])?.weights[key] ?? 0), 0)])) as Record<PersonaDimension, number>;
  const archetype = !question ? data.archetypes.reduce((best, row) => {
    const score = (item: typeof row) => 2 * scores[item.primary_dimension] + scores[item.secondary_dimension];
    return score(row) > score(best) ? row : best;
  }) : undefined;
  const { unlockBadge } = useContext(AchievementContext);
  useEffect(() => { if (archetype) unlockBadge("first_diagnosis"); }, [archetype, unlockBadge]);
  const resources = useRemote("quiz-resources", async () => {
    const [directions, competitions] = await Promise.all([api.listDirections(), api.listCompetitions()]);
    return { directions: directions.directions, competitions };
  }, Boolean(archetype));
  return <section className="studio-panel policy-editorial space-y-4 p-5 sm:p-6">
    <h2 className="text-xl font-semibold">{data.title}</h2>
    {question ? <>
      <p className="text-sm text-ink-secondary">{data.subtitle}</p>
      <p className="text-sm font-medium tabular-nums">第 {step + 1} / {data.questions.length} 题</p>
      <Meter label="人格测试进度" value={100 * Object.keys(answers).length / data.questions.length} tone="lake" />
      <h3 className="font-semibold" aria-live="polite">{question.prompt}</h3>
      <div className="grid gap-2">{question.options.map((option) =>
        <button key={option.option_id} className="preset-option" type="button" aria-pressed={answers[question.question_id] === option.option_id}
          onClick={() => { setAnswers({ ...answers, [question.question_id]: option.option_id }); setStep(step + 1); }}>
          {option.label}<ArrowRight size={15} />
        </button>)}</div>
    </> : archetype && <>
      <p className="text-xs font-semibold tracking-wider text-dongwu">东吴专属学途原型卡</p>
      <h3 className="text-2xl font-semibold">{archetype.name}</h3>
      <p className="text-sm text-lake">{archetype.tagline}</p>
      <Tags items={archetype.traits} color="pine" />
      <p className="studio-callout lake text-sm leading-6">{archetype.senior_message}</p>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">{dimensions.map((key) => <div className="rounded-chip border border-stone p-3" key={key}>
        <dt className="text-xs text-ink-muted">{data.dimensions[key]}</dt><dd className="font-semibold tabular-nums">{scores[key]}</dd>
      </div>)}</dl>
      {resources.loading && <Loading label="正在核对推荐方向与竞赛…" />}
      {resources.error && <Failure message={resources.error} retry={resources.retry} />}
      {resources.data && <div className="grid gap-3 sm:grid-cols-2">
        <div><h4 className="section-title mb-2">推荐方向</h4><ul className="space-y-2">{archetype.recommended_direction_ids.map((id) => {
          const row = resources.data?.directions.find((item) => item.direction_id === id);
          return row && <li key={id}><button className="text-link" type="button" onClick={() => onOpen({ view: "directions", id })}>{row.name}</button></li>;
        })}</ul></div>
        <div><h4 className="section-title mb-2">推荐竞赛</h4><ul className="space-y-2">{archetype.recommended_comp_ids.map((id) => {
          const row = resources.data?.competitions.find((item) => item.comp_id === id);
          return row && <li key={id}><button className="text-link" type="button" onClick={() => onOpen({ view: "competitions", id })}>{row.name}</button></li>;
        })}</ul></div>
      </div>}
      <button type="button" className="studio-primary" onClick={() => onSync(`我的东吴学途人格盲盒结果是「${archetype.name}」，特点是${archetype.traits.join("、")}`)}>
        同步画像去问 AI 参谋 <ArrowRight size={15} />
      </button>
    </>}
    {step > 0 && <button className="studio-button" type="button" onClick={() => setStep(step - 1)}><ArrowLeft size={15} /> 上一题</button>}
  </section>;
}
