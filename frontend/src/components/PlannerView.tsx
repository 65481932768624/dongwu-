"use client";

import { useState, type FormEvent } from "react";
import { CalendarRange, CircleAlert, ListChecks, Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import { grades, majorName, offlineModel, officialModels, safeText, useRemote, type Profile, type SavedPlan } from "@/lib/workspace";
import type { Provenance, TaskItem } from "@/types/api";
import { DataNote, Empty, Failure, GoalChecks, Loading, Meter, PageHeading, Source } from "./WorkspaceUI";

const horizons = [
  ["semester", "本学期里程碑"], ["month", "本月重点"], ["week", "本周可执行任务"],
] as const;
const examples = [
  "下周要考高数期中，把竞赛任务挪到考试结束后",
  "我想每周不超过10小时，帮我减负防内卷",
  "帮我加入大一入党申请和志愿时长安排",
];

export function PlannerView({
  profile, onChange, provenance, saved, ready, hours, setHours, instruction, setInstruction,
  busy, error, generatePlan, adjustPlan, toggleTask,
}: {
  profile: Profile; onChange: (value: Profile) => void; provenance?: Provenance; saved?: SavedPlan;
  ready: boolean; hours: number; setHours: (value: number) => void;
  instruction: string; setInstruction: (value: string) => void; busy?: "generate" | "adjust"; error?: string;
  generatePlan: (model: string, competitionId?: string, outletId?: string) => void;
  adjustPlan: (model: string, example?: string) => void; toggleTask: (taskId: string) => void;
}) {
  const [model, setModel] = useState("");
  const [horizon, setHorizon] = useState<TaskItem["horizon"]>("week");
  const [competition, setCompetition] = useState("");
  const plan = saved?.plan;
  const health = useRemote("models", () => api.health());
  const compList = useRemote(profile.major, () => api.listCompetitions({ major_id: profile.major }), profile.competition);
  const outlet = useRemote(JSON.stringify([profile.major, profile.direction]),
    () => api.listOutlets({ major_id: profile.major, q: profile.direction }), Boolean(profile.direction));
  const competitions = compList.data;
  const target = competitions?.find((item) => item.comp_id === competition) ??
    competitions?.find((item) => item.tier === "T1" && item.in_84_whitelist) ?? competitions?.[0];
  const models = health.data?.models.length ? health.data.models : officialModels;
  const cap = Math.min(hours, 18);
  const planned = plan?.weekly_planned_hours ?? 0;
  const overload = planned > cap;

  function adjust(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (ready && plan && !busy && instruction.trim()) adjustPlan(model);
  }

  return <>
    <PageHeading title="三层行动计划" description="把目标拆成本学期、本月和本周的任务，并按可用时长调整。"
      aside={<span className="studio-tag studio-tag-lake">{grades[profile.grade - 1]} · {majorName(profile.major)}</span>} />
    <section className="studio-panel divide-y divide-stone">
      <div className="section-bar"><h2 className="section-title flex items-center gap-2"><CalendarRange size={17} className="text-lake" /> 计划设置</h2></div>
      <div className="grid gap-5 p-4 lg:grid-cols-[1fr_1.6fr] lg:p-5">
        <div className="space-y-4">
          <label className="block text-sm font-semibold">
            <span className="flex justify-between gap-2">每周课外可用时长 <span className="font-mono text-lake">{hours} 小时</span></span>
            <input type="range" min={6} max={30} value={hours} disabled={!ready || Boolean(busy)} className="mt-3 w-full accent-dongwu"
              onChange={(event) => setHours(Number(event.target.value))} />
            <span className="flex justify-between text-xs font-normal text-ink-muted"><span>6 小时</span><span>30 小时</span></span>
          </label>
          <label className="block text-sm font-semibold">计划模型
            <select className="studio-input mt-2 w-full font-normal" value={model} disabled={Boolean(busy)} onChange={(event) => setModel(event.target.value)}>
              <option value="">服务默认</option><option value={offlineModel}>离线确定性模式</option>
              <optgroup label="大赛官方模型">{models.map((item) => <option value={item} key={item}>{item}</option>)}</optgroup>
            </select>
          </label>
          {health.data && <p className="text-xs text-ink-muted">{health.data.llm_mode === "offline" ? "后端当前使用离线确定性模式" : "后端当前使用在线模式"}</p>}
        </div>
        <fieldset disabled={Boolean(busy)} className="min-w-0 space-y-3">
          <legend className="mb-2 text-sm font-semibold">规划目标</legend>
          <GoalChecks goals={profile.goals} competition={profile.competition}
            onChange={(goals, preferredCompetition) => onChange({ ...profile, goals, competition: preferredCompetition })} />
          {profile.competition && <>
            {compList.loading && <p role="status" className="text-sm text-ink-muted">正在加载可选赛事…</p>}
            {compList.error && <Failure message={compList.error} retry={compList.retry} />}
            {competitions?.length ? <label className="block text-sm">计划纳入赛事
              <select className="studio-input mt-1 w-full" value={target?.comp_id} onChange={(event) => setCompetition(event.target.value)}>
                {competitions.map((item) => <option key={item.comp_id} value={item.comp_id}>{item.tier} · {safeText(item.name)}</option>)}
              </select>
            </label> : competitions && <p className="text-sm text-ink-muted">该专业暂无可纳入计划的赛事。</p>}
          </>}
          {profile.direction && <p className="text-sm text-ink-secondary">就业侧重 {safeText(outlet.data?.[0]?.title ?? profile.direction)}</p>}
          {outlet.error && <Failure message={outlet.error} retry={outlet.retry} />}
        </fieldset>
      </div>
      <div className="px-4 py-3 lg:px-5">
        <button type="button" className="studio-primary" disabled={!ready || Boolean(busy) || compList.loading || outlet.loading}
          onClick={() => { setHorizon("week"); generatePlan(model, target?.comp_id, outlet.data?.[0]?.outlet_id); }}>
          <Sparkles size={16} /> 生成专属三层计划</button>
      </div>
    </section>
    {busy && <Loading label={busy === "generate" ? "正在生成三层行动计划…" : "正在调整任务与负荷…"} />}
    {error && <Failure message={error} />}
    {plan ? <>
      <section className="studio-panel space-y-3 p-4 lg:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="section-title">本周负荷监测</h2>
          <span className={`font-mono font-semibold tabular-nums ${overload ? "text-ginkgo" : "text-pine"}`}>{planned} / {hours} 小时</span>
        </div>
        <Meter value={planned / hours * 100} tone={overload ? "ginkgo" : "pine"} label="本周可用时长占比" />
        <p className="text-xs text-ink-muted">统计本周未完成任务，课外安排建议控制在 {cap} 小时内。</p>
        {overload && <p role="status" className="flex gap-2 border border-ginkgo-border bg-ginkgo-soft p-3 text-sm leading-6">
          <CircleAlert size={17} className="mt-1 shrink-0 text-ginkgo" /> {safeText(
            (saved?.warningCap === cap ? plan.overload_warning : null) ??
              `本周超出建议上限 ${Number((planned - cap).toFixed(2))} 小时，可将部分事项移至后续周。`,
          )}
        </p>}
      </section>
      <section className="studio-panel">
        <div className="section-tabs" aria-label="计划时间范围">
          {horizons.map(([id, label]) => <button key={id} type="button" aria-pressed={horizon === id} onClick={() => setHorizon(id)}>
            {label} <span className="ml-1 font-mono text-xs">{plan.tasks.filter((task) => task.horizon === id && task.completed).length}/{plan.tasks.filter((task) => task.horizon === id).length}</span>
          </button>)}
        </div>
        <div className="table-scroll"><table className="studio-table task-table">
          <thead><tr><th scope="col">完成</th><th scope="col">任务</th><th scope="col">时长</th><th scope="col">时间节点</th></tr></thead>
          <tbody>{plan.tasks.filter((task) => task.horizon === horizon).map((task) => <tr key={task.task_id}>
            <td><input type="checkbox" className="accent-pine" checked={task.completed} disabled={Boolean(busy)}
              aria-label={`完成${safeText(task.title)}`} onChange={() => toggleTask(task.task_id)} /></td>
            <td><p className={`font-semibold ${task.completed ? "text-ink-muted line-through" : ""}`}>{safeText(task.title)}</p>
              <p className="text-xs leading-5 text-ink-muted">{safeText(task.category)} · {safeText(task.detail)}</p></td>
            <td className="whitespace-nowrap font-mono">{task.estimated_hours} 小时</td><td>{safeText(task.deadline_hint)}</td>
          </tr>)}</tbody>
        </table></div>
        {!plan.tasks.some((task) => task.horizon === horizon) && <div className="p-4"><Empty>当前时间段没有任务。</Empty></div>}
        <DataNote target={{ type: "other", id: plan.plan_id }}>
          <span>生成结果 · {plan.model_used === offlineModel ? "离线确定性模式" : safeText(plan.model_used)}</span>
          <span>画像培养方案依据</span><Source value={provenance} />
        </DataNote>
      </section>
    </> : !busy && <Empty>选择目标与每周时长，再生成自己的行动计划。</Empty>}
    <section className="studio-panel">
      <div className="section-bar"><h2 className="section-title flex items-center gap-2"><ListChecks size={18} className="text-lake" /> 自然语言调整</h2></div>
      <form onSubmit={adjust} className="space-y-3 p-4">
        <div className="flex flex-wrap gap-2">{examples.map((example) => <button type="button" className="filter-chip" key={example}
          disabled={!ready || Boolean(busy)} onClick={() => adjustPlan(model, example)}>{example}</button>)}</div>
        <label className="block text-sm">调整指令
          <textarea className="studio-input mt-1 min-h-20 w-full" value={instruction} maxLength={1000} disabled={Boolean(busy)}
            onChange={(event) => setInstruction(event.target.value)} placeholder="例如，把竞赛复盘移到下月，给本周多留两小时复习。" />
        </label>
        <button type="submit" className="studio-primary" disabled={!ready || !plan || Boolean(busy) || !instruction.trim()}>调整当前计划</button>
        {!plan && <p className="text-xs text-ink-muted">生成计划后即可提交调整指令。</p>}
      </form>
      {saved && <div className="space-y-2 border-t border-stone p-4" aria-live="polite">
        <h3 className="font-semibold">计划说明与变更</h3>
        <ol className="space-y-2 text-sm leading-6 text-ink-secondary">
          {saved.changes.map((change, index) => <li key={index} className="whitespace-pre-line border-l-2 border-lake-border pl-3">{safeText(change)}</li>)}
        </ol>
      </div>}
    </section>
    {!plan && <DataNote target={{ type: "other", id: "planner" }}><Source value={provenance} /></DataNote>}
  </>;
}
