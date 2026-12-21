"use client";

import { useContext, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ResponsiveContainer } from "recharts";
import { completeExperiences, experienceError } from "@/lib/experienceValidation";
import { api } from "@/lib/api";
import { bestArchetype } from "@/lib/personaQuiz";
import { contains } from "@/lib/matching";
import { copyStudentCard, useRemote } from "@/lib/workspace";
import type { PersonaDimension, V6Experiences } from "@/types/api";
import type { ResourceTarget } from "./ConversationalHubView";
import { AchievementContext, BulletList, Failure, Loading, Meter, Tags } from "./WorkspaceUI";

type PersonaProps = { onOpen: (target: ResourceTarget) => void; onSync: (text: string) => void };

export function PersonaQuizLoader(props: PersonaProps) {
  const experiences = useRemote("experiences", api.getExperiences);
  if (experiences.loading) return <Loading label="正在载入学途破冰实验室…" />;
  if (!completeExperiences(experiences.data)) return <Failure message={experiences.error ?? experienceError} retry={experiences.retry} />;
  return <PersonaQuiz data={experiences.data.persona_quiz} {...props} />;
}

export function PersonaQuiz({ data, onOpen, onSync, archetypeId, navigationVersion, visible = true }: PersonaProps & {
  data: V6Experiences["persona_quiz"]; archetypeId?: string; navigationVersion?: number; visible?: boolean;
}) {
  const [mode, setMode] = useState<"quick" | "deep">("quick");
  const [drafts, setDrafts] = useState(() => ({
    quick: { step: 0, answers: {} as Record<string, string> },
    deep: { step: 0, answers: {} as Record<string, string> },
  }));
  const { step, answers } = drafts[mode];
  const setStep = (next: number) => setDrafts((prior) => ({ ...prior, [mode]: { ...prior[mode], step: next } }));
  const [previewId, setPreviewId] = useState(archetypeId);
  const [partnerId, setPartnerId] = useState("");
  const passportRef = useRef<HTMLElement>(null);
  const [gallery, setGallery] = useState(Boolean(archetypeId));
  const [actions, setActions] = useState<Record<string, number[]>>({});
  const [copyStatus, setCopyStatus] = useState("");
  const { unlockBadge } = useContext(AchievementContext);
  useEffect(() => {
    if (archetypeId) { setPreviewId(archetypeId); setPartnerId(""); setGallery(true); }
  }, [archetypeId, navigationVersion]);

  const questions = mode === "quick" ? data.questions.filter((row) => row.mode === "quick") : data.questions;
  const question = questions[step];
  const chosen = question?.options.find((option) => option.option_id === answers[question.question_id]);
  const dimensions = Object.keys(data.dimensions) as PersonaDimension[];
  const scores = Object.fromEntries(dimensions.map((key) => [key, questions.reduce((sum, row) =>
    sum + (row.options.find((option) => option.option_id === answers[row.question_id])?.weights[key] ?? 0), 0)])) as Record<PersonaDimension, number>;
  const top = [...dimensions].sort((a, b) => scores[b] - scores[a]);
  const ceiling = Math.max(1, ...dimensions.map((key) => questions.reduce((sum, row) =>
    sum + Math.max(0, ...row.options.map((option) => option.weights[key] ?? 0)), 0)));
  const result = !question ? bestArchetype(data.archetypes, scores) : undefined;
  const preview = data.archetypes.find((row) => row.archetype_id === previewId);
  const passport = preview ?? result;
  useEffect(() => { setPartnerId(""); }, [passport?.archetype_id]);
  const partner = passport?.best_partner_ids.includes(partnerId)
    ? data.archetypes.find((row) => row.archetype_id === partnerId) : undefined;
  useEffect(() => {
    if (visible && preview) passportRef.current?.focus();
  }, [visible, preview]);
  useEffect(() => { if (result) unlockBadge("first_diagnosis"); }, [result, unlockBadge]);
  const resources = useRemote("quiz-resources-v7", async () => {
    const [directions, competitions, outlets, labs] = await Promise.all([api.listDirections(), api.listCompetitions(), api.listOutlets(), api.listLabs()]);
    return { directions: directions.directions, competitions, outlets, labs };
  }, visible && Boolean(passport));
  const outlets = passport && resources.data ? resources.data.outlets.map((row) => ({
    row, score: passport.recommended_outlet_keywords.reduce((total, term) => total + (contains(term, row.title) ? 3
      : contains(term, row.role_summary, row.category, row.industry_sector, ...row.must_have_skills) ? 1 : 0), 0),
  })).filter(({ score }) => score > 0).sort((a, b) => b.score - a.score).slice(0, 4).map(({ row }) => row) : [];
  const labs = passport && resources.data ? resources.data.labs.map((row) => ({
    row, score: passport.recommended_lab_keywords.filter((term) => contains(term, row.lab_name, ...row.research_directions)).length,
  })).filter(({ score }) => score > 0).sort((a, b) => b.score - a.score).slice(0, 3).map(({ row }) => row) : [];

  function changeMode(next: typeof mode) {
    if (next === mode) return;
    setMode(next); setPreviewId(undefined); setPartnerId(""); setCopyStatus("");
  }

  return <section className="studio-panel v7-stack">
    <header><h2 className="text-xl font-semibold">{data.title}</h2><p className="text-sm text-ink-secondary">{data.subtitle}</p></header>
    <div className="flex flex-wrap gap-2" role="group" aria-label="答题模式">
      <button className="filter-chip" type="button" aria-pressed={mode === "quick"} onClick={() => changeMode("quick")}>30 秒极速破冰（8 题情景）</button>
      <button className="filter-chip" type="button" aria-pressed={mode === "deep"} onClick={() => changeMode("deep")}>深度人格透视（12 题全维）</button>
      {preview && <button type="button" className="studio-button" onClick={() => { setPreviewId(undefined); setCopyStatus(""); }}>
        {result ? "返回我的结果" : "返回答题"}
      </button>}
    </div>
    {question && !preview && <>
      <p className="text-sm font-semibold">第 {step + 1} / {questions.length} 题</p>
      <Meter label="答题进度" value={100 * questions.filter((row) => answers[row.question_id]).length / questions.length} tone="lake" />
      <div className="persona-dimensions">{dimensions.map((key) => <div key={key}>
        <p>{data.dimensions[key]} · {scores[key]}</p><Meter label={data.dimensions[key]} value={100 * scores[key] / ceiling} /></div>)}</div>
      <div className="studio-v7-card" key={question.question_id}>
        <Tags items={[question.scene_tag]} color="lake" /><h3 className="section-title" aria-live="polite">{question.prompt}</h3>
        {question.options.map((option) => <button key={option.option_id} className="preset-option" type="button" aria-pressed={chosen?.option_id === option.option_id}
          onClick={() => setDrafts((prior) => ({ ...prior, [mode]: {
            ...prior[mode], answers: { ...prior[mode].answers, [question.question_id]: option.option_id },
          } }))}>
          {option.label}<ArrowRight size={15} className="shrink-0" />
        </button>)}
        {chosen && <p className="studio-callout lake" role="status"><strong>东吴学长即时洞察</strong><br />{chosen.micro_reaction}</p>}
        <div className="flex flex-wrap gap-2">
          <button className="studio-button" type="button" disabled={!step} onClick={() => setStep(step - 1)}><ArrowLeft size={15} /> 上一题</button>
          <button className="studio-primary" type="button" disabled={!chosen} onClick={() => setStep(step + 1)}>
            {step + 1 === questions.length ? "查看我的原型" : "下一题"} <ArrowRight size={15} /></button>
        </div>
      </div>
    </>}
    {result && !preview && <>
      <p className="studio-callout lake"><strong>主导维度</strong> · {top.slice(0, 2).map((key) => data.dimensions[key] + " " + scores[key]).join(" · ")}</p>
      {visible && <div className="studio-v7-chart"><ResponsiveContainer width="100%" height={265}>
        <RadarChart data={dimensions.map((key) => ({ dimension: data.dimensions[key], score: scores[key] }))} outerRadius="61%">
          <PolarGrid /><PolarAngleAxis dataKey="dimension" tick={{ fill: "#333c46", fontSize: 12 }} />
          <PolarRadiusAxis domain={[0, ceiling]} /><Radar dataKey="score" name="维度得分" stroke="#255C99" fill="#255C99" fillOpacity={0.19} isAnimationActive={false} />
        </RadarChart>
      </ResponsiveContainer></div>}
      <dl className="persona-dimensions">{dimensions.map((key) => <div key={key}><dt>{data.dimensions[key]}</dt><dd>{scores[key]}</dd></div>)}</dl>
      <div className="flex flex-wrap gap-2"><button className="studio-button" type="button" onClick={() => setStep(step - 1)}>返回最后一题</button>
        <button className="studio-button" type="button" onClick={() => { setDrafts((prior) => ({ ...prior, [mode]: { step: 0, answers: {} } })); setPartnerId(""); setCopyStatus(""); }}>重新答题</button></div>
    </>}
    {passport && <>
      <header className="persona-passport" tabIndex={-1} ref={passportRef}>
        <p className="text-sm text-dongwu">{passport.rarity_tag}</p><h3 className="text-2xl font-semibold">{passport.name}</h3>
        <p>{passport.campus_landmark}</p><p className="text-lake">{passport.tagline}</p><Tags items={passport.traits} color="pine" />
        <p>{passport.senior_message}</p>
      </header>
      <div className="grid gap-3 sm:grid-cols-2">
        <section className="studio-v7-card"><h4 className="section-title">超能力</h4><BulletList items={passport.superpowers} /></section>
        <section className="studio-v7-card"><h4 className="section-title">新生盲区</h4><BulletList items={passport.blind_spots} /></section>
      </div>
      <section className="space-y-2"><h4 className="section-title">最佳跨专业拍档</h4><p className="text-sm">{passport.partner_synergy_note}</p>
        <div className="studio-v7-grid">{passport.best_partner_ids.map((id) => {
          const partner = data.archetypes.find((row) => row.archetype_id === id);
          return partner && <button type="button" className="studio-v7-card text-left" key={id} aria-expanded={id === partnerId}
            aria-pressed={id === partnerId} onClick={() => setPartnerId(id === partnerId ? "" : id)}>
            <strong>{partner.name}</strong><span>{partner.tagline}</span></button>;
        })}</div>
        {partner && <article className="studio-callout lake space-y-2">
          <h5 className="section-title">{partner.name} · {partner.rarity_tag}</h5><p>{partner.campus_landmark}</p>
          <Tags items={partner.traits} color="pine" /><p>{partner.senior_message}</p>
          <button type="button" className="text-link" onClick={() => { setPreviewId(partner.archetype_id); setPartnerId(""); setCopyStatus(""); }}>
            展开拍档完整护照 <ArrowRight size={13} className="inline" /></button>
        </article>}
      </section>
      <fieldset><legend className="section-title mb-2">本周 3 个微行动</legend>
        <div className="grid gap-2">{passport.first_week_micro_actions.map((task, index) => {
          const id = passport.archetype_id;
          const done = actions[id] ?? [];
          return <label className="studio-check" key={task}><input type="checkbox" checked={done.includes(index)}
            onChange={() => setActions({ ...actions, [id]: done.includes(index) ? done.filter((value) => value !== index) : [...done, index] })} />{task}</label>;
        })}</div>
      </fieldset>
      <p className="studio-callout lake">{passport.career_fit_summary}</p>
      {resources.loading && <Loading label="正在核对四库推荐…" />}
      {resources.error && <Failure message={resources.error} retry={resources.retry} />}
      {resources.data && <div className="grid gap-3 sm:grid-cols-2">
        <section className="studio-v7-card"><h4 className="section-title">推荐方向</h4>{passport.recommended_direction_ids.map((id) => {
          const row = resources.data?.directions.find((item) => item.direction_id === id);
          return row && <button key={id} className="text-link text-left" type="button" onClick={() => onOpen({ view: "directions", id })}>{row.name}</button>;
        })}</section>
        <section className="studio-v7-card"><h4 className="section-title">推荐竞赛</h4>{passport.recommended_comp_ids.map((id) => {
          const row = resources.data?.competitions.find((item) => item.comp_id === id);
          return row && <div key={id}><button className="text-link text-left" type="button" onClick={() => onOpen({ view: "competitions", id })}>{row.name}</button>
            {" "}<span className={"studio-tag studio-tag-" + (row.tier === "T0" ? "dongwu" : "lake")}>{row.tier}</span></div>;
        })}</section>
        <section className="studio-v7-card"><h4 className="section-title">推荐工作岗位</h4>{outlets.map((row) => <div key={row.outlet_id}>
          <button className="text-link text-left" type="button" onClick={() => onOpen({ view: "outlets", id: row.outlet_id })}>{row.title}</button>
          {row.degree_preference && <Tags items={[row.degree_preference]} color="pine" />}</div>)}
          {!outlets.length && <p>可按职业适配关键词探索岗位库。</p>}
        </section>
        <section className="studio-v7-card"><h4 className="section-title">推荐课题组</h4>{labs.map((row) =>
          <button key={row.lab_id} className="text-link text-left" type="button" onClick={() => onOpen({ view: "labs", id: row.lab_id })}>{row.lab_name}</button>)}
          {!labs.length && <p>可按研究兴趣探索课题组。</p>}
        </section>
      </div>}
      {result && passport === result && <div className="flex flex-wrap gap-2">
        <button type="button" className="studio-button" onClick={() => void copyStudentCard([
          "东吴学途原型护照", result.name, result.tagline, result.campus_landmark, result.traits.join("、"), result.career_fit_summary,
        ].join("\n")).then(() => setCopyStatus("已复制原型护照"), () => setCopyStatus("无法访问剪贴板"))}>复制我的东吴人格卡</button>
        <button type="button" className="studio-primary" onClick={() => onSync("我的东吴学途原型是「" + result.name + "」，特点是" + result.traits.join("、"))}>
          同步画像到 AI 参谋 <ArrowRight size={15} /></button>
      </div>}
      {copyStatus && <p role="status">{copyStatus}</p>}
    </>}
    <div><button className="studio-button" type="button" aria-expanded={gallery} onClick={() => setGallery(!gallery)}>东吴原型图鉴 · {data.archetypes.length} 个</button></div>
    {gallery && <div className="studio-v7-grid" aria-label="东吴原型图鉴">{data.archetypes.map((row) => {
      const id = row.archetype_id;
      const marker = result?.archetype_id === id ? "我的原型" : (result ?? passport)?.best_partner_ids.includes(id) ? "最佳拍档" : "";
      return <button className="studio-v7-card text-left" aria-pressed={passport?.archetype_id === id} type="button" key={id}
        onClick={() => { setPreviewId(id); setCopyStatus(""); }}><strong>{row.name}</strong><span>{row.campus_landmark}</span>
        {marker && <Tags items={[marker]} color="pine" />}</button>;
    })}</div>}
  </section>;
}
