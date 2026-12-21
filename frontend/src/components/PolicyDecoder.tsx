"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { checklistItemKey, grades, safeStudentText, usePolicyMaterials } from "@/lib/workspace";
import type { PolicyDecoderGuide } from "@/types/api";

const policyText = (value: string) => safeStudentText(value, undefined, true);

export function PolicyDecoder({ guide, grade, initialTerm, overviewHighlights }: {
  guide: PolicyDecoderGuide; grade?: number; initialTerm?: string; overviewHighlights?: ReactNode;
}) {
  const [personaId, setPersonaId] = useState<string>();
  const [term, setTerm] = useState(initialTerm ?? guide.jargon_buster[0]?.term);
  const [checks, updateChecks, ready] = usePolicyMaterials();
  const dictionary = useRef<HTMLElement>(null);
  const gradeLabel = grade ? grades[grade - 1] : undefined;
  const persona = guide.by_persona.find((row) => row.persona_id === personaId)
    ?? guide.by_persona.find((row) => gradeLabel && row.label.includes(gradeLabel))
    ?? guide.by_persona[0];
  const jargon = guide.jargon_buster.find((item) => item.term === term);
  const table = guide.comparison_table;
  const materials = guide.required_materials_checklist ?? [];
  const faq = guide.deep_faq ?? [];
  const materialKey = (item: string) => guide.tab_id + ":" + checklistItemKey(item);
  const count = materials.filter((item) => checks[materialKey(item)]).length;

  useEffect(() => {
    if (!initialTerm) return;
    setTerm(initialTerm);
    dictionary.current?.focus({ preventScroll: true });
    dictionary.current?.scrollIntoView({ block: "start" });
  }, [initialTerm]);

  const sections = [
    ["personas", "按年级决策", Boolean(persona)], ["comparison", "多轨对比表", Boolean(table)],
    ["journey", "闯关路线", true], ["materials", "必备材料清单", materials.length > 0],
    ["pitfalls", "5大避坑", true], ["jargon", "黑话词典", true], ["faq", "高频深问", faq.length > 0],
    ["official-details", "官方细则", true],
  ] as const;
  return <section className="v8-editorial space-y-5" aria-label="东吴政策白话图解馆">
    <header className="studio-panel policy-editorial v8-panel space-y-5">
      <h2 className="v8-headline">{policyText(guide.headline)}</h2>
      {!!guide.kpi_cards?.length && <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {guide.kpi_cards.map(({ label, value, note, tone }) => <div className="v8-kpi" data-tone={tone} key={label}>
          <dt>{policyText(label)}</dt><dd className="v8-metric">{policyText(value)}</dd><dd>{policyText(note)}</dd>
        </div>)}
      </dl>}
      <p className="max-w-[76ch] text-sm leading-7 sm:text-base">{policyText(guide.plain_tldr.what_is_it)}</p>
      <div className="studio-callout lake max-w-[76ch]"><h3>适合人群</h3><p>{policyText(guide.plain_tldr.who_should_aim)}</p></div>
      <div className="studio-callout crimson max-w-[76ch]"><h3>三条硬红线</h3>
        <ol className="list-decimal space-y-1 pl-5">{guide.plain_tldr.three_hard_lines.map((line) => <li key={line}>{policyText(line)}</li>)}</ol>
      </div>
      <p className="studio-tag studio-tag-lake"><strong>最晚启动窗口</strong> · {policyText(guide.plain_tldr.latest_start_time)}</p>
    </header>

    <nav className="studio-panel v8-jump flex flex-wrap gap-2 p-3" aria-label="政策指南目录">
      {sections.filter(([, , visible]) => visible).map(([id, label]) => <a className="filter-chip" href={"#policy-" + id} key={id} onClick={() => {
        if (id !== "official-details") return;
        const official = document.getElementById("policy-official-details");
        if (official instanceof HTMLDetailsElement) official.open = true;
      }}>{label}</a>)}
    </nav>

    {persona && <section id="policy-personas" className="studio-panel v8-panel v8-anchor space-y-4">
      <h3 className="section-title">按年级决策</h3>
      <div className="flex flex-wrap gap-2" role="group" aria-label="选择我的情况">{guide.by_persona.map((item) =>
        <button type="button" className="filter-chip" key={item.persona_id} aria-pressed={persona.persona_id === item.persona_id}
          onClick={() => setPersonaId(item.persona_id)}>{item.label}</button>)}</div>
      <div className="space-y-4 text-sm leading-6" aria-live="polite">
        <p className="font-semibold">{policyText(persona.verdict)}</p>
        <ol className="grid gap-3 md:grid-cols-3">{persona.top_3_actions.map((action, index) => <li key={action} className="v8-action">
          <span aria-hidden="true" className="v8-step-no">{String(index + 1).padStart(2, "0")}</span>
          <p>{policyText(action)}</p>
        </li>)}</ol>
        <div className="studio-callout lake"><h4 className="font-semibold">现在不用着急</h4><p>{policyText(persona.dont_worry_yet)}</p></div>
      </div>
    </section>}

    {table && <section id="policy-comparison" className="studio-panel v8-panel v8-anchor space-y-3">
      <h3 className="section-title" id="policy-comparison-title">{policyText(table.title)}</h3>
      <div className="table-scroll v8-table-wrap" role="region" tabIndex={0} aria-labelledby="policy-comparison-title">
        <table className="studio-table v8-table min-w-[32rem]" aria-labelledby="policy-comparison-title">
          <thead><tr>{table.columns.map((column) => <th key={column} scope="col">{policyText(column)}</th>)}</tr></thead>
          <tbody>{table.rows.map(([label, ...cells], index) => <tr key={index}>
            <th scope="row">{policyText(label)}</th>{cells.map((cell, column) => <td key={column}>{policyText(cell)}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
    </section>}

    {overviewHighlights}

    <section id="policy-journey" className="studio-panel v8-panel v8-anchor space-y-4">
      <h3 className="section-title">闯关路线</h3>
      <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{guide.journey_steps.map((step, index) =>
        <li key={step.step_no} className="min-w-0 rounded-panel border border-stone border-t-2 border-t-lake bg-canvas">
          <details open={index === 0} className="v8-details">
            <summary><span className="v8-step-no">{String(step.step_no).padStart(2, "0")}</span>
              <span className="flex-1"><strong className="block">{policyText(step.title)}</strong>
                <span className="studio-tag studio-tag-lake mt-1">{policyText(step.timing)}</span></span><ChevronDown aria-hidden="true" size={16} />
            </summary>
            <div className="space-y-3 px-4 pb-4 text-sm">
              <div className="policy-highlight" data-tone="ginkgo"><p>{policyText(step.gatekeeper)}</p></div>
              <ul className="list-disc space-y-1 pl-5 leading-6">{step.deliverables.map((item) => <li key={item}>{policyText(item)}</li>)}</ul>
              <p className="border-t border-stone pt-2 text-xs text-ink-secondary">审核 · {policyText(step.approver)}</p>
            </div>
          </details>
        </li>)}</ol>
    </section>

    {!!materials.length && <section id="policy-materials" className="studio-panel v8-panel v8-anchor space-y-3">
      <h3 className="section-title">必备材料清单</h3>
      <p className="text-sm font-semibold text-pine" aria-live="polite">已备齐 {count} / {materials.length} 项材料</p>
      <progress className="v8-progress" aria-label="材料准备进度" value={count} max={materials.length} />
      <ul className="grid gap-2 md:grid-cols-2">{materials.map((item) => <li key={materialKey(item)}>
        <label className="v8-check"><input type="checkbox" disabled={!ready} checked={Boolean(checks[materialKey(item)])}
          onChange={(event) => updateChecks(materialKey(item), event.target.checked)} />{policyText(item)}</label>
      </li>)}</ul>
    </section>}

    <section id="policy-pitfalls" className="studio-panel v8-panel v8-anchor space-y-4">
      <h3 className="section-title">5大避坑</h3>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">{guide.top_five_pitfalls.map((pitfall) =>
        <dl key={pitfall.myth} className="v8-action space-y-3">
          {([["误区", pitfall.myth, "dongwu"], ["真相", pitfall.reality, "lake"], ["动作", pitfall.fix_action, "pine"]] as const)
            .map(([label, detail, tone]) => <div key={label} className="space-y-1">
              <dt><span className={"studio-tag studio-tag-" + tone}>{label}</span></dt><dd>{policyText(detail)}</dd>
            </div>)}
        </dl>)}</div>
    </section>

    <section id="policy-jargon" ref={dictionary} tabIndex={-1} className="studio-panel v8-panel v8-anchor space-y-4">
      <h3 className="section-title">黑话词典</h3>
      <div className="flex flex-wrap gap-2" role="group" aria-label="政策术语">{guide.jargon_buster.map((item) =>
        <button className="filter-chip" type="button" key={item.term} aria-pressed={term === item.term}
          aria-controls="policy-definition" onClick={() => setTerm(item.term)}>{item.term}</button>)}</div>
      <div id="policy-definition" aria-live="polite">{jargon && <div className="studio-callout lake">
        <h4 className="font-semibold">{policyText(jargon.term)}</h4><p>{policyText(jargon.plain_meaning)}</p>
      </div>}</div>
    </section>

    {!!faq.length && <section id="policy-faq" className="studio-panel v8-panel v8-anchor space-y-3">
      <h3 className="section-title">高频深问</h3>
      {faq.map(({ q, a }, index) => <details className="v8-details rounded-panel border border-stone" key={q} open={index === 0}>
        <summary><strong className="flex-1">{policyText(q)}</strong><ChevronDown aria-hidden="true" size={17} /></summary>
        <p className="px-4 pb-4 text-sm leading-7 text-ink-secondary">{policyText(a)}</p>
      </details>)}
    </section>}
  </section>;
}
