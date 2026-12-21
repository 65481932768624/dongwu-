"use client";

import { useContext, useState } from "react";
import { ArrowRight, Award, Plus, Trash2 } from "lucide-react";
import { PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ResponsiveContainer, Tooltip } from "recharts";
import { api } from "@/lib/api";
import { grades, undergraduateYears, useInterviewMastery, useRemote, useStoredState, useUnlockedEndings, type Profile } from "@/lib/workspace";
import type { CourseItem, MajorPlan, Provenance } from "@/types/api";
import type { ResourceTarget } from "./ConversationalHubView";
import { StudyPlanList, type StudyPlanProps } from "./StudyPlanList";
import { AchievementContext, BookmarkContext, Empty, Failure, Loading, PageHeading, Source } from "./WorkspaceUI";

const axes = ["学业与课程基础", "工具与实操技能", "科研与方法素养", "竞赛与项目作品", "综测党团与表达"];
const benchmarks = {
  保研: [92, 57, 77, 66, 64],
  就业: [67, 92, 45, 85, 61],
  考研: [94, 55, 65, 44, 49],
  考公: [76, 47, 44, 39, 92],
  科研: [83, 72, 94, 63, 50],
};
type ReferenceGoal = keyof typeof benchmarks;

export function GrowthToolboxView({ plan, courses, onOpen, onAdvisor, ...studyPlan }: StudyPlanProps & {
  plan?: MajorPlan; courses: CourseItem[]; onOpen: (target: ResourceTarget) => void; onAdvisor: () => void;
}) {
  const [tab, setTab] = useState<ToolboxTab>("radar");
  return <>
    <PageHeading title="成长驾驶舱与工具箱" description="盘点能力、试算绩点、跟踪学校日程，整理可带走的学途规划。" />
    <nav className="section-tabs studio-panel" aria-label="成长工具">{toolboxTabs.map(([id, label]) =>
      <button type="button" key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>)}</nav>
    <div hidden={tab !== "radar"} className="space-y-4">
      {tab === "radar" && <ProgressOverview totalCredits={studyPlan.totalCredits} requiredCredits={plan?.total_credits_required} />}
      {tab === "radar" && <AbilityRadar profile={studyPlan.profile} courses={courses} plan={plan} onOpen={onOpen} />}
      <AchievementWall onOpen={onOpen} onAdvisor={onAdvisor} onPlan={() => setTab("plan")} />
    </div>
    <section className="studio-panel divide-y divide-stone" hidden={tab !== "gpa"} aria-label="苏大绩点工具">
      <GpaCalculator key={studyPlan.profile.major} plan={plan} />
      <GpaTarget />
    </section>
    <section className="studio-panel divide-y divide-stone" hidden={tab !== "eligibility"} aria-label="资格自测">
      <Eligibility key={studyPlan.profile.major} profile={studyPlan.profile} duration={plan?.duration_years} onOpen={onOpen} />
      <MilitaryEligibility onOpen={onOpen} />
    </section>
    {tab === "calendar" && <CampusCalendar />}
    {tab === "plan" && <section className="studio-panel">
      <div className="section-bar"><h2 className="section-title">我的学期作战一页纸</h2></div>
      <StudyPlanList {...studyPlan} />
    </section>}
  </>;
}

const toolboxTabs = [
  ["radar", "能力雷达与勋章"], ["gpa", "苏大 GPA 与目标反推"], ["eligibility", "奖助 · 征兵 · 推免自测"],
  ["calendar", "12 月校园日历"], ["plan", "我的学期作战一页纸"],
] as const;
type ToolboxTab = (typeof toolboxTabs)[number][0];

function ProgressOverview({ totalCredits, requiredCredits }: { totalCredits: number; requiredCredits?: number }) {
  const [roadmap] = useStoredState<Record<string, string[]>>("soopath-roadmap-progress", {});
  const [mastery] = useInterviewMastery();
  const [endings] = useUnlockedEndings();
  const { unlocked } = useContext(AchievementContext);
  const count = (groups: Record<string, string[]>) => Object.values(groups).reduce((sum, checks) => sum + (Array.isArray(checks) ? checks.length : 0), 0);
  const stats = [
    ["已修学分进度", Number(totalCredits.toFixed(2)) + (requiredCredits ? " / " + requiredCredits : " 学分")],
    ["已掌握岗位知识点 + 面试模拟题", count(roadmap) + " + " + count(mastery)],
    ["已解锁人生结局", endings.length + " / 16"],
    ["已获得东吴勋章", unlocked.length + " / 12"],
  ];
  return <section className="studio-panel v7-stack">
    <h2 className="section-title">东吴学途全景成就总览</h2>
    <dl className="achievement-overview">{stats.map(([label, value]) => <div className="studio-v7-card" key={label}>
      <dt>{label}</dt><dd className="text-xl font-semibold tabular-nums text-lake">{value}</dd>
    </div>)}</dl>
  </section>;
}

function AchievementWall({ onOpen, onAdvisor, onPlan }: {
  onOpen: (target: ResourceTarget) => void; onAdvisor: () => void; onPlan: () => void;
}) {
  const experiences = useRemote("experiences", api.getExperiences);
  const { unlocked, visitedCount } = useContext(AchievementContext);
  function jump(target: string, badgeId: string) {
    switch (target) {
      case "advisor": onAdvisor(); break;
      case "courses": onOpen({ view: "courses", id: "credits" }); break;
      case "policies": onOpen({ view: "public_party", id: "military_service" }); break;
      case "competitions": onOpen({ view: "competitions", id: badgeId === "t0_hunter" ? "t0" : "gantt" }); break;
      case "outlets": onOpen({ view: "outlets", id: "" }); break;
      case "labs": onOpen({ view: "labs", id: "" }); break;
      case "simulator": onOpen({ view: "play", id: "simulator" }); break;
      case "debates": onOpen({ view: "play", id: "debates" }); break;
      case "bookmarks": onPlan(); break;
    }
  }

  const badges = experiences.data?.achievement_badges ?? [];
  return <section className="studio-panel space-y-3 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="section-title">东吴成就勋章墙</h2>
      {!!badges.length && <span className="studio-tag studio-tag-lake tabular-nums">已解锁 {badges.filter((badge) => unlocked.includes(badge.badge_id)).length} / {badges.length}</span>}</div>
    {experiences.loading && <Loading />}
    {experiences.error && <Failure message={experiences.error} retry={experiences.retry} />}
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{badges.map((badge) => {
      const earned = unlocked.includes(badge.badge_id);
      return <article className="flex flex-col gap-2 rounded-panel border border-stone p-3" key={badge.badge_id}>
        <div className="flex items-center justify-between gap-2">
          <Award size={19} className={earned ? "text-pine" : "text-ink-muted"} />
          <span className={`studio-tag studio-tag-${earned ? "pine" : "neutral"}`}>{earned ? "已解锁" : "待解锁"}</span>
        </div>
        <h3 className="text-sm font-semibold">{badge.title}</h3><p className="text-xs leading-5 text-ink-secondary">{badge.subtitle}</p>
        {badge.badge_id === "policy_decoder" && !earned && <p className="text-xs tabular-nums text-ink-muted">已浏览 {Math.min(3, visitedCount)} / 3 个专题</p>}
        <button className="text-link mt-auto self-start text-sm" type="button" onClick={() => jump(badge.target_view, badge.badge_id)}>
          {earned ? "查看入口" : "前往解锁"} →
        </button>
      </article>;
    })}</div>
  </section>;
}

function GpaTarget() {
  const fields = [["done", "当前已修学分", 0, undefined], ["current", "当前 GPA", 0, 4],
    ["remaining", "预计剩余学分", 0, undefined], ["target", "目标 GPA", 0, 4]] as const;
  const [input, setInput] = useState({ done: "", current: "", remaining: "", target: "" });
  const done = Number(input.done);
  const current = Number(input.current);
  const remainingCredits = Number(input.remaining);
  const target = Number(input.target);
  const valid = fields.every(([key, , min, max]) => input[key].trim() && Number.isFinite(Number(input[key])) &&
    Number(input[key]) >= min && (max === undefined || Number(input[key]) <= max));
  const requiredGpa = valid && remainingCredits > 0
    ? target + (target - current) * (done / remainingCredits) : null;
  return <section className="space-y-3 p-4">
    <h3 className="section-title">目标保研 / 奖学金绩点反推器</h3>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{fields.map(([key, label, min, max]) =>
      <label className="text-sm" key={key}>{label}
        <input className="studio-input mt-1 w-full tabular-nums" type="number" min={min} max={max} step="any"
          value={input[key]} onChange={(event) => setInput({ ...input, [key]: event.target.value })} />
      </label>)}</div>
    <div aria-live="polite" className={`studio-callout ${requiredGpa !== null && requiredGpa > 4 + 1e-9 ? "amber" : "lake"} text-sm tabular-nums`}>
      {!valid ? "填写非负学分和 0–4 的 GPA。"
        : remainingCredits === 0 ? "暂无剩余学分，当前 GPA 即为最终绩点"
        : requiredGpa === null || !Number.isFinite(requiredGpa) ? "无法计算所需 GPA，请核对学分和目标。"
        : requiredGpa > 4 + 1e-9 ? `剩余课程需达到 GPA ${requiredGpa.toFixed(2)}，超过 4.0 上限，目标无法仅靠剩余课程达到。`
        : requiredGpa <= 0 ? "已锁定目标！后续课程只要不挂科即可稳超目标 GPA"
        : requiredGpa <= 1 ? `剩余课程目标 GPA 为 ${requiredGpa.toFixed(2)}。按每门至少 60 分的通过方案，可以达到此目标。`
        : `若剩余课程均取得相同百分制成绩，需要每门约 ${(100 - Math.sqrt((4 - Math.min(4, requiredGpa)) * 1600 / 3)).toFixed(1)} 分，对应 GPA ${requiredGpa.toFixed(2)}。`}
    </div>
    <p className="text-xs text-ink-muted">按计入绩点的学分估算。成绩不同时，应先逐门换算绩点，再按学分加权。</p>
  </section>;
}

function MilitaryEligibility({ onOpen }: { onOpen: (target: ResourceTarget) => void }) {
  const [study, setStudy] = useState("");
  const [service, setService] = useState("");
  const candidate = service === "计划应征";
  const eligible = study === "普通全日制在校生、毕业生或入学新生";
  const verifiedRoute = service === "义务兵或招收为军士" || service === "已退役且自愿复学或入学";
  const result = !study || !service ? "选择学籍及服役阶段，查看应核对的申请条件。"
    : !eligible ? "当前学籍需请学校人武部和资助中心核对适用范围。"
    : candidate ? "先核对当年对应学生类别的报名、体检和政治考核条件。学费优待按实际服役或退役复学阶段申报。"
    : verifiedRoute ? "可进一步核对大学生士兵教育资助，准备学籍、入伍或退役及复学材料。"
    : "现有信息不足以判断资助资格。携学籍和服役证明向学校核对。";
  return <section className="space-y-3 p-4">
    <h3 className="section-title">征兵与退役优待资格自测</h3>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-sm">学籍情况
        <select className="studio-input mt-1 w-full" value={study} onChange={(event) => setStudy(event.target.value)}>
          <option value="">请选择</option><option>普通全日制在校生、毕业生或入学新生</option><option>其他学籍或暂不确定</option>
        </select>
      </label>
      <label className="text-sm">入伍或复学阶段
        <select className="studio-input mt-1 w-full" value={service} onChange={(event) => setService(event.target.value)}>
          <option value="">请选择</option><option>计划应征</option><option>义务兵或招收为军士</option>
          <option>已退役且自愿复学或入学</option><option>其他情况或暂不确定</option>
        </select>
      </label>
    </div>
    <p className={`studio-callout ${eligible && verifiedRoute ? "lake" : "amber"} text-sm`} aria-live="polite">{result}</p>
    <button className="text-link text-sm" type="button" onClick={() => onOpen({ view: "public_party", id: "military_service",
      sectionId: candidate ? "registration_and_schedule" : "financial_and_tuition_benefits" })}>查看官方条件与办理时间 →</button>
  </section>;
}

function AbilityRadar({ profile, plan, courses, onOpen }: {
  profile: Profile; plan?: MajorPlan; courses: CourseItem[]; onOpen: (target: ResourceTarget) => void;
}) {
  const initial = profile.goals.includes("postgrad_recommend") ? "保研" : profile.goals.includes("postgrad_exam") ? "考研"
    : profile.goals.includes("civil_service") ? "考公" : profile.goals.includes("research_lab") ? "科研" : "就业";
  const [goal, setGoal] = useState<ReferenceGoal>(initial);
  const { bookmarks } = useContext(BookmarkContext);
  const skills = Array.from(new Set([...(profile.knownSkills ?? []), ...courses.flatMap((row) => row.skills_gained)]));
  const achievements = profile.priorAchievements ?? [];
  const related = (pattern: RegExp, rows: string[]) => rows.filter((value) => pattern.test(value)).length;
  const saved = (type: string) => bookmarks.filter((row) => row.type === type).length;
  const referenceCourses = plan?.courses.filter((row) => row.recommended_semester <= profile.grade * 2) ?? [];
  const credited = courses.reduce((sum, row) => sum + row.credits, 0);
  const referenceCredits = referenceCourses.reduce((sum, row) => sum + row.credits, 0);
  const scores = [
    referenceCredits ? 100 * credited / referenceCredits : 0,
    skills.length * 4 + related(/项目|作品|证书|办公/, achievements) * 12 + saved("outlet") * 3 + saved("direction") * 3,
    related(/研究|科研|实验|文献|统计|模型/, skills) * 9 + related(/科研|进组|论文/, achievements) * 24 + saved("lab") * 5,
    related(/竞赛|大创|项目|奖|作品/, achievements) * 22 + related(/设计|开发|编程|策划/, skills) * 4 + saved("competition") * 5,
    related(/志愿|干部|学生工作|汇报|党团|英语/, achievements) * 22 + related(/表达|报告|写作|沟通|英语/, skills) * 8 + saved("policy") * 5,
  ];
  const rows = axes.map((dimension, i) => ({ dimension, current: Math.min(100, Math.round(scores[i])), target: benchmarks[goal][i] }));
  const links: { label: string; target: ResourceTarget }[] = [
    { label: "去补选本专业核心课", target: { view: "courses", id: "" } },
    { label: "看看本专业岗位的必备技能", target: { view: "outlets", id: "major" } },
    { label: "查看按专业推荐的课题组", target: { view: "labs", id: "", mode: "undecided_major_infer" } },
    { label: "挑一场大一友好竞赛", target: { view: "competitions", id: "freshman" } },
    { label: "查看志愿服务与综测政策", target: { view: "public_party", id: "student_work_and_volunteer_strategy" } },
  ];
  const next = rows.map((row, index) => ({ ...links[index], gap: row.target - row.current }))
    .filter((item) => item.gap > 0).sort((a, b) => b.gap - a.gap);
  return <section className="studio-panel">
    <div className="section-bar flex-wrap"><h2 className="section-title">五维能力雷达与诊断沙盘</h2>
      <label className="flex items-center gap-2 text-sm">路线基准
        <select className="studio-input" value={goal} onChange={(event) => setGoal(event.target.value as ReferenceGoal)}>
          {Object.keys(benchmarks).map((key) => <option key={key}>{key}</option>)}
        </select>
      </label>
    </div>
    <div className="grid gap-4 p-4 lg:grid-cols-2">
      <div className="h-72 min-w-0" aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          <RadarChart data={rows} outerRadius="64%">
            <PolarGrid stroke="#E2E6EC" /><PolarAngleAxis dataKey="dimension" tick={{ fontSize: 11, fill: "#162231" }} />
            <PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
            <Radar name="我的进度" dataKey="current" stroke="#255C99" fill="#255C99" fillOpacity={0.16} />
            <Radar name={goal + "路线基准"} dataKey="target" stroke="#9B1B30" fill="#9B1B30" fillOpacity={0.08} />
            <Tooltip />
          </RadarChart>
        </ResponsiveContainer>
      </div>
      <div className="space-y-3">
        <table className="studio-table tabular-nums"><thead><tr><th scope="col">能力维度</th><th scope="col" className="text-lake">我的进度</th><th scope="col" className="text-dongwu">{goal}参考</th></tr></thead>
          <tbody>{rows.map((row) => <tr key={row.dimension}><th scope="row">{row.dimension}</th><td>{row.current}</td><td>{row.target}</td></tr>)}</tbody>
        </table>
        <p className="text-xs leading-5 text-ink-muted">分数依据勾修课程、已登记技能和成果估算。收藏反映探索进度，路线基准供自我规划参考。</p>
        <div className="flex flex-wrap gap-2">{next.slice(0, 3).map(({ label, target }) => <button type="button" className="studio-button"
          key={label} onClick={() => onOpen(target)}>{label} <ArrowRight size={14} /></button>)}</div>
      </div>
    </div>
  </section>;
}

interface GradeRow { id: number; name: string; credits: string; score: string; gradeOnly?: boolean }
const gradePoint = (score: number) => score < 60 ? 0 : 4 - 3 * Math.pow(100 - score, 2) / 1600;

function validGrade({ credits, score }: Pick<GradeRow, "credits" | "score">) {
  const weight = Number(credits);
  const numericScore = Number(score);
  return {
    credits: Number.isFinite(weight) && weight > 0 ? weight : 0,
    score: score.trim() && Number.isFinite(numericScore) ? Math.max(0, Math.min(100, numericScore)) : null,
  };
}

export function calculateGpa(rows: Pick<GradeRow, "score" | "credits" | "gradeOnly">[]) {
  const valid = rows.map((row) => ({ ...validGrade(row), gradeOnly: row.gradeOnly })).filter((row) => row.credits > 0);
  const graded = valid.filter((row): row is typeof row & { score: number } => !row.gradeOnly && row.score !== null);
  // Scale weights before summing to handle large finite credit inputs.
  const largest = graded.reduce((max, row) => Math.max(max, row.credits), 0);
  const weight = graded.reduce((sum, row) => sum + row.credits / largest, 0);
  const average = weight ? graded.reduce((sum, row) => sum + (row.credits / largest / weight) * row.score, 0) : null;
  const gpa = weight ? graded.reduce((sum, row) => sum + (row.credits / largest / weight) * gradePoint(row.score), 0) : null;
  return { gpa, average, credits: valid.reduce((total, row) => total + row.credits, 0) };
}

function GpaCalculator({ plan }: { plan?: MajorPlan }) {
  const [term, setTerm] = useState(1);
  const [rows, setRows] = useState<GradeRow[]>([{ id: 0, name: "", credits: "", score: "" }]);
  const [nextId, setNextId] = useState(1);
  const { gpa, average, credits } = calculateGpa(rows);
  const setField = <K extends keyof Omit<GradeRow, "id">>(id: number, key: K, value: GradeRow[K]) =>
    setRows((previous) => previous.map((row) => row.id === id ? { ...row, [key]: value } : row));
  function prefill() {
    const courses = plan?.courses.filter((row) => row.recommended_semester === term) ?? [];
    const existing = new Set(rows.map((row) => row.name));
    const additions = courses.filter((row) => !existing.has(row.name)).map((row, i) => ({
      id: nextId + i, name: row.name, credits: String(row.credits), score: "",
      gradeOnly: /军训|劳动教育|劳育|新生研讨|体测|体育|实践/.test(row.name + row.module),
    }));
    setRows((previous) => [...previous.filter((row) => row.name || row.credits || row.score), ...additions]);
    setNextId(nextId + additions.length);
  }

  return <section className="min-w-0 space-y-3 p-4">
    <h3 className="section-title">GPA 试算器</h3>
    <div className="grid grid-cols-3 gap-2" aria-live="polite">
      {[[gpa?.toFixed(2) ?? "—", "加权 GPA / 4.0"], [average?.toFixed(2) ?? "—", "加权均分"],
        [Number.isFinite(credits) ? Number(credits.toFixed(2)) : "超出显示范围", "已录入学分"]].map(([value, label]) =>
        <div key={label} className="border border-stone bg-canvas p-2"><p className="text-xs text-ink-muted">{label}</p>
          <p className="text-xl font-semibold tabular-nums">{value}</p></div>)}
    </div>
    <p className="text-xs text-ink-muted">苏大官方绩点公式：GPA = 4 − 3 × (100 − 百分制成绩)² / 1600（60分以下为 0；等级制课程不计入平均学分绩点）</p>
    <div className="flex flex-wrap gap-2">
      <select className="studio-input" aria-label="选择预填学期" value={term} onChange={(event) => setTerm(Number(event.target.value))}>
        <option value={1}>第 1 学期</option><option value={2}>第 2 学期</option>
      </select>
      <button className="studio-button" type="button" disabled={!plan} onClick={prefill}>导入本专业课程</button>
      <button className="studio-button" type="button" onClick={() => {
        setRows([...rows, { id: nextId, name: "", credits: "", score: "" }]); setNextId(nextId + 1);
      }}><Plus size={15} /> 加一门课</button>
    </div>
    <div className="table-scroll"><table className="studio-table gpa-table">
      <thead><tr><th scope="col">课程名</th><th scope="col">学分</th><th scope="col">百分制成绩</th>
        <th scope="col">等级制 / 不计绩点</th><th scope="col">绩点</th><th scope="col">移除</th></tr></thead>
      <tbody>{rows.map((row, index) => {
        const valid = validGrade(row);
        return <tr key={row.id}>
        <td><input className="studio-input w-full" value={row.name} maxLength={80} aria-label={`第 ${index + 1} 门课的名称`}
          onChange={(event) => setField(row.id, "name", event.target.value)} /></td>
        <td><input className="studio-input w-20 tabular-nums" type="number" min="0" step="0.01" value={row.credits}
          aria-label={`第 ${index + 1} 门课的学分`} onChange={(event) => setField(row.id, "credits", event.target.value)} /></td>
        <td><input className="studio-input w-24 tabular-nums" type="number" min="0" max="100" step="0.01" value={row.score}
          disabled={row.gradeOnly} aria-label={`第 ${index + 1} 门课的成绩`} onChange={(event) => setField(row.id, "score", event.target.value)}
          onBlur={() => valid.score !== null && setField(row.id, "score", String(valid.score))} /></td>
        <td><input type="checkbox" checked={Boolean(row.gradeOnly)} aria-label={`第 ${index + 1} 门课不计绩点`}
          onChange={(event) => setField(row.id, "gradeOnly", event.target.checked)} /></td>
        <td className="tabular-nums">{!row.gradeOnly && valid.credits > 0 && valid.score !== null ? gradePoint(valid.score).toFixed(2) : "—"}</td>
        <td><button className="studio-button" type="button" aria-label={`删除 ${row.name || "第 " + (index + 1) + " 门课"}`}
          onClick={() => setRows(rows.filter((item) => item.id !== row.id))}><Trash2 size={14} /></button></td>
      </tr>; })}</tbody>
    </table></div>
    <p className="text-xs text-ink-muted">导入军训、劳育、体育与实践等课程时预选等级制，可按成绩单逐门调整。</p>
  </section>;
}

const numericEligibility = [
  ["rank", "学业成绩排名百分比", 1, 100],
  ["comprehensive", "综合测评排名百分比", 1, 100],
  ["credits", "上学年已修学分", 0, 60],
  ["hours", "累计认证志愿时长（小时）", 0, 100],
  ["cet4", "英语四级成绩", 0, 710],
  ["cet6", "英语六级成绩", 0, 710],
  ["progress", "已取得毕业要求学分比例（%）", 0, 100],
] as const;

const eligibilityOptions = {
  moral: ["德育测评等级", "A", "B+", "B", "C及以下"],
  fitness: ["体育课程与体测", "达标（含已办免测）", "未达标或免测未办"],
  hardship: ["当年家庭经济困难认定", "无", "一般困难", "困难", "特别困难"],
  service: ["全日制在校退役士兵", "是", "否"],
  enrolled: ["全日制在籍在校，符合项目对象要求", "是", "否"],
  cleanRecord: ["无未解除处分、违纪或学术不端", "是", "否"],
  onSchedule: ["未延长学年", "是", "否"],
  noFailures: ["上一学年无不及格课程", "是", "否"],
  allPassed: ["已修课程全部合格（含重修）", "是", "否"],
  gradeMinimums: ["课程成绩达到校奖最低等级与绩点", "是", "否"],
  achievements: ["科研、竞赛或大创成果经认可", "是", "否"],
  exceptional: ["破格申报的突出表现与证明经学院确认", "是", "否"],
  combinedAward: ["具备综合奖要求的校设奖项组合", "是", "否"],
  requiredCourses: ["修完前三学年必修课（五年制前四学年）", "是", "否"],
  postgradLanguage: ["外语水平符合学院当年推免要求", "是", "否"],
} as const;

const localRules = {
  national: "国奖补充评审条件（含志愿等）",
  encouragement: "国励成绩、综测和德育等条件",
  study: "学习优秀奖 GPA 排名与学科要求",
  comprehensiveAward: "综合奖 GPA 排名、体育等级等条件",
  innovation: "双创奖成果等级、GPA 排名等条件",
  regular: "普通推免专业 GPA 排名与选拔条件",
  teaching: "研支团政治素质、志愿、体检及招募条件",
} as const;

type NumericKey = typeof numericEligibility[number][0];
type EligibilityInput = Partial<Record<NumericKey | keyof typeof eligibilityOptions | keyof typeof localRules, string>>;
type Requirement = readonly [label: string, met: boolean | undefined];

export function evaluateEligibility(input: EligibilityInput, grade: number, duration?: number) {
  const numeric = (key: NumericKey) => {
    const value = input[key];
    const [, , min, max] = numericEligibility.find(([field]) => field === key)!;
    const parsed = Number(value);
    return value?.trim() && Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : undefined;
  };
  const numberCheck = (key: NumericKey, label: string, test: (value: number) => boolean): Requirement => {
    const value = numeric(key);
    return [label, value === undefined ? undefined : test(value)];
  };
  const option = (key: keyof typeof eligibilityOptions, accepted = ["是"]): Requirement =>
    [eligibilityOptions[key][0], input[key] ? accepted.includes(input[key]) : undefined];
  const local = (key: keyof typeof localRules): Requirement =>
    [localRules[key], input[key] ? input[key] === "是" : undefined];
  const upperYear: Requirement = ["大二及以上", grade >= 2];
  const rank = numeric("rank");
  const comprehensive = numeric("comprehensive");
  const worst = Math.max(rank ?? 0, comprehensive ?? 0);
  const nationalRanks: Requirement[] = [
    numberCheck("rank", "学业成绩排名前30%以内", (value) => value <= 30),
    numberCheck("comprehensive", "综合测评排名前30%以内", (value) => value <= 30),
  ];
  if (worst > 10 && worst <= 30) nationalRanks.push(option("exceptional"));
  const base: Requirement[] = [option("enrolled"), upperYear, option("noFailures"), option("cleanRecord")];
  const school: Requirement[] = [...base, option("onSchedule"), option("gradeMinimums"),
    numberCheck("credits", "上学年已修至少30学分", (value) => value >= 30), option("moral", ["A", "B+", "B"]),
    option("fitness", ["达标（含已办免测）"]), numberCheck("hours", "累计认证志愿至少36小时", (value) => value >= 36)];
  const hardship = option("hardship", ["一般困难", "困难", "特别困难"]);
  const veteran = option("service");
  const aidStatus = hardship[1] || veteran[1] ? true : hardship[1] === false && veteran[1] === false ? false : undefined;
  const postgrad: Requirement[] = [
    option("enrolled"), ["应届本科毕业年级", duration === undefined ? undefined : grade >= undergraduateYears(duration)],
    option("cleanRecord"), option("allPassed"),
    numberCheck("progress", "已取得毕业要求总学分的75%", (value) => value >= 75), option("requiredCourses"), option("postgradLanguage"),
  ];
  const award: ResourceTarget = { view: "awards_academies", id: "scholarships" };
  const financial: ResourceTarget = { view: "awards_academies", id: "financial_aid" };
  const graduate: ResourceTarget = { view: "grad_paths", id: "postgrad_recommendation" };
  const card = (title: string, target: ResourceTarget, checks: Requirement[], note?: string) => {
    const unknown = checks.filter(([, met]) => met === undefined).map(([label]) => label);
    const unmet = checks.filter(([, met]) => met === false).map(([label]) => label);
    return { title, target, unknown, unmet, note, status: unknown.length ? "待核实前提" : unmet.length ? "暂不满足" : "高度匹配" };
  };
  return [
    card("国家奖学金 · 10000元/年", award, [...base, ...nationalRanks, local("national")],
      "常规须双排名均在前10%。双排名均在前30%时可凭经确认的突出表现申请破格。"),
    card("国家励志奖学金 · 6000元/年", financial, [...base, hardship, local("encouragement")]),
    card("国家助学金 · 平均3700元/年", financial, [option("enrolled"), [
      aidStatus === undefined ? [hardship, veteran].filter(([, met]) => met === undefined).map(([label]) => label).join("或") :
        "当年家庭经济困难认定或全日制在校退役士兵身份", aidStatus]]),
    card("苏大学习优秀奖", award, [...school, local("study")]),
    card("苏大综合奖", award, [...school, option("combinedAward"), local("comprehensiveAward")]),
    card("苏大双创奖", award, [...school, option("achievements"), local("innovation")]),
    card("普通推免", graduate, [...postgrad, local("regular")],
      "外语认可项目与成绩门槛由学院细化。请对照四六级或其他认可成绩和学院要求。"),
    card("研究生支教团", graduate, [...postgrad, local("teaching")],
      "专项招募由校团委按当年通知审核。"),
  ];
}

function Eligibility({ profile, duration, onOpen }: { profile: Profile; duration?: number; onOpen: (target: ResourceTarget) => void }) {
  const [input, setInput] = useState<EligibilityInput>({});
  const cards = evaluateEligibility(input, profile.grade, duration);
  const update = (key: keyof EligibilityInput, value: string) => setInput((previous) => ({ ...previous, [key]: value }));
  const select = (key: keyof EligibilityInput, label: string, options: readonly string[]) => <label className="text-sm" key={key}>{label}
    <select className="studio-input mt-1 w-full" value={input[key] ?? ""} onChange={(event) => update(key, event.target.value)}>
      <option value="">暂不清楚</option>{options.map((value) => <option key={value}>{value}</option>)}
    </select>
  </label>;
  return <section className="min-w-0 space-y-3 p-4">
    <h3 className="section-title">奖学金 / 贫困助学金 / 推免资格自测</h3>
    <p className="text-xs leading-5 text-ink-muted">学校统一门槛按学籍、成绩及证明材料核对。各项目具体排名、外语、成果认定和名额以当学年学院评奖与推免细则及校团委通知为准。</p>
    <div className="grid gap-3 sm:grid-cols-2">
      {numericEligibility.map(([key, label, min, max]) => <label className="text-sm" key={key}>{label}
        <input className="studio-input mt-1 w-full tabular-nums" type="number" min={min} max={max} step="any"
          placeholder="暂不清楚" value={input[key] ?? ""} onChange={(event) => update(key, event.target.value)}
          onBlur={(event) => {
            const value = event.target.valueAsNumber;
            update(key, Number.isFinite(value) ? String(Math.min(max, Math.max(min, value))) : "");
          }} />
      </label>)}
      {Object.entries(eligibilityOptions).map(([key, [label, ...options]]) => select(key as keyof EligibilityInput, label, options))}
    </div>
    <details className="border border-stone p-3">
      <summary className="cursor-pointer text-sm font-semibold">按当学年学院评奖与推免细则核对</summary>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        {Object.entries(localRules).map(([key, label]) => select(key as keyof EligibilityInput, label, ["是", "否"]))}
      </div>
    </details>
    <div className="grid gap-2 sm:grid-cols-2" aria-live="polite">{cards.map(({ title, status, unknown, unmet, note, target }) => <article
      key={title} className="space-y-1 border border-stone p-3">
      <span className={"studio-tag studio-tag-" + (status === "高度匹配" ? "pine" : status === "待核实前提" ? "ginkgo" : "dongwu")}>{status}</span>
      <h4 className="text-sm font-semibold">{title}</h4>
      {unknown.length > 0 && <p className="text-xs leading-5">待核实：{unknown.join("、")}</p>}
      {unmet.length > 0 && <p className="text-xs leading-5">未达到：{unmet.join("、")}</p>}
      {note && <p className="text-xs leading-5 text-ink-secondary">{note}</p>}
      <button className="text-link text-xs" type="button" onClick={() => onOpen(target)}>查看政策 →</button>
    </article>)}</div>
  </section>;
}

interface CalendarEvent extends Provenance {
  event_id: string; month: number; period_label: string; category: string;
  title: string; action_summary: string; target_grades: string[];
}

const categoryColors: Record<string, string> = {
  保研: "lake", 党团奖助: "dongwu", 就业实习: "pine", 竞赛大创: "ginkgo",
  考公选调: "lake", 考研: "ginkgo", 选课学业: "neutral",
};

function CampusCalendar() {
  const now = new Date();
  const current = Number(new Intl.DateTimeFormat("en", { timeZone: "Asia/Shanghai", month: "numeric" }).format(now));
  const [month, setMonth] = useState(current);
  const [category, setCategory] = useState("");
  const [grade, setGrade] = useState("");
  const policies = useRemote("toolbox-calendar", () => api.getPolicies());
  const calendar = policies.data?.campus_calendar as { events?: CalendarEvent[]; categories?: string[] } | undefined;
  const rows = (calendar?.events ?? []).filter((row) => (!month || row.month === month) && (!category || row.category === category)
    && (!grade || row.target_grades.includes(grade) || row.target_grades.includes("全体本科生")))
    .sort((a, b) => a.month - b.month);

  return <section className="studio-panel">
    <div className="section-bar"><h2 className="section-title">苏大全学年 12 个月关键节点日历</h2>
      {calendar?.events && <span className="studio-tag studio-tag-lake tabular-nums">{calendar.events.length} 个节点</span>}</div>
    <div className="space-y-3 p-4">
      <div className="flex flex-wrap gap-1.5" aria-label="月份">{[0, ...Array.from({ length: 12 }, (_, i) => i + 1)].map((value) =>
        <button className="filter-chip px-2 tabular-nums" type="button" key={value} aria-pressed={month === value}
          aria-current={value === current ? "date" : undefined} onClick={() => setMonth(value)}>
          {value ? value + "月" : "全部"}{value === current && <span className="text-[11px] font-semibold text-dongwu">今</span>}
        </button>)}</div>
      <div className="flex flex-wrap gap-2">
        <select className="studio-input" aria-label="日历类别" value={category} onChange={(event) => setCategory(event.target.value)}>
          <option value="">全部类别</option>{(calendar?.categories ?? []).map((value) => <option key={value}>{value}</option>)}</select>
        <select className="studio-input" aria-label="日历年级" value={grade} onChange={(event) => setGrade(event.target.value)}>
          <option value="">全部年级</option>{grades.slice(0, 4).map((value) => <option key={value}>{value}</option>)}</select>
      </div>
      {policies.loading && <Loading label="正在加载校园日历…" />}
      {policies.error && <Failure message={policies.error} retry={policies.retry} />}
      {calendar && !rows.length && <Empty>当前筛选条件下暂无节点。</Empty>}
      <ol className="grid gap-3 xl:grid-cols-2">{rows.map((row) => <li className="studio-panel space-y-2 p-3" key={row.event_id}>
        <div className="flex flex-wrap items-center gap-2"><span className={`studio-tag studio-tag-${categoryColors[row.category] ?? "neutral"}`}>{row.category}</span>
          <span className="text-xs text-ink-muted tabular-nums">{row.period_label}</span></div>
        <h3 className="text-sm font-semibold">{row.title}</h3>
        <p className="text-xs text-ink-muted">适用年级 · {row.target_grades.join("、")}</p>
        <p className="text-sm leading-6">{row.action_summary}</p><Source value={row} compact />
      </li>)}</ol>
    </div>
  </section>;
}
