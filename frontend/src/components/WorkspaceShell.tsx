"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import dynamic from "next/dynamic";
import {
  Bookmark, BookOpenCheck, Gauge, ChevronDown, ChevronRight, CircleHelp, FlaskConical, GitFork, GraduationCap,
  BriefcaseBusiness, Compass, Gamepad2, Landmark, MessageSquare, Search, ShieldCheck, Sparkles, Trophy, X,
} from "lucide-react";
import { WEEKLY_PLAN_STORAGE_KEY, normalizeWeeklyPlan } from "@/lib/core/weeklyPlanStore";
import { accounting } from "@/lib/academicCredits";
import { api } from "@/lib/api";
import { sanitizeCorrection } from "@/lib/privacy";
import { ColophonSeal, DongwuSeal, JiangnanSidebarCrest } from "./JiangnanArt";
import { JiangnanMotionLayer } from "./JiangnanMotionLayer";
import { useExploreTour } from "@/lib/state/useExploreTour";
import {
  bookmarkKey, emptyManualCredits, goalLabels, grades, majorName, presets, requestError, sanitizeBookmark, sanitizeBookmarks, undergraduateYears,
  sanitizeProfile, useAchievements, useManualCredits, useRemote, useStoredState, type BookmarkItem, type Profile,
} from "@/lib/workspace";
import type { PolicyTab } from "@/types/api";
import { entityQuestion, type ChatPrompt, type ResourceTarget } from "@/types/navigation";
import { ConversationalHubView } from "./ConversationalHubView";
import { PrintStudyPlan, StudyPlanList } from "./StudyPlanList";
import { CommandSearchModal } from "./CommandSearchModal";
import { CompareContext, useComparePool } from "./CompareTray";
import { AchievementContext, BookmarkContext, CorrectionContext, disclaimer, Failure, GoalChecks, Loading, MajorPicker, Modal, type CorrectionTarget } from "./WorkspaceUI";

const MASCOT_OPT_IN_KEY = "soopath-mascot-enabled";
const CounselorDashboardView = dynamic(() => import("./CounselorDashboardView").then((module) => module.CounselorDashboardView), {
  loading: () => <Loading label="正在打开辅导员脱敏看板…" />,
});
const loadingView = () => <Loading />;
const CourseDagView = dynamic(() => import("./CourseDagView").then((module) => module.CourseDagView), { ssr: false, loading: loadingView });
const DongwuMascotPet = dynamic(() => import("./DongwuMascotPet").then((module) => module.DongwuMascotPet), { ssr: false });
const ExploreSpotlightTour = dynamic(() => import("./ExploreSpotlightTour").then((module) => module.ExploreSpotlightTour), { ssr: false });
const AdvisorChatDrawer = dynamic(() => import("./AdvisorChatDrawer").then((module) => module.AdvisorChatDrawer), { ssr: false });
const ResearchLabsView = dynamic(() => import("./ResearchLabsView").then((module) => module.ResearchLabsView), { loading: loadingView });
const CareerAndSkillsHubView = dynamic(() => import("./CareerAndSkillsHubView").then((module) => module.CareerAndSkillsHubView), { loading: loadingView });
const CompetitionsView = dynamic(() => import("./CompetitionsView").then((module) => module.CompetitionsView), { loading: loadingView });
const PoliciesHubView = dynamic(() => import("./PoliciesHubView").then((module) => module.PoliciesHubView), { loading: loadingView });
const GrowthToolboxView = dynamic(() => import("./GrowthToolboxView").then((module) => module.GrowthToolboxView), { loading: loadingView });
const InteractivePlayHubView = dynamic(() => import("./InteractivePlayHubView").then((module) => module.InteractivePlayHubView), { loading: loadingView });
const groups = [
  { label: "智能引导与工具", items: [
    { id: "chat", title: "AI 引导访谈参谋", icon: MessageSquare },
    { id: "toolbox", title: "成长驾驶舱与工具箱", icon: Gauge },
  ] },
  { label: "学业与能力探索", items: [
    { id: "courses", title: "培养方案与学分计分表", icon: GitFork },
    { id: "career", title: "岗位与课外自学能力", icon: BriefcaseBusiness },
    { id: "labs", title: "全校 29 学院课题组", icon: FlaskConical },
    { id: "competitions", title: "竞赛分档与甘特作战图", icon: Trophy },
  ] },
  { label: "升学 · 体制 · 奖助政策", items: [
    { id: "grad_paths", title: "考研 · 保研 · 海外留学", icon: GraduationCap },
    { id: "public_party", title: "考公 · 选调 · 当兵 · 党团", icon: Landmark },
    { id: "awards_academies", title: "奖助学金 · 双创 · 书院", icon: BookOpenCheck },
  ] },
  { label: "趣味沙盘", items: [
    { id: "play", title: "东吴人生模拟器与辩论台", icon: Gamepad2 },
  ] },
] as const;
const navigation = groups.flatMap((group) => [...group.items]);
type View = (typeof navigation)[number]["id"];
const blankTarget: CorrectionTarget = { type: "other", id: "" };
const careerTargets = new Set<ResourceTarget["view"]>(["outlets", "directions", "companies", "career_playbooks"]);

export function WorkspaceShell() {
  const [profile, setProfile] = useStoredState<Profile>("soopath-profile", presets[0].profile, sanitizeProfile);
  const saveProfile = useCallback((next: Profile) => setProfile(sanitizeProfile(next)), [setProfile]);
  const profileSession = useRef(0);
  const [completedMap, setCompletedMap, ready] = useStoredState<Record<string, string[]>>("soopath-completed-courses", {});
  const [bookmarks, setBookmarks, bookmarksReady] = useStoredState<BookmarkItem[]>("soopath-bookmarks", [], sanitizeBookmarks);
  const [weekly] = useStoredState(WEEKLY_PLAN_STORAGE_KEY, null, normalizeWeeklyPlan);
  const listCount = bookmarks.length + (weekly?.tasks.length ?? 0);
  const [manualCredits, setManualCredits, creditsReady] = useManualCredits();
  const achievements = useAchievements();
  const compare = { outlets: useComparePool(), directions: useComparePool(), labs: useComparePool(), competitions: useComparePool() };
  const [searchOpen, setSearchOpen] = useState(false);
  const [mac, setMac] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const measure = () => {
      const sticky = getComputedStyle(header).position === "sticky";
      document.documentElement.style.setProperty("--workspace-top-height", (sticky ? header.offsetHeight : 0) + "px");
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  const [advisorOpen, setAdvisorOpen] = useState(false);
  const [visitedDrawer, setVisitedDrawer] = useState(false);
  const [visitedPlay, setVisitedPlay] = useState(false);
  const [mascotLoaded, setMascotLoaded] = useState(false);
  const [mascotExpandedOnLoad, setMascotExpandedOnLoad] = useState(false);
  const [readingAdvice, setReadingAdvice] = useState(false);
  const [navigationVersion, setNavigationVersion] = useState(0);
  const [view, setView] = useState<View>("chat");
  const [counselor, setCounselor] = useState(false);
  const exploreGroupsRef = useRef<HTMLDivElement>(null);
  const { tourOpen, setTourOpen, dismissTour } = useExploreTour();
  useEffect(() => {
    try {
      if (window.localStorage.getItem(MASCOT_OPT_IN_KEY) === "1") setMascotLoaded(true);
    } catch {
      // Ignore unavailable storage.
    }
  }, []);
  const openSearch = useCallback(() => {
    setTourOpen(false);
    setSearchOpen(true);
  }, [setTourOpen]);
  const [editProfile, setEditProfile] = useState(false);
  const [prompt, setPrompt] = useState<ChatPrompt>();
  const [target, setTarget] = useState<ResourceTarget>();
  const [context, setContext] = useState("");
  const [matchedCompetitions, setMatchedCompetitions] = useState<string[]>([]);
  const [pageCandidate, setPageCandidate] = useState<string>();
  const setAdvisorContext = useCallback((title: string, candidateId?: string) => {
    setContext(title);
    setPageCandidate(candidateId);
  }, []);
  const [correction, setCorrection] = useState<CorrectionTarget>();
  const catalog = useRemote("majors-catalog", () => api.getMajorsCatalog());
  const profileMajor = catalog.data?.majors.find((row) => row.major_id === profile.major);
  const profileMajorName = profileMajor?.major_name ?? majorName(profile.major);
  const policySectionId = target && "sectionId" in target ? target.sectionId : undefined;
  const completed = completedMap[profile.major] ?? [];
  const majorPlan = useRemote(profile.major, () => api.getMajorPlan(profile.major), !counselor && (view === "labs" || view === "toolbox" || view === "career" || listOpen));
  const completedCourses = majorPlan.data?.courses.filter((item) => completed.includes(item.course_id)) ?? [];
  const manual = manualCredits[profile.major] ?? emptyManualCredits;
  const totals = majorPlan.data ? accounting(majorPlan.data, completed, manual) : undefined;
  const studyPlan = {
    weekly, profile, majorName: profileMajorName,
    completedCount: totals?.courses.length ?? completed.length, totalCredits: totals?.total ?? 0,
    onReplan: (text: string) => { setListOpen(false); ask(text, true); },
  };
  const skills = Array.from(new Set(completedCourses.flatMap((item) => item.skills_gained)));
  const profileContext = String(profile.major) + "-" + profile.grade;
  const targetId = target && (target.view === view || (view === "career" && careerTargets.has(target.view))) ? target.id : undefined;
  const courseMajor = view === "courses" && targetId !== "credits" ? catalog.data?.majors.find((row) => row.major_id === targetId) : undefined;
  const courseProfile = courseMajor ? { ...profile, major: courseMajor.major_id, grade: Math.min(profile.grade, undergraduateYears(courseMajor.duration_years)) } : profile;
  const profileDataReady = ready && Boolean(majorPlan.data);
  const preset = presets.find((item) => item.profile.major === profile.major && item.profile.grade === profile.grade &&
    item.profile.direction === profile.direction && item.profile.competition === profile.competition &&
    item.profile.goals.length === profile.goals.length && item.profile.goals.every((goal) => profile.goals.includes(goal)));

  const { unlockBadge } = achievements;
  const completeDiagnosis = useCallback(() => unlockBadge("first_diagnosis"), [unlockBadge]);
  useEffect(() => { if (bookmarks.length >= 3) unlockBadge("plan_exporter"); }, [bookmarks.length, unlockBadge]);
  useEffect(() => {
    setMac(/Mac|iPhone|iPad/.test(navigator.platform));
    function shortcut(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k" || event.isComposing) return;
      const dialog = document.querySelector<HTMLDialogElement>("dialog[open]");
      if (dialog && dialog.getAttribute("aria-label") !== "全站秒搜") return;
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && (focused.matches("input, textarea") || focused.isContentEditable) &&
          !dialog?.contains(focused)) return;
      event.preventDefault();
      if (dialog) dialog.querySelector<HTMLInputElement>("input")?.focus();
      else openSearch();
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [openSearch]);

  useEffect(() => {
    const competitions = bookmarks.filter((item) => item.type === "competition");
    if (competitions.length) unlockBadge("contest_scout");
    if (competitions.some((item) => (item.tier ?? item.subtitle) === "T0")) unlockBadge("t0_hunter");
  }, [bookmarks, unlockBadge]);

  useEffect(() => {
    try {
      window.sessionStorage.removeItem("soopath-student-session");
      window.sessionStorage.removeItem("soopath-static-student-session");
    } catch {
      // Ignore unavailable storage.
    }
  }, []);

  useEffect(() => {
    api.prefetchIdle(profile.major);
  }, [profile.major]);

  function toggleBookmark(item: BookmarkItem) {
    if (!bookmarksReady) return;
    setBookmarks((previous) => previous.some((row) => bookmarkKey(row) === bookmarkKey(item))
      ? previous.filter((row) => bookmarkKey(row) !== bookmarkKey(item)) : [...previous, sanitizeBookmark(item)]);
  }

  function jumpBookmark(item: BookmarkItem) {
    setListOpen(false);
    if (item.type === "policy") {
      if (item.id === "credits") openResource({ view: "courses", id: "credits", sectionId: item.policySectionId });
      else openResource({ view: item.policyView ?? "awards_academies", id: item.id as PolicyTab, sectionId: item.policySectionId });
    } else {
      const views = { outlet: "outlets", direction: "directions", competition: "competitions", lab: "labs" } as const;
      openResource({ view: views[item.type], id: item.id });
    }
  }

  function toggleCourse(id: string) {
    const major = courseProfile.major;
    setCompletedMap((previous) => {
      const courses = previous[major] ?? [];
      return { ...previous, [major]: courses.includes(id) ? courses.filter((course) => course !== id) : [...courses, id] };
    });
  }

  function applyProfile(next: Profile) {
    if (next.major !== profile.major) {
      setPrompt(undefined);
      setMatchedCompetitions([]);
      next = { ...next, interviewContext: undefined, direction: undefined };
    }
    profileSession.current += 1;
    saveProfile(next);
  }

  function changeMajor(major: string) {
    const duration = catalog.data?.majors.find((row) => row.major_id === major)?.duration_years;
    applyProfile({ ...profile, major, grade: Math.min(profile.grade, undergraduateYears(duration)),
      direction: undefined, interviewContext: undefined });
  }

  function navigate(next: View, resource?: ResourceTarget) {
    setAdvisorContext("");
    setTarget(resource);
    setNavigationVersion((previous) => previous + 1);
    if (next === "play") setVisitedPlay(true);
    setView(next);
    if (next !== view) window.scrollTo(0, 0);
  }

  function askEntity(text: string, candidateId?: string) {
    ask(text, true, candidateId);
  }

  function ask(text: string, send = false, candidateId?: string) {
    setPrompt({ text, send, candidateId });
    navigate("chat");
  }

  function openResource(resource: ResourceTarget) {
    switch (resource.view) {
      case "outlets": case "directions": case "companies": case "career_playbooks":
        navigate("career", resource); break;
      default: navigate(resource.view, resource);
    }
  }

  function syncPersona(text: string) {
    const context = Array.from(new Set([...(profile.interviewContext?.split("\n") ?? []), text].filter(Boolean))).join("\n");
    saveProfile({ ...profile, interviewContext: context });
    ask(text + "。请结合这个画像，给我一个两周内能尝试的方向和行动清单。");
  }

  function openSearchResult(resource: ResourceTarget) {
    setSearchOpen(false);
    setCounselor(false);
    openResource(resource);
  }

  function questionAboutPage() {
    if (pageCandidate) return entityQuestion(context, pageCandidate);
    const title = context || (view === "courses" ? (courseMajor?.major_name ?? profileMajorName) + "培养方案"
      : navigation.find((item) => item.id === view)?.title);
    return title ? "关于「" + title + "」，我想了解" : "";
  }

  function renderNavGroup({ label, items }: (typeof groups)[number]) {
    return <section className="workspace-nav-group" key={label} aria-label={label}>
      <h2 className="sidebar-heading">{label}</h2>
      {items.map(({ id, title, icon: Icon }) => <button type="button" key={id} aria-current={view === id ? "page" : undefined}
        onClick={() => {
          if (tourOpen) dismissTour();
          if (view !== id) navigate(id);
        }}>
        <Icon size={17} className="shrink-0" /><span className="whitespace-nowrap">{title}</span><ChevronRight size={13} className="nav-arrow" />
      </button>)}
    </section>;
  }

  return <AchievementContext.Provider value={achievements}>
    <CompareContext.Provider value={compare}>
    <CorrectionContext.Provider value={(target = blankTarget) => setCorrection(target)}>
    <BookmarkContext.Provider value={{ bookmarks, onToggleBookmark: toggleBookmark }}>
    <PrintStudyPlan {...studyPlan} />
    <a className="skip-link" href="#workspace-main">跳到主工作区</a>
    <header className="workspace-top" ref={headerRef}>
      <JiangnanMotionLayer />
      <div className="brand-lockup"><DongwuSeal size={38} />
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-base font-semibold tracking-tight">东吴学途参谋</span>
          <span className="brand-school">· 苏州大学</span>
        </div>
      </div>
      <div className="top-tools">
        <span id="advisor-pet-dock">
          {!mascotLoaded && (
            <button
              type="button"
              className="jn-mascot-dock"
              aria-label="唤醒东吴桌宠苏小吴与希望角"
              title="打开苏小吴伴读桌宠与希望角"
              onClick={() => {
                setMascotExpandedOnLoad(true);
                setMascotLoaded(true);
                try {
                  window.localStorage.setItem(MASCOT_OPT_IN_KEY, "1");
                } catch {
                  // Ignore unavailable storage.
                }
              }}
            >
              <Sparkles size={14} />
              <span>苏小吴 · 希望角</span>
            </button>
          )}
        </span>
        {!counselor && <button type="button" className="studio-button whitespace-nowrap" aria-haspopup="dialog"
          aria-expanded={Boolean(tourOpen)} onClick={() => setTourOpen(true)}><Compass size={16} className="text-dongwu" /> 探索指南</button>}
        <button type="button" className="studio-button whitespace-nowrap" aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K"
          onClick={openSearch}><Search size={16} className="text-lake" /> 全站秒搜 <kbd className="command-key">{mac ? "⌘K" : "Ctrl+K"}</kbd></button>
        {!counselor && <button type="button" className="studio-button profile-trigger" onClick={() => setEditProfile(true)}
          aria-label="切换学生画像" aria-haspopup="dialog"><GraduationCap size={17} className="shrink-0 text-lake" />
          <span>{grades[profile.grade - 1]} · {profileMajorName}</span><ChevronDown size={14} className="ml-auto shrink-0 text-ink-muted" />
        </button>}
        <div className="role-switch" role="group" aria-label="工作台权限视图">
          <button type="button" aria-pressed={!counselor} onClick={() => setCounselor(false)}>学生端</button>
          <button type="button" aria-pressed={counselor} onClick={() => { setTourOpen(false); setCounselor(true); }}>辅导员脱敏看板</button>
        </div>
        {!counselor && <button type="button" className="studio-button whitespace-nowrap tabular-nums" aria-haspopup="dialog"
          onClick={() => setListOpen(true)}><Bookmark size={16} className="text-dongwu" /> 我的清单（{listCount}）</button>}
        {!counselor && view !== "chat" && <button type="button" className="studio-button whitespace-nowrap" onClick={() => ask(questionAboutPage(), false, pageCandidate)}>
          <Sparkles size={16} className="text-dongwu" /> 去问 AI 参谋
        </button>}
        {!counselor && view !== "chat" && <button type="button" className="studio-button whitespace-nowrap"
          aria-haspopup="dialog" aria-label="打开侧边参谋" title="打开侧边参谋" onClick={() => { setVisitedDrawer(true); setAdvisorOpen(true); }}>
          <MessageSquare size={16} className="text-lake" /> 侧边问答
        </button>}
      </div>
    </header>
    <div className={counselor ? "workspace-layout counselor-layout" : "workspace-layout"}>
      {!counselor && <aside className="workspace-sidebar" data-spotlight-active={tourOpen || undefined}>
        <nav aria-label="工作台导航">
          {renderNavGroup(groups[0])}
          <div ref={exploreGroupsRef} className="workspace-explore-groups" data-spotlight-target="true">
            {renderNavGroup(groups[1])}
            {renderNavGroup(groups[2])}
          </div>
          {renderNavGroup(groups[3])}
        </nav>
        <section className="sidebar-profile">
          <div className="flex items-center justify-between gap-2"><h2 className="text-xs font-semibold text-ink-muted">当前规划目标</h2>
            <button type="button" className="text-link text-xs" onClick={() => setEditProfile(true)}>编辑</button></div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {profile.goals.map((goal) => <span className="studio-tag studio-tag-neutral" key={goal}>{goalLabels[goal]}</span>)}
            {profile.competition && <span className="studio-tag studio-tag-neutral">竞赛冲刺</span>}
            {profile.direction && <span className="studio-tag studio-tag-neutral">{profile.direction}</span>}
            {!profile.goals.length && !profile.competition && <span className="text-xs text-ink-muted">尚未设置</span>}
          </div>
        </section>
        <JiangnanSidebarCrest />
      </aside>}
      <main className="workspace-main" id="workspace-main" tabIndex={-1}>
        <ConversationalHubView key={profileSession.current} profileSession={profileSession} defaultMode="chat" agentEnabled
          profile={profile} active={!counselor && view === "chat"} prompt={prompt}
          completedCourseIds={completed} onMatchedCompetitions={setMatchedCompetitions}
          completedCourseNames={completedCourses.map((item) => item.name)}
          onToggleCompletedCourse={(courseId, majorId) => {
            if (majorId !== profile.major) return;
            const targetMajor = majorId;
            setCompletedMap((previous) => {
              const list = previous[targetMajor] ?? [];
              return {
                ...previous,
                [targetMajor]: list.includes(courseId) ? list.filter((id) => id !== courseId) : [...list, courseId],
              };
            });
          }}
          onOpen={openResource} onProfile={saveProfile} onGuideProfile={applyProfile} onPersona={syncPersona} onReading={setReadingAdvice}
          interviewLabel="6 步诊断访谈（兼容版）" onDiagnosis={completeDiagnosis} />
        {(visitedPlay || view === "play") && <InteractivePlayHubView active={!counselor && view === "play"} profile={profile}
          initialTab={target?.view === "play" ? target.id : undefined} navigationVersion={navigationVersion}
          debateId={target?.view === "play" ? target.debateId : undefined} archetypeId={target?.view === "play" ? target.archetypeId : undefined}
          onOpen={openResource} onPersona={syncPersona} onAsk={(text) => ask(text, true)} />}
        {counselor ? <div className="v10-view-stage" key="counselor"><CounselorDashboardView /></div> : <>
          {view === "career" && <div className="v10-view-stage space-y-4" key={"career-" + navigationVersion}><CareerAndSkillsHubView profile={profile} majorName={profileMajorName} courses={completedCourses} target={target}
            onContext={setAdvisorContext} onOpen={openResource} onAsk={askEntity} /></div>}
          {view === "toolbox" && <div className="v10-view-stage space-y-4" key={"toolbox-" + navigationVersion}>
            {majorPlan.error && <Failure message={majorPlan.error} retry={majorPlan.retry} />}
            <GrowthToolboxView {...studyPlan} matchedCompetitions={matchedCompetitions} plan={majorPlan.data} courses={completedCourses}
              initialTab={target?.view === "toolbox" ? target.id : undefined}
              onJump={jumpBookmark} onOpen={openResource} onAdvisor={() => navigate("chat")} />
          </div>}
          {view === "courses" && <div className="v10-view-stage space-y-4" key={"courses-" + navigationVersion}>{ready && creditsReady ? <CourseDagView onAsk={askEntity} onContext={setAdvisorContext} profile={courseProfile} completed={completedMap[courseProfile.major] ?? []} onToggle={toggleCourse}
            onOpen={openResource} focusCredits={targetId === "credits"} focusSectionId={policySectionId} onMajor={(major) => { changeMajor(major); setTarget(undefined); }}
            onSetCompleted={(ids) => setCompletedMap((previous) => ({ ...previous, [courseProfile.major]: ids }))}
            manual={manualCredits[courseProfile.major] ?? emptyManualCredits}
            onManual={(value) => setManualCredits((previous) => ({ ...previous, [courseProfile.major]: value }))} />
            : <Loading label="正在恢复本地选课进度…" />}</div>}
          {view === "labs" && <div className="v10-view-stage space-y-4" key={"labs-" + profileContext + navigationVersion}><ResearchLabsView profile={profile} skills={skills}
            courses={completedCourses.map((item) => item.name)} initialId={targetId}
            initialMode={target?.view === "labs" && "mode" in target ? target.mode : undefined} onContext={setAdvisorContext} onAsk={askEntity}
            profileMajorName={profileMajorName} profileCollege={profileMajor?.college} profileReady={profileDataReady} profileError={majorPlan.error} retryProfile={majorPlan.retry} /></div>}
          {view === "competitions" && <div className="v10-view-stage space-y-4" key={"comp-" + navigationVersion}><CompetitionsView profile={profile} initialId={targetId} onContext={setAdvisorContext} onAsk={askEntity} /></div>}
          {(view === "grad_paths" || view === "public_party" || view === "awards_academies") &&
            <div className="v10-view-stage space-y-4" key={view + navigationVersion}><PoliciesHubView section={view}
              initialTab={targetId as PolicyTab | undefined} initialSectionId={policySectionId} grade={profile.grade}
              majorId={profile.major} majorName={profileMajorName}
              initial408={target && "exam408" in target ? target.exam408 : undefined}
              initialJargon={target && "jargon" in target ? target.jargon : undefined} onContext={setContext} /></div>}
        </>}
      </main>
    </div>
    {!counselor && tourOpen && <ExploreSpotlightTour targetRef={exploreGroupsRef} open={tourOpen} onDismiss={dismissTour}
      onAdvisor={interview => { setPrompt({text:"",interview}); navigate("chat"); }}
      onCourses={() => navigate("courses")} />}
    <CommandSearchModal open={searchOpen} onClose={() => setSearchOpen(false)} onOpen={openSearchResult} />
    {mascotLoaded && <DongwuMascotPet defaultExpanded={mascotExpandedOnLoad} reading={readingAdvice || !counselor && view === "chat"} onNavigate={(nextView: View | "companies") => {
      setCounselor(false);
      if (nextView === "companies") openResource({ view: "companies", id: "" });
      else navigate(nextView);
    }} />}
    <footer className="workspace-footer">
      <div className="jn-colophon-brand">
        <ColophonSeal />
        <span className="jn-colophon-motto">养天地正气 · 法古今完人</span>
      </div>
      <span className="flex items-start gap-2"><ShieldCheck size={16} className="mt-0.5 shrink-0 text-pine" />{disclaimer}</span>
      <button type="button" className="text-link inline-flex shrink-0 items-center gap-1" onClick={() => setCorrection(blankTarget)}>
        <CircleHelp size={15} /> 提交数据纠错
      </button>
    </footer>
    {!counselor && (advisorOpen || visitedDrawer) && <AdvisorChatDrawer key={profileSession.current} profile={profile} open={advisorOpen} initialQuestion={questionAboutPage()}
      onClose={() => setAdvisorOpen(false)} onInterview={() => {
        setAdvisorOpen(false); setPrompt({ text: "", interview: true }); navigate("chat");
      }} />}
    <Modal open={listOpen} onClose={() => setListOpen(false)} label="我的学途清单" drawer>
      <div className="section-bar"><h2 className="section-title">我的清单（{listCount}）</h2>
        <button type="button" className="studio-button" aria-label="关闭我的清单" onClick={() => setListOpen(false)}><X size={17} /></button></div>
      <div className="min-h-0 overflow-auto">
        {majorPlan.loading && <div className="px-4 pt-4"><Loading label="正在汇总课程进度…" /></div>}
        {majorPlan.error && <div className="px-4 pt-4"><Failure message={majorPlan.error} retry={majorPlan.retry} /></div>}
        <StudyPlanList {...studyPlan} onJump={jumpBookmark} drawer />
      </div>
    </Modal>
    <Modal open={editProfile} onClose={() => setEditProfile(false)} label="切换学生画像">
      <div className="section-bar"><h2 className="section-title">切换学生画像</h2>
        <button className="studio-button" type="button" aria-label="关闭画像设置" onClick={() => setEditProfile(false)}><X size={17} /></button>
      </div>
      <div className="space-y-5 p-4 lg:p-5">
        <fieldset className="space-y-2"><legend className="mb-2 text-sm font-semibold">典型画像</legend>
          {presets.map((item) => <button key={item.id} className="preset-option" aria-pressed={preset?.id === item.id} type="button"
            onClick={() => { applyProfile(item.profile); setEditProfile(false); }}>{item.title}<ChevronRight size={15} /></button>)}
        </fieldset>
        <fieldset className="space-y-3"><legend className="mb-2 text-sm font-semibold">自定义画像</legend>
          <div className="flex flex-wrap gap-2">
            <MajorPicker value={profile.major} onChange={changeMajor} />
            <select className="studio-input" aria-label="年级" value={profile.grade}
              onChange={(event) => applyProfile({ ...profile, grade: Number(event.target.value) })}>
              {grades.slice(0, undergraduateYears(profileMajor?.duration_years)).map((grade, index) => <option value={index + 1} key={grade}>{grade}</option>)}
            </select>
          </div>
          <GoalChecks goals={profile.goals} competition={profile.competition}
            onChange={(goals, competition) => applyProfile({ ...profile, goals, competition })} />
        </fieldset>
        <button className="studio-primary" type="button" onClick={() => setEditProfile(false)}>完成</button>
      </div>
    </Modal>
    {correction && <CorrectionDialog initial={correction} majorNames={new Set(catalog.data?.majors.map((row) => row.major_name))}
      onClose={() => setCorrection(undefined)} />}
    </BookmarkContext.Provider>
  </CorrectionContext.Provider>
    </CompareContext.Provider>
  </AchievementContext.Provider>;
}

function CorrectionDialog({ initial, onClose, majorNames }: { initial: CorrectionTarget; onClose: () => void; majorNames: ReadonlySet<string> }) {
  const [target, setTarget] = useState(initial);
  const [description, setDescription] = useState("");
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState(false);
  const [ticket, setTicket] = useState("");
  const [feedback, setFeedback] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !description.trim() || !target.id.trim()) return;
    const prepared = sanitizeCorrection({ target_type: target.type, target_id: target.id,
      issue_description: description, suggested_source_url: source }, majorNames);
    if (prepared.invalidUrl) {
      setError("请填写有效的 HTTP 或 HTTPS 来源链接。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await api.submitCorrection({ ...prepared.fields, target_type: target.type }, prepared.passed);
      if (result.status !== "recorded") {
        setError(result.message);
        return;
      }
      setTicket(result.ticket_id);
      setFeedback(result.message + (result.guardrail_passed ? "" : " 已脱敏反馈中的敏感内容。"));
    } catch (cause) {
      setError(requestError(cause));
    } finally {
      setBusy(false);
    }
  }

  return <Modal open onClose={onClose} label="提交数据纠错">
    <div className="section-bar"><h2 className="section-title">提交数据纠错</h2>
      <button className="studio-button" type="button" aria-label="关闭纠错弹窗" onClick={onClose}><X size={17} /></button>
    </div>
    {ticket ? <div className="space-y-3 p-5 text-sm" role="status">
      <p className="font-semibold text-pine">已记录纠错反馈</p>
      <p>{feedback}</p>
      <p className="break-all">反馈编号 <span className="font-mono">{ticket}</span></p>
      <button type="button" className="studio-button" onClick={onClose}>完成</button>
    </div> : <form onSubmit={submit} className="space-y-3 p-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">条目类型<select className="studio-input mt-1 w-full" value={target.type}
          onChange={(event) => setTarget({ ...target, type: event.target.value as CorrectionTarget["type"] })}>
          <option value="major">培养方案</option><option value="lab">课题组</option><option value="outlet">就业路线</option>
          <option value="competition">竞赛</option><option value="policy">政策</option><option value="other">其他</option>
        </select></label>
        <label className="text-sm">条目名称或编号<input className="studio-input mt-1 w-full" required maxLength={150} value={target.id}
          onChange={(event) => setTarget({ ...target, id: event.target.value })} /></label>
      </div>
      <label className="block text-sm">问题描述<textarea className="studio-input mt-1 min-h-24 w-full" required maxLength={1500}
        placeholder="说明需要核对的内容与建议改法" value={description} onChange={(event) => setDescription(event.target.value)} /></label>
      <label className="block text-sm">建议来源链接（可选）<input className="studio-input mt-1 w-full" type="url" maxLength={2083}
        placeholder="https://…" value={source} onChange={(event) => setSource(event.target.value)} /></label>
      {error && <Failure message={error} />}
      <button type="submit" className="studio-primary" disabled={busy || !target.id.trim() || !description.trim()}>{busy ? "提交中…" : "提交纠错"}</button>
    </form>}
  </Modal>;
}
