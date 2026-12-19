"use client";

import { useRef, useState, type FormEvent } from "react";
import dynamic from "next/dynamic";
import {
  BookOpenCheck, ChevronDown, ChevronRight, CircleHelp, FlaskConical, GitFork, GraduationCap,
  Landmark, ListChecks, Route, ShieldCheck, Sparkles, Trophy, X,
} from "lucide-react";
import { ApiError, api } from "@/lib/api";
import {
  goalLabels, grades, httpUrl, majorName, offlineModel, planProfileKey, presets, requestError, safeStudentText,
  useRemote, useStoredState, type Profile, type SavedPlan,
} from "@/lib/workspace";
import type { PlannerResponse } from "@/types/api";
import { AdvisorChatDrawer } from "./AdvisorChatDrawer";
import { CourseDagView } from "./CourseDagView";
import { CorrectionContext, disclaimer, Failure, GoalChecks, Loading, MajorSelect, Modal, type CorrectionTarget } from "./WorkspaceUI";

const CounselorDashboardView = dynamic(() => import("./CounselorDashboardView").then((module) => module.CounselorDashboardView), {
  loading: () => <Loading label="正在打开辅导员脱敏看板…" />,
});
const loadingView = () => <Loading />;
const ResearchLabsView = dynamic(() => import("./ResearchLabsView").then((module) => module.ResearchLabsView), { loading: loadingView });
const CareerRoadmapsView = dynamic(() => import("./CareerRoadmapsView").then((module) => module.CareerRoadmapsView), { loading: loadingView });
const CompetitionsView = dynamic(() => import("./CompetitionsView").then((module) => module.CompetitionsView), { loading: loadingView });
const PoliciesHubView = dynamic(() => import("./PoliciesHubView").then((module) => module.PoliciesHubView), { loading: loadingView });
const PlannerView = dynamic(() => import("./PlannerView").then((module) => module.PlannerView), { loading: loadingView });

const navigation = [
  { id: "courses", title: "学业与课程图谱", icon: GitFork },
  { id: "labs", title: "苏大科研课题组", icon: FlaskConical },
  { id: "career", title: "就业能力路线", icon: Route },
  { id: "competitions", title: "竞赛含金量分档", icon: Trophy },
  { id: "policies", title: "保研奖助与双创", icon: BookOpenCheck },
  { id: "planner", title: "三层行动计划", icon: ListChecks },
] as const;
type View = (typeof navigation)[number]["id"];
const blankTarget: CorrectionTarget = { type: "other", id: "" };
type PlanMode = "generate" | "adjust";
type PlanRequestState = { busy?: PlanMode; error?: string };
type PlanInstruction = { text: string; requestText?: string };

export function WorkspaceShell() {
  const [profile, setProfile] = useStoredState<Profile>("soopath-profile", presets[0].profile);
  const [completedMap, setCompletedMap, ready] = useStoredState<Record<string, string[]>>("soopath-completed-courses", {});
  const [view, setView] = useState<View>("courses");
  const [counselor, setCounselor] = useState(false);
  const [editProfile, setEditProfile] = useState(false);
  const [chat, setChat] = useState(false);
  const [instructions, setInstructions] = useState<Record<string, PlanInstruction | undefined>>({});
  const [plans, setPlans, plansReady] = useStoredState<Record<string, SavedPlan>>("soopath-plans", {});
  const [defaultHours, , defaultHoursReady] = useStoredState<number>("soopath-plan-hours", 14);
  const [planHours, setPlanHours, planHoursReady] = useStoredState<Record<string, number>>("soopath-plan-hours-by-profile", {});
  const [planRequests, setPlanRequests] = useState<Record<string, PlanRequestState>>({});
  const requestVersions = useRef(new Map<string, number>());
  const nextVersion = useRef(0);
  const [correction, setCorrection] = useState<CorrectionTarget>();
  const completed = completedMap[profile.major] ?? [];
  const majorPlan = useRemote(profile.major, () => api.getMajorPlan(profile.major), !counselor && (view === "planner" || view === "labs"));
  const completedCourses = majorPlan.data?.courses.filter((item) => completed.includes(item.course_id)) ?? [];
  const skills = Array.from(new Set(completedCourses.flatMap((item) => item.skills_gained)));
  const profileContext = `${profile.major}-${profile.grade}`;
  const profileKey = planProfileKey(profile);
  const savedPlan = plans[profileKey];
  const instruction = instructions[profileKey];
  const hours = planHours[profileKey] ?? defaultHours;
  const plannerReady = plansReady && defaultHoursReady && planHoursReady && ready;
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

  function setInstruction(text: string, requestText?: string) {
    const draft = { text, requestText };
    setInstructions((previous) => ({ ...previous, [profileKey]: draft }));
    return draft;
  }

  async function runPlanRequest(mode: PlanMode, model: string, available: number, load: () => Promise<PlannerResponse>,
                                consumed?: PlanInstruction) {
    if (!plannerReady || requestVersions.current.has(profileKey)) return;
    const version = ++nextVersion.current;
    requestVersions.current.set(profileKey, version);
    setPlanRequests((previous) => ({ ...previous, [profileKey]: { busy: mode } }));
    try {
      if (model === offlineModel && (await api.health()).llm_mode !== "offline") {
        throw new ApiError(409, "当前后端处于在线模式。请选择服务默认或官方模型，或将后端切换为离线模式。");
      }
      const result = await load();
      if (requestVersions.current.get(profileKey) !== version) return;
      setPlans((previous) => {
        const changes = mode === "adjust" ? previous[profileKey]?.changes ?? [] : [];
        return { ...previous, [profileKey]: {
          plan: result, changes: [...changes, result.advisor_reply].filter(Boolean).slice(-5),
          warningCap: Math.min(available, 18),
        } };
      });
      if (mode === "adjust") {
        setPlanHours((previous) => ({ ...previous, [profileKey]: available }));
        setInstructions((previous) => previous[profileKey] === consumed
          ? { ...previous, [profileKey]: undefined } : previous);
      }
      setPlanRequests((previous) => ({ ...previous, [profileKey]: {} }));
    } catch (cause) {
      if (requestVersions.current.get(profileKey) === version) {
        setPlanRequests((previous) => ({ ...previous, [profileKey]: { error: requestError(cause) } }));
      }
    } finally {
      if (requestVersions.current.get(profileKey) === version) requestVersions.current.delete(profileKey);
    }
  }

  function generatePlan(model: string, competitionId?: string, outletId?: string) {
    return runPlanRequest("generate", model, hours, () => api.generatePlan({
      major_id: profile.major, grade: profile.grade, goals: profile.goals, current_skills: skills,
      weekly_available_hours: hours, model_name: model || undefined,
      target_comp_ids: competitionId ? [competitionId] : [], target_outlet_id: outletId,
    }));
  }

  function adjustPlan(model: string, example?: string) {
    const draft = example ? setInstruction(example) : instruction;
    if (!savedPlan || !draft?.text.trim()) return;
    const limit = draft.text.match(/(?:不超过|上限(?:为|设为)?|最多|控制在|调到|降到)\s*(?:每周\s*)?(\d+(?:\.\d+)?)\s*(?:小时|h)/i);
    const requested = limit ? Number(limit[1]) : hours;
    const available = Number.isInteger(requested) && requested >= 6 && requested <= 30 ? Math.min(hours, requested) : hours;
    return runPlanRequest("adjust", model, available, () => api.adjustPlan({
      plan_id: savedPlan.plan.plan_id, current_tasks: savedPlan.plan.tasks, instruction: (draft.requestText ?? draft.text).trim(),
      weekly_available_hours: available, model_name: model || undefined,
    }), draft);
  }

  function toggleTask(taskId: string) {
    if (requestVersions.current.has(profileKey)) return;
    setPlans((previous) => {
      const saved = previous[profileKey];
      if (!saved) return previous;
      const tasks = saved.plan.tasks.map((task) => task.task_id === taskId ? { ...task, completed: !task.completed } : task);
      const weekly = tasks.filter((task) => task.horizon === "week" && !task.completed)
        .reduce((sum, task) => sum + task.estimated_hours, 0);
      return { ...previous, [profileKey]: { ...saved, plan: {
        ...saved.plan, tasks, weekly_planned_hours: Math.round(weekly * 100) / 100, overload_warning: null,
      } } };
    });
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
        <button type="button" className="studio-primary whitespace-nowrap" aria-haspopup="dialog" onClick={() => setChat(true)}>
          <Sparkles size={16} /> AI 东吴参谋
        </button>
      </div>
    </header>
    <div className={counselor ? "workspace-layout counselor-layout" : "workspace-layout"}>
      {!counselor && <aside className="workspace-sidebar">
        <div className="sidebar-heading">学生工作台</div>
        <nav aria-label="工作台导航">
          {navigation.map(({ id, title, icon: Icon }) => <button type="button" key={id} aria-current={view === id ? "page" : undefined}
            onClick={() => setView(id)}>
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
        {counselor ? <CounselorDashboardView /> : <>
          {view === "courses" && (ready ? <CourseDagView key={profileContext} profile={profile} completed={completed} onToggle={toggleCourse} />
            : <Loading label="正在恢复本地选课进度…" />)}
          {view === "labs" && <ResearchLabsView key={profileContext} profile={profile} skills={skills} courses={completedCourses.map((item) => item.name)}
            profileReady={profileDataReady} profileError={majorPlan.error} retryProfile={majorPlan.retry} />}
          {view === "career" && <CareerRoadmapsView key={profileContext} profile={profile} />}
          {view === "competitions" && <CompetitionsView />}
          {view === "policies" && <PoliciesHubView />}
          {view === "planner" && <PlannerView key={profileKey} profile={profile} onChange={applyProfile}
            provenance={majorPlan.data} saved={savedPlan} ready={plannerReady} hours={hours}
            setHours={(value) => setPlanHours((previous) => ({ ...previous, [profileKey]: value }))}
            instruction={instruction?.text ?? ""} setInstruction={setInstruction}
            busy={planRequests[profileKey]?.busy} error={planRequests[profileKey]?.error}
            generatePlan={generatePlan} adjustPlan={adjustPlan} toggleTask={toggleTask} />}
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
    <AdvisorChatDrawer key={counselor ? "counselor" : profileKey} open={chat} onClose={() => setChat(false)}
      profile={counselor ? presets[0].profile : profile} onPlan={counselor ? undefined : (value) => {
        setInstruction(safeStudentText(value), value); setView("planner"); setChat(false);
      }} />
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
