"use client";

import { useEffect, useMemo, useRef } from "react";
import {
  ArrowUpRight,
  BookOpenCheck,
  CalendarClock,
  Calculator,
  ChevronRight,
  ClipboardList,
  Mail,
  PanelRightClose,
  Scale,
  Sparkles,
} from "lucide-react";
import type { AgentArtifactKind } from "@/types/agentStream";
import type { MajorPlan } from "@/types/api";
import type { ResourceTarget } from "@/types/navigation";
import { api } from "@/lib/api";
import { academicSkill } from "@/lib/core/academicSkills";
import { calendarOccurrence, calendarRadar } from "@/lib/core/calendarIcs";
import { buildCalendarTask, resolveCalendarSkill } from "@/lib/core/calendarTaskRouting";
import { grades, type Profile } from "@/lib/core/profileConstants";
import { useRemote } from "@/lib/workspace";
import type { AgentSession } from "@/lib/state/useAgentSession";
import { ReportActions } from "./ArtifactActions";

interface RightSnapshotPanelProps {
  profile: Profile;
  majorName: string;
  plan?: MajorPlan;
  completed: string[];
  session: AgentSession;
  onAsk: (text: string) => void;
  onOpenResource: (target: ResourceTarget) => void;
}

const workshopCards: Array<{
  kind: AgentArtifactKind;
  title: string;
  desc: string;
  tone: "crimson" | "indigo" | "celadon" | "gilt";
  icon: typeof ClipboardList;
  prompt: string;
}> = [
  {
    kind: "weekly_plan",
    title: "周行动计划",
    desc: "分钟守恒拆解，支持 .ics 日历导出",
    tone: "crimson",
    icon: ClipboardList,
    prompt: "请结合我当前的年级与专业，制定一份每周 6 小时的可执行学习与竞赛周行动计划，放进右侧任务画布。",
  },
  {
    kind: "gpa_diagnostic",
    title: "GPA 与四轨资格",
    desc: "苏大 4.0 抛物线反推 · 保研/奖助诊断",
    tone: "gilt",
    icon: Calculator,
    prompt: "我想用苏大 4.0 绩点公式做一次 GPA 目标反推与推免/奖学金/转专业资格诊断。假设我当前均绩 3.4、已修 45 学分、剩余 40 学分想冲到 3.65，无挂科，请帮我测算并放入诊断画布。",
  },
  {
    kind: "outreach_email",
    title: "导师套磁信",
    desc: "核验校内公开邮箱 · 仅草稿不代发",
    tone: "indigo",
    icon: Mail,
    prompt: "请结合我的专业帮我查证合适的苏大课题组，并起草一封诚恳的导师套磁信草稿放入画布，缺少项目经历的地方留空让我补充。",
  },
  {
    kind: "academic_checklist",
    title: "学分核对单",
    desc: "实时先修课 DAG 缺口与转专业差额",
    tone: "celadon",
    icon: BookOpenCheck,
    prompt: "请核对我的培养方案与已修课程，生成一份学分核对单放入画布，标注核心待修课与先修未满足的课程。",
  },
  {
    kind: "decision_matrix",
    title: "多方案决策矩阵",
    desc: "自定维度权重，比较方案、代价与风险",
    tone: "indigo",
    icon: Scale,
    prompt: "请结合我的情况，在画布中用加权决策矩阵对比保研、考研、就业，标明假设、代价和风险，不预测录取概率。",
  },
];

export function RightSnapshotPanel({
  profile,
  majorName,
  plan,
  completed,
  session,
  onAsk,
  onOpenResource,
}: RightSnapshotPanelProps) {
  const policies = useRemote("agent-snapshot-calendar", api.getPolicies);
  const close = useRef<HTMLButtonElement>(null);
  const { setRightRailMode } = session;
  useEffect(() => {
    if (!window.matchMedia?.("(max-width: 1180px)").matches) return;
    const previous = document.activeElement;
    close.current?.focus();
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) setRightRailMode("closed");
    }
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("keydown", escape);
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, [setRightRailMode]);
  const myGrade = grades[profile.grade - 1] ?? `大${profile.grade}`;

  const creditStats = useMemo(() => {
    const courses = plan?.courses ?? [];
    const doneSet = new Set(completed);
    const doneCredits = courses
      .filter(c => doneSet.has(c.course_id))
      .reduce((sum, c) => sum + (Number(c.credits) || 0), 0);
    const total = Number(plan?.total_credits_required) || 160;
    const pct = Math.min(100, Math.round((doneCredits / Math.max(1, total)) * 100));
    return {
      doneCredits: Number(doneCredits.toFixed(1)),
      total,
      pct,
      doneCount: courses.filter(c => doneSet.has(c.course_id)).length,
    };
  }, [plan, completed]);

  const upcomingEvents = useMemo(() => {
    const events = policies.data?.campus_calendar?.events ?? [];
    if (!events.length) return [];
    const now = new Date();
    const urgencyRank: Record<string, number> = { 红线必办: 0, 重点提前筹备: 1, 常规关注: 2 };
    return calendarRadar(events, now)
      .sort((a, b) => {
        const ua = urgencyRank[a.urgency ?? "常规关注"] ?? 2;
        const ub = urgencyRank[b.urgency ?? "常规关注"] ?? 2;
        if (ua !== ub) return ua - ub;
        const matchA = a.target_grades.includes(myGrade) || a.target_grades.includes("全体本科生") ? 0 : 1;
        const matchB = b.target_grades.includes(myGrade) || b.target_grades.includes("全体本科生") ? 0 : 1;
        if (matchA !== matchB) return matchA - matchB;
        return (calendarOccurrence(a, now)?.daysAway ?? 99) - (calendarOccurrence(b, now)?.daysAway ?? 99);
      })
      .slice(0, 3)
      .map(ev => ({
        ...ev,
        daysAway: calendarOccurrence(ev, now)?.daysAway ?? 0,
      }));
  }, [policies.data, myGrade]);

  const radius = 25;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - creditStats.pct / 100);
  const totalArtifacts = Object.values(session.artifactHistory).reduce((sum, list) => sum + (list.length ? 1 : 0), 0);

  return (
    <aside className="aw-rail aw-rail-snapshot" aria-label="学业实时快照">
      <div className="aw-rail-head">
        <div>
          <span className="aw-rail-kicker">东吴学途快照</span>
          <h2>学业脉络与工坊</h2>
        </div>
        <div className="aw-rail-head-actions">
          {totalArtifacts > 0 && (
            <button
              type="button"
              className="aw-mini-pill"
              onClick={() => session.setRightRailMode("canvas")}
              title="切到已生成的任务画布"
            >
              <Sparkles size={13} />
              画布 ({totalArtifacts})
            </button>
          )}
          <button
            type="button"
            className="aw-icon-btn"
            ref={close}
            aria-label="收起右侧栏"
            title="收起右侧栏"
            onClick={() => session.setRightRailMode("closed")}
          >
            <PanelRightClose size={16} />
          </button>
        </div>
      </div>

      <div className="aw-rail-body">
        {/* 1. Credit progress ring card */}
        <section className="aw-snap-card aw-snap-credits">
          <div className="aw-ring-wrap" aria-hidden="true">
            <svg viewBox="0 0 64 64" width="60" height="60">
              <circle className="aw-ring-track" cx="32" cy="32" r={radius} />
              <circle
                className="aw-ring-fill"
                cx="32"
                cy="32"
                r={radius}
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
              />
            </svg>
            <strong className="tabular-nums">{creditStats.pct}%</strong>
          </div>
          <div className="aw-snap-credits-info">
            <span className="aw-snap-label">{myGrade} · {majorName}</span>
            <p className="tabular-nums">
              已修 <b>{creditStats.doneCredits}</b> / {creditStats.total} 学分
            </p>
            <button
              type="button"
              className="aw-inline-link"
              onClick={() => onOpenResource({ view: "courses", id: profile.major })}
            >
              {creditStats.doneCount ? `已勾选 ${creditStats.doneCount} 门 · 去核对图谱` : "去培养方案勾选已修课"}
              <ChevronRight size={13} />
            </button>
          </div>
        </section>

        {/* 2. Upcoming 60-day SUDA campus calendar radar */}
        <section className="aw-snap-section">
          <div className="aw-snap-section-head">
            <h3><CalendarClock size={14} />苏大 60 天校历节点</h3>
            <button
              type="button"
              className="aw-inline-link"
              onClick={() => onOpenResource({ view: "awards_academies", id: "all_advancement" })}
            >
              政策全书 <ChevronRight size={12} />
            </button>
          </div>
          {upcomingEvents.length ? (
            <ul className="aw-cal-list">
              {upcomingEvents.map(ev => {
                const skill = academicSkill(resolveCalendarSkill(ev));
                const missionBusy = session.isStreaming || Boolean(session.pendingClarification);
                return (
                  <li key={ev.event_id}>
                    <button
                      type="button"
                      className="aw-cal-item"
                      disabled={missionBusy}
                      title="一键以对应技能与三角色深度协同启动校历专项研判"
                      onClick={() => {
                        if (window.matchMedia?.("(max-width: 1180px)").matches) session.setRightRailMode("closed");
                        void session.launchTask(buildCalendarTask(ev));
                      }}
                    >
                      <span className="aw-cal-meta">
                        <em data-urgency={ev.urgency === "红线必办" ? "red" : "gold"}>
                          {ev.urgency === "红线必办" ? "红线必办" : ev.category}
                        </em>
                        {skill && <span className="aw-cal-skill">{skill.command}</span>}
                        <small className="tabular-nums">{ev.daysAway <= 0 ? "近期开启" : `${ev.daysAway} 天内`}</small>
                      </span>
                      <b>{ev.title}</b>
                      <small className="aw-cal-launch-hint">一键启动深度协同研判 →</small>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="aw-snap-muted">正在同步苏大全学年校历节点…</p>
          )}
        </section>

        {/* Canvas workshop */}
        <section className="aw-snap-section">
          <div className="aw-snap-section-head">
            <h3><Sparkles size={14} />一键交付工坊</h3>
            <ReportActions session={session} />
          </div>
          <div className="aw-workshop-grid">
            {workshopCards.map(card => {
              const Icon = card.icon;
              const stack = session.artifactHistory[card.kind];
              const latest = stack.at(-1);
              return (
                <button
                  key={card.kind}
                  type="button"
                  className="aw-workshop-card"
                  data-tone={card.tone}
                  disabled={session.isStreaming || Boolean(session.pendingClarification)}
                  onClick={() => {
                    if (latest) session.openArtifactKind(card.kind);
                    else onAsk(card.prompt);
                  }}
                >
                  <div className="aw-workshop-top">
                    <span className="aw-workshop-icon"><Icon size={15} /></span>
                    <b>{card.title}</b>
                    {latest ? (
                      <span className="aw-ver-chip">v{latest.version}</span>
                    ) : (
                      <ArrowUpRight size={14} className="aw-workshop-arrow" />
                    )}
                  </div>
                  <p>{latest ? latest.summary : card.desc}</p>
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </aside>
  );
}
