"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { safeStudentText, undergraduateYears, useGpaStudio, type GpaGradeRow } from "@/lib/workspace";
import type { CourseItem, MajorPlan } from "@/types/api";

const gradePoint = (score: number) => score < 60 ? 0 : 4 - 3 * Math.pow(100 - score, 2) / 1600;

function validGrade({ credits, score }: Pick<GpaGradeRow, "credits" | "score">) {
  const weight = Number(credits);
  const numericScore = Number(score);
  return {
    credits: Number.isFinite(weight) && weight > 0 ? weight : 0,
    score: score.trim() && Number.isFinite(numericScore) ? Math.max(0, Math.min(100, numericScore)) : null,
  };
}

export function calculateGpa(rows: Pick<GpaGradeRow, "score" | "credits" | "gradeOnly">[]) {
  const valid = rows.map((row) => ({ ...validGrade(row), gradeOnly: row.gradeOnly })).filter((row) => row.credits > 0);
  const graded = valid.filter((row): row is typeof row & { score: number } => !row.gradeOnly && row.score !== null);
  const weights = scaledCreditShares(graded.map((row) => row.credits));
  const average = weights ? graded.reduce((sum, row, index) => sum + weights[index] * row.score, 0) : null;
  const gpa = weights ? graded.reduce((sum, row, index) => sum + weights[index] * gradePoint(row.score), 0) : null;
  return { gpa, average, credits: valid.reduce((total, row) => total + row.credits, 0) };
}


function scaledCreditShares(credits: number[]) {
  const largest = credits.reduce((max, value) => Math.max(max, value), 0);
  if (!largest) return null;
  const total = credits.reduce((sum, value) => sum + value / largest, 0);
  return credits.map((value) => value / largest / total);
}

const gradeOnlyCourse = (course: CourseItem) => course.gpa_bearing === false ||
  /军训|军事|劳动教育|劳育|新生研讨|体测|体育|实践|思想政治|职业生涯规划/.test(course.name + course.module);

export function confirmedRemainingCredits(courses: CourseItem[], term: number) {
  const confirmed = courses.filter((course) => course.recommended_semester > term && !gradeOnlyCourse(course) &&
    (course.gpa_bearing === true || course.course_type === "百分制") && Number.isFinite(course.credits) && course.credits > 0);
  const total = confirmed.reduce((sum, course) => sum + course.credits, 0);
  return confirmed.length && Number.isFinite(total) ? total : undefined;
}

export function cumulativeGpa(graded: { credits: number; score: number }[], historyCredits: number, historyGpa: number) {
  const shares = scaledCreditShares([historyCredits, ...graded.map((row) => row.credits)]);
  if (!shares) return { gpa: null, gains: [] };
  return {
    gpa: graded.reduce((sum, row, index) => sum + shares[index + 1] * gradePoint(row.score), shares[0] * historyGpa),
    gains: graded.map((row, index) => shares[index + 1] *
      (gradePoint(Math.min(100, row.score + 5)) - gradePoint(row.score))),
  };
}

const curve = Array.from({ length: 41 }, (_, i) => ({ score: 60 + i, gpa: gradePoint(60 + i) }));
const blankRow = (id: number): GpaGradeRow => ({ id, name: "", credits: "", score: "" });
const nextId = (rows: GpaGradeRow[]) => rows.reduce((id, row) => Math.max(id, row.id), -1) + 1;

function numeric(value: string, max = Number.MAX_VALUE) {
  const amount = Number(value);
  return value.trim() && Number.isFinite(amount) && amount >= 0 && amount <= max ? amount : null;
}

export function importGpaTerm(rows: GpaGradeRow[], courses: CourseItem[], term: number) {
  const candidates = courses.filter((course) => course.recommended_semester === term);
  const existing = new Set(rows.map((row) => row.courseId).filter(Boolean));
  const migrated = rows.map((row) => {
    if (row.courseId) return row;
    const matches = candidates.filter((course) => course.name === row.name.trim() && !existing.has(course.course_id));
    if (matches.length !== 1) return row;
    existing.add(matches[0].course_id);
    return { ...row, courseId: matches[0].course_id };
  });
  const additions: GpaGradeRow[] = [];
  const startId = nextId(rows);
  for (const course of candidates) {
    if (existing.has(course.course_id)) continue;
    existing.add(course.course_id);
    additions.push({ id: startId + additions.length, courseId: course.course_id, name: course.name,
      credits: String(course.credits), score: "", gradeOnly: gradeOnlyCourse(course) });
  }
  return additions.length ? [...migrated.filter((row) => row.name || row.credits || row.score), ...additions] : migrated;
}

export function GpaStudioPanel({ major, grade, plan }: { major: string; grade: number; plan?: MajorPlan }) {
  const semesters = 2 * undergraduateYears(plan?.duration_years ?? grade);
  const [selectedTerm, setTerm] = useState(Math.min(semesters, grade * 2 - 1));
  const term = Math.min(selectedTerm, semesters);
  const [studio, update, ready] = useGpaStudio(major, term);
  const { rows, historicalCredits, historicalGpa } = studio;
  const { gpa, average, credits } = calculateGpa(rows);
  const graded = rows.flatMap((row) => {
    const valid = validGrade(row);
    return !row.gradeOnly && valid.credits > 0 && valid.score !== null ? [{ ...row, credits: valid.credits, score: valid.score }] : [];
  });
  const gradedCredits = graded.reduce((sum, row) => sum + row.credits, 0);
  const previousCredits = numeric(historicalCredits);
  const previousGpa = numeric(historicalGpa, 4);
  const historyValid = previousCredits !== null && (previousCredits === 0 || previousGpa !== null);
  const combinedCredits = (historyValid ? previousCredits : 0) + gradedCredits;
  const cumulative = cumulativeGpa(graded, historyValid ? previousCredits : 0, historyValid ? (previousGpa ?? 0) : 0);
  const combined = historyValid || (!historicalCredits && !historicalGpa) ? cumulative.gpa : null;
  const delta = combined !== null && previousCredits && previousGpa !== null ? combined - previousGpa : null;
  const leverage = graded.map((row, index) => ({ ...row, gain: cumulative.gains[index] })).sort((a, b) => b.gain - a.gain);
  const atRisk = graded.filter(({ score }) => score < 65);
  const setField = <K extends keyof Omit<GpaGradeRow, "id">>(id: number, field: K, value: GpaGradeRow[K]) =>
    update((prior) => ({ ...prior, rows: prior.rows.map((row) => row.id === id ? { ...row, [field]: value } : row) }));
  const importTerm = () => update((prior) => ({ ...prior, rows: importGpaTerm(prior.rows, plan?.courses ?? [], term) }));

  return <div className="space-y-4">
    <section className="studio-panel policy-editorial v8-panel space-y-4">
      <h2 className="v8-headline">苏大 GPA 决策实验室</h2>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-live="polite">
        <div className="v8-kpi" data-tone="lake"><dt>本学期加权 GPA</dt><dd className="v8-metric">{gpa?.toFixed(2) ?? "—"}</dd><dd>满分 4.0</dd></div>
        <div className="v8-kpi" data-tone="pine"><dt>叠加历史后累计 GPA</dt><dd className="v8-metric">{combined?.toFixed(2) ?? "—"}</dd>
          <dd className={delta !== null && delta < 0 ? "text-dongwu" : "text-pine"}>
            {delta === null ? "填写历史成绩可看变动" : "Δ " + (delta >= 0 ? "+" : "") + delta.toFixed(2)}</dd></div>
        <div className="v8-kpi" data-tone="dongwu"><dt>本学期加权均分</dt><dd className="v8-metric">{average?.toFixed(2) ?? "—"}</dd><dd>百分制</dd></div>
        <div className="v8-kpi" data-tone="ginkgo"><dt>计绩学分 / 总录入</dt><dd className="v8-metric">
          {Number.isFinite(gradedCredits) ? Number(gradedCredits.toFixed(2)) : "—"} / {Number.isFinite(credits) ? Number(credits.toFixed(2)) : "—"}</dd>
          <dd>计绩课程须录入百分制成绩</dd></div>
      </dl>
      <fieldset className="border-t border-stone pt-3">
        <legend className="section-title pr-2">历史累计 GPA</legend>
        <div className="grid gap-3 md:grid-cols-2">
          {([["historicalCredits", "此前已修计绩总学分", historicalCredits, undefined], ["historicalGpa", "此前累计 GPA", historicalGpa, 4]] as const)
            .map(([key, label, value, max]) => <label className="v8-field" key={key}>{label}
              <input className="studio-input" type="number" min={0} max={max} step="any" disabled={!ready} value={value}
                onChange={(event) => { const next = event.target.value; update((prior) => ({ ...prior, [key]: next })); }} />
            </label>)}
        </div>
        <p className="mt-2 text-xs text-ink-muted">历史学分须排除下方本学期课程，第一次试算可以留空。</p>
      </fieldset>
    </section>

    <section className="studio-panel v8-panel space-y-4">
      <h3 className="section-title">本学期课程与成绩</h3>
      <div className="flex flex-wrap gap-2">
        <select className="studio-input" aria-label="选择预填学期" value={term} onChange={(event) => setTerm(Number(event.target.value))}>
          {Array.from({ length: semesters }, (_, index) => <option value={index + 1} key={index}>第 {index + 1} 学期</option>)}
        </select>
        <button className="studio-button" type="button" disabled={!ready || !plan?.courses.some((course) => course.recommended_semester === term)}
          onClick={importTerm}>导入本专业课程</button>
        <button className="studio-button" type="button" disabled={!ready} onClick={() => update((prior) =>
          ({ ...prior, rows: [...prior.rows, blankRow(nextId(prior.rows))] }))}><Plus size={15} aria-hidden="true" />加一门课</button>
        <button className="studio-button" type="button" disabled={!ready} onClick={() => update((prior) =>
          ({ ...prior, rows: [blankRow(nextId(prior.rows))] }))}>清空重填</button>
      </div>
      <div className="table-scroll v8-table-wrap" tabIndex={0} role="region" aria-label="本学期成绩录入表">
        <table className="studio-table v8-table min-w-[38rem]">
          <thead><tr>{["课程名", "学分", "百分制成绩", "等级制 / 不计绩点", "绩点", "移除"].map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>{rows.map((row, index) => {
            const valid = validGrade(row);
            const point = !row.gradeOnly && valid.credits > 0 && valid.score !== null ? gradePoint(valid.score) : null;
            const tone = point === null ? "neutral" : point >= 3.8 ? "pine" : point >= 3 ? "lake" : point >= 2 ? "ginkgo" : "dongwu";
            const label = "第 " + (index + 1) + " 门课";
            return <tr key={row.id}>
              <td><input className="studio-input w-full min-w-36" value={row.name} maxLength={80} aria-label={label + "的名称"} disabled={!ready}
                onChange={(event) => setField(row.id, "name", safeStudentText(event.target.value))} /></td>
              <td><input className="studio-input w-20" type="number" min={0} step="any" aria-label={label + "的学分"} disabled={!ready}
                value={row.credits} onChange={(event) => setField(row.id, "credits", event.target.value)} /></td>
              <td><input className="studio-input w-24" type="number" min={0} max={100} step="any" aria-label={label + "的成绩"}
                disabled={!ready || row.gradeOnly} value={row.score} onChange={(event) => setField(row.id, "score", event.target.value)}
                onBlur={() => { if (valid.score !== null && row.score !== String(valid.score)) setField(row.id, "score", String(valid.score)); }} /></td>
              <td><input type="checkbox" aria-label={label + "不计绩点"} checked={Boolean(row.gradeOnly)} disabled={!ready}
                onChange={(event) => setField(row.id, "gradeOnly", event.target.checked)} /></td>
              <td><span className={"studio-tag studio-tag-" + tone}>{point?.toFixed(2) ?? "—"}</span></td>
              <td><button className="studio-button" type="button" aria-label={"删除 " + (row.name || label)} disabled={!ready}
                onClick={() => update((prior) => ({ ...prior, rows: prior.rows.filter((item) => item.id !== row.id) }))}>
                <Trash2 size={15} aria-hidden="true" /></button></td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      <p className="text-xs text-ink-muted">导入军训、劳育、体育、实践和新生研讨时预选等级制，可按成绩单更改。</p>
    </section>

    <div className="grid gap-4 lg:grid-cols-2">
      <section className="studio-panel v8-panel space-y-3">
        <h3 className="section-title">苏大绩点曲线</h3>
        <p className="text-sm">GPA = 4 − 3(100−x)²/1600，60 分以下计 0。</p>
        <div className="h-56 min-w-0">
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <AreaChart data={curve} accessibilityLayer margin={{ left: -12, right: 12, top: 8 }}>
              <CartesianGrid stroke="#D8DEE5" strokeDasharray="4 4" />
              <XAxis type="number" dataKey="score" domain={[60, 100]} ticks={[60, 70, 80, 90, 100]} />
              <YAxis domain={[1, 4]} ticks={[1, 2, 3, 4]} />
              <Tooltip labelFormatter={(score) => score + " 分"} formatter={(value: number) => [value.toFixed(2), "绩点"]} />
              <Area dataKey="gpa" stroke="#255C99" strokeWidth={2} fill="#C6DAEE" isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
        <p className="studio-callout lake">65 → 75 分增加 1.13 绩点，85 → 90 分增加 0.23 绩点。提分顺序可先看学分权重和及格风险。</p>
      </section>
      <section className="studio-panel v8-panel space-y-3">
        <h3 className="section-title">单科提分杠杆</h3>
        <p className="text-sm text-ink-secondary">每门课单独提高 5 分，上限 100 分。显示对{combined === null || !historyValid ? "本学期" : "累计"} GPA 的影响。</p>
        {!!atRisk.length && <div className="studio-callout crimson"><h4 className="font-semibold">挂科风险预警</h4>
          <p>{atRisk.map((row) => (row.name || "未命名课程") + " · " + row.score + " 分").join("、")}</p></div>}
        {leverage.length ? <ol className="max-h-64 space-y-2 overflow-auto" aria-label="各科可提升 GPA 排名">
          {leverage.map((row, index) => <li className={"v8-action flex flex-wrap justify-between gap-2 " + (index === 0 && row.gain > 0 ? "bg-pine-soft" : "")} key={row.id}>
            <span>{index + 1}. {row.name || "未命名课程"} · {row.credits} 学分{index === 0 && row.gain > 0 ? " · 优先提分" : ""}</span>
            <strong className="tabular-nums text-pine">+{row.gain.toFixed(4)}</strong>
          </li>)}</ol> : <p className="text-sm text-ink-muted">录入计绩课程的学分和成绩后显示排序。</p>}
      </section>
    </div>

    <GpaTarget combined={combined} credits={combinedCredits} confirmedRemaining={confirmedRemainingCredits(plan?.courses ?? [], term)} remainingTerms={Math.max(0, semesters - term)} />
  </div>;
}

const presets = [
  ["3.85", "冲刺高绩点目标"], ["3.65", "优秀学业参考"], ["3.45", "稳健进阶参考"], ["3.00", "良好学业基线"],
];
const targetFields = [
  ["done", "当前已修计绩学分", undefined], ["current", "当前累计 GPA", 4], ["remaining", "预计剩余计绩学分", undefined], ["target", "目标 GPA", 4],
] as const;

export function GpaTarget({ combined, credits, confirmedRemaining, remainingTerms }: { combined: number | null; credits: number; confirmedRemaining?: number; remainingTerms: number }) {
  const [input, setInput] = useState({ done: "", current: "", remaining: "", target: "" });
  const [done, current, remaining, target] = targetFields.map(([key, , max]) => numeric(input[key], max));
  const required = done !== null && current !== null && remaining !== null && target !== null
    ? remaining > 0 ? target + (target - current) * (done / remaining) : done > 0 ? current >= target ? 0 : Infinity : null
    : null;
  const status = required === null ? null : required <= 0 ? ["已锁定目标", "pine"] : required <= 3.35 ? ["稳健可达", "pine"]
    : required <= 3.75 ? ["需要冲刺", "lake"] : required <= 4 ? ["极限挑战", "ginkgo"] : ["超过 4.0 上限", "dongwu"];
  const score = required !== null && required > 0 && required <= 4 ? 100 - Math.sqrt((4 - Math.max(1, required)) * 1600 / 3) : null;
  return <section className="studio-panel v8-panel space-y-4">
    <h3 className="section-title">目标 GPA 反推</h3>
    <div className="flex flex-wrap gap-2" role="group" aria-label="目标 GPA 预设">{presets.map(([value, label]) =>
      <button type="button" className="filter-chip" aria-pressed={input.target === value} key={value}
        onClick={() => setInput((prior) => ({ ...prior, target: value }))}>{value} {label}</button>)}</div>
    <button type="button" className="studio-button" disabled={combined === null || !Number.isFinite(credits) || credits <= 0}
      onClick={() => {
        if (combined === null) return;
        setInput((prior) => ({ ...prior, done: String(Number(credits.toFixed(2))), current: String(Number(combined.toFixed(2))),
          remaining: prior.remaining || (confirmedRemaining === undefined ? "" : String(Number(confirmedRemaining.toFixed(2)))) }));
      }}>
      一键同步上方已修学分与 GPA
    </button>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{targetFields.map(([key, label, max]) => <label key={key} className="v8-field">{label}
      <input className="studio-input" type="number" step="any" min={0} max={max} value={input[key]}
        onChange={(event) => setInput({ ...input, [key]: event.target.value })} />
    </label>)}</div>
    <div className="studio-callout lake" aria-live="polite">
      {status && required !== null ? <>
        <span className={"studio-tag studio-tag-" + status[1]}>{status[0]}</span>
        <p>剩余课程所需 GPA <strong>{Number.isFinite(required) ? Math.max(0, required).toFixed(2) : "—"}</strong>
          {" · "}同分情况下所需成绩 <strong>{score === null ? "—" : score.toFixed(1) + " 分"}</strong></p>
        {remainingTerms > 0 && remaining !== null && remaining > 0 && <p>剩余 {remainingTerms} 学期，平均每学期约 {(remaining / remainingTerms).toFixed(1)} 计绩学分。
          {score !== null && "可先以每学期 " + score.toFixed(1) + " 分做排课估算。"} </p>}
      </> : <p>填入已修学分、当前绩点和剩余计绩学分即可测算。</p>}
      <p className="text-xs text-ink-secondary">保研、奖学金和选调前 50% 的排名条件须核对同专业同年级排名百分位及当年公告，固定 GPA 仅作规划参考。同步仅预填明确计绩的后续课程学分，请对照教务成绩口径手动补充或调整剩余计绩学分。</p>
    </div>
  </section>;
}
