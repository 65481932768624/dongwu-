"use client";

import { useState } from "react";
import { Check, ListChecks } from "lucide-react";
import type { ClarificationRequest } from "@/types/agentStream";
import type { ClarificationAnswers } from "@/lib/state/useAgentSession";

interface Props {
  card: ClarificationRequest;
  summary?: string;
  pending: boolean;
  busy: boolean;
  onSubmit: (answers: ClarificationAnswers, skipped: string[]) => void;
}

export function ClarificationCard({ card, summary, pending, busy, onSubmit }: Props) {
  const [choices, setChoices] = useState<Record<string, string[]>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [skipped, setSkipped] = useState<string[]>([]);
  if (summary || !pending) return <p className="aw-clarified">
    <Check size={14} />{summary ? "已确认 · " + summary : "已结束本次澄清"}
  </p>;

  function choose(id: string, value: string, multi: boolean) {
    setSkipped(prev => prev.filter(k => k !== id));
    setChoices(prev => {
      const old = prev[id] ?? [];
      const next = old.includes(value) ? old.filter(v => v !== value) : [...(multi ? old : []), value];
      return { ...prev, [id]: next };
    });
  }

  const answers = Object.fromEntries(card.questions.map(({ id }) =>
    [id, skipped.includes(id) ? [] : [...(choices[id] ?? []), notes[id]?.trim()].filter(Boolean)]));
  const ready = card.questions.every(q => skipped.includes(q.id) || answers[q.id].length);
  return <form className="aw-clarify" onSubmit={e => {
    e.preventDefault();
    if (!busy && ready) onSubmit(answers, skipped);
  }}>
    <header><ListChecks size={18} /><h3>{card.title}</h3><small>第 {card.round} / 2 轮</small></header>
    <p>{card.reason}</p>
    {card.questions.map(({ id, question, options, multi_select }, index) => {
      const skip = skipped.includes(id);
      return <fieldset key={id} disabled={busy}>
        <legend>{index + 1}. {question} <small>{multi_select ? "多选" : "单选"}</small></legend>
        <div>
          {options.map(option => <button key={option} type="button"
            aria-pressed={!skip && !!choices[id]?.includes(option)}
            onClick={() => choose(id, option, multi_select)}>{option}</button>)}
          <button type="button" className="aw-skip" aria-pressed={skip}
            onClick={() => setSkipped(prev => skip ? prev.filter(k => k !== id) : [...prev, id])}>
            暂不提供 / 按常规估算
          </button>
        </div>
        <input type="text" aria-label={question + " 自定义补充"} maxLength={200} disabled={skip}
          placeholder="自定义补充（可选，最多 200 字）" autoComplete="off" value={skip ? "" : notes[id] ?? ""}
          onKeyDown={e => { if (e.key === "Enter" && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault(); }}
          onChange={e => setNotes({ ...notes, [id]: e.target.value })} />
      </fieldset>;
    })}
    <button type="submit" className="aw-primary" disabled={busy || !ready}>确认并继续分析</button>
  </form>;
}
