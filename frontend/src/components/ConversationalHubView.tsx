"use client";

import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import dynamic from "next/dynamic";
import { ArrowRight, CheckCircle2, Layers, Send, ShieldCheck, Sparkles, Workflow } from "lucide-react";
import { api } from "@/lib/api";
import { advisorContext, advisorText, assistantHistory, profileLabel, profileLines, reportMemory } from "@/lib/advisorPresentation";
import { enhanceReplyWithLlm, explicitOffline } from "@/lib/llmClient";
import { goalLabels, grades, requestError, undergraduateYears, useRemote, type Profile } from "@/lib/workspace";
import type {
  AdvisorChatResponse, AdvisorIntake, AdvisorInterviewResponse, AgentTurnRequest, AgentTurnResponse,
  CompetitionItem, FollowUpOption, GoalType, SessionMemoryState,
} from "@/types/api";
import { ContextQuestions, ConversationMemory, FilterableChoiceGroup, LlmEngineBar, ReportBanner } from "./AdvisorInsights";
import { AgentTracePanel } from "./AgentTracePanel";
import { AgentAnswer, DecisionTradeoffCards } from "./DecisionTradeoffCards";
import { FollowUpCardGroup } from "./FollowUpCardGroup";
import { Failure, Loading, MajorPicker, PageHeading } from "./WorkspaceUI";
import { ActionArtifactCards } from "./advisor/ActionArtifactCards";

const PersonaQuizLoader = dynamic(() => import("./PersonaQuiz").then((m) => m.PersonaQuizLoader), {
  ssr: false,
  loading: () => <Loading label="正在加载人格破冰盲盒…" />,
});
import {
  ActiveConstraintsBar, clearAllConstraintsFromMemory, removeConstraintFromMemory, type ConstraintRemoval,
} from "./advisor/ActiveConstraintsBar";
import {
  AdvisorWelcomeSection, DirectionPicker, LabCompareTray, Reply, SkillGapSummary, SkillRadar, catalogTarget, policyTarget,
} from "./advisor/AdvisorReplySection";
import { DynamicChipsPanel, DynamicGuideBar } from "./advisor/DynamicGuideBar";
import { directionQuestion, ResourceButton, Tier, type ChatPrompt, type ResourceTarget } from "./shared/NavigationUI";

export {
  directionQuestion, ResourceButton, Tier, policyTarget, catalogTarget, Reply, SkillRadar, SkillGapSummary, DirectionPicker,
  type ChatPrompt, type ResourceTarget,
};

type Slot = AgentTurnRequest["target_slot"];
type TurnOptions = { option?: FollowUpOption; skip?: boolean; target?: Slot; selectedCandidateId?: string };
type Turn = TurnOptions & {
  question: string; routingEpoch?: number; profileKey: string;
  answer?: AdvisorChatResponse; agent?: AgentTurnResponse; error?: string;
};
const openingIntake: AdvisorIntake = { step: 1, primary_goals: [], interest_areas: [], skill_level: "", extra_notes: "" };
const steps = ["学籍起点", "毕业主线", "已会技能", "兴趣方式", "节奏关切", "自由倾诉"];
const stepFields = [["grade"], ["primary_goals", "excluded_preferences"], ["known_skills", "prior_achievements", "skill_level"],
  ["work_styles", "interest_areas", "skill_level"], ["academic_pace", "weekly_hours", "special_concerns"], ["interview_scenarios"]];
const multiFields = ["primary_goals", "interest_areas", "known_skills", "prior_achievements", "excluded_preferences",
  "work_styles", "special_concerns"] as const;
const fieldTitles: Record<string, string> = {
  grade: "年级", primary_goals: "毕业后想走哪条路", excluded_preferences: "不想做的方向（可选，AI 会自动规避）",
  known_skills: "本专业/学科常见技能速选", prior_achievements: "已有证书、项目或校园经历",
  work_styles: "喜欢怎么做事", interest_areas: "感兴趣的方向", skill_level: "目前基础",
  academic_pace: "学业节奏", weekly_hours: "每周可用的课外时间", special_concerns: "想优先了解的事项",
  interview_scenarios: "快捷倾诉",
};
const levels = ["零基础", "有一些基础", "做过课程项目", "有实习或科研经验"];
const examples = [
  ["大二计科，想保研或者进组，会 Python，不想卷纯硬件", "刚入学，学的是新闻学"],
  ["想做产品经理，不想写代码", "想去苏州工业园区实习，家里预算有限"],
  ["我会一点 Excel 和 SQL，已过英语四级，想学大模型", "用过剪映和 PS，有校级比赛一等奖"],
  ["喜欢动手焊板子调电路", "想做独立游戏剧情策划，喜欢剪视频"],
  ["想稳住绩点，每天1小时，关心助学金", "每周5小时，想了解入党和征兵"],
  ["挂科后怎么补救，考研还是找工作？", "想在上海实习，也想了解苏大考 408 的专业"],
];
const dimensions = [
  ["primary_goals", "主线", "red"], ["excluded_preferences", "规避", "gold"],
  ["known_skills", "已会", "green"], ["prior_achievements", "成果", "gold"],
  ["interest_areas", "兴趣", "blue"], ["work_styles", "方式", "blue"], ["skill_level", "基础", "green"],
  ["academic_pace", "节奏", "paper"], ["weekly_hours", "每周", "paper"], ["special_concerns", "关切", "red"],
] as const;

const competitionBookmark = (row: Pick<CompetitionItem, "comp_id" | "name" | "tier">) =>
  ({ type: "competition", id: row.comp_id, title: row.name, tier: row.tier, subtitle: row.tier } as const);

function withoutNote(intake: AdvisorIntake, key: string) {
  const notes = { ...intake.step_notes };
  const joined = () => Array.from(new Set(Object.values(notes))).join("。");
  const previous = joined();
  const prefix = previous && intake.extra_notes.endsWith(previous)
    ? intake.extra_notes.slice(0, -previous.length).replace(/。$/, "") : intake.extra_notes;
  delete notes[key];
  return { ...intake, step_notes: notes, extra_notes: [prefix, joined()].filter(Boolean).join("。") };
}

function stepExamplesFor(step: number, majorName?: string): string[] {
  if (!majorName || step === 1) return examples[step - 1];
  if (step === 2) return [`${majorName}想直接找对口实习/工作，不想高强度卷纯硬件`, `${majorName}想冲保研进组，家里预算有限`];
  if (step === 3) return [`我会一点${majorName}基础工具和数据分析，已过英语四级，想学 AI 应用`, `做过${majorName}课程项目，拿过校级比赛奖项`];
  if (step === 4) return [`想把${majorName}和深度学习/大模型 Agent 结合做项目`, `喜欢数据分析或内容表达，想看跨界出路`];
  if (step === 5) return [`想稳住${majorName}核心课绩点，每天 1 小时，关心助学金`, `每周 5 小时，想了解入党和征兵政策`];
  return [`${majorName}挂科后怎么补救，考研还是直接找实习？`, `想在苏州工业园区或上海找${majorName}相关实习，如何选课题组？`];
}

function profileKeyFor(profile: Profile) {
  return JSON.stringify([profile.major, profile.grade, profile.goals, profile.knownSkills, profile.direction, profile.interviewContext]);
}

export function ConversationalHubView({ profile, profileSession, active, prompt, onOpen, onProfile, onGuideProfile, onPersona, onDiagnosis, onReading,
  defaultMode = "interview", agentEnabled = false, interviewLabel = "引导式诊断访谈（推荐）",
  completedCourseIds, completedCourseNames, onToggleCompletedCourse, onMatchedCompetitions }: {
  defaultMode?: "interview" | "chat";
  agentEnabled?: boolean;
  profile: Profile;
  active: boolean;
  prompt?: ChatPrompt;
  onOpen: (target: ResourceTarget) => void;
  onProfile: (next: Profile) => void;
  onGuideProfile?: (next: Profile) => void;
  onPersona?: (text: string) => void;
  onDiagnosis?: () => void;
  onReading?: (reading: boolean) => void;
  interviewLabel?: string;
  profileSession?: RefObject<number>;
  onMatchedCompetitions?: (ids: string[]) => void;
  completedCourseIds?: string[];
  completedCourseNames?: string[];
  onToggleCompletedCourse?: (courseId: string, majorId?: string) => void;
}) {
  const [mode, setMode] = useState<"interview" | "quiz" | "chat">(defaultMode);
  const [guideMode, setGuideMode] = useState(false);
  const [memoryOverride, setMemoryOverride] = useState<{ profileKey: string; memory: SessionMemoryState } | null>(null);
  const [intake, setIntake] = useState<AdvisorIntake>(openingIntake);
  const [interview, setInterview] = useState<AdvisorInterviewResponse>();
  useEffect(() => { if (interview?.completed) onDiagnosis?.(); }, [interview?.completed, onDiagnosis]);
  const [stepReplies, setStepReplies] = useState<Record<number, AdvisorInterviewResponse>>({});
  const [showDirections, setShowDirections] = useState(false);
  const [supplement, setSupplement] = useState("");
  const drafts = useRef<Record<number, string>>({});
  const [updates, setUpdates] = useState<string[]>([]);
  const [visited, setVisited] = useState(1);
  const interviewTop = useRef<HTMLElement>(null);
  const [interviewBusy, setInterviewBusy] = useState(false);
  const [interviewError, setInterviewError] = useState("");
  const [interviewRedacted, setInterviewRedacted] = useState(false);
  const opening = useRemote("interview-opening", () => api.advisorInterview({ protocol_version: 5 }), active && mode === "interview" && !interview);
  const profileCatalog = useRemote("interview-majors", () => api.getMajorsCatalog(), active);
  const [sessionTurns, setTurns] = useState<Turn[]>([]);
  const currentProfileKey = profileKeyFor(profile);
  const turns = sessionTurns.filter(turn => turn.profileKey === currentProfileKey);
  const latestMatches = turns.findLast(t => t.agent?.recommended_competitions?.length)?.agent?.recommended_competitions;
  useEffect(() => {
    onMatchedCompetitions?.(latestMatches?.map(c => c.comp_id) ?? []);
  }, [latestMatches, onMatchedCompetitions]);
  const reportSeed = useRef<{ key: string; memory: SessionMemoryState } | null>(null);
  useEffect(() => { onReading?.(active); }, [active, onReading]);
  const [draft, setDraft] = useState("");
  const [queue, setQueue] = useState<ChatPrompt>();
  const draftCandidate = useRef<string>();
  const [busy, setBusy] = useState(false);
  const [redacted, setRedacted] = useState(false);
  const chatRequest = useRef<AbortController | null>(null);
  const interviewRequest = useRef<AbortController | null>(null);
  const requestVersion = useRef(0);
  const routingEpoch = useRef(0);
  const latestProfile = useRef(profile);
  useLayoutEffect(() => {
    if (latestProfile.current.major !== profile.major) resetMajorSession();
    latestProfile.current = profile;
  }, [profile]);
  useLayoutEffect(() => () => {
    requestVersion.current++;
    chatRequest.current?.abort();
    interviewRequest.current?.abort();
  }, []);
  const composer = useRef<HTMLTextAreaElement>(null);
  const latest = useRef<HTMLElement>(null);
  const intro = stepReplies[intake.step] ?? (interview?.intake.step === intake.step ? interview : undefined) ?? opening.data;
  const selectedMajor = profileCatalog.data?.majors.find((row) => row.major_id === intake.major_id);
  const gradeOptions = grades.slice(0, undergraduateYears(selectedMajor?.duration_years))
    .map((label, index) => ({ value: String(index + 1), label }));
  const quickOptions: AdvisorInterviewResponse["quick_options"] = intake.step === 1 ? { grade: gradeOptions } :
    { skill_level: levels.map((value) => ({ value, label: value })), ...intro?.quick_options };

  function goToStep(step: number, next = intake) {
    if (interviewBusy || step > visited || step < 1) return;
    if (!interview?.completed && step !== intake.step) drafts.current[intake.step] = supplement;
    setIntake({ ...next, step });
    setInterview(stepReplies[step]);
    setSupplement(drafts.current[step] ?? next.step_notes?.[String(step)] ?? "");
    setInterviewError(""); setUpdates([]); setInterviewRedacted(false); setShowDirections(false);
    interviewTop.current?.scrollIntoView({ block: "start" });
  }

  function revise(next: AdvisorIntake, step = intake.step) {
    if (interview?.completed || step !== intake.step) goToStep(step, next);
    else setIntake(next);
    setUpdates([]);
  }

  async function submitInterview(generate = false) {
    if (interviewBusy) return;
    const version = requestVersion.current;
    interviewRequest.current?.abort();
    const controller = interviewRequest.current = new AbortController();
    const session = profileSession?.current;
    const isCurrent = () => !controller.signal.aborted && version === requestVersion.current && session === profileSession?.current;
    const clean = advisorText;
    const cleaned = clean(supplement.trim());
    const cleanList = (values: string[] = []) => values.map((value) => clean(value).slice(0, 100)).slice(0, 24);
    const previous = !cleaned && intake.step_notes?.[intake.step] ? withoutNote(intake, String(intake.step)) : intake;
    const safeIntake = {
      ...previous,
      step_notes: Object.fromEntries(Object.entries(previous.step_notes ?? {}).map(([key, value]) => [key, clean(value).slice(0, 1200)])),
      known_skills: cleanList(intake.known_skills ?? (intake.step === 3 ? profile.knownSkills : [])),
      prior_achievements: cleanList(intake.prior_achievements ?? (intake.step === 3 ? profile.priorAchievements : [])),
      work_styles: cleanList(intake.work_styles), excluded_preferences: cleanList(intake.excluded_preferences),
      special_concerns: cleanList(intake.special_concerns), extra_notes: clean(previous.extra_notes).slice(0, 9606),
      skill_level: clean(intake.skill_level).slice(0, 150),
      interest_areas: intake.interest_areas.map((interest) => clean(interest).slice(0, 100)),
    };
    setInterviewRedacted(cleaned !== supplement.trim());
    setInterviewBusy(true); setInterviewError("");
    try {
      let answer = await api.advisorInterview({ protocol_version: 5, intake: safeIntake, user_input: cleaned.slice(0, 1200), generate_now: generate }, controller.signal);
      if (!isCurrent()) return;
      if (answer.completed && (!answer.model_used || ["offline-deterministic-v2", "offline_hybrid"].includes(answer.model_used))) {
        const majorForLlm = answer.intake.major_id ?? latestProfile.current.major;
        const gradeForLlm = answer.intake.grade ?? latestProfile.current.grade;
        answer = await enhanceReplyWithLlm(
          cleaned || answer.intake.extra_notes || `${answer.intake.major_name ?? ""}全景学途规划`, answer,
          { ...latestProfile.current, major: majorForLlm, grade: gradeForLlm, knownSkills: answer.intake.known_skills }, controller.signal,
        );
        if (!isCurrent()) return;
      }
      setInterview(answer); setShowDirections(false);
      setStepReplies((prev) => ({ ...prev, ...(intro ? { [intake.step]: intro } : {}), ...(!answer.completed ? { [answer.intake.step]: answer } : {}) }));
      setVisited((value) => Math.max(value, answer.intake.step));
      setUpdates(answer.extracted_updates ?? []); setIntake(answer.intake);
      if (!answer.completed && answer.intake.step === intake.step) {
        setInterviewError(intake.step === 1 ? "请确认年级和目录中的本科专业。" : intake.step === 2
          ? "请选一个主线，或者选择「目前迷茫没想好」。" : "请选择已有技能、成果，或填写技能基础。");
      } else {
        delete drafts.current[intake.step];
        setSupplement(answer.completed ? "" : drafts.current[answer.intake.step] ?? answer.intake.step_notes?.[answer.intake.step] ?? "");
        interviewTop.current?.scrollIntoView({ block: "start" });
      }
      if (answer.intake.major_id && answer.intake.grade) {
        const collected = answer.intake;
        const goals = collected.primary_goals.filter((goal): goal is GoalType => Object.hasOwn(goalLabels, goal));
        const directions = answer.show_all_directions_picker ? [] : answer.recommended_directions.map((row) => row.name);
        const summary = [...profileLines(collected), directions.length ? "推荐方向 " + directions.join("、") : ""].filter(Boolean).join("\n");
        const current = latestProfile.current;
        const updated = {
          ...current, major: answer.intake.major_id, grade: answer.intake.grade, goals,
          direction: collected.interest_areas[0], interviewContext: clean(summary).slice(0, 6000),
          knownSkills: answer.completed ? cleanList(collected.known_skills) : current.knownSkills,
          priorAchievements: answer.completed ? cleanList(collected.prior_achievements) : current.priorAchievements,
        };
        if (answer.completed || current.major !== updated.major) {
          // An interview may establish a new major. Keep its own answers.
          latestProfile.current = updated;
          routingEpoch.current = 0;
          setMemoryOverride(null);
          chatRequest.current?.abort();
          draftCandidate.current = undefined;
          setTurns([]); setBusy(false); setQueue(undefined); setDraft("");
          reportSeed.current = answer.completed ? { key: profileKeyFor(updated), memory: reportMemory(answer) } : null;
        }
        onProfile(updated);
      }
    } catch (error) {
      if (isCurrent()) setInterviewError(requestError(error));
    } finally {
      if (isCurrent()) setInterviewBusy(false);
    }
  }

  function resetMajorSession() {
    clearSession();
    setIntake(openingIntake); setInterview(undefined); setStepReplies({}); setVisited(1);
    setSupplement(""); setInterviewError(""); setInterviewRedacted(false); setShowDirections(false);
    drafts.current = {}; setUpdates([]);
  }

  function changeGuideProfile(next: Profile) {
    if (next.major === profile.major) return onProfile(next);
    resetMajorSession();
    (onGuideProfile ?? onProfile)({ ...next, interviewContext: undefined, direction: undefined });
  }

  function askCandidate(text: string, candidateId?: string) {
    void send(text, { selectedCandidateId: candidateId });
  }

  function clearSession() {
    routingEpoch.current = 0;
    requestVersion.current++;
    chatRequest.current?.abort(); interviewRequest.current?.abort();
    reportSeed.current = null; setMemoryOverride(null);
    draftCandidate.current = undefined;
    setTurns([]); setDraft(""); setQueue(undefined); setRedacted(false);
    setBusy(false); setInterviewBusy(false); setMode("chat");
  }

  function newChat() {
    clearSession();
    composer.current?.focus();
  }

  async function send(raw: string, options: TurnOptions & { retry?: boolean; overrideMemory?: SessionMemoryState } = {}) {
    const { retry, option, skip = false, target, overrideMemory, selectedCandidateId } = options;
    const input = raw.trim();
    if (!input) return;
    chatRequest.current?.abort();
    const controller = chatRequest.current = new AbortController();
    const { signal } = controller;
    const version = requestVersion.current;
    const profileKey = currentProfileKey;
    const session = profileSession?.current;
    const epoch = routingEpoch.current;
    const isCurrent = () => !signal.aborted && version === requestVersion.current &&
      session === profileSession?.current && profileKey === profileKeyFor(latestProfile.current);
    const fromReport = mode === "interview" && interview?.completed;
    if (fromReport) setMode("chat");
    const seed = fromReport ? reportMemory(interview) :
      reportSeed.current?.key === profileKey ? reportSeed.current.memory : undefined;
    const cleaned = advisorText(input);
    const question = cleaned.slice(0, 1200);
    const prior = (fromReport ? [] : retry ? turns.slice(0, -1) : turns).filter(t => t.answer || t.error);
    draftCandidate.current = undefined;
    setRedacted(cleaned !== input); setDraft("");
    setTurns([...prior, { question, profileKey }]); setBusy(true);
    try {
      const payload = {
        major_id: profile.major, grade: profile.grade, goals: profile.goals, message: question,
        profile_context: epoch ? "" : advisorContext(profile),
        history: prior.filter(turn => turn.routingEpoch === epoch).flatMap((turn) => turn.answer ? [
          { role: "user" as const, content: advisorText(turn.question) },
          { role: "assistant" as const, content: assistantHistory(turn.answer) },
        ] : []).slice(-4),
      };
      if (fromReport || seed || (agentEnabled && mode === "chat")) {
        const last = prior.slice().reverse().find((t) => t.agent);
        const previous = last?.agent?.updated_memory;
        const patchedOverride = overrideMemory ?? (memoryOverride?.profileKey === profileKey ? memoryOverride.memory : undefined);
        const memory: SessionMemoryState = patchedOverride ?? previous ?? seed ?? {
          major_id: profile.major, grade: profile.grade, goals: profile.goals,
          known_skills: profile.knownSkills?.slice(0, 24) ?? [], interests: profile.direction ? [profile.direction] : [],
          asked_slots: [], skipped_slots: [], excluded_preferences: [], weekly_hours: "", academic_pace: "", special_concerns: [], clarify_rounds_used: 0,
        };
        const agent = await api.agentTurn({
          ...payload, major_id: selectedCandidateId ? profile.major : memory.major_id,
          grade: selectedCandidateId ? profile.grade : memory.grade ?? profile.grade, goals: memory.goals,
          ...(selectedCandidateId && { selected_candidate_id: selectedCandidateId }),
          session_memory: { ...memory, ...option?.slot_patch },
          selected_option_id: option?.option_id, target_slot: target, force_skip_clarify: skip,
          ...(completedCourseIds?.length ? { completed_course_ids: completedCourseIds } : {}),
          ...(guideMode ? { guide_mode: true } : {}),
        }, signal);
        if (!isCurrent()) return;
        setMemoryOverride(null);
        const answer: AdvisorChatResponse = { ...agent, suggested_actions: [], intent_mode: "general_guidance", show_all_directions_picker: false };
        setTurns([...prior, { question, agent, answer, profileKey, routingEpoch: epoch }]);
        return;
      }
      let answer = await api.advisorChat(payload, signal);
      if (!isCurrent()) return;
      const inferMajor = /课题组|进组|实验室/.test(question) && /专业|培养方案/.test(question) && /没想好|迷茫|会学|将学|未来/.test(question);
      if (!explicitOffline() && inferMajor && !answer.recommended_labs?.some((lab) => lab.match_mode === "undecided_major_infer")) {
        try {
          const ranked = await api.listLabs({ mode: "undecided_major_infer", major_id: profile.major });
          const colleges = new Set<string>();
          const labs = ranked.filter((lab) => { if (colleges.has(lab.college)) return false; colleges.add(lab.college); return true; }).slice(0, 4);
          if (labs.length) answer = { ...answer, recommended_labs: labs, reply: "下面是按本专业培养方案将学能力筛出的跨学院课题组。\n" + answer.reply };
        } catch {
          // Keep the advisor reply usable when the separate lab directory is unavailable.
        }
      }
      if (!agentEnabled || mode !== "chat") answer = await enhanceReplyWithLlm(question, answer, latestProfile.current, signal);
      if (isCurrent()) setTurns([...prior, { question, answer, profileKey, routingEpoch: epoch }]);
    } catch (error) {
      if (isCurrent()) setTurns([...prior, { question, option, skip, target, profileKey, selectedCandidateId,
        error: explicitOffline() ? "离线资料暂时无法加载，请重试。对话未发送到服务器。" : requestError(error) }]);
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    if (!prompt) return;
    draftCandidate.current = prompt.candidateId;
    if (prompt.interview) { setMode("interview"); return; }
    setMode("chat");
    if (prompt.send) setQueue(prompt);
    else { setDraft(prompt.text); requestAnimationFrame(() => composer.current?.focus()); }
  }, [prompt]);

  useEffect(() => {
    if (!active || !queue) return;
    setQueue(undefined);
    void send(queue.text, { selectedCandidateId: queue.candidateId });
    // The queue represents a single navigation action.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, queue]);

  useEffect(() => {
    if (active && busy) latest.current?.scrollIntoView({ block: "start" });
  }, [active, busy, turns.length]);

  const latestAgentMemory = turns.slice().reverse().find((t) => t.agent)?.agent?.updated_memory;
  const activeMemory = memoryOverride?.profileKey === currentProfileKey ? memoryOverride.memory : latestAgentMemory;
  const knownMajorIds = profileCatalog.data?.majors.map((row) => row.major_id) ?? [];

  function handleRemoveConstraint(removal: ConstraintRemoval) {
    if (!activeMemory || busy) return;
    routingEpoch.current++;
    const nextMemory = removeConstraintFromMemory(activeMemory, removal.kind, removal.value);
    setMemoryOverride({ profileKey: currentProfileKey, memory: nextMemory });
    if (removal.kind === "campus") {
      const terms = nextMemory.active_query_terms?.length ? nextMemory.active_query_terms.join(" ") : nextMemory.active_topic || "";
      if (terms) void send(`不限校区，全校范围重新查看 ${terms}`, { overrideMemory: nextMemory });
    } else if (removal.kind === "query_term" && nextMemory.active_query_terms?.length) {
      void send(`按剩余条件重新查看 ${nextMemory.active_query_terms.join(" ")}`, { overrideMemory: nextMemory });
    }
  }

  function handleClearAllConstraints() {
    if (!activeMemory || busy) return;
    routingEpoch.current++;
    setMemoryOverride({ profileKey: currentProfileKey, memory: clearAllConstraintsFromMemory(activeMemory) });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send(draft, { selectedCandidateId: draftCandidate.current });
  }

  return <div hidden={!active} className={active ? "hub-layout v10-view-stage" : "hub-layout"}>
    <PageHeading title={agentEnabled ? "东吴学途参谋" : "AI 引导访谈参谋"} description="从年级、专业和兴趣出发，制定课程、岗位、科研与升学计划。" />
    <dl className="knowledge-strip studio-panel">{[["143", "专业计分表"], ["1105", "苏大课题组"], ["306", "全专业岗位"],
      ["60", "全学科方向"], ["227", "研究生方向"], ["235", "实习企业"], ["14", "政策专题"]].map(([number, label]) =>
      <div key={label}><dt>{label}</dt><dd className="tabular-nums">{number}</dd></div>)}</dl>
    <LlmEngineBar />
    <nav className="section-tabs studio-panel" aria-label="参谋模式">
      {agentEnabled && <button type="button" aria-pressed={mode === "chat"} onClick={() => setMode("chat")}>自由多轮对话</button>}
      <button type="button" aria-pressed={mode === "interview"} onClick={() => setMode("interview")}>{interviewLabel}</button>
      <button type="button" aria-pressed={mode === "quiz"} onClick={() => setMode("quiz")}>30 秒人格盲盒破冰</button>
      {!agentEnabled && <button type="button" aria-pressed={mode === "chat"} onClick={() => setMode("chat")}>自由多轮对话</button>}
      {mode === "chat" && turns.length > 0 && (
        <button type="button" className="advisor-new-chat-btn" onClick={newChat}>新对话</button>
      )}
    </nav>
    {mode === "quiz" && active && <div className="v10-tab-stage"><PersonaQuizLoader onOpen={onOpen} onSync={(text) => {
      if (onPersona) onPersona(text);
      else { setMode("chat"); setDraft(text); }
    }} /></div>}
    {mode === "interview" && <section ref={interviewTop} className="studio-panel advisor-interview v10-tab-stage">
      <header className="section-bar flex-wrap">
        <h2 className="section-title">{interview?.completed ? "全景定制学途诊断报告" : `第 ${intake.step}/6 步 · ${steps[intake.step - 1]}`}</h2>
        {(interview?.completed || intake.step > 1 || interviewBusy) && <button className="studio-button" type="button" onClick={() => {
          requestVersion.current += 1; reportSeed.current = null; routingEpoch.current = 0; setMemoryOverride(null);
          chatRequest.current?.abort(); interviewRequest.current?.abort();
          draftCandidate.current = undefined;
          setBusy(false); setInterviewBusy(false); setDraft(""); setQueue(undefined); setRedacted(false);
          setVisited(1); setUpdates([]); drafts.current = {};
          setIntake(openingIntake); setInterview(undefined); setStepReplies({}); setSupplement(""); setInterviewError(""); setInterviewRedacted(false); setTurns([]);
          onProfile({ ...latestProfile.current, interviewContext: undefined });
        }}>重新开始访谈</button>}
      </header>
      <ol className="interview-progress" aria-label="访谈步骤">{steps.map((label, i) =>
        <li key={label} aria-current={!interview?.completed && intake.step === i + 1 ? "step" : undefined}
          data-done={i + 1 < visited || (interview?.completed && i < visited)}>
          <button type="button" disabled={interviewBusy || i >= visited || (!interview?.completed && intake.step === i + 1)}
            onClick={() => goToStep(i + 1)}><span>{String(i + 1).padStart(2, "0")}</span>{label}</button>
        </li>)}</ol>
      <details className="advisor-portrait" open={!interview?.completed}>
        <summary>已收集到的你的学途画像{interview?.completed ? " · 展开核对与修改" : ""}</summary>
        <div>
          {!!intake.grade && <button type="button" disabled={interviewBusy} data-tone="blue" aria-label="移除年级"
            onClick={() => revise({ ...intake, grade: null }, 1)}>{grades[intake.grade - 1]} ×</button>}
          {!!(selectedMajor || intake.major_name) && <button type="button" disabled={interviewBusy} data-tone="blue" aria-label="移除专业"
            onClick={() => revise({ ...intake, major_id: null, major_name: null, college: null }, 1)}>
            {[selectedMajor?.college ?? intake.college, selectedMajor?.major_name ?? intake.major_name].filter(Boolean).join(" · ")} ×</button>}
          {dimensions.flatMap(([field, title, tone]) => {
            const current = intake[field];
            const values = Array.isArray(current) ? current : current ? [current] : [];
            return values.map((value) => <button type="button" key={field + value} disabled={interviewBusy} data-tone={tone}
              aria-label={`移除${title} ${profileLabel(value)}`} onClick={() => revise({ ...intake,
                [field]: Array.isArray(current) ? values.filter((v) => v !== value) : "" })}>
              {title} · {profileLabel(value)} ×</button>);
          })}
          {Object.entries(intake.step_notes ?? {}).map(([key, value]) => <button type="button" key={key} disabled={interviewBusy}
            title={value} data-tone="note" aria-label={"移除第" + key + "步补充"} onClick={() => {
              delete drafts.current[Number(key)];
              if (intake.step === Number(key)) setSupplement("");
              revise(withoutNote(intake, key));
            }}>补充 {key} · {value.slice(0, 32)}{value.length > 32 && "…"} ×</button>)}
        </div>
        {!intake.grade && !intake.major_id && intake.step === 1 && <p>从年级和专业开始。提交后，点击标签即可移除。</p>}
      </details>
      {!!updates.length && <aside className="advisor-feedback" role="status">
        <h3>✨ 已从你的自由补充中提取</h3>
        <div>{updates.map((item) => <span key={item}>{item}</span>)}</div>
      </aside>}
      {interview?.completed ? <div className="advisor-reply advisor-report p-4 lg:p-5">
        <ReportBanner answer={interview} onChat={() => {
          newChat();
          reportSeed.current = { key: profileKeyFor(profile), memory: reportMemory(interview) };
          requestAnimationFrame(() => composer.current?.focus());
        }} />
        <Reply answer={interview} report busy={busy} onAsk={(text) => void send(text)} onOpen={onOpen} competitionBookmark={competitionBookmark} />
      </div> : <form className="space-y-4 p-4 lg:p-5" onSubmit={(event) => { event.preventDefault(); void submitInterview(); }}>
        <div className="advisor-reply-label"><Sparkles size={17} /> 东吴学途参谋</div>
        <p className="text-base font-semibold leading-7" aria-live="polite">{intro?.question || "你现在读大几，在哪个学院学什么专业？可以检索专业，也可以直接告诉我。"}</p>
        {opening.error && !interview && <Failure message={opening.error} retry={opening.retry} />}
        <fieldset disabled={interviewBusy} className="space-y-4">
          {intake.step === 1 && <MajorPicker label="你的本科专业" value={intake.major_id ?? ""}
            onChange={(id) => setIntake({ ...intake, major_id: id, major_name: null, college: null,
              grade: intake.grade === 5 && undergraduateYears(profileCatalog.data?.majors.find((row) => row.major_id === id)?.duration_years) < 5 ? null : intake.grade })} />}
          {stepFields[intake.step - 1].map((field) => {
            const allOptions = quickOptions[field] ?? [];
            const listKey = multiFields.find((key) => key === field);
            const singleKey = (["skill_level", "academic_pace", "weekly_hours"] as const).find((key) => key === field);
            const selected = listKey
              ? intake[listKey] ?? (listKey === "known_skills" ? profile.knownSkills : listKey === "prior_achievements" ? profile.priorAchievements : []) ?? []
              : [];
            if (!allOptions.length) return null;
            if ((field === "known_skills" || field === "interest_areas") && listKey) {
              return <fieldset className="space-y-2" key={field}>
                <legend className="text-sm font-semibold">
                  {field === "known_skills" && (selectedMajor?.major_name || intake.major_name)
                    ? `${selectedMajor?.major_name ?? intake.major_name}专属能力速选（已聚合本专业课程、岗位与方向知识库）`
                    : field === "interest_areas" && (selectedMajor?.major_name || intake.major_name)
                      ? `感兴趣的方向（已按${selectedMajor?.major_name ?? intake.major_name}相关度智能排序）`
                      : fieldTitles[field]}
                </legend>
                <FilterableChoiceGroup options={allOptions} selected={selected} limit={field === "known_skills" ? 14 : 12}
                  placeholder={field === "known_skills" ? "筛选本专业能力关键词（如 Python、PyTorch、CAD、SPSS…）" : "搜索全部 60 个学习方向（如 深度学习、Agent、游戏、量化…）"}
                  expandLabel={(total) => field === "known_skills" ? `展开全部 ${total} 项本专业知识库能力` : `展开全部 ${total} 个方向`}
                  gridClass={field === "known_skills" ? "skill-choice-grid" : "flex flex-wrap gap-2"}
                  useLabelToken={field === "interest_areas"}
                  onToggle={(token, pressed) => setIntake({ ...intake, [listKey]: pressed ? selected.filter((item) => item !== token) : [...selected, token].slice(0, 24) })} />
              </fieldset>;
            }
            return <fieldset className="space-y-2" key={field}>
              <legend className="text-sm font-semibold">{fieldTitles[field]}</legend>
              <div className={field === "prior_achievements" ? "skill-choice-grid" : "flex flex-wrap gap-2"}>
                {allOptions.map(({ value, label }) => {
                  const pressed = listKey ? selected.includes(value) : field === "grade" ? Number(value) === intake.grade
                    : singleKey ? intake[singleKey] === value : supplement === value;
                  const displayLabel = field === "special_concerns" && label === "奖学金" ? "冲奖学金"
                    : field === "special_concerns" && label === "大创" ? "大创竞赛" : label;
                  return <button key={value} type="button" className={pressed ? "studio-primary" : "studio-button"} aria-pressed={pressed}
                    onClick={() => {
                      if (listKey) setIntake({ ...intake, [listKey]: pressed ? selected.filter((item) => item !== value) : [...selected, value].slice(0, 24) });
                      else if (field === "grade") setIntake({ ...intake, grade: Number(value) });
                      else if (singleKey) setIntake({ ...intake, [singleKey]: pressed ? "" : value });
                      else setSupplement(value);
                    }}>{displayLabel}</button>;
                })}
              </div>
            </fieldset>;
          })}
          {intake.step === 3 && <button type="button" className="studio-button" aria-pressed={intake.skill_level === "零基础"}
            onClick={() => setIntake({ ...intake, skill_level: intake.skill_level === "零基础" ? "" : "零基础" })}>刚起步，暂无可填技能</button>}
          <div className="advisor-supplement">
            <label className="block text-sm font-medium">{intake.step === 6 ? "自由倾诉" : "自由补充"}
              <textarea className="studio-input mt-2 w-full" rows={intake.step === 6 ? 4 : 2} maxLength={1200} value={supplement}
                aria-describedby="supplement-help" placeholder={"例如，" + stepExamplesFor(intake.step, selectedMajor?.major_name ?? intake.major_name ?? undefined)[0]}
                onChange={(event) => setSupplement(event.target.value)} />
            </label>
            <p id="supplement-help">已输入 {Array.from(supplement).length} 字 · 提交后自动解析目标、技能、偏好和关切，写入画像。</p>
            <div className="advisor-pills"><span>试填示例</span>{stepExamplesFor(intake.step, selectedMajor?.major_name ?? intake.major_name ?? undefined).map((example) =>
              <button type="button" key={example} onClick={() => setSupplement(example)}>{example}</button>)}</div>
          </div>
          <div className="flex flex-wrap gap-2">
            {intake.step > 1 && <button type="button" className="studio-button" onClick={() => goToStep(intake.step - 1)}>上一步</button>}
            <button type="submit" className="studio-primary" disabled={interviewBusy}>
              {interviewBusy ? "正在分析…" : intake.step === 6 ? "生成我的全景诊断报告" : "提交并进入下一问"} <ArrowRight size={16} />
            </button>
            {intake.step > 1 && intake.step < 6 && <button type="button" className="studio-button" onClick={() => void submitInterview(true)}>直接生成我的专属推荐</button>}
          </div>
        </fieldset>
        {interviewError && <Failure message={interviewError} />}
        {interviewRedacted && <p className="text-xs text-ink-muted" role="status">已在发送前脱敏输入内容。</p>}
      </form>}
    </section>}
    {(mode === "chat" || (mode === "interview" && interview?.completed)) && <div className="studio-panel advisor-workbench v10-tab-stage">
      {(turns.length > 0 || (mode === "interview" && interview?.completed)) && (
        <ConversationMemory profile={profile} last={turns.at(-1)?.answer} disabled={!turns.length}
          onClear={newChat} onInterview={() => { setMode("interview"); if (interview?.completed) goToStep(1); }} />
      )}
      {mode === "chat" && agentEnabled && <DynamicGuideBar
        profile={profile} active={active} busy={busy} guideMode={guideMode}
        showStarters={turns.length === 0}
        onGuideModeChange={setGuideMode} onProfile={changeGuideProfile}
        onAsk={askCandidate} onOpen={onOpen} />}
      {mode === "chat" && agentEnabled && turns.length === 0 && (
        <div className="agent-pipeline-bar" aria-label="智能体闭环架构">
          <span className="agent-pipeline-title">智能体闭环</span>
          <ol className="agent-pipeline-steps">
            <li><ShieldCheck size={13} aria-hidden="true" /><span>脱敏护栏</span></li>
            <li aria-hidden="true" className="agent-pipeline-sep">→</li>
            <li><Workflow size={13} aria-hidden="true" /><span>云端规划 / 双层查证</span></li>
            <li aria-hidden="true" className="agent-pipeline-sep">→</li>
            <li><CheckCircle2 size={13} aria-hidden="true" /><span>事实反查 Critic</span></li>
            <li aria-hidden="true" className="agent-pipeline-sep">→</li>
            <li><Layers size={13} aria-hidden="true" /><span>6 类可执行动作卡</span></li>
          </ol>
        </div>
      )}
      {agentEnabled && <ActiveConstraintsBar memory={activeMemory} disabled={busy}
        onRemove={handleRemoveConstraint} onClearAll={handleClearAllConstraints} />}
      {turns.length === 0 && mode === "chat" ? (
        (!agentEnabled || !profile.major) && <AdvisorWelcomeSection onAsk={(text) => void send(text)} />
      ) : turns.length > 0 && <div className="advisor-thread" role="region" aria-label="与参谋的对话" tabIndex={0}>
        {turns.map((turn, index) => <section key={index} ref={index === turns.length - 1 ? latest : undefined} className="advisor-turn">
          <p className="advisor-question"><span>你</span>{turn.question}</p>
          <div className="advisor-reply">
            <div className="advisor-reply-label"><Sparkles size={17} /> 东吴学途参谋</div>
            {turn.agent && <AgentTracePanel answer={turn.agent} />}
            {turn.agent && <AgentAnswer answer={turn.agent} />}
            {turn.agent && <DecisionTradeoffCards answer={turn.agent} />}
            {turn.agent && Boolean(turn.agent.action_proposals?.length) && <ActionArtifactCards
              proposals={turn.agent.action_proposals ?? []} answer={turn.agent} profile={profile}
              completedCourseIds={completedCourseIds} completedCourseNames={completedCourseNames}
              knownMajorIds={knownMajorIds} onToggleCompletedCourse={onToggleCompletedCourse} onOpen={onOpen} />}
            {turn.agent && index === turns.length - 1 && Boolean(turn.agent.dynamic_chips?.length) && <DynamicChipsPanel
              chips={turn.agent.dynamic_chips ?? []} clarifyRounds={turn.agent.updated_memory.clarify_rounds_used}
              disabled={busy} onAsk={askCandidate}
              onSkip={() => void send("按现有信息给我建议", { skip: true })}
              onFocusComposer={() => composer.current?.focus()} />}
            {turn.agent && index === turns.length - 1 && <FollowUpCardGroup reply={turn.agent.reply} cards={turn.agent.follow_up_cards} disabled={busy}
              onChoose={(text, option, skip, slot) => void send(text, { option, skip, target: slot })} />}
            {turn.agent && turn.answer && turn.agent.cited_sources.length > 0 && <details className="agent-resources">
              <summary>展开详细资料与站内入口</summary>
              <Reply answer={turn.answer} resourcesOnly busy={busy}
                onAsk={(text) => void send(text)} onOpen={onOpen} competitionBookmark={competitionBookmark} />
            </details>}
            {!turn.agent && turn.answer && <Reply answer={turn.answer} busy={busy} onAsk={(text) => void send(text)} onOpen={onOpen} competitionBookmark={competitionBookmark} />}
            {turn.error && <Failure message={turn.error} retry={index === turns.length - 1 ? () => void send(turn.question, { ...turn, retry: true }) : undefined} />}
            {!turn.error && !turn.answer && <Loading label="正在查找与你的问题相关的资料…" />}
          </div>
        </section>)}
      </div>}
      <form onSubmit={submit} className="advisor-composer">
        {!agentEnabled && <ContextQuestions profile={profile} busy={busy} last={turns.at(-1)?.answer} onAsk={(text) => void send(text)} />}
        <label htmlFor="advisor-message" className="sr-only">向东吴学途参谋提问</label>
        <textarea id="advisor-message" className="studio-input advisor-input" ref={composer} value={draft}
          onChange={(event) => {
            const text = event.target.value;
            setDraft(text);
            const name = prompt?.text.match(/「([^」]+)」/)?.[1];
            if (!text.trim() || (name && !text.includes(name))) draftCandidate.current = undefined;
          }} rows={3} maxLength={1200}
          placeholder={mode === "interview" && interview?.completed ? "继续追问你的报告，例如这个学期先做哪个项目？" : "例如，我喜欢做游戏，但没学过编程，可以从哪里开始？"}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send(draft, { selectedCandidateId: draftCandidate.current });
            }
          }} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-ink-muted" role="status">{redacted ? "已在发送前脱敏输入内容。" : "发送前自动脱敏姓名、手机号、学号和个人邮箱。"}</p>
          <button type="submit" className="studio-primary" disabled={!draft.trim() || busy}>
            <Send size={16} /> {busy ? "查找资料中…" : "发送"}
          </button>
        </div>
      </form>
    </div>}
    {active && agentEnabled && <LabCompareTray />}
  </div>;
}
