"use client";

import { useContext, useEffect, useState } from "react";
import { ArrowRight, Gamepad2, Scale, Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import { policyTabs } from "@/lib/policyNavigation";
import { grades, safeStudentText, useRemote, type Profile } from "@/lib/workspace";
import type { CrossroadsDebateData, LifeChoice, LifeEvent, LifeStat, LifeStats, PolicyTab, V6Experiences } from "@/types/api";
import type { ResourceTarget } from "./ConversationalHubView";
import { PersonaQuiz } from "./PersonaQuiz";
import { AchievementContext, BulletList, Failure, Loading, MajorPicker, PageHeading } from "./WorkspaceUI";

const tabs = [["simulator", "东吴四年人生模拟器", Gamepad2], ["quiz", "30 秒人格盲盒", Sparkles],
  ["debates", "人生十字路口 AI 辩论台", Scale]] as const;
type PlayTab = (typeof tabs)[number][0];
type OpenResource = (target: ResourceTarget) => void;

export function InteractivePlayHubView({ profile, active, initialTab, navigationVersion, onOpen, onPersona }: {
  profile: Profile; active: boolean; initialTab?: PlayTab; navigationVersion: number;
  onOpen: OpenResource; onPersona: (text: string) => void;
}) {
  const [tab, setTab] = useState<PlayTab>(initialTab ?? "simulator");
  useEffect(() => { if (active && initialTab) setTab(initialTab); }, [active, initialTab, navigationVersion]);
  const experiences = useRemote("experiences", api.getExperiences, active);
  const data = experiences.data ?? experiences.previous;
  return <div hidden={!active}>
    <PageHeading title="东吴人生模拟器与辩论台" description="推演八个学期、认识你的学途原型，或拆解眼下的两难选择。" />
    <nav className="section-tabs studio-panel" aria-label="互动体验">
      {tabs.map(([id, label, Icon]) => <button type="button" key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>
        <Icon size={16} className="mr-2 inline" />{label}
      </button>)}
    </nav>
    {experiences.loading && !data && <Loading label="正在载入互动体验…" />}
    {experiences.error && <Failure message={experiences.error} retry={experiences.retry} />}
    {data && <>
      <div hidden={tab !== "simulator"}><LifeSimulator data={data.life_simulator} profile={profile} onOpen={onOpen} /></div>
      <div hidden={tab !== "quiz"}><PersonaQuiz data={data.persona_quiz} onOpen={onOpen} onSync={onPersona} /></div>
      <div hidden={tab !== "debates"}><CrossroadsDebate debates={data.crossroads_debates} profile={profile} active={active && tab === "debates"} onOpen={onOpen} /></div>
    </>}
  </div>;
}

function PolicyJump({ tab, onOpen }: { tab: PolicyTab; onOpen: OpenResource }) {
  const target = policyTabs.find((item) => item.id === tab);
  return target ? <button type="button" className="text-link inline-flex items-center gap-1"
    onClick={() => onOpen({ view: target.view, id: target.id })}>{target.label} <ArrowRight size={13} /></button> : null;
}

const lifeLabels: Record<LifeStat, string> = {
  gpa: "学业绩点 GPA", research: "科研竞赛", engineering: "工程实践", campus: "党团综测", energy: "精力 / 身心",
};
const statKeys = Object.keys(lifeLabels) as LifeStat[];
const clamp = (value: number) => Math.min(100, Math.max(0, value));

function applyDeltas(stats: LifeStats, deltas: LifeStats): LifeStats {
  return {
    gpa: clamp(stats.gpa + deltas.gpa), research: clamp(stats.research + deltas.research),
    engineering: clamp(stats.engineering + deltas.engineering), campus: clamp(stats.campus + deltas.campus),
    energy: clamp(stats.energy + deltas.energy),
  };
}

function LifeHud({ stats }: { stats: LifeStats }) {
  return <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5" aria-label="成长仪表盘">
    {statKeys.map((key) => <div key={key} className={`rounded-chip border p-3 ${key === "energy" && stats.energy <= 25
      ? "border-dongwu bg-dongwu-soft text-dongwu" : "border-stone bg-canvas"}`}>
      <dt className="text-xs font-medium">{lifeLabels[key]}</dt>
      <dd className="mt-1 text-xl font-semibold tabular-nums">{key === "gpa" ? (1 + stats.gpa * 0.03).toFixed(2) : stats[key]}</dd>
    </div>)}
  </dl>;
}

interface Simulation {
  events: LifeEvent[];
  index: number;
  stats: LifeStats;
  flags: string[];
  feedback?: { choice: LifeChoice; burnout: boolean };
}

export function LifeSimulator({ data, profile, onOpen }: { data: V6Experiences["life_simulator"]; profile: Profile; onOpen: OpenResource }) {
  const [major, setMajor] = useState(profile.major);
  const [mode, setMode] = useState(data.recommended_cards_per_semester);
  const [run, setRun] = useState<Simulation>();
  const catalog = useRemote("simulator-major", api.getMajorsCatalog, Boolean(run));
  const { unlockBadge } = useContext(AchievementContext);
  const event = run?.events[run.index];
  const finished = Boolean(run && !event);
  useEffect(() => { if (finished) unlockBadge("life_sim_grad"); }, [finished, unlockBadge]);

  function start() {
    const events = Array.from({ length: 8 }, (_, index) => {
      const pool = data.semester_decks.filter((card) => card.semester === index + 1);
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      return pool.slice(0, mode);
    }).flat();
    setRun({ events, index: 0, stats: data.initial_stats, flags: [] });
  }

  function choose(choice: LifeChoice) {
    setRun((current) => {
      if (!current || current.feedback) return current;
      const stats = applyDeltas(current.stats, choice.deltas);
      const burnout = stats.energy <= data.energy_penalty_rule.threshold;
      return { ...current, stats: burnout ? applyDeltas(stats, data.energy_penalty_rule.deltas) : stats,
        flags: choice.unlocks_flag ? [...current.flags, choice.unlocks_flag] : current.flags, feedback: { choice, burnout } };
    });
  }

  if (!run) return <section className="studio-panel policy-editorial space-y-4 p-5 sm:p-6">
    <h2 className="text-xl font-semibold">{data.title}</h2>
    <p className="text-sm leading-6">{data.subtitle}</p>
    <p className="text-sm text-ink-secondary">每个学期会抽到校园抉择。选择会改变五项成长指标，精力归零会触发休整。</p>
    <MajorPicker value={major} onChange={setMajor} label="模拟专业" />
    <fieldset className="flex flex-wrap gap-3"><legend className="mb-2 text-sm font-semibold">游玩模式</legend>
      {[1, 2].map((count) => <label key={count} className="studio-button">
        <input type="radio" name="simulator-mode" checked={mode === count} onChange={() => setMode(count)} />
        {count === 1 ? "畅玩模式 · 每学期 1 事件（8 步）" : "深度模式 · 每学期 2 事件"}
      </label>)}
    </fieldset>
    <button className="studio-primary" type="button" onClick={start}>开启我的东吴大一生活 <ArrowRight size={15} /></button>
  </section>;

  const majorName = catalog.data?.majors.find((row) => row.major_id === major)?.major_name;
  if (!event) {
    const ending = data.endings.find(({ conditions }) => (!conditions.required_flag || run.flags.includes(conditions.required_flag)) &&
      statKeys.every((key) => run.stats[key] >= (conditions[`min_${key}`] ?? 0) && run.stats[key] <= (conditions[`max_${key}`] ?? 100)))
      ?? data.endings.at(-1);
    return <section className="studio-panel policy-editorial space-y-4 p-5 sm:p-6">
      <p className="text-xs font-semibold tracking-wider text-dongwu">东吴毕业结局图卡{majorName && ` · ${majorName}`}</p>
      <h2 className="text-2xl font-semibold">{ending?.title ?? "完成了四年推演"}</h2>
      <p className="font-medium text-lake">{ending?.subtitle}</p><p className="text-sm leading-7">{ending?.summary}</p>
      <LifeHud stats={run.stats} />
      {ending && <p className="studio-callout lake text-sm">{ending.real_world_advice}</p>}
      <h3 className="section-title">四年的真实政策复盘</h3>
      <ul className="grid gap-2 sm:grid-cols-2">{run.events.map((card) => <li key={card.event_id} className="rounded-panel border border-stone p-3 text-sm">
        <PolicyJump tab={card.policy_hook} onOpen={onOpen} /><p className="mt-1 leading-6">{card.policy_tip}</p>
      </li>)}</ul>
      <button className="studio-primary" type="button" onClick={() => setRun(undefined)}>重新推演一局</button>
    </section>;
  }

  return <section className="studio-panel space-y-4 p-5 sm:p-6">
    <LifeHud stats={run.stats} />
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <span className="studio-tag studio-tag-lake">{event.semester_label}{majorName && ` · ${majorName}`}</span>
      <span className="tabular-nums text-ink-muted">第 {event.semester} / 8 学期 · 第 {run.index + 1} / {run.events.length} 个抉择</span>
    </div>
    <div><h2 className="text-xl font-semibold">{event.title}</h2><p className="mt-2 text-sm leading-7">{event.story}</p></div>
    {!run.feedback ? <div className="grid gap-2">{event.choices.map((choice) =>
      <button type="button" className="preset-option" key={choice.choice_id} onClick={() => choose(choice)}>{choice.label}<ArrowRight size={15} /></button>)}</div>
      : <div className="space-y-3" aria-live="polite">
        <h3 className="section-title">决策反馈</h3>
        <p className="text-sm leading-6">{run.feedback.choice.outcome_text}</p>
        <div className="flex flex-wrap gap-2">{statKeys.filter((key) => run.feedback!.choice.deltas[key]).map((key) => {
          const delta = run.feedback!.choice.deltas[key];
          return <span key={key} className={`studio-tag studio-tag-${delta > 0 ? "pine" : "dongwu"} tabular-nums`}>{delta > 0 ? "+" : ""}{delta} {lifeLabels[key]}</span>;
        })}</div>
        {run.feedback.burnout && <div className="studio-callout amber text-sm">
          <strong>{data.energy_penalty_rule.title}</strong><p>{data.energy_penalty_rule.description}</p>
          <p>精力恢复 {data.energy_penalty_rule.deltas.energy} 点，其他指标已计入休整扣减。</p>
        </div>}
        <div className="studio-callout lake text-sm leading-6"><strong>真实苏大政策复盘</strong><p>{event.policy_tip}</p><PolicyJump tab={event.policy_hook} onOpen={onOpen} /></div>
        <button className="studio-primary" type="button" onClick={() => setRun({ ...run, index: run.index + 1, feedback: undefined })}>
          {run.index + 1 === run.events.length ? "查看毕业结局" : "继续推演"} <ArrowRight size={15} />
        </button>
      </div>}
  </section>;
}

function buildCustomDebate(a: string, b: string, grade: number, major: string): CrossroadsDebateData {
  const early = grade <= 2;
  return {
    debate_id: "custom", title: `${a} vs ${b}`, option_a: a, option_b: b,
    pro_a: [`列出「${a}」为${major}学生带来的可验证成果，比如作品、学分或资格。`,
      `梳理可以直接复用的课程、技能和校内资源。若已有支持者或明确窗口，优先验证最关键的一项。`],
    cost_a_and_pro_b: [`给「${a}」估算真实的每周投入、机会成本和退出代价。`,
      `核对「${b}」能否更快产生反馈，或保留以后切回「${a}」的空间。`],
    decision_matrix: [
      { dimension: "证据与目标", prefer_a: `能说清「${a}」通向什么，以及如何验证`, prefer_b: `「${b}」有更明确的产出和反馈渠道` },
      { dimension: "本学期时间预算", prefer_a: early ? "愿意用一段可回撤的时间试错" : "已有基础，能在报名或申请截止前推进",
        prefer_b: early ? "先保住课内基础，用短项目探索" : "现有课业或毕业安排更适合短周期交付" },
      { dimension: "退出成本", prefer_a: "试过之后，已有成果仍能带走", prefer_b: "即使试错，也能保住当前主线" },
    ],
    two_week_experiment: `每周留出相同的课外时间。第一周完成「${a}」的一项最小任务，第二周等量体验「${b}」。记录投入时长、实际产出和愿不愿意继续，找一位熟悉本专业的人核对判断。`,
    related_policy_tabs: policyTabs.filter(({ label, aliases }) =>
      [...aliases, ...label.split(/[、与 /，]/)].some((word) => word.length >= 2 && (a.includes(word) || b.includes(word)))).map(({ id }) => id),
  };
}

export function CrossroadsDebate({ debates, profile, active, onOpen }: {
  debates: CrossroadsDebateData[]; profile: Profile; active: boolean; onOpen: OpenResource;
}) {
  const [selected, setSelected] = useState(debates[0]?.debate_id ?? "");
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [custom, setCustom] = useState<[string, string]>();
  const catalog = useRemote("debate-major", api.getMajorsCatalog, active);
  const major = catalog.data?.majors.find((row) => row.major_id === profile.major)?.major_name ?? "本专业";
  const grade = grades[profile.grade - 1];
  const debate = selected === "custom" && custom ? buildCustomDebate(...custom, profile.grade, major) : debates.find((item) => item.debate_id === selected);
  const { unlockBadge } = useContext(AchievementContext);
  const [used, setUsed] = useState(false);
  useEffect(() => { if (used) unlockBadge("debate_thinker"); }, [used, unlockBadge]);

  return <section className="studio-panel space-y-4 p-5 sm:p-6">
    <h2 className="text-xl font-semibold">人生十字路口 AI 辩论台</h2>
    <div className="flex flex-wrap gap-2" role="group" aria-label="苏大经典两难抉择">
      {debates.map((item) => <button className="filter-chip" type="button" aria-pressed={item.debate_id === selected}
        key={item.debate_id} onClick={() => { setSelected(item.debate_id); setUsed(true); }}>{item.title}</button>)}
    </div>
    <form className="flex flex-wrap items-center gap-2 border-y border-stone py-3" onSubmit={(event) => {
      event.preventDefault();
      const choices: [string, string] = [safeStudentText(a.trim()), safeStudentText(b.trim())];
      setA(""); setB("");
      if (!choices[0] || !choices[1] || choices[0] === choices[1]) return;
      setCustom(choices); setSelected("custom"); setUsed(true);
    }}>
      <span className="text-sm font-medium">我想纠结</span>
      <input className="studio-input min-w-0 grow" aria-label="选项 A" placeholder="选项 A" maxLength={70} value={a} onChange={(event) => setA(event.target.value)} />
      <span className="text-xs text-ink-muted">vs</span>
      <input className="studio-input min-w-0 grow" aria-label="选项 B" placeholder="选项 B" maxLength={70} value={b} onChange={(event) => setB(event.target.value)} />
      <button className="studio-primary" type="submit" disabled={!a.trim() || !b.trim() || a.trim() === b.trim()}>生成对照</button>
    </form>
    {debate && <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-2">
        <article className="studio-callout lake space-y-2"><h3 className="section-title">正方 · 选 A 的核心红利</h3>
          <p className="text-sm font-medium">{debate.option_a}</p><BulletList items={debate.pro_a} /></article>
        <article className="studio-callout amber space-y-2"><h3 className="section-title">反方 · 选 A 的代价与选 B 的优势</h3>
          <p className="text-sm font-medium">{debate.option_b}</p><BulletList items={debate.cost_a_and_pro_b} /></article>
      </div>
      <h3 className="section-title">结合当前画像的客观判定线 · {grade} · {major}</h3>
      <p className="text-sm text-ink-secondary">{profile.grade <= 2 ? "先核对本专业核心课和可稳定投入的每周时间，从可撤回的试错开始。"
        : "先把本专业关键申请窗口、实习和毕业要求写入日历，再给两条路线各设一个决策日。"}</p>
      <div className="table-scroll"><table className="studio-table">
        <thead><tr><th scope="col">判定维度</th><th scope="col">倾向 A</th><th scope="col">倾向 B</th></tr></thead>
        <tbody>{debate.decision_matrix.map((item) => <tr key={item.dimension}><th scope="row">{item.dimension}</th><td>{item.prefer_a}</td><td>{item.prefer_b}</td></tr>)}</tbody>
      </table></div>
      <div className="studio-callout lake"><h3 className="section-title">2 周低成本试错实验</h3><p className="mt-1 text-sm leading-6">{debate.two_week_experiment}</p></div>
      <div className="flex flex-wrap gap-3">{debate.related_policy_tabs.map((tab) => <PolicyJump key={tab} tab={tab} onOpen={onOpen} />)}</div>
    </div>}
  </section>;
}
