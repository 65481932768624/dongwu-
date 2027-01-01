"use client";

import dynamic from "next/dynamic";
import { useEffect, useState, type FormEvent } from "react";
import {
  BookOpenCheck,
  BriefcaseBusiness,
  Cat,
  ChevronRight,
  CircleHelp,
  FlaskConical,
  GitFork,
  GraduationCap,
  Landmark,
  Menu,
  MessagesSquare,
  PanelLeft,
  Database,
  RefreshCw,
  Search,
  Trophy,
  X,
} from "lucide-react";
import type { PolicyTab } from "@/types/api";
import type { ResourceTarget } from "@/types/navigation";
import { api } from "@/lib/api";
import { getApiBase } from "@/lib/adapter/apiBase";
import { retryBackendConnection, subscribeBackendFallback, type BackendFallbackState } from "@/lib/adapter/backendFallback";
import type { PolicySection } from "@/lib/policyNavigation";
import { sanitizeCorrection } from "@/lib/privacy";
import { useAgentSession } from "@/lib/state/useAgentSession";
import {
  bookmarkKey,
  emptyManualCredits,
  majorName,
  sanitizeBookmark,
  sanitizeBookmarks,
  sanitizeProfile,
  undergraduateYears,
  useManualCredits,
  useRemote,
  useStoredState,
  type BookmarkItem,
  type Profile,
} from "@/lib/workspace";
import { CompareContext, useComparePool } from "../CompareTray";
import { ColophonSeal, DongwuSeal, JiangnanSidebarCrest } from "../JiangnanArt";
import { JiangnanMotionLayer } from "../JiangnanMotionLayer";
import { BookmarkContext, CorrectionContext, Loading, Modal, type CorrectionTarget } from "../WorkspaceUI";
import { AgentChatWorkbench } from "./AgentChatWorkbench";
import { ArtifactCanvasPanel } from "./ArtifactCanvasPanel";
import { RightSnapshotPanel } from "./RightSnapshotPanel";

const loading = () => <Loading />;
const CourseDagView = dynamic(() => import("../CourseDagView").then(m => m.CourseDagView), { ssr: false, loading });
const ResearchLabsView = dynamic(() => import("../ResearchLabsView").then(m => m.ResearchLabsView), { loading });
const CompetitionsView = dynamic(() => import("../CompetitionsView").then(m => m.CompetitionsView), { loading });
const PoliciesHubView = dynamic(() => import("../PoliciesHubView").then(m => m.PoliciesHubView), { loading });
const CareerDetail = dynamic(() => import("../CareerAndSkillsHubView").then(m => m.CareerAndSkillsHubView), { loading });
const CounselorDashboardView = dynamic(() => import("../CounselorDashboardView").then(m => m.CounselorDashboardView), { loading });
const DongwuMascotPet = dynamic(() => import("../DongwuMascotPet").then(m => m.DongwuMascotPet), { ssr: false });
const CommandSearchModal = dynamic(() => import("../CommandSearchModal").then(m => m.CommandSearchModal), { ssr: false });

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
const policyViews = new Set<PolicySection>(["grad_paths", "public_party", "awards_academies"]);
const initial: Profile = { major: "ai_2025", grade: 1, competition: false, goals: [] };
const blank: CorrectionTarget = { type: "other", id: "" };
const ignoreContext = () => undefined;

function BackendFallbackBanner() {
  const [state, setState] = useState<BackendFallbackState["status"]>("online");
  const [hidden, setHidden] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => subscribeBackendFallback(({ status }) => {
    setState(status);
    if (status === "online") { setHidden(false); setFailed(false); }
  }), []);
  if (state === "online" || hidden || process.env.NEXT_PUBLIC_STATIC_DEMO === "1") return null;
  const local = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):8000\//.test(getApiBase());
  return <div className="aw-fallback" role="status">
    <Database size={15} />
    <span>{local ? "未检测到本地后端（8000 端口）" : "暂时无法连接服务"}，已自动无缝切换至内置校本静态知识库</span>
    <div>
      <button type="button" disabled={state === "probing"} onClick={async () => setFailed(!await retryBackendConnection())}>
        <RefreshCw size={13} />{state === "probing" ? "连接中…" : failed ? "仍离线 · 重试连接" : "重试连接"}
      </button>
      <button type="button" onClick={() => setHidden(true)}>收起</button>
    </div>
  </div>;
}

export function AgentWorkspaceShell() {
  const [view, setView] = useState<View>("agent");
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [counselor, setCounselor] = useState(false);
  const [pet, setPet] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [target, setTarget] = useState<ResourceTarget>();
  const [correction, setCorrection] = useState<CorrectionTarget>();
  const [profile, setProfile] = useStoredState<Profile>("soopath-profile", initial, sanitizeProfile);
  const [doneMap, setDone, ready] = useStoredState<Record<string, string[]>>("soopath-completed-courses", {});
  const [manual, setManual, creditsReady] = useManualCredits();
  const [bookmarks, setBookmarks] = useStoredState<BookmarkItem[]>("soopath-bookmarks", [], sanitizeBookmarks);
  const compare = { outlets: useComparePool(), directions: useComparePool(), labs: useComparePool(), competitions: useComparePool() };
  const plan = useRemote("agent-plan-" + profile.major, () => api.getMajorPlan(profile.major));
  const completed = doneMap[profile.major] ?? [];
  const courses = plan.data?.courses ?? [];
  const studied = courses.filter(c => completed.includes(c.course_id));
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
    if (!session.isStreaming) void session.sendMessage(text);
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
                  />
                </main>
              ) : (
                <main className="aw-library" key={counselor ? "dashboard" : view + JSON.stringify(target)}>
                  <div className="v10-view-stage space-y-4">
                    {counselor ? <CounselorDashboardView /> : <>
                      {view === "courses" && ready && creditsReady && (
                        <CourseDagView
                          profile={profile}
                          completed={completed}
                          onAsk={ask}
                          onOpen={openResource}
                          onToggle={toggleCourse}
                          onMajor={major => setProfile({ ...profile, major })}
                          focusCredits={target?.id === "credits"}
                          focusSectionId={target && "sectionId" in target ? target.sectionId : undefined}
                          onSetCompleted={ids => setDone(prev => ({ ...prev, [profile.major]: ids }))}
                          manual={manual[profile.major] ?? emptyManualCredits}
                          onManual={v => setManual(prev => ({ ...prev, [profile.major]: v }))}
                        />
                      )}
                      {view === "career" && (
                        <CareerDetail
                          profile={profile}
                          majorName={name}
                          courses={studied}
                          target={target}
                          onContext={ignoreContext}
                          onAsk={ask}
                          onOpen={openResource}
                        />
                      )}
                      {view === "labs" && (
                        <ResearchLabsView
                          profile={profile}
                          skills={Array.from(new Set(studied.flatMap(c => c.skills_gained)))}
                          courses={studied.map(c => c.name)}
                          initialId={target?.id}
                          initialMode={target?.view === "labs" ? target.mode : undefined}
                          onAsk={ask}
                          onContext={ignoreContext}
                          profileMajorName={name}
                          profileCollege={plan.data?.college}
                          profileReady={ready && !!plan.data}
                          profileError={plan.error}
                          retryProfile={plan.retry}
                        />
                      )}
                      {view === "competitions" && (
                        <CompetitionsView profile={profile} initialId={target?.id} onAsk={ask} onContext={ignoreContext} />
                      )}
                      {policyViews.has(view as PolicySection) && (
                        <PoliciesHubView
                          section={view as PolicySection}
                          initialTab={target?.id as PolicyTab}
                          grade={profile.grade}
                          majorId={profile.major}
                          majorName={name}
                          initialSectionId={target && "sectionId" in target ? target.sectionId : undefined}
                          initial408={target && "exam408" in target ? target.exam408 : undefined}
                          initialJargon={target && "jargon" in target ? target.jargon : undefined}
                          onContext={ignoreContext}
                        />
                      )}
                    </>}
                  </div>
                </main>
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

          {pet && (
            <DongwuMascotPet
              defaultExpanded
              avoidRightPx={mascotAvoidRight}
              reading={session.isStreaming}
              onNavigate={next => {
                if (next === "companies") openResource({ view: "companies", id: "" });
                else navigate(next === "chat" ? "agent" : next);
              }}
            />
          )}
          {searchOpen && <CommandSearchModal agentOnly open onClose={() => setSearchOpen(false)} onOpen={openResource} />}
          {correction && <Correction initial={correction} close={() => setCorrection(undefined)} />}
        </CorrectionContext.Provider>
      </BookmarkContext.Provider>
    </CompareContext.Provider>
  );
}

function Correction({ initial, close }: { initial: CorrectionTarget; close: () => void }) {
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const clean = sanitizeCorrection({
      target_type: initial.type,
      target_id: String(form.get("id")),
      issue_description: String(form.get("issue")),
      suggested_source_url: String(form.get("url")),
    });
    if (clean.invalidUrl || !clean.fields.target_id || !clean.fields.issue_description) {
      setFeedback("请核对条目、问题描述和来源网址。"); return;
    }
    setBusy(true);
    try {
      const result = await api.submitCorrection({ ...clean.fields, target_type: initial.type }, clean.passed);
      setFeedback(result.message + (result.ticket_id ? " · " + result.ticket_id : ""));
      setDone(result.status === "recorded");
    } catch { setFeedback("暂时无法提交，请稍后重试。"); }
    finally { setBusy(false); }
  }
  return (
    <Modal open label="提交数据纠错" onClose={close}>
      <form className="aw-config" onSubmit={submit}>
        <div className="aw-meter">
          <h2>提交数据纠错</h2>
          <button type="button" aria-label="关闭纠错" onClick={close}><X size={18} /></button>
        </div>
        {!done && <>
          <label className="aw-field">条目名称或编号<input name="id" defaultValue={initial.id} required maxLength={150} /></label>
          <label className="aw-field">问题描述<textarea name="issue" required maxLength={1500} /></label>
          <label className="aw-field">来源网址（可选）<input name="url" type="url" /></label>
          <button type="submit" className="aw-primary" disabled={busy}>提交纠错</button>
        </>}
        <p role="status">{feedback}</p>
      </form>
    </Modal>
  );
}
