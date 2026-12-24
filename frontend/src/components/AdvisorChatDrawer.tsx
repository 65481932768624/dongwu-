"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowUp, BookOpen, PanelRightClose, Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import { redactActiveStudent } from "@/lib/privacy";
import { grades, majorName, offlineModel, requestError, safeStudentText, safeText, type Profile } from "@/lib/workspace";
import type { AdvisorChatResponse } from "@/types/api";
import { CorrectionContext, disclaimer, Failure, Loading, Modal, Source } from "./WorkspaceUI";
import { useContext } from "react";

const starters = ["我应该先修哪些核心课程？", "大一怎样准备进组？", "如何核对竞赛白名单？"];
type Turn = { question: string; answer: AdvisorChatResponse };

export function AdvisorChatDrawer({ open, onClose, profile, onPlan }: {
  open: boolean; onClose: () => void; profile: Profile; onPlan?: (instruction: string) => void;
}) {
  const [input, setInput] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const bottom = useRef<HTMLDivElement>(null);
  const correct = useContext(CorrectionContext);
  useEffect(() => {
    if (open) bottom.current?.scrollIntoView({ block: "nearest" });
  }, [open, pending, turns]);

  async function send(message: string) {
    if (!message.trim() || pending) return;
    const question = safeStudentText(redactActiveStudent(message.trim()));
    setPending(question);
    setInput("");
    setError("");
    try {
      const answer = await api.advisorChat({
        major_id: profile.major, grade: profile.grade, goals: profile.goals, message: question.slice(0, 1200),
        profile_context: safeStudentText(redactActiveStudent(profile.interviewContext ?? "")).slice(0, 6000),
        history: turns.slice(-4).flatMap((turn) => [
          { role: "user", content: safeStudentText(redactActiveStudent(turn.question)) }, { role: "assistant", content: safeStudentText(redactActiveStudent(turn.answer.reply)) },
        ]),
      });
      setTurns((old) => [...old, { question, answer: {
        ...answer, reply: safeStudentText(answer.reply),
        cited_sources: answer.cited_sources.map((cite) => ({ ...cite, title: safeStudentText(cite.title) })),
        suggested_actions: answer.suggested_actions.map((action) => safeStudentText(action)),
      } }]);
    } catch (cause) {
      setError(requestError(cause));
      setInput(question);
    } finally {
      setPending("");
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send(input);
  }
  const suggestions = turns.at(-1)?.answer.suggested_actions ?? starters;

  return <Modal open={open} onClose={onClose} label="AI 东吴参谋" drawer>
    <header className="section-bar p-4">
      <div className="flex items-center gap-3"><span className="feature-icon"><Sparkles size={18} /></span>
        <div><h2 className="section-title">AI 东吴参谋</h2><p className="text-xs text-ink-muted">{grades[profile.grade - 1]} · {majorName(profile.major)}</p></div></div>
      <button className="studio-button" type="button" aria-label="关闭 AI 参谋" onClick={onClose}><PanelRightClose size={17} /></button>
    </header>
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4" aria-live="polite">
      {!turns.length && !pending && <div className="border-l-2 border-lake bg-lake-soft p-4 text-sm leading-6">
        可以从一门课程、一个课题组或下一步申请问起。涉及院校和竞赛认定时，请打开引用核对原文。
      </div>}
      {turns.map(({ question, answer }, index) => <div key={index} className="space-y-3">
        <p className="ml-8 whitespace-pre-wrap break-words rounded-chip bg-lake-soft p-3 text-sm leading-6">{question}</p>
        <div className="space-y-3">
          <p className="text-xs font-medium text-ink-muted">{answer.model_used === offlineModel ? "离线确定性回复" : safeText(answer.model_used)}</p>
          <p className="whitespace-pre-wrap break-words text-sm leading-6">{safeText(answer.reply)}</p>
          {answer.cited_sources.map((cite, sourceIndex) => <div className="space-y-2 border border-stone p-3" key={sourceIndex}>
            <div className="flex items-center gap-2 text-sm font-semibold"><BookOpen size={15} className="shrink-0 text-lake" /> {safeText(cite.title)}</div>
            <Source value={{ confidence_status: cite.status.split(" · ")[0], stale_warning: cite.status.includes("待复核"),
              source_url: cite.url, collected_at: cite.collected_at }} />
          </div>)}
        </div>
      </div>)}
      {pending && <><p className="ml-8 rounded-chip bg-lake-soft p-3 text-sm">{pending}</p><Loading label="正在查找相关资料并整理回复…" /></>}
      {error && <Failure message={error} />}
      <div ref={bottom} />
    </div>
    <div className="space-y-3 border-t border-stone p-4">
      <div className="flex flex-wrap gap-2">{suggestions.map((action, index) => <button type="button" className="filter-chip text-left"
        disabled={Boolean(pending)} onClick={() => send(action)} key={index}>{safeText(action)}</button>)}</div>
      <form className="space-y-2" onSubmit={submit}>
        <label className="sr-only" htmlFor="advisor-question">给东吴参谋的问题</label>
        <textarea className="studio-input min-h-20 w-full" id="advisor-question" placeholder="输入学习规划问题…" value={input}
          maxLength={1200} onChange={(event) => setInput(event.target.value)} disabled={Boolean(pending)} />
        <div className="flex flex-wrap justify-end gap-2">
          {onPlan && <button className="studio-button" type="button" disabled={!input.trim() || Boolean(pending)}
            onClick={() => { onPlan(input.trim()); setInput(""); }}>带到计划调整</button>}
          <button type="submit" className="studio-primary" disabled={!input.trim() || Boolean(pending)}><ArrowUp size={16} /> 发送</button>
        </div>
      </form>
      <p className="text-xs leading-5 text-ink-muted">{disclaimer}</p>
      <button className="text-link text-xs" type="button" onClick={() => { onClose(); correct({ type: "other", id: "advisor" }); }}>反馈纠错</button>
    </div>
  </Modal>;
}
