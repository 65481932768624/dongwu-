"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Compass, Send, Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import { requestError, safeStudentText, safeText, useRemote, type Profile } from "@/lib/workspace";
import type { AdvisorChatResponse, DirectionItem, PolicyTab } from "@/types/api";
import { ProvenanceBadge } from "./ProvenanceBadge";
import { BulletList, Failure, Loading, PageHeading, Source, Tags } from "./WorkspaceUI";

export type ResourceTarget = { view: "directions" | "labs" | "competitions"; id: string }
  | { view: "policies"; id: PolicyTab };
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

export function ConversationalHubView({ profile, active, prompt, onOpen }: {
  profile: Profile;
  active: boolean;
  prompt?: ChatPrompt;
  onOpen: (target: ResourceTarget) => void;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [queue, setQueue] = useState("");
  const [busy, setBusy] = useState(false);
  const [redacted, setRedacted] = useState(false);
  const inFlight = useRef(false);
  const composer = useRef<HTMLTextAreaElement>(null);
  const latest = useRef<HTMLElement>(null);

  async function send(raw: string, retry = false) {
    const input = raw.trim();
    if (!input || inFlight.current) return;
    const cleaned = safeStudentText(input);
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
        history: prior.flatMap((turn) => turn.answer ? [
          { role: "user" as const, content: turn.question },
          { role: "assistant" as const, content: safeStudentText(turn.answer.reply).slice(0, 6000) },
        ] : []).slice(-24),
      });
      setTurns([...prior, { question, answer }]);
    } catch (error) {
      setTurns([...prior, { question, error: requestError(error) }]);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!prompt) return;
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
    <PageHeading title="对话参谋中心" description="按你的兴趣找学习路线、苏大导师和全学科竞赛，也可以直接问校园政策。" />
    <div className="studio-panel advisor-workbench">
      {turns.length === 0 ? <section className="advisor-welcome">
        <div className="advisor-symbol"><Compass size={25} strokeWidth={1.5} /></div>
        <h2>你想探索什么？</h2>
        <p>聊聊你喜欢做的事、正在考虑的方向，或者大学里还没想明白的问题。</p>
        <div className="advisor-starters">
          {starters.map((text, i) => <button type="button" key={text} className={i === 4 ? "advisor-starter featured" : "advisor-starter"}
            onClick={() => void send(text)}>{text}<ArrowRight size={16} className="shrink-0" /></button>)}
        </div>
      </section> : <div className="advisor-thread" role="region" aria-label="与参谋的对话" tabIndex={0}>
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
          placeholder="例如，我喜欢做游戏，但没学过编程，可以从哪里开始？"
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
    </div>
  </div>;
}

function Reply({ answer, busy, onAsk, onOpen }: {
  answer: AdvisorChatResponse; busy: boolean; onAsk: (text: string) => void; onOpen: (target: ResourceTarget) => void;
}) {
  const questions = answer.follow_up_questions?.length ? answer.follow_up_questions : answer.suggested_actions;
  return <div className="space-y-5">
    <p className="max-w-prose whitespace-pre-line text-sm leading-7">{safeText(answer.reply)}</p>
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
          <ResourceButton onClick={() => onOpen({ view: "policies", id: row.policy_tab })}>查看政策专题</ResourceButton>
        </article>)}
      </div>
    </section>}
    {(questions.length > 0 || answer.cited_sources.length > 0) && <div className="space-y-3 border-t border-stone pt-3">
      <div className="flex flex-wrap gap-2">
        {questions.slice(0, 2).map((question) => <button type="button" key={question} className="follow-up" disabled={busy}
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
