"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Compass, Send, Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import { goalLabels, grades, requestError, safeStudentText, safeText, undergraduateYears, useRemote, type Profile } from "@/lib/workspace";
import type { AdvisorChatResponse, AdvisorIntake, AdvisorInterviewResponse, DirectionItem, GoalType, PolicyCard, PolicyTab } from "@/types/api";
import { ProvenanceBadge } from "./ProvenanceBadge";
import { BulletList, Failure, Loading, MajorPicker, PageHeading, Source, Tags } from "./WorkspaceUI";

export type ResourceTarget = { view: "directions" | "outlets" | "labs" | "competitions" | "courses"; id: string }
  | { view: "grad_paths" | "public_party" | "awards_academies"; id: PolicyTab; sectionId?: string };
export type ChatPrompt = { text: string; send?: boolean };

const starters = [
  "我想玩转 Unity 和图形学，应该先学什么？",
  "我喜欢单片机和机器人，有哪些动手项目和比赛？",
  "我想学 AI 和深度学习，怎么准备进苏大课题组？",
  "想了解入团入党流程，以及苏大海外留学与交换政策。",
  "我还没想好要干什么，帮我看看所有方向",
];

export function directionQuestion(name: string) {
  return "我想深入了解「" + name + "」方向，我该学什么、大概要干什么、推荐哪些苏大课题组和比赛？";
}

type Turn = { question: string; answer?: AdvisorChatResponse; error?: string };
const openingIntake: AdvisorIntake = { step: 1, primary_goals: [], interest_areas: [], skill_level: "", extra_notes: "" };
const steps = ["了解你的起点", "主线意向", "兴趣现状", "个性化补充"];
const extraGoalLabels: Record<string, string> = { undecided: "目前迷茫没想好", ...goalLabels };

export function ConversationalHubView({ profile, active, prompt, onOpen, onProfile }: {
  profile: Profile;
  active: boolean;
  prompt?: ChatPrompt;
  onOpen: (target: ResourceTarget) => void;
  onProfile: (next: Profile) => void;
}) {
  const [mode, setMode] = useState<"interview" | "chat">("interview");
  const [intake, setIntake] = useState<AdvisorIntake>(openingIntake);
  const [interview, setInterview] = useState<AdvisorInterviewResponse>();
  const [supplement, setSupplement] = useState("");
  const [interviewBusy, setInterviewBusy] = useState(false);
  const [interviewError, setInterviewError] = useState("");
  const [interviewRedacted, setInterviewRedacted] = useState(false);
  const opening = useRemote("interview-opening", () => api.advisorInterview(), active && mode === "interview" && !interview);
  const profileCatalog = useRemote("interview-majors", () => api.getMajorsCatalog(), active);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [queue, setQueue] = useState("");
  const [busy, setBusy] = useState(false);
  const [redacted, setRedacted] = useState(false);
  const inFlight = useRef(false);
  const requestVersion = useRef(0);
  const composer = useRef<HTMLTextAreaElement>(null);
  const latest = useRef<HTMLElement>(null);
  const intro = interview ?? opening.data;
  const selectedMajor = profileCatalog.data?.majors.find((row) => row.major_id === intake.major_id);
  const majorNames = new Set(profileCatalog.data?.majors.map((row) => row.major_name));
  const gradeOptions = grades.slice(0, undergraduateYears(selectedMajor?.duration_years))
    .map((label, index) => ({ value: String(index + 1), label }));
  const quickOptions = intake.step === 1 ? { grade: gradeOptions } : intro?.quick_options ?? {};

  async function submitInterview(generate = false) {
    if (interviewBusy) return;
    const version = requestVersion.current;
    const clean = (value: string) => safeStudentText(value, majorNames);
    const cleaned = clean(supplement.trim());
    const safeIntake = { ...intake, extra_notes: clean(intake.extra_notes).slice(0, 2400), skill_level: clean(intake.skill_level).slice(0, 150),
      interest_areas: intake.interest_areas.map((interest) => clean(interest).slice(0, 100)) };
    setInterviewRedacted(cleaned !== supplement.trim());
    setInterviewBusy(true);
    setInterviewError("");
    try {
      const answer = await api.advisorInterview({ intake: safeIntake, user_input: cleaned.slice(0, 1200), generate_now: generate });
      if (version !== requestVersion.current) return;
      setInterview(answer);
      setIntake(answer.intake);
      if (!answer.completed && answer.intake.step === intake.step) {
        setInterviewError(intake.step === 1 ? "请确认年级和目录中的本科专业。" : intake.step === 2
          ? "请选一个主线，或者选择「目前迷茫没想好」。" : "请选一项兴趣或基础，也可以自由补充。");
      } else setSupplement("");
      if (answer.intake.major_id && answer.intake.grade) {
        const collected = answer.intake;
        const goals = collected.primary_goals.filter((goal): goal is GoalType => Object.hasOwn(goalLabels, goal));
        const directions = answer.show_all_directions_picker ? [] : answer.recommended_directions.map((row) => row.name);
        const summary = [
          [grades[answer.intake.grade - 1], collected.college, collected.major_name].filter(Boolean).join(" · "),
          collected.primary_goals.length && `主线意向 ${collected.primary_goals.map((goal) => extraGoalLabels[goal]).join("、")}`,
          collected.interest_areas.length && `兴趣 ${collected.interest_areas.join("、")}`,
          collected.skill_level && `基础 ${collected.skill_level}`,
          collected.extra_notes && `补充 ${collected.extra_notes}`,
          directions.length && `推荐方向 ${directions.join("、")}`,
        ].filter(Boolean).join("\n");
        onProfile({ ...profile, major: answer.intake.major_id, grade: answer.intake.grade, goals,
          direction: collected.interest_areas[0], interviewContext: clean(summary).slice(0, 6000) });
      }
    } catch (error) {
      if (version === requestVersion.current) setInterviewError(requestError(error));
    } finally {
      if (version === requestVersion.current) setInterviewBusy(false);
    }
  }

  async function send(raw: string, retry = false) {
    const input = raw.trim();
    if (!input || inFlight.current) return;
    const version = requestVersion.current;
    const cleaned = safeStudentText(input, majorNames);
    const question = cleaned.slice(0, 1200);
    const prior = retry ? turns.slice(0, -1) : turns;
    const pending = [...prior, { question }];
    setRedacted(cleaned !== input);
    setDraft("");
    setTurns(pending);
    setBusy(true);
    inFlight.current = true;
    try {
      const answer = await api.advisorChat({
        major_id: profile.major, grade: profile.grade, goals: profile.goals, message: question,
        profile_context: safeStudentText(profile.interviewContext ?? "", majorNames).slice(0, 6000),
        history: prior.flatMap((turn) => turn.answer ? [
          { role: "user" as const, content: turn.question },
          { role: "assistant" as const, content: safeStudentText(turn.answer.reply, majorNames).slice(0, 6000) },
        ] : []).slice(-24),
      });
      if (version === requestVersion.current) setTurns([...prior, { question, answer }]);
    } catch (error) {
      if (version === requestVersion.current) setTurns([...prior, { question, error: requestError(error) }]);
    } finally {
      if (version === requestVersion.current) {
        inFlight.current = false;
        setBusy(false);
      }
    }
  }

  useEffect(() => {
    if (!prompt) return;
    setMode("chat");
    if (prompt.send) setQueue(prompt.text);
    else {
      setDraft(prompt.text);
      requestAnimationFrame(() => composer.current?.focus());
    }
  }, [prompt]);

  useEffect(() => {
    if (!active || !queue || busy) return;
    setQueue("");
    void send(queue);
    // The queue represents a single navigation action.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, queue, busy]);

  useEffect(() => {
    if (active && busy) latest.current?.scrollIntoView({ block: "start" });
  }, [active, busy, turns.length]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send(draft);
  }

  return <div hidden={!active} className="hub-layout">
    <PageHeading title="AI 引导访谈参谋" description="从年级、专业和兴趣出发，制定课程、岗位、科研与升学计划。" />
    <nav className="section-tabs studio-panel" aria-label="参谋模式">
      <button type="button" aria-pressed={mode === "interview"} onClick={() => setMode("interview")}>引导式诊断访谈（推荐）</button>
      <button type="button" aria-pressed={mode === "chat"} onClick={() => setMode("chat")}>自由多轮对话</button>
    </nav>
    {mode === "interview" && <section className="studio-panel advisor-interview">
      <header className="section-bar flex-wrap">
        <h2 className="section-title">{interview?.completed ? "全景定制学途诊断报告" : `第 ${intake.step}/4 步 · ${steps[intake.step - 1]}`}</h2>
        {interview?.completed && <button className="studio-button" type="button" onClick={() => {
          requestVersion.current += 1;
          inFlight.current = false;
          setBusy(false); setInterviewBusy(false); setDraft(""); setQueue(""); setRedacted(false);
          setIntake(openingIntake); setInterview(undefined); setSupplement(""); setInterviewError(""); setInterviewRedacted(false); setTurns([]);
          onProfile({ ...profile, interviewContext: undefined });
        }}>重新开始访谈</button>}
      </header>
      <ol className="interview-progress" aria-label="访谈步骤">{steps.map((step, index) =>
        <li key={step} aria-current={!interview?.completed && intake.step === index + 1 ? "step" : undefined}
          data-done={interview?.completed || index + 1 < intake.step}>{step}</li>)}</ol>
      <div className="border-b border-stone px-4 py-3">
        <h3 className="mb-2 text-xs font-semibold text-ink-muted">已收集到的你的学途画像</h3>
        <Tags items={[intake.grade ? grades[intake.grade - 1] : "", selectedMajor?.major_name ?? intake.major_name ?? "",
          selectedMajor?.college ?? intake.college ?? "", ...intake.primary_goals.map((goal) => extraGoalLabels[goal] ?? goal),
          ...intake.interest_areas, intake.skill_level].filter(Boolean)} color="lake" />
      </div>
      {interview?.completed ? <div className="advisor-reply p-4 lg:p-5">
        <Reply answer={interview} busy={busy} onAsk={(text) => void send(text)} onOpen={onOpen} />
      </div> : <form className="space-y-4 p-4 lg:p-5" onSubmit={(event) => { event.preventDefault(); void submitInterview(); }}>
        <div className="advisor-reply-label"><Sparkles size={17} /> 东吴学途参谋</div>
        <p className="text-base font-semibold leading-7" aria-live="polite">{intro?.question || "你现在读大几，在哪个学院学什么专业？可以检索专业，也可以直接告诉我。"}</p>
        {opening.error && !interview && <Failure message={opening.error} retry={opening.retry} />}
        <fieldset disabled={interviewBusy} className="space-y-4">
          {intake.step === 1 && <MajorPicker label="你的本科专业" value={intake.major_id ?? ""}
            onChange={(id) => setIntake({ ...intake, major_id: id, major_name: null, college: null,
              grade: intake.grade === 5 && undergraduateYears(profileCatalog.data?.majors.find((row) => row.major_id === id)?.duration_years) < 5 ? null : intake.grade })} />}
          {Object.entries(quickOptions).map(([field, options]) =>
            <div className="flex flex-wrap gap-2" key={field}>
              {options.map(({ value, label }) => {
                const listKey = field === "primary_goals" || field === "interest_areas" ? field : undefined;
                const pressed = listKey ? intake[listKey].includes(value) : field === "grade" ? Number(value) === intake.grade
                  : field === "skill_level" ? intake.skill_level === value : false;
                return <button key={value} type="button" className={pressed ? "studio-primary" : "studio-button"} aria-pressed={field === "extra_notes" ? undefined : pressed}
                  onClick={() => {
                    if (listKey) setIntake({ ...intake, [listKey]: pressed ? intake[listKey].filter((item) => item !== value) : [...intake[listKey], value] });
                    else if (field === "grade") setIntake({ ...intake, grade: Number(value) });
                    else if (field === "skill_level") setIntake({ ...intake, skill_level: value });
                    else setSupplement((previous) => Array.from(new Set([...previous.split("、").filter(Boolean), value])).join("、").slice(0, 1200));
                  }}>{label}</button>;
              })}
            </div>)}
          <label className="block text-sm font-medium">自由补充
            <textarea className="studio-input mt-1 w-full" rows={2} maxLength={1200} value={supplement}
              placeholder={intake.step === 1 ? "例如，大二，新闻学" : "写下你想补充的细节"} onChange={(event) => setSupplement(event.target.value)} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className="studio-primary" disabled={interviewBusy}>
              {interviewBusy ? "正在分析…" : intake.step === 4 ? "生成我的专属诊断报告" : "提交并进入下一问"} <ArrowRight size={16} />
            </button>
            {intake.step > 1 && intake.step < 4 && <button type="button" className="studio-button" onClick={() => void submitInterview(true)}>直接生成我的专属推荐</button>}
          </div>
        </fieldset>
        {interviewError && <Failure message={interviewError} />}
        {interviewRedacted && <p className="text-xs text-ink-muted" role="status">已在发送前脱敏输入内容。</p>}
      </form>}
    </section>}
    {(mode === "chat" || interview?.completed) && <div className="studio-panel advisor-workbench">
      {turns.length === 0 && mode === "chat" ? <section className="advisor-welcome">
        <div className="advisor-symbol"><Compass size={25} strokeWidth={1.5} /></div>
        <h2>你想探索什么？</h2>
        <p>聊聊你喜欢做的事、正在考虑的方向，或者大学里还没想明白的问题。</p>
        <div className="advisor-starters">
          {starters.map((text, i) => <button type="button" key={text} className={i === 4 ? "advisor-starter featured" : "advisor-starter"}
            onClick={() => void send(text)}>{text}<ArrowRight size={16} className="shrink-0" /></button>)}
        </div>
      </section> : turns.length > 0 && <div className="advisor-thread" role="region" aria-label="与参谋的对话" tabIndex={0}>
        {turns.map((turn, index) => <section key={index} ref={index === turns.length - 1 ? latest : undefined} className="advisor-turn">
          <p className="advisor-question"><span>你</span>{turn.question}</p>
          <div className="advisor-reply">
            <div className="advisor-reply-label"><Sparkles size={17} /> 东吴学途参谋</div>
            {turn.answer && <Reply answer={turn.answer} busy={busy} onAsk={(text) => void send(text)} onOpen={onOpen} />}
            {turn.error && <Failure message={turn.error} retry={index === turns.length - 1 ? () => void send(turn.question, true) : undefined} />}
            {!turn.error && !turn.answer && <Loading label="正在查找与你的问题相关的资料…" />}
          </div>
        </section>)}
      </div>}
      <form onSubmit={submit} className="advisor-composer">
        <label htmlFor="advisor-message" className="sr-only">向东吴学途参谋提问</label>
        <textarea id="advisor-message" className="studio-input advisor-input" ref={composer} value={draft}
          onChange={(event) => setDraft(event.target.value)} rows={3} maxLength={1200}
          placeholder={interview?.completed ? "继续追问你的报告，例如这个学期先做哪个项目？" : "例如，我喜欢做游戏，但没学过编程，可以从哪里开始？"}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send(draft);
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
  </div>;
}

function Reply({ answer, busy, onAsk, onOpen }: {
  answer: AdvisorChatResponse; busy: boolean; onAsk: (text: string) => void; onOpen: (target: ResourceTarget) => void;
}) {
  const questions = answer.follow_up_questions?.length ? answer.follow_up_questions : answer.suggested_actions;
  return <div className="space-y-5">
    <p className="max-w-prose whitespace-pre-line text-sm leading-7">{safeText(answer.reply)}</p>
    {Boolean(answer.recommended_outlets?.length) && <section>
      <h3 className="section-title mb-2">推荐细分工作岗位</h3>
      <div className="advisor-cards direction-cards">
        {answer.recommended_outlets.map((row) => <article key={row.outlet_id} className="advisor-card">
          <h4>{safeText(row.title)}</h4>
          <h5>必备硬技能</h5><Tags items={row.hard_skills_matrix.must_have ?? row.must_have_skills} color="lake" />
          <h5>高频 JD 要点</h5><BulletList items={row.jd_core_requirements.slice(0, 2)} />
          <Source value={row} compact />
          <ResourceButton onClick={() => onOpen({ view: "outlets", id: row.outlet_id })}>打开岗位与能力路线</ResourceButton>
        </article>)}
      </div>
    </section>}
    {answer.show_all_directions_picker && <DirectionPicker representatives={answer.recommended_directions} busy={busy} onAsk={onAsk} />}
    {!answer.show_all_directions_picker && Boolean(answer.recommended_directions?.length) && <section>
      <h3 className="section-title mb-2">推荐方向与学习路线</h3>
      <div className="advisor-cards direction-cards">
        {answer.recommended_directions.map((row) => <article key={row.direction_id} className="advisor-card">
          <h4>{safeText(row.name)}</h4>
          <Tags items={row.languages_and_tools.slice(0, 6)} />
          <div><h5>课外核心知识</h5><BulletList items={row.what_to_learn.extracurricular_core.slice(0, 2)} /></div>
          <div><h5>校内基础课</h5><p>{safeText(row.what_to_learn.campus_foundations.join("、"))}</p></div>
          <div><h5>大概要做什么</h5><p>{safeText(row.what_to_do[0] ?? row.tagline)}</p></div>
          <Source value={row} compact />
          <ResourceButton onClick={() => onOpen({ view: "directions", id: row.direction_id })}>展开完整方向详情</ResourceButton>
        </article>)}
      </div>
    </section>}
    {Boolean(answer.recommended_labs?.length) && <section>
      <h3 className="section-title mb-2">跨学院苏大课题组</h3>
      <div className="advisor-cards">
        {answer.recommended_labs.map((row) => <article key={row.lab_id} className="advisor-card">
          <p className="text-xs text-ink-muted">{safeText(row.college)} · {safeText(row.advisor_name)}</p>
          <h4>{safeText(row.lab_name)}</h4>
          <Tags items={row.required_skills.core_tech.slice(0, 4)} />
          <p className="break-all text-xs">公开办公邮箱 {row.public_email}</p>
          <Source value={row} compact />
          <ResourceButton onClick={() => onOpen({ view: "labs", id: row.lab_id })}>去课题组详情 / 写自荐信</ResourceButton>
        </article>)}
      </div>
    </section>}
    {Boolean(answer.recommended_competitions?.length) && <section>
      <h3 className="section-title mb-2">分档竞赛</h3>
      <div className="advisor-cards">
        {answer.recommended_competitions.map((row) => <article key={row.comp_id} className="advisor-card">
          <h4><Tier tier={row.tier} /> {safeText(row.name)}</h4>
          <p>企业认可度 {safeText(row.enterprise_recognition)} · 保研认可度 {safeText(row.postgrad_recognition)}</p>
          <Source value={row} compact />
          <ResourceButton onClick={() => onOpen({ view: "competitions", id: row.comp_id })}>查看竞赛详情</ResourceButton>
        </article>)}
      </div>
    </section>}
    {Boolean(answer.policy_cards?.length) && <section>
      <h3 className="section-title mb-2">政策直达</h3>
      <div className="advisor-cards">
        {answer.policy_cards.map((row, i) => <article key={row.title + i} className="advisor-card">
          <h4>{safeText(row.title)}</h4>
          {answer.intent_mode !== "policy_guidance" && <p>{safeText(row.summary)}</p>}
          <ProvenanceBadge compact status={row.confidence_status} sourceUrl={row.source_url} collectedAt={row.collected_at} />
          <ResourceButton onClick={() => onOpen(policyTarget(row))}>查看政策专题</ResourceButton>
        </article>)}
      </div>
    </section>}
    {(questions.length > 0 || answer.cited_sources.length > 0) && <div className="space-y-3 border-t border-stone pt-3">
      <div className="flex flex-wrap gap-2">
        {questions.slice(0, 3).map((question) => <button type="button" key={question} className="follow-up" disabled={busy}
          onClick={() => onAsk(question)}>{safeText(question)}<ArrowRight size={14} className="shrink-0" /></button>)}
      </div>
      {answer.cited_sources.length > 0 && <details>
        <summary className="cursor-pointer text-xs font-medium text-ink-muted">参考来源（{answer.cited_sources.length}）</summary>
        <ul className="mt-2 space-y-2">
          {answer.cited_sources.map((row, i) => <li key={row.title + i} className="flex flex-wrap items-center gap-2 text-xs">
            {safeText(row.title)}<ProvenanceBadge status={row.status.split(" · ")[0]} sourceUrl={row.url} collectedAt={row.collected_at} />
          </li>)}
        </ul>
      </details>}
    </div>}
  </div>;
}

export function policyTarget({ policy_view: view, policy_target_tab, policy_section_id, policy_tab, title }: PolicyCard): ResourceTarget {
  if (view === "courses") return { view, id: "credits" };
  if (view && policy_target_tab) return { view, id: policy_target_tab, sectionId: policy_section_id };
  let tab = policy_tab;
  if (tab === "curriculum_credit_rules") return { view: "courses", id: "credits" };
  if (tab === "exams") {
    if (/西部计划|三支一扶|军队文职|基层/.test(title)) tab = "grassroots";
    else if (/选调|名校优生/.test(title)) tab = "xuandiao";
    else tab = /考公|公务员|国考|省考/.test(title) ? "public_exams" : "domestic_kaoyan";
  }
  if (["postgrad_recommendation", "domestic_kaoyan", "study_abroad"].includes(tab)) return { view: "grad_paths", id: tab };
  if (["party_youth_league", "student_work_and_volunteer_strategy", "public_exams", "xuandiao", "grassroots"].includes(tab)) return { view: "public_party", id: tab };
  return { view: "awards_academies", id: tab };
}

function DirectionPicker({ representatives, busy, onAsk }: {
  representatives: DirectionItem[]; busy: boolean; onAsk: (text: string) => void;
}) {
  const catalog = useRemote("all-directions", () => api.listDirections());
  if (catalog.loading) return <Loading label="正在展开全景方向选择盘…" />;
  if (catalog.error) return <Failure message={catalog.error} retry={catalog.retry} />;
  const directions = catalog.data?.directions ?? representatives;
  const groups = catalog.data?.domain_groups ?? representatives.map((row) => row.domain_group);
  return <section className="direction-picker">
    <div className="section-bar">
      <h3 className="section-title">全景 {directions.length} 方向选择盘</h3>
      <span className="text-xs text-ink-muted">任选一个，继续了解</span>
    </div>
    <div className="direction-picker-grid">
      {groups.map((group) => <div key={group} className="direction-picker-group">
        <h4>{group}</h4>
        {directions.filter((row) => row.domain_group === group).map((row) => <button key={row.direction_id} type="button" disabled={busy}
          onClick={() => onAsk(directionQuestion(row.name))}>{safeText(row.name)}<ArrowRight size={13} className="shrink-0" /></button>)}
      </div>)}
    </div>
  </section>;
}

export function Tier({ tier }: { tier: string }) {
  const style = tier === "T0" ? "studio-tag-brand" : tier === "T1" ? "studio-tag-lake" : tier === "T2" ? "studio-tag-pine" : "studio-tag-neutral";
  return <span className={"studio-tag " + style}>{tier}</span>;
}

export function ResourceButton({ children, onClick }: { children: string; onClick: () => void }) {
  return <button type="button" className="resource-link" onClick={onClick}>{children}<ArrowRight size={14} className="shrink-0" /></button>;
}
