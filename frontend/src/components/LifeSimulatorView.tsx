"use client";

import { useContext, useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { completeSimulator, experienceError } from "@/lib/experienceValidation";
import { apply, checkOdds, diff, findEnding, pickEvents, resolveChoice, resolveDeltas, semesterEnergy, shuffle, simulatorDiscipline, statKeys } from "@/lib/lifeSimulator";
import { api } from "@/lib/api";
import { policyTabs } from "@/lib/policyNavigation";
import { copyStudentCard, useRemote, useUnlockedEndings, type Profile } from "@/lib/workspace";
import type { LifeChoice, LifeDiscipline, LifeEvent, LifeOrigin, LifeStats, LifeTalent, PolicyTab, V6Experiences } from "@/types/api";
import type { ResourceTarget } from "./ConversationalHubView";
import { AchievementContext, Failure, Loading, MajorPicker, Meter, Tags } from "./WorkspaceUI";

type Simulator = V6Experiences["life_simulator"];
type OpenResource = (target: ResourceTarget) => void;
const statColors = ["#255C99", "#9B1B30", "#1E6B52", "#986419", "#665478"];
const disciplines: Record<LifeDiscipline, string> = {
  stem_hard: "理工硬科技", med_bio: "医学与生命科学", biz_law: "经管与法学", humanities_art: "人文艺术与教育",
};

export function PolicyJump({ tab, onOpen }: { tab: PolicyTab; onOpen: OpenResource }) {
  const target = policyTabs.find((item) => item.id === tab);
  return target ? <button type="button" className="text-link inline-flex items-center gap-1"
    onClick={() => onOpen({ view: target.view, id: target.id })}>{target.label} <ArrowRight size={13} /></button> : null;
}

type Run = {
  semester: number; count: number; index: number; major: string; discipline: LifeDiscipline;
  origin: LifeOrigin; talents: LifeTalent[]; stats: LifeStats; flags: string[]; items: string[];
  events: LifeEvent[]; history: Array<{ event: LifeEvent; choice: LifeChoice; text: string }>;
  trajectory: Array<LifeStats & { semester: string }>; scenes: Record<number, string>;
  deltas: Partial<LifeStats>;
  feedback?: { burnout: boolean; success?: boolean; text: string };
};

function talentEffect(talent: LifeTalent, data: Simulator) {
  const { effect_type: effect, effect_payload: payload } = talent;
  switch (effect) {
    case "semester_energy": return "学期开学精力 +" + payload.energy;
    case "stat_multiplier": return data.stat_meta[payload.stat].label + "正向增量 ×" + payload.multiplier;
    case "check_bonus": return "能力检定门槛 −" + payload.check_bonus;
    case "burnout_shield": return "精力扣减与透支损失 −" + Math.round(payload.burnout_reduction * 100) + "%";
    case "flat_bonus": return statKeys.flatMap((key) => payload[key] ? [data.stat_meta[key].label + " +" + payload[key]] : []).join(" · ");
  }
}

const Rarity = ({ value }: { value: string }) => <span className={"rarity rarity-" + value.toLowerCase()}>{value}</span>;

type SimulatorProps = { data: Simulator; profile: Profile; onOpen: OpenResource; retry?: () => void; visible?: boolean };

export function LifeSimulator({ data, profile, onOpen, retry, visible = true }: SimulatorProps) {
  const compatible = completeSimulator(data);
  const [run, setRun] = useState<Run>();
  const [majorOverride, setMajor] = useState("");
  const major = majorOverride || profile.major;
  const catalog = useRemote("majors-catalog", api.getMajorsCatalog);
  const majorRow = catalog.data?.majors.find((row) => row.major_id === major);
  const [fallback, setFallback] = useState<LifeDiscipline>();
  const discipline = simulatorDiscipline(majorRow, catalog.loading, fallback);
  const [selectedOrigin, setOrigin] = useState<LifeOrigin>();
  const origin = selectedOrigin ?? (compatible ? data.origins[0] : undefined);
  const [initialDraw, setDraw] = useState<LifeTalent[]>(() => compatible ? shuffle(data.talents).slice(0, 4) : []);
  const draw = initialDraw.length ? initialDraw : compatible ? data.talents.slice(0, 4) : [];
  const [talentIds, setTalentIds] = useState<string[]>();
  const picked = talentIds ?? draw.slice(0, 2).map((item) => item.talent_id);
  const [rerolls, setRerolls] = useState(2);
  const [count, setCount] = useState(1);
  const [wall, setWall] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const [unlocked, setUnlocked, endingsReady] = useUnlockedEndings();
  const { unlockBadge } = useContext(AchievementContext);
  const finished = compatible && run && run.semester > 8;
  const ending = finished ? findEnding(data, run.stats, run.flags) : undefined;

  useEffect(() => {
    if (!ending || !endingsReady) return;
    setUnlocked((items) => items.includes(ending.ending_id) ? items : [...items, ending.ending_id]);
    unlockBadge("life_sim_grad");
  }, [ending, endingsReady, setUnlocked, unlockBadge]);
  useEffect(() => { if (unlocked.length >= 3) unlockBadge("ending_collector"); }, [unlocked.length, unlockBadge]);

  if (!compatible || !origin) return <Failure message={experienceError} retry={retry ?? (() => window.location.reload())} />;

  function start() {
    if (picked.length !== 2 || !discipline || !origin) return;
    const talents = draw.filter((item) => picked.includes(item.talent_id));
    let stats = apply(data.initial_stats, origin.stat_bonus);
    for (const talent of talents) if (talent.effect_type === "flat_bonus") stats = apply(stats, talent.effect_payload);
    const events = pickEvents(data, 1, count, discipline, []);
    const firstStats = apply(stats, { energy: semesterEnergy(talents) });
    setRun({ semester: 1, count, index: 0, major: majorRow?.major_name ?? "", discipline, origin, talents, stats: firstStats,
      flags: [], items: [origin.starting_item], events, history: [], trajectory: [], scenes: { 1: events[0]?.campus_scene ?? "" },
      deltas: diff(data.initial_stats, firstStats) });
  }

  const current = run?.events[run.index];
  function choose(choice: LifeChoice) {
    if (!run || !current || run.feedback) return;
    const { stats, deltas, burnout, success, roll, text } = resolveChoice(run, data, choice, run.count);
    const earned = success !== false;
    setRun({ ...run, stats, deltas,
      feedback: { success, text: roll === undefined ? text : text + "（掷出 " + roll + "）", burnout },
      history: [...run.history, { event: current, choice, text }],
      flags: earned && choice.unlocks_flag ? Array.from(new Set([...run.flags, choice.unlocks_flag])) : run.flags,
      items: earned && choice.grants_item ? Array.from(new Set([...run.items, choice.grants_item])) : run.items,
    });
  }

  function campusAction(action: Simulator["semester_actions"][number]) {
    if (!run || current) return;
    const { stats, burnout } = resolveDeltas(run, data, action.deltas);
    const semester = run.semester + 1;
    const events = pickEvents(data, semester, run.count, run.discipline, run.flags);
    const nextStats = semester <= 8 ? apply(stats, { energy: semesterEnergy(run.talents) }) : stats;
    setRun({ ...run, semester, index: 0, events, stats: nextStats, deltas: diff(run.stats, nextStats),
      scenes: { ...run.scenes, [semester]: events[0]?.campus_scene ?? "" },
      trajectory: [...run.trajectory, { semester: "S" + run.semester, ...stats }],
      feedback: undefined });
    setCopyStatus(burnout ? data.energy_penalty_rule.title : "");
  }

  const collection = <div>
    <button type="button" className="studio-button" aria-expanded={wall} onClick={() => setWall(!wall)}>结局收集图鉴 · {unlocked.length} / {data.endings.length}</button>
    {wall && <ul className="studio-v7-grid mt-3">{data.endings.map((item) => {
      const known = unlocked.includes(item.ending_id);
      return <li className={"studio-v7-card " + (known ? "" : "ending-locked")} key={item.ending_id}>
        <Rarity value={item.rarity} /> <strong>{known ? item.title : "◼ 未解锁结局"}</strong>
        <p className="text-sm">{known ? item.subtitle : item.unlock_hint}</p>
      </li>;
    })}</ul>}
  </div>;

  if (!run) return <section className="studio-panel v7-stack">
    <header><h2 className="text-xl font-semibold">{data.title}</h2><p className="text-sm text-ink-secondary">{data.subtitle}</p></header>
    <details><summary className="cursor-pointer font-semibold">选择推演专业{majorRow ? " · " + majorRow.major_name : ""}</summary>
      <MajorPicker value={major} onChange={setMajor} label="模拟器专业" />
    </details>
    {catalog.loading && <Loading label="正在载入专业目录…" />}
    {catalog.error && <Failure message="专业目录载入失败，可重试或手动选择学科。" retry={catalog.retry} />}
    {!catalog.loading && !majorRow && <fieldset>
      <legend>请选择推演学科</legend>
      {!catalog.error && <p>目录中未找到所选专业。</p>}
      {Object.entries(disciplines).map(([id, label]) => <label key={id} className="studio-button">
        <input type="radio" name="life-discipline" checked={fallback === id}
          onChange={() => setFallback(id as LifeDiscipline)} />{label}
      </label>)}
    </fieldset>}
    {discipline && <p className="text-sm"><strong>{disciplines[discipline]}</strong>专属事件将加入牌组
      {data.semester_decks.filter((event) => event.discipline_group === discipline).map((event) => " · " + event.title)}</p>}
    <fieldset><legend className="section-title mb-2">校园出身</legend><div className="studio-v7-grid">
      {data.origins.map((item) => <label className="studio-v7-card selectable-card" key={item.origin_id}>
        <span><input name="life-origin" type="radio" checked={item.origin_id === origin.origin_id} onChange={() => setOrigin(item)} /> <strong>{item.name}</strong></span>
        <Tags items={[item.campus, item.badge]} color="lake" /><p>{item.description}</p>
        <Tags items={statKeys.map((key) => data.stat_meta[key].label + " " + (item.stat_bonus[key] >= 0 ? "+" : "") + item.stat_bonus[key])} />
        <p>初始道具 · {item.starting_item}</p><p>{item.passive_note}</p>
      </label>)}
    </div></fieldset>
    <fieldset><legend className="section-title mb-2">天赋抽卡 · 4 选 2（已选 {picked.length}）</legend>
      <div className="studio-v7-grid">{draw.map((item) => <label className="studio-v7-card selectable-card" key={item.talent_id}>
        <span><input type="checkbox" checked={picked.includes(item.talent_id)} disabled={picked.length === 2 && !picked.includes(item.talent_id)}
          onChange={() => setTalentIds(picked.includes(item.talent_id) ? picked.filter((id) => id !== item.talent_id) : [...picked, item.talent_id])} /> <strong>{item.name}</strong> <Rarity value={item.rarity} /></span>
        <p>{item.description}</p><p className="text-pine">{talentEffect(item, data)}</p>
      </label>)}</div>
    </fieldset>
    <div><button type="button" className="studio-button" disabled={!rerolls} onClick={() => {
      setDraw(shuffle(data.talents).slice(0, 4)); setTalentIds([]); setRerolls(rerolls - 1);
    }}>免费重抽 · 剩余 {rerolls} 次</button></div>
    <fieldset><legend className="section-title mb-2">推演模式</legend><div className="flex flex-wrap gap-2">
      {[1, 2].map((number) => <label key={number} className="studio-button"><input type="radio" name="life-mode" checked={count === number} onChange={() => setCount(number)} />
        {number === 1 ? "标准 8 学期" : "深度 16 抉择"} · 每学期 {number} 事件 + 1 校园微行动{number === 2 ? "，单张事件卡属性增减减半" : ""}</label>)}
    </div></fieldset>
    {collection}
    <div><button className="studio-primary" type="button" disabled={picked.length !== 2 || !discipline} onClick={start}>开启我的东吴大一生活 <ArrowRight size={15} /></button></div>
  </section>;

  const inventory = <section><h3 className="section-title mb-2">里程碑履历</h3><Tags items={run.items} color="pine" /></section>;
  if (finished) return <section className="studio-panel v7-stack">
    <header><p className="text-sm text-ink-secondary">东吴毕业纪念 · {run.major || disciplines[run.discipline]}</p>
      <h2 className="text-2xl font-semibold">{ending && <Rarity value={ending.rarity} />} {ending?.title}</h2>
      <p className="font-medium text-lake">{ending?.subtitle}</p><p className="text-sm">{ending?.summary}</p></header>
    {ending && <p className="studio-callout lake">{ending.real_world_advice}</p>}
    <h3 className="section-title">八学期成长轨迹</h3>
    {visible && <div className="studio-v7-chart"><ResponsiveContainer width="100%" height={270}>
      <LineChart data={run.trajectory} accessibilityLayer><CartesianGrid stroke="#e3dfd7" /><XAxis dataKey="semester" /><YAxis domain={[0, 100]} width={36} />
        <Tooltip /><Legend />{statKeys.map((key, index) => <Line key={key} type="monotone" dataKey={key}
          name={data.stat_meta[key].label} stroke={statColors[index]} strokeWidth={2} isAnimationActive={false} />)}
      </LineChart>
    </ResponsiveContainer></div>}
    <details><summary className="cursor-pointer text-sm">查看学期指标表</summary><div className="table-scroll"><table className="studio-table life-stat-table">
      <thead><tr><th scope="col">学期</th>{statKeys.map((key) => <th scope="col" key={key}>{data.stat_meta[key].label}</th>)}</tr></thead>
      <tbody>{run.trajectory.map((term) => <tr key={term.semester}><th scope="row">{term.semester}</th>{statKeys.map((key) => <td key={key}>{term[key]}</td>)}</tr>)}</tbody>
    </table></div></details>
    {inventory}
    <h3 className="section-title">关键选择与苏大政策复盘</h3>
    <ul className="studio-v7-grid">{run.history.map(({ event, choice, text }) => <li className="studio-v7-card" key={event.event_id}>
      <strong>S{event.semester} · {event.title}</strong><p>{choice.label} · {text}</p><p>{event.policy_tip}</p>
      <PolicyJump tab={event.policy_hook} onOpen={onOpen} />
    </li>)}</ul>
    {collection}
    <div className="flex flex-wrap gap-2">
      <button type="button" className="studio-button" onClick={() => void copyStudentCard(
        ["东吴毕业纪念卡", ending?.title, ending?.subtitle, ending?.summary, "履历 · " + run.items.join("、")].filter(Boolean).join("\n"),
      ).then(() => setCopyStatus("已复制毕业纪念卡"), () => setCopyStatus("无法访问剪贴板"))}>复制毕业纪念卡</button>
      <button type="button" className="studio-primary" onClick={() => {
        setRun(undefined); setDraw(shuffle(data.talents).slice(0, 4)); setTalentIds(undefined); setRerolls(2); setCopyStatus("");
      }}>重新推演一局</button>
    </div><p role="status" className="text-sm">{copyStatus}</p>
  </section>;

  return <section className="studio-panel v7-stack">
    <ol className="semester-track" aria-label="八学期校园轨迹">{Array.from({ length: 8 }, (_, i) => {
      const semester = i + 1;
      return <li key={semester} aria-current={semester === run.semester ? "step" : undefined} data-complete={semester < run.semester}>
        <strong>S{semester}</strong><span>{semester === run.semester ? current?.campus_scene ?? run.scenes[semester] : run.scenes[semester] ?? "待探索"}</span>
      </li>;
    })}</ol>
    <div className="life-hud" aria-label="成长仪表盘">{statKeys.map((key) => {
      const delta = run.deltas[key] ?? 0;
      return <div className={key === "energy" && run.stats.energy <= 25 ? "energy-low" : ""} key={key}>
        <div className="flex flex-wrap items-center justify-between gap-1"><strong>{data.stat_meta[key].label}</strong>
          {delta !== 0 && <span className={"studio-tag studio-tag-" + (delta > 0 ? "pine" : "dongwu")}>{delta > 0 ? "+" : ""}{delta}</span>}</div>
        <p>{key === "gpa" ? (1 + run.stats.gpa * 0.03).toFixed(2) + " / 4.00（估算）" : run.stats[key] + " / 100"}</p>
        <Meter label={data.stat_meta[key].label} value={run.stats[key]} tone={key === "energy" ? "ginkgo" : "lake"} />
      </div>;
    })}</div>
    {run.stats.energy <= 25 && <p className="text-sm font-semibold text-dongwu" role="status">精力偏低，可在校园微行动中安排休整。</p>}
    {inventory}
    {current ? <>
      <Tags items={[current.semester_label, current.campus_scene, current.tag,
        ...(current.require_flag || current.forbid_flag ? ["🔗 剧情链触发"] : []),
        ...(current.discipline_group !== "all" ? ["🎯 学科专属"] : []),
      ]} color="lake" />
      <header><h2 className="text-xl font-semibold">{current.title}</h2><p>{current.story}</p></header>
      {run.feedback ? <div className="space-y-3" aria-live="polite">
        {run.feedback.success !== undefined && <p className={"studio-callout " + (run.feedback.success ? "lake" : "amber")}>
          <strong>{run.feedback.success ? "🎉 检定成功" : "⚡ 惊险波折，复盘成长"}</strong> · {run.feedback.text}</p>}
        {run.feedback.success === undefined && <p>{run.feedback.text}</p>}
        {run.feedback.burnout && <p className="studio-callout amber">{data.energy_penalty_rule.description}</p>}
        <div className="studio-callout lake"><strong>真实苏大政策复盘</strong><p>{current.policy_tip}</p><PolicyJump tab={current.policy_hook} onOpen={onOpen} /></div>
        <button className="studio-primary" type="button" onClick={() => setRun({ ...run, index: run.index + 1, feedback: undefined })}>
          {run.index + 1 < run.events.length ? "继续本学期推演" : "选择校园微行动"} <ArrowRight size={15} />
        </button>
      </div> : <div className="grid gap-2">{current.choices.map((choice) => {
        const odds = choice.skill_check && checkOdds(run, choice.skill_check);
        return <button className="preset-option" type="button" key={choice.choice_id} onClick={() => choose(choice)}><span>
          {choice.label}{choice.skill_check && odds && <small className="block text-lake">
            🎲 能力检定 · 参考门槛 {data.stat_meta[choice.skill_check.stat].label} ≥ {odds.threshold}（当前成功率 {odds.chance}%）
          </small>}</span><ArrowRight size={15} className="shrink-0" /></button>;
      })}</div>}
    </> : <section><h2 className="section-title mb-2">S{run.semester} 校园微行动 · 4 选 1</h2>
      <div className="studio-v7-grid">{data.semester_actions.map((action) => <button type="button" className="studio-v7-card text-left" key={action.action_id}
        onClick={() => campusAction(action)}>
        <strong>{action.title}</strong><span className="text-lake">{action.location}</span><span>{action.description}</span>
        <Tags items={statKeys.flatMap((key) => action.deltas[key] ? [data.stat_meta[key].label + " " +
          (action.deltas[key] > 0 ? "+" : "") + action.deltas[key]] : [])} />
      </button>)}</div>
    </section>}
    {copyStatus && <p className="text-sm text-dongwu" role="status">{copyStatus}</p>}
    {collection}
  </section>;
}
