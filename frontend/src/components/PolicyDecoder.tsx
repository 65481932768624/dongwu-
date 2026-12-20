"use client";

import { useEffect, useRef, useState } from "react";
import type { PolicyDecoderGuide } from "@/types/api";
import { BulletList } from "./WorkspaceUI";

export function PolicyDecoder({ guide, grade, initialTerm }: { guide: PolicyDecoderGuide; grade?: number; initialTerm?: string }) {
  const [personaId, setPersonaId] = useState<string>();
  const [term, setTerm] = useState(initialTerm ?? "");
  const definition = useRef<HTMLDivElement>(null);
  const gradeLabel = grade ? ["大一", "大二", "大三", "大四"][grade - 1] : undefined;
  const persona = guide.by_persona.find((row) => row.persona_id === personaId)
    ?? guide.by_persona.find((row) => gradeLabel && row.label.includes(gradeLabel))
    ?? guide.by_persona[0];
  const jargon = guide.jargon_buster.find((item) => item.term === term);
  useEffect(() => { if (initialTerm) definition.current?.scrollIntoView({ block: "center" }); }, [initialTerm]);
  return <section className="space-y-4" aria-label="东吴政策白话图解馆">
    <article className="studio-panel policy-editorial space-y-3 p-5 sm:p-6">
      <p className="text-xs font-semibold tracking-wider text-dongwu">东吴政策白话图解馆 · 30 秒速懂</p>
      <h2 className="text-xl font-semibold sm:text-2xl">{guide.headline}</h2>
      <p className="max-w-4xl text-sm leading-7">{guide.plain_tldr.what_is_it}</p>
      <p className="text-sm leading-6 text-ink-secondary"><strong>适合谁</strong> · {guide.plain_tldr.who_should_aim}</p>
      <ul className="flex flex-wrap gap-2">{guide.plain_tldr.three_hard_lines.map((line) =>
        <li key={line} className="studio-tag studio-tag-dongwu font-semibold">{line}</li>)}</ul>
      <p className="studio-tag studio-tag-lake">最晚启动 · {guide.plain_tldr.latest_start_time}</p>
    </article>
    <article className="studio-panel space-y-3 p-5">
      <h3 className="section-title">我是大几 / 什么情况？</h3>
      <div className="flex flex-wrap gap-2" role="group" aria-label="选择我的情况">{guide.by_persona.map((item) =>
        <button type="button" className="filter-chip" key={item.persona_id} aria-pressed={persona?.persona_id === item.persona_id}
          onClick={() => setPersonaId(item.persona_id)}>{item.label}</button>)}</div>
      {persona && <div className="space-y-3 text-sm leading-6" aria-live="polite">
        <p className="font-semibold">{persona.verdict}</p>
        <ol className="grid list-decimal gap-2 pl-5 sm:grid-cols-3 sm:gap-6">{persona.top_3_actions.map((action) => <li key={action}>{action}</li>)}</ol>
        <p className="studio-callout lake"><strong>现在不用着急</strong> · {persona.dont_worry_yet}</p>
      </div>}
    </article>
    <article className="studio-panel space-y-3 p-5">
      <h3 className="section-title">可视化闯关路线图</h3>
      <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{guide.journey_steps.map((step) =>
        <li key={step.step_no} className="flex flex-col gap-2 rounded-panel border border-stone border-t-2 border-t-lake bg-canvas p-3 text-sm">
          <h4 className="font-semibold">第 {step.step_no} 关 · {step.title}</h4>
          <p className="text-xs text-ink-muted">{step.timing}</p>
          <p className="studio-tag studio-tag-ginkgo self-start">{step.gatekeeper}</p>
          <BulletList items={step.deliverables} />
          <p className="mt-auto border-t border-stone pt-2 text-xs text-ink-secondary">审核 · {step.approver}</p>
        </li>)}</ol>
    </article>
    <article className="studio-panel space-y-4 p-5">
      <h3 className="section-title">小白最容易踩的 5 个坑</h3>
      <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-5">{guide.top_five_pitfalls.map((pitfall) =>
        <dl key={pitfall.myth} className="space-y-1.5 rounded-panel border border-stone p-3 text-sm leading-6">
          <dt className="font-semibold text-dongwu">常见误区</dt><dd>{pitfall.myth}</dd>
          <dt className="font-semibold text-lake">真实政策</dt><dd>{pitfall.reality}</dd>
          <dt className="font-semibold text-pine">避坑动作</dt><dd>{pitfall.fix_action}</dd>
        </dl>)}</div>
      <h3 className="section-title">黑话名词秒懂词典</h3>
      <div className="flex flex-wrap gap-2" role="group" aria-label="政策术语">{guide.jargon_buster.map((item) =>
        <button className="filter-chip" type="button" key={item.term} aria-pressed={term === item.term}
          onClick={() => setTerm(term === item.term ? "" : item.term)}>{item.term}</button>)}</div>
      <div ref={definition} aria-live="polite">{jargon && <p className="studio-callout lake text-sm"><strong>{jargon.term}</strong> · {jargon.plain_meaning}</p>}</div>
    </article>
  </section>;
}
