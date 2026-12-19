"use client";

import { useState, type FormEvent } from "react";
import dynamic from "next/dynamic";
import {
  BookOpenCheck, ChevronDown, ChevronRight, CircleHelp, FlaskConical, GitFork, GraduationCap,
  Compass, Landmark, MessageSquare, ShieldCheck, Sparkles, Trophy, X,
} from "lucide-react";
import { api } from "@/lib/api";
import {
  goalLabels, grades, httpUrl, majorName, presets, requestError,
  useRemote, useStoredState, type Profile,
} from "@/lib/workspace";
import type { PolicyTab } from "@/types/api";
import { ConversationalHubView, type ChatPrompt, type ResourceTarget } from "./ConversationalHubView";
import { CourseDagView } from "./CourseDagView";
import { CorrectionContext, disclaimer, Failure, GoalChecks, Loading, MajorSelect, Modal, type CorrectionTarget } from "./WorkspaceUI";

const CounselorDashboardView = dynamic(() => import("./CounselorDashboardView").then((module) => module.CounselorDashboardView), {
  loading: () => <Loading label="正在打开辅导员脱敏看板…" />,
});
const loadingView = () => <Loading />;
const ResearchLabsView = dynamic(() => import("./ResearchLabsView").then((module) => module.ResearchLabsView), { loading: loadingView });
const DirectionsCatalogView = dynamic(() => import("./DirectionsCatalogView").then((module) => module.DirectionsCatalogView), { loading: loadingView });
const CompetitionsView = dynamic(() => import("./CompetitionsView").then((module) => module.CompetitionsView), { loading: loadingView });
const PoliciesHubView = dynamic(() => import("./PoliciesHubView").then((module) => module.PoliciesHubView), { loading: loadingView });
const navigation = [
  { id: "chat", title: "对话参谋中心", icon: MessageSquare },
  { id: "directions", title: "全景方向与技能", icon: Compass },
  { id: "labs", title: "全校科研课题组", icon: FlaskConical },
  { id: "competitions", title: "最全竞赛分档库", icon: Trophy },
  { id: "courses", title: "学业与课程图谱", icon: GitFork },
  { id: "policies", title: "全量升学与校园政策", icon: BookOpenCheck },
] as const;
type View = (typeof navigation)[number]["id"];
const blankTarget: CorrectionTarget = { type: "other", id: "" };

export function WorkspaceShell() {
  const [profile, setProfile] = useStoredState<Profile>("soopath-profile", presets[0].profile);
  const [completedMap, setCompletedMap, ready] = useStoredState<Record<string, string[]>>("soopath-completed-courses", {});
  const [view, setView] = useState<View>("chat");
  const [counselor, setCounselor] = useState(false);
  const [editProfile, setEditProfile] = useState(false);
  const [prompt, setPrompt] = useState<ChatPrompt>();
  const [target, setTarget] = useState<ResourceTarget>();
  const [context, setContext] = useState("");
  const [correction, setCorrection] = useState<CorrectionTarget>();
  const completed = completedMap[profile.major] ?? [];
  const majorPlan = useRemote(profile.major, () => api.getMajorPlan(profile.major), !counselor && view === "labs");
  const completedCourses = majorPlan.data?.courses.filter((item) => completed.includes(item.course_id)) ?? [];
  const skills = Array.from(new Set(completedCourses.flatMap((item) => item.skills_gained)));
  const profileContext = String(profile.major) + "-" + profile.grade;
  const targetId = target?.view === view ? target?.id : undefined;
  const profileDataReady = ready && Boolean(majorPlan.data);
  const preset = presets.find((item) => item.profile.major === profile.major && item.profile.grade === profile.grade &&
    item.profile.direction === profile.direction && item.profile.competition === profile.competition &&
    item.profile.goals.length === profile.goals.length && item.profile.goals.every((goal) => profile.goals.includes(goal)));

  function toggleCourse(id: string) {
    setCompletedMap((previous) => {
      const courses = previous[profile.major] ?? [];
      return { ...previous, [profile.major]: courses.includes(id) ? courses.filter((course) => course !== id) : [...courses, id] };
    });
  }

  function applyProfile(next: Profile) {
    setProfile(next);
  }

  function navigate(next: View, resource?: ResourceTarget) {
    setContext("");
    setTarget(resource);
    setView(next);
    if (next !== view) window.scrollTo(0, 0);
  }

  function ask(text: string, send = false) {
    setPrompt({ text, send });
    navigate("chat");
  }

  function askAboutPage() {
    const title = context || (view === "courses" ? majorName(profile.major) + "培养方案"
      : navigation.find((item) => item.id === view)?.title);
    ask(title ? "关于「" + title + "」，我想了解" : "");
  }

  return <CorrectionContext.Provider value={(target = blankTarget) => setCorrection(target)}>
    <a className="skip-link" href="#workspace-main">跳到主工作区</a>
    <header className="workspace-top">
      <div className="brand-lockup"><span className="brand-symbol"><Landmark size={22} strokeWidth={1.8} /></span>
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-base font-semibold tracking-tight">东吴学途参谋</span>
          <span className="brand-school">· 苏州大学</span>
        </div>
      </div>
      <div className="top-tools">
        {!counselor && <button type="button" className="studio-button profile-trigger" onClick={() => setEditProfile(true)}
          aria-label="切换学生画像" aria-haspopup="dialog"><GraduationCap size={17} className="shrink-0 text-lake" />
          <span>{grades[profile.grade - 1]} · {majorName(profile.major)}</span><ChevronDown size={14} className="ml-auto shrink-0 text-ink-muted" />
        </button>}
        <div className="role-switch" role="group" aria-label="工作台权限视图">
          <button type="button" aria-pressed={!counselor} onClick={() => setCounselor(false)}>学生端</button>
          <button type="button" aria-pressed={counselor} onClick={() => setCounselor(true)}>辅导员脱敏看板</button>
        </div>
        {!counselor && view !== "chat" && <button type="button" className="studio-button whitespace-nowrap" onClick={askAboutPage}>
          <Sparkles size={16} className="text-dongwu" /> 去问 AI 参谋
        </button>}
      </div>
    </header>
    <div className={counselor ? "workspace-layout counselor-layout" : "workspace-layout"}>
      {!counselor && <aside className="workspace-sidebar">
        <div className="sidebar-heading">学生工作台</div>
        <nav aria-label="工作台导航">
          {navigation.map(({ id, title, icon: Icon }) => <button type="button" key={id} aria-current={view === id ? "page" : undefined}
            onClick={() => { if (view !== id) navigate(id); }}>
            <Icon size={17} className="shrink-0" /><span>{title}</span><ChevronRight size={13} className="nav-arrow" />
          </button>)}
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
      </aside>}
      <main className="workspace-main" id="workspace-main" tabIndex={-1}>
        <ConversationalHubView profile={profile} active={!counselor && view === "chat"} prompt={prompt}
          onOpen={(resource) => navigate(resource.view, resource)} />
        {counselor ? <CounselorDashboardView /> : <>
          {view === "directions" && <DirectionsCatalogView initialId={targetId} key={targetId ?? "directions"}
            onContext={setContext} onOpen={(resource) => navigate(resource.view, resource)} onAsk={(text) => ask(text, true)} />}
          {view === "courses" && (ready ? <CourseDagView key={profileContext} profile={profile} completed={completed} onToggle={toggleCourse} />
            : <Loading label="正在恢复本地选课进度…" />)}
          {view === "labs" && <ResearchLabsView key={profileContext + (targetId ?? "")} profile={profile} skills={skills}
            courses={completedCourses.map((item) => item.name)} initialId={targetId} onContext={setContext}
            profileReady={profileDataReady} profileError={majorPlan.error} retryProfile={majorPlan.retry} />}
          {view === "competitions" && <CompetitionsView key={targetId ?? "competitions"} initialId={targetId} onContext={setContext} />}
          {view === "policies" && <PoliciesHubView key={targetId ?? "policies"} initialTab={targetId as PolicyTab | undefined} onContext={setContext} />}
        </>}
      </main>
    </div>
    <footer className="workspace-footer">
      <span className="flex items-start gap-2"><ShieldCheck size={16} className="mt-0.5 shrink-0 text-pine" />{disclaimer}</span>
      <button type="button" className="text-link inline-flex shrink-0 items-center gap-1" onClick={() => setCorrection(blankTarget)}>
        <CircleHelp size={15} /> 提交数据纠错
      </button>
    </footer>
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
            <MajorSelect value={profile.major} onChange={(major) => applyProfile({ ...profile, major, direction: undefined })} />
            <select className="studio-input" aria-label="年级" value={profile.grade}
              onChange={(event) => applyProfile({ ...profile, grade: Number(event.target.value) })}>
              {grades.map((grade, index) => <option value={index + 1} key={grade}>{grade}</option>)}
            </select>
          </div>
          <GoalChecks goals={profile.goals} competition={profile.competition}
            onChange={(goals, competition) => applyProfile({ ...profile, goals, competition })} />
        </fieldset>
        <button className="studio-primary" type="button" onClick={() => setEditProfile(false)}>完成</button>
      </div>
    </Modal>
    {correction && <CorrectionDialog initial={correction} onClose={() => setCorrection(undefined)} />}
  </CorrectionContext.Provider>;
}

function CorrectionDialog({ initial, onClose }: { initial: CorrectionTarget; onClose: () => void }) {
  const [target, setTarget] = useState(initial);
  const [description, setDescription] = useState("");
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState(false);
  const [ticket, setTicket] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !description.trim() || !target.id.trim()) return;
    if (source.trim() && !httpUrl(source.trim())) {
      setError("请填写以 https:// 或 http:// 开头的来源链接。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await api.submitCorrection({
        target_type: target.type, target_id: target.id.trim(), issue_description: description.trim(),
        suggested_source_url: source.trim(),
      });
      setTicket(result.ticket_id);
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
      <label className="block text-sm">建议来源链接（可选）<input className="studio-input mt-1 w-full" type="url"
        placeholder="https://…" value={source} onChange={(event) => setSource(event.target.value)} /></label>
      {error && <Failure message={error} />}
      <button type="submit" className="studio-primary" disabled={busy || !target.id.trim() || !description.trim()}>{busy ? "提交中…" : "提交纠错"}</button>
    </form>}
  </Modal>;
}
