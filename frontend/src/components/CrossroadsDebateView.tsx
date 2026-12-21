"use client";

import { useContext, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { grades, majorName, toggleStoredCheck, useDebateExperiments, useRemote, type Profile } from "@/lib/workspace";
import { buildCustomDebate, validateCustomOptions } from "@/lib/customDebate";
import type { CrossroadsDebateData, DebateCategory } from "@/types/api";
import type { ResourceTarget } from "./ConversationalHubView";
import { PolicyJump } from "./LifeSimulatorView";
import { AchievementContext, Tags } from "./WorkspaceUI";

const categories: Array<DebateCategory | "全部"> = ["全部", "升学博弈", "竞赛与科研", "求职与地域", "转专业与体制", "军旅与留学"];

export function CrossroadsDebateView({ debates, profile, active, onOpen, onAsk, debateId, navigationVersion }: {
  debates: CrossroadsDebateData[]; profile: Profile; active: boolean; onOpen: (target: ResourceTarget) => void;
  onAsk: (text: string) => void; debateId?: string; navigationVersion: number;
}) {
  const [category, setCategory] = useState<typeof categories[number]>("全部");
  const [selected, setSelected] = useState<string | undefined>(debateId ?? debates[0]?.debate_id);
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [custom, setCustom] = useState<[string, string]>();
  const [formStatus, setFormStatus] = useState("");
  const [confirmLabel, setConfirmLabel] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const { unlockBadge } = useContext(AchievementContext);
  const [used, setUsed] = useState(Boolean(debateId));
  useEffect(() => { if (used) unlockBadge("debate_thinker"); }, [used, unlockBadge]);
  useEffect(() => {
    if (debateId && debates.some((row) => row.debate_id === debateId)) { setCategory("全部"); setSelected(debateId); setUsed(true); }
  }, [debates, debateId, navigationVersion]);
  const catalog = useRemote("majors-catalog", api.getMajorsCatalog, active);
  const major = catalog.data?.majors.find((row) => row.major_id === profile.major)?.major_name ?? majorName(profile.major);
  const visible = category === "全部" ? debates : debates.filter((row) => row.category === category);
  const debate = selected === "custom" && custom ? buildCustomDebate(...custom, profile.grade, major)
    : visible.find((row) => row.debate_id === selected) ?? visible[0];
  return <section className="studio-panel v7-stack">
    <h2 className="text-xl font-semibold">人生十字路口 AI 沉浸辩论台</h2>
    <div className="flex flex-wrap gap-2" role="group" aria-label="辩题分类">{categories.map((item) =>
      <button className="filter-chip" type="button" aria-pressed={item === category} key={item} onClick={() => {
        setCategory(item); setSelected(item === "全部" ? debates[0]?.debate_id : debates.find((row) => row.category === item)?.debate_id);
        setUsed(true);
      }}>{item}</button>)}</div>
    <div className="flex flex-wrap gap-2" role="group" aria-label="苏大经典两难抉择">{visible.map((item) =>
      <button className="filter-chip" type="button" aria-pressed={item.debate_id === debate?.debate_id} key={item.debate_id}
        onClick={() => { setSelected(item.debate_id); setUsed(true); }}>{item.title}</button>)}</div>
    <form className="custom-debate-form" onSubmit={(event) => {
      event.preventDefault();
      const names = new Set(catalog.data?.majors.map((row) => row.major_name));
      const result = validateCustomOptions(a, b, names, confirmed);
      if ("error" in result) {
        setFormStatus(result.error);
        setConfirmLabel(Boolean(result.confirm));
        return;
      }
      setFormStatus(""); setConfirmLabel(false); setConfirmed(false); setCustom(result.options); setSelected("custom"); setUsed(true);
    }}>
      <label>选项 A<input className="studio-input w-full" maxLength={70} placeholder="例如保研读研" value={a} onChange={(event) => { setA(event.target.value); setConfirmed(false); }} /></label>
      <label>选项 B<input className="studio-input w-full" maxLength={70} placeholder="例如苏州校招" value={b} onChange={(event) => { setB(event.target.value); setConfirmed(false); }} /></label>
      {confirmLabel && <label className="studio-check"><input type="checkbox" checked={confirmed}
        onChange={(event) => setConfirmed(event.target.checked)} />我确认选项是去标识化的学业或职业路径</label>}
      <button className="studio-primary" type="submit" disabled={!a.trim() || !b.trim()}>生成自定义辩题</button>
    </form>
    {formStatus && <p role="status">{formStatus}</p>}
    {debate && <DebateTheater key={debate.debate_id} debate={debate} profile={profile} major={major} onOpen={onOpen}
      onAsk={onAsk} onUse={() => setUsed(true)} />}
  </section>;
}

function DebateTheater({ debate, profile, major, onOpen, onAsk, onUse }: {
  debate: CrossroadsDebateData; profile: Profile; major: string; onOpen: (target: ResourceTarget) => void;
  onAsk: (text: string) => void; onUse: () => void;
}) {
  const [revealedRounds, setRevealedRounds] = useState(1);
  const [weights, setWeights] = useState<Record<string, number>>({});
  const [votes, setVotes] = useState<string[]>([]);
  const [weightAdjusted, setWeightAdjusted] = useState(false);
  const [checks, setChecks] = useDebateExperiments();
  const { unlockBadge } = useContext(AchievementContext);
  useEffect(() => {
    if (revealedRounds >= 3 && weightAdjusted) unlockBadge("debate_master");
  }, [revealedRounds, weightAdjusted, unlockBadge]);
  const grade = grades[profile.grade - 1] ?? "本科";
  const contributions = debate.weight_axes.map((axis) => ({
    label: axis.label, value: ((weights[axis.axis_id] ?? 3) - 3) * 5 * (axis.favors_when_high === "a" ? 1 : -1),
  }));
  const voteScore = debate.rounds.reduce((sum, row) =>
    sum + 4 * Number(votes.includes(row.point_a.id)) - 4 * Number(votes.includes(row.point_b.id)), 0);
  const score = Math.max(5, Math.min(95, 50 + contributions.reduce((sum, axis) => sum + axis.value, 0) + voteScore));
  const strongest = [...contributions, { label: "论点共鸣", value: voteScore }]
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))[0];
  const tilt = score > 50 ? "倾向 A · " + debate.option_a : score < 50 ? "倾向 B · " + debate.option_b : "A、B 暂时持平";
  const gradeReason = profile.grade <= 2 ? "可以先用微实验验证两条路径" : "请核对两条路径的申请与毕业时间";
  const verdict = grade + " · " + major + "，" + tilt + "。" +
    (strongest.value ? "当前第一决定因素是「" + strongest.label + "」。" : "");
  const done = checks[debate.debate_id] ?? [];

  function reveal(count: number) {
    setRevealedRounds(count);
    onUse();
  }

  return <div className="space-y-5">
    <header className="studio-callout lake"><Tags items={[debate.category]} color="lake" />
      <h3 className="mt-2 text-xl font-semibold">{debate.hook_question}</h3><p>{debate.title}</p></header>
    <div className="grid gap-3 sm:grid-cols-2">{[debate.debater_a, debate.debater_b].map((speaker, index) =>
      <article className="studio-v7-card" key={index}><strong>{index ? "B" : "A"} · {speaker.name}</strong><p>{speaker.stance}</p></article>)}</div>
    {debate.rounds.slice(0, revealedRounds).map((round) => <section key={round.round_no} className="space-y-2">
      <h3 className="section-title">第 {round.round_no} 回合 · {round.round_title}</h3>
      <div className="grid gap-3 sm:grid-cols-2">{[round.point_a, round.point_b].map((point, index) => {
        const voted = votes.includes(point.id);
        return <article className={"studio-v7-card debate-point " + (index ? "debate-point-b" : "")} key={point.id}>
          <strong>{index ? "B" : "A"} · {point.claim}</strong><p>{point.evidence}</p>
          <div><button type="button" className="filter-chip" aria-pressed={voted} onClick={() => {
            setVotes(voted ? votes.filter((id) => id !== point.id) : [...votes, point.id]); onUse();
          }}>戳中痛点{voted ? " ✓" : ""}</button></div>
        </article>;
      })}</div>
    </section>)}
    {revealedRounds < debate.rounds.length && <div className="flex flex-wrap gap-2">
      <button type="button" className="studio-primary" onClick={() => reveal(revealedRounds + 1)}>
        {revealedRounds === 1 ? "展开第 2 回合：尖锐质询 →" : "展开第 3 回合：终极拷问 →"}</button>
      <button type="button" className="studio-button" onClick={() => reveal(debate.rounds.length)}>一键看完全部 3 回合</button>
    </div>}
    <section className="studio-v7-card">
      <h3 className="section-title">AI 首席裁判 · 决策天平</h3>
      <div className="grid gap-3 sm:grid-cols-2">{debate.weight_axes.map((axis) => <label className="studio-v7-card" key={axis.axis_id}>
        <span className="flex justify-between gap-2"><strong>{axis.label}</strong><span>{weights[axis.axis_id] ?? 3} / 5</span></span>
        <input type="range" min={1} max={5} step={1} value={weights[axis.axis_id] ?? 3} className="w-full accent-lake"
          aria-valuetext={(weights[axis.axis_id] ?? 3) + " / 5，" + axis.low_label + " 至 " + axis.high_label}
          onChange={(event) => { setWeights({ ...weights, [axis.axis_id]: Number(event.target.value) }); setWeightAdjusted(true); onUse(); }} />
        <span className="flex justify-between gap-2 text-xs"><span>{axis.low_label}</span><span className="text-right">{axis.high_label}</span></span>
      </label>)}</div>
      <div className="balance-label"><strong>倾向 A {score}%</strong><span aria-hidden="true">⚖️</span><strong>倾向 B {100 - score}%</strong></div>
      <div className="balance-scale" aria-hidden="true"><span style={{ width: score + "%" }} /></div>
      <p aria-live="polite">{verdict} {gradeReason}。滑块和论点共鸣会实时改变比例。</p>
    </section>
    <section className="space-y-2"><h3 className="section-title">过来人的双视角</h3>
      <div className="grid gap-3 sm:grid-cols-2">{[debate.senior_stories.chose_a, debate.senior_stories.chose_b].map((story, i) =>
        <article className="studio-v7-card" key={i}><strong>{i ? "B" : "A"} · {story.persona}</strong><p>{story.story}</p><p className="text-pine">{story.takeaway}</p></article>)}</div>
      <p className="studio-callout debate-warning">{debate.senior_stories.pitfall_warning}</p>
    </section>
    <section className="space-y-2"><h3 className="section-title">14 天微实验 · {done.length} / {debate.experiment_checklist.length}</h3>
      <p className="text-sm">{debate.two_week_experiment}</p>
      {debate.experiment_checklist.map((item, index) => <label className="studio-check" key={item.phase}>
        <input type="checkbox" checked={done.includes("phase_" + index)} onChange={() => {
          setChecks((prior) => toggleStoredCheck(prior, debate.debate_id, "phase_" + index)); onUse();
        }} /><span><strong>{item.phase} · {item.task}</strong><br />验收 · {item.criterion}</span></label>)}
    </section>
    <h3 className="section-title">客观决策矩阵</h3>
    <div className="table-scroll"><table className="studio-table debate-matrix">
      <thead><tr><th scope="col">判定维度</th><th scope="col">倾向 A</th><th scope="col">倾向 B</th></tr></thead>
      <tbody>{debate.decision_matrix.map((item) => <tr key={item.dimension}><th scope="row">{item.dimension}</th><td>{item.prefer_a}</td><td>{item.prefer_b}</td></tr>)}</tbody>
    </table></div>
    <div className="flex flex-wrap gap-3">{debate.related_policy_tabs.map((tab) => <PolicyJump key={tab} tab={tab} onOpen={onOpen} />)}</div>
    <button type="button" className="studio-primary" onClick={() => {
      onUse(); onAsk("我正在比较「" + debate.option_a + "」与「" + debate.option_b + "」。" + verdict +
        " 请结合我的专业和年级，帮我核对决策依据与十四天试错计划。");
    }}>带着当前裁决倾向去问 AI 参谋</button>
  </div>;
}
