"use client";

import { useEffect, useState } from "react";
import {
  BookOpenCheck, BriefcaseBusiness, Cat, ChevronRight, CircleHelp, FlaskConical, GitFork,
  GraduationCap, Landmark, Layers, Menu, MessagesSquare, PanelLeft, Search, Trophy,
} from "lucide-react";
import type { ResourceTarget } from "@/types/navigation";
import { api } from "@/lib/api";
import { useAgentSession } from "@/lib/state/useAgentSession";
import {
  bookmarkKey, majorName, sanitizeBookmark, sanitizeBookmarks, sanitizeProfile,
  undergraduateYears, useRemote, useStoredState, type BookmarkItem, type Profile,
} from "@/lib/workspace";
import { CompareContext, useComparePool } from "../CompareTray";
import { ColophonSeal, DongwuSeal, JiangnanSidebarCrest } from "../JiangnanArt";
import { JiangnanMotionLayer } from "../JiangnanMotionLayer";
import { BookmarkContext, CorrectionContext, type CorrectionTarget } from "../WorkspaceUI";
import { AgentChatWorkbench } from "./AgentChatWorkbench";
import { AgentLibraryStage, type LibraryStageView } from "./AgentLibraryStage";
import { AgentShellOverlays, BackendFallbackBanner } from "./AgentShellOverlays";
import { ArtifactCanvasPanel } from "./ArtifactCanvasPanel";
import { RightSnapshotPanel } from "./RightSnapshotPanel";

const groups = [
  { label: "智能体工作台", items: [{ id: "agent", title: "东吴学途 Agent", icon: MessagesSquare }] },
  {
    label: "学业与能力探索",
    items: [
      { id: "courses", title: "培养方案与学分计分表", icon: GitFork },
      { id: "career", title: "岗位与课外自学能力", icon: BriefcaseBusiness },
      { id: "labs", title: "全校 29 学院课题组", icon: FlaskConical },
      { id: "competitions", title: "竞赛分档与甘特作战图", icon: Trophy },
    ],
  },
  {
    label: "升学 · 体制 · 奖助政策",
    items: [
      { id: "grad_paths", title: "考研 · 保研 · 海外留学", icon: GraduationCap },
      { id: "public_party", title: "考公 · 选调 · 当兵 · 党团", icon: Landmark },
      { id: "awards_academies", title: "奖助学金 · 双创 · 书院", icon: BookOpenCheck },
    ],
  },
] as const;

type View = typeof groups[number]["items"][number]["id"];
const initial: Profile = { major: "ai_2025", grade: 1, competition: false, goals: [] };
const blank: CorrectionTarget = { type: "other", id: "" };

export function AgentWorkspaceShell() {
  const [view, setView] = useState<View>("agent");
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [counselor, setCounselor] = useState(false);
  const [pet, setPet] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [transparencyOpen, setTransparencyOpen] = useState(false);
  const [target, setTarget] = useState<ResourceTarget>();
  const [correction, setCorrection] = useState<CorrectionTarget>();
  const [profile, setProfile] = useStoredState<Profile>("soopath-profile", initial, sanitizeProfile);
  const [doneMap, setDone, ready] = useStoredState<Record<string, string[]>>("soopath-completed-courses", {});
  const [bookmarks, setBookmarks] = useStoredState<BookmarkItem[]>("soopath-bookmarks", [], sanitizeBookmarks);
  const compare = { outlets: useComparePool(), directions: useComparePool(), labs: useComparePool(), competitions: useComparePool() };
  const plan = useRemote("agent-plan-" + profile.major, () => api.getMajorPlan(profile.major));
  const completed = doneMap[profile.major] ?? [];
  const courses = plan.data?.courses ?? [];
  const name = plan.data?.major_name || majorName(profile.major);
  const session = useAgentSession(profile, completed, name, ids => {
    const matched = ids.filter(id => courses.some(c => c.course_id === id));
    setDone(prev => ({ ...prev, [profile.major]: Array.from(new Set([...(prev[profile.major] ?? []), ...matched])) }));
  });
  const chat = !counselor && view === "agent";

  // Mascot glides clear of right-hand snapshot/canvas rail automatically.
  const mascotAvoidRight = chat
    ? session.rightRailMode === "canvas" ? 464 : session.rightRailMode === "snapshot" ? 336 : 0
    : 0;

  useEffect(() => {
    function shortcuts(e: KeyboardEvent) {
      if (e.key === "Escape") setMobileMenu(false);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k" && !e.isComposing && !document.querySelector("dialog[open]")) {
        e.preventDefault();
        setSearchOpen(true);
      }
    }
    window.addEventListener("keydown", shortcuts);
    return () => window.removeEventListener("keydown", shortcuts);
  }, []);

  useEffect(() => {
    if (plan.data && profile.grade > undergraduateYears(plan.data.duration_years)) {
      setProfile({ ...profile, grade: undergraduateYears(plan.data.duration_years) });
    }
  }, [plan.data, profile, setProfile]);

  function navigate(next: View, resource?: ResourceTarget) {
    setCounselor(false); setMobileMenu(false); setSearchOpen(false); setView(next); setTarget(resource);
  }

  function openResource(resource: ResourceTarget) {
    switch (resource.view) {
      case "courses":
        if (resource.id && resource.id !== "credits") setProfile({ ...profile, major: resource.id });
        navigate("courses", resource); break;
      case "labs": case "competitions": case "grad_paths": case "public_party": case "awards_academies":
        navigate(resource.view, resource); break;
      case "outlets": case "companies": case "directions": case "career_playbooks": navigate("career", resource); break;
      default: navigate("agent");
    }
  }

  function ask(text: string) {
    navigate("agent");
    if (window.matchMedia("(max-width: 1180px)").matches) session.setRightRailMode("closed");
    if (!session.isStreaming && !session.pendingClarification) {
      void session.launchTask({
        message: text,
        active_skill_id: null,
        collaboration_mode: session.collaborationMode,
        pinned_entities: [],
      });
    }
  }

  function toggleCourse(id: string) {
    setDone(prev => {
      const ids = prev[profile.major] ?? [];
      return { ...prev, [profile.major]: ids.includes(id) ? ids.filter(c => c !== id) : [...ids, id] };
    });
  }

  function toggleBookmark(item: BookmarkItem) {
    setBookmarks(prev => prev.some(b => bookmarkKey(b) === bookmarkKey(item))
      ? prev.filter(b => bookmarkKey(b) !== bookmarkKey(item)) : [...prev, sanitizeBookmark(item)]);
  }

  return (
    <CompareContext.Provider value={compare}>
      <BookmarkContext.Provider value={{ bookmarks, onToggleBookmark: toggleBookmark }}>
        <CorrectionContext.Provider value={value => setCorrection(value ?? blank)}>
          <div className="aw-root" data-collapsed={collapsed} data-menu={mobileMenu}>
            <JiangnanMotionLayer />
            <div className="aw-header">
              <header className="aw-top">
                {!counselor && <button type="button" className="aw-mobile" aria-label="打开导航" onClick={() => setMobileMenu(true)}><Menu /></button>}
                <button type="button" className="aw-brand" onClick={() => navigate("agent")}>
                  <DongwuSeal size={36} />
                  <span className="aw-brand-name">东吴学途参谋</span>
                  <span className="aw-brand-school">· 苏州大学</span>
                </button>
                <button type="button" className="aw-pet" aria-label="召唤苏小吴桌宠" aria-pressed={pet} onClick={() => setPet(!pet)}>
                  <Cat size={16} />苏小吴
                </button>
                <button
                  type="button"
                  className="aw-transparency-btn"
                  aria-label="打开透明舱：架构与合规"
                  aria-pressed={transparencyOpen}
                  onClick={() => setTransparencyOpen(true)}
                >
                  <Layers size={15} /><span>透明舱</span>
                </button>
                <button type="button" className="aw-search" aria-label="全站秒搜 (Ctrl+K)" onClick={() => setSearchOpen(true)}>
                  <Search size={15} /><span>全站秒搜</span><kbd>Ctrl K</kbd>
                </button>
                <div className="aw-switch">
                  <button type="button" aria-pressed={!counselor} onClick={() => setCounselor(false)}>学生端</button>
                  <button type="button" aria-pressed={counselor} aria-label="辅导员脱敏看板" onClick={() => { setMobileMenu(false); setCounselor(true); }}>
                    辅导员<span>脱敏看板</span>
                  </button>
                </div>
              </header>
              <BackendFallbackBanner />
            </div>

            <div className="aw-main">
              {mobileMenu && <button type="button" className="aw-menu-mask" onClick={() => setMobileMenu(false)} aria-label="关闭导航" />}
              {!counselor && (
                <nav className="aw-nav" aria-label="主导航">
                  <button type="button" className="aw-fold" aria-label={collapsed ? "展开导航" : "折叠导航"} onClick={() => setCollapsed(!collapsed)}>
                    <PanelLeft size={16} />
                  </button>
                  {groups.map(group => (
                    <div key={group.label} className="aw-nav-group">
                      <h2>{group.label}</h2>
                      {group.items.map(({ id, title, icon: Icon }) => (
                        <button
                          type="button"
                          key={id}
                          title={title}
                          aria-label={title}
                          aria-current={view === id ? "page" : undefined}
                          onClick={() => navigate(id)}
                        >
                          <Icon size={17} />
                          <span>{title}</span>
                          <ChevronRight size={13} className="aw-nav-arrow" />
                        </button>
                      ))}
                    </div>
                  ))}
                  <JiangnanSidebarCrest />
                </nav>
              )}

              {chat ? (
                <main className="aw-work" data-rail={session.rightRailMode}>
                  <AgentChatWorkbench
                    key={session.currentSessionId}
                    session={session}
                    courses={courses}
                    completed={completed}
                    profile={profile}
                    duration={plan.data?.duration_years}
                    onProfile={setProfile}
                    onOpenResource={openResource}
                  />
                  {session.rightRailMode === "snapshot" && <>
                    <button type="button" className="aw-snapshot-mask" aria-label="关闭学业快照" onClick={() => session.setRightRailMode("closed")} />
                    <RightSnapshotPanel
                      profile={profile}
                      majorName={name}
                      plan={plan.data}
                      completed={completed}
                      session={session}
                      onAsk={ask}
                      onOpenResource={openResource}
                    />
                  </>}
                  <ArtifactCanvasPanel
                    session={session}
                    courses={courses}
                    completed={completed}
                    toggleCourse={toggleCourse}
                    major={profile.major}
                    openCourses={id => openResource({ view: "courses", id })}
                    onOpenResource={openResource}
                  />
                </main>
              ) : (
                <AgentLibraryStage
                  counselor={counselor}
                  view={(view === "agent" ? "courses" : view) as LibraryStageView}
                  target={target}
                  profile={profile}
                  majorName={name}
                  planData={plan.data}
                  planError={plan.error}
                  retryPlan={plan.retry}
                  completed={completed}
                  ready={ready}
                  onAsk={ask}
                  onOpenResource={openResource}
                  onToggleCourse={toggleCourse}
                  onMajorChange={major => setProfile({ ...profile, major })}
                  onSetCompleted={ids => setDone(prev => ({ ...prev, [profile.major]: ids }))}
                />
              )}
            </div>

            <footer className="aw-footer">
              <div className="jn-colophon-brand">
                <ColophonSeal />
                <span className="jn-colophon-motto">养天地正气 · 法古今完人</span>
              </div>
              <span className="aw-footer-note">仅供学业规划参考，具体政策以学校与学院当年正式通知为准。</span>
              <button type="button" onClick={() => setCorrection(blank)}><CircleHelp size={13} />数据纠错</button>
            </footer>
          </div>

          <AgentShellOverlays
            pet={pet}
            mascotAvoidRight={mascotAvoidRight}
            searchOpen={searchOpen}
            transparencyOpen={transparencyOpen}
            correction={correction}
            session={session}
            onCloseSearch={() => setSearchOpen(false)}
            onCloseTransparency={() => setTransparencyOpen(false)}
            onCloseCorrection={() => setCorrection(undefined)}
            onOpenResource={openResource}
            onNavigateView={next => navigate(next)}
          />
        </CorrectionContext.Provider>
      </BookmarkContext.Provider>
    </CompareContext.Provider>
  );
}
