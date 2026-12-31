"use client";

import { useContext, useState } from "react";
import { ArrowRight, Award } from "lucide-react";
import { PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ResponsiveContainer, Tooltip } from "recharts";
import { api } from "@/lib/api";
import { grades, undergraduateYears, useInterviewMastery, useRemote, useStoredState, useUnlockedEndings, type Profile } from "@/lib/workspace";
import type { CourseItem, MajorPlan } from "@/types/api";
import type { ResourceTarget } from "@/types/navigation";
import { WorkloadWarning } from "./WorkloadWarning";
import { StudyPlanList, type StudyPlanProps } from "./StudyPlanList";
import { AchievementContext, BookmarkContext, Empty, Failure, Loading, PageHeading } from "./WorkspaceUI";

import { GpaStudioPanel } from "./GpaStudioPanel";
import { EligibilityStudioPanel } from "./EligibilityStudioPanel";
import { CampusCalendarPanel } from "./CampusCalendarPanel";

export { calculateGpa } from "./GpaStudioPanel";
export { evaluateEligibility } from "./EligibilityStudioPanel";

const axes = ["学业与课程基础", "工具与实操技能", "科研与方法素养", "竞赛与项目作品", "综测党团与表达"];
const benchmarks = {
  保研: [92, 57, 77, 66, 64],
  就业: [67, 92, 45, 85, 61],
  考研: [94, 55, 65, 44, 49],
  考公: [76, 47, 44, 39, 92],
  科研: [83, 72, 94, 63, 50],
};
type ReferenceGoal = keyof typeof benchmarks;

export function GrowthToolboxView({ plan, courses, initialTab, onOpen, onAdvisor, matchedCompetitions = [], ...studyPlan }: StudyPlanProps & {
  matchedCompetitions?: string[];
  plan?: MajorPlan; courses: CourseItem[]; initialTab?: ToolboxTab; onOpen: (target: ResourceTarget) => void; onAdvisor: () => void;
}) {
  const [tab, setTab] = useState<ToolboxTab>(initialTab ?? "radar");
  return <>
    <PageHeading title="成长驾驶舱与工具箱" description="盘点能力、试算绩点、跟踪学校日程，整理可带走的学途规划。" />
    <nav className="section-tabs studio-panel" aria-label="成长工具">{toolboxTabs.map(([id, label]) =>
      <button type="button" key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>)}</nav>
    <WorkloadWarning plan={plan} majorId={studyPlan.profile.major} grade={studyPlan.profile.grade}
      competitionIds={matchedCompetitions.concat(
        studyPlan.weekly?.major_id === studyPlan.profile.major ? studyPlan.weekly.competition_ids ?? [] : [],
      )} />
    <div className={tab === "radar" ? "v10-tab-stage space-y-4" : "space-y-4"} hidden={tab !== "radar"}>
      {tab === "radar" && <ProgressOverview totalCredits={studyPlan.totalCredits} requiredCredits={plan?.total_credits_required} />}
      {tab === "radar" && <AbilityRadar profile={studyPlan.profile} courses={courses} plan={plan} onOpen={onOpen} />}
      <AchievementWall onOpen={onOpen} onAdvisor={onAdvisor} onPlan={() => setTab("plan")} />
    </div>
    {tab !== "radar" && <div className="v10-tab-stage space-y-4" key={"tb-" + tab}>
      {tab === "gpa" && <GpaStudioPanel key={studyPlan.profile.major} major={studyPlan.profile.major}
        grade={studyPlan.profile.grade} plan={plan} />}
      {tab === "eligibility" && <EligibilityStudioPanel key={studyPlan.profile.major + studyPlan.profile.grade}
        profile={studyPlan.profile} majorName={studyPlan.majorName} duration={plan?.duration_years}
        creditProgress={plan?.total_credits_required ? 100 * studyPlan.totalCredits / plan.total_credits_required : undefined} onOpen={onOpen} />}
      {tab === "calendar" && <CampusCalendarPanel profile={studyPlan.profile} onOpen={onOpen} />}
      {tab === "plan" && <section className="studio-panel">
        <div className="section-bar"><h2 className="section-title">我的学期作战一页纸</h2></div>
        <StudyPlanList {...studyPlan} />
      </section>}
    </div>}
  </>;
}

const toolboxTabs = [
  ["radar", "能力雷达与勋章"], ["gpa", "苏大 GPA 决策实验室"], ["eligibility", "四轨智能资格诊断"],
  ["calendar", "苏大全学年作战日历"], ["plan", "我的学期作战一页纸"],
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
