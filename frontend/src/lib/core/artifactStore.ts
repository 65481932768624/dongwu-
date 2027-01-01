import type { AcademicEvaluateResponse } from "@/types/api";
import type { AgentArtifact, AgentArtifactKind, ArtifactHistory, WeeklyTask, DecisionCriterion, DecisionOption, AgentEvidenceItem, AgentCitedSource } from "@/types/agentStream";
import { validEid, verifiedSourceUrl } from "./citationSafety";
import { safeSourceUrl } from "../privacy";
import { roundCredits } from "../academicCredits";
import { foldIcsLine, icsText, shanghaiDate } from "./calendarIcs";
import { auditRedlines, cleanAgentData } from "./redlineGuardrail";

export const artifactKey = "soopath-v22-artifacts";
export const artifactKinds: AgentArtifactKind[] = ["weekly_plan", "outreach_email", "academic_checklist", "gpa_diagnostic", "decision_matrix"];
export const emptyArtifacts = (): ArtifactHistory => ({ weekly_plan: [], outreach_email: [], academic_checklist: [], gpa_diagnostic: [], decision_matrix: [] });

export function rebalanceWeeklyMinutes<T extends { minutes: number }>(tasks: T[], totalMinutes: number): T[] {
  if (!Number.isSafeInteger(totalMinutes) || totalMinutes < 0 || !tasks.length) throw new Error("无效的周计划时长");
  const result = tasks.map(t => {
    if (!Number.isFinite(t.minutes)) throw new Error("无效的任务时长");
    const lower = Math.floor(t.minutes);
    const rounded = t.minutes - lower === 0.5 && lower % 2 === 0 ? lower : Math.round(t.minutes);
    return { ...t, minutes: Math.max(0, rounded) };
  });
  const total = result.reduce((sum, row) => sum + row.minutes, 0);
  const active = result.filter(row => !total || row.minutes);
  const last = active[active.length - 1];
  if (total && last.minutes + totalMinutes >= total) last.minutes += totalMinutes - total;
  else {
    let left = totalMinutes;
    for (const row of active.slice(0, -1)) {
      row.minutes = Math.floor((row.minutes || 1) * totalMinutes / (total || active.length));
      left -= row.minutes;
    }
    last.minutes = left;
  }
  return result;
}

export function weeklyTasks(artifact: AgentArtifact): WeeklyTask[] {
  const rows = artifact.data.tasks;
  return Array.isArray(rows) ? rows.filter(t => t && typeof t.title === "string" &&
    Number.isInteger(t.minutes) && t.minutes >= 0 && t.minutes <= 10080 &&
    (t.evidence_id === undefined || typeof t.evidence_id === "string")) : [];
}

export function buildWeeklyPlanMarkdown(artifact: AgentArtifact) {
  const { title, data } = artifact;
  return ["# " + title, `每周 ${data.total_minutes} 分钟`, data.focus_summary || "", "",
    ...weeklyTasks(artifact).map(t => {
      const label = [t.day_hint, t.category, t.title].filter(Boolean).join(" · ");
      const cite = t.evidence_id ? ` [${t.evidence_id}]` : "";
      return `- [${t.done ? "x" : " "}] ${label}（${t.minutes} 分钟） ${t.deliverable || ""}${cite}`.trimEnd();
    })].join("\n");
}

// Schedule the next complete week, starting at 19:00 China time. Same-day entries run consecutively.
export function buildWeeklyPlanIcs(artifact: AgentArtifact, now = new Date()) {
  const stamp = (time: Date) => time.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const { year, month, day } = shanghaiDate(now);
  const today = new Date(Date.UTC(year, month - 1, day, 11));
  const monday = +today + (8 - (today.getUTCDay() || 7)) * 86400000;
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//SooPath Advisor//Weekly Plan 22//ZH", "CALSCALE:GREGORIAN"];
  const offsets = Array(7).fill(0);
  weeklyTasks(artifact).forEach((task, index) => {
    if (!task.minutes) return;
    const hint = String(task.day_hint ?? "").match(/(?:周|星期|礼拜)([一二三四五六日天末1-7])/);
    const weekday = hint ? (Number(hint[1]) || "一二三四五六日".indexOf(hint[1].replace("天", "日").replace("末", "六")) + 1) - 1 : index % 7;
    const start = monday + weekday * 86400000 + offsets[weekday] * 60000;
    offsets[weekday] += task.minutes;
    lines.push("BEGIN:VEVENT", `UID:${monday}-${encodeURIComponent(artifact.artifact_id)}-${index}@soopath.local`,
      "SEQUENCE:" + artifact.version, "DTSTAMP:" + stamp(now), "DTSTART:" + stamp(new Date(start)),
      "DTEND:" + stamp(new Date(start + task.minutes * 60000)), "SUMMARY:" + icsText(task.title),
      "DESCRIPTION:" + icsText([task.category, task.deliverable].filter(Boolean).join(" · ")), "END:VEVENT");
  });
  return [...lines, "END:VCALENDAR"].map(foldIcsLine).join("\r\n") + "\r\n";
}

export function academicData(result: AcademicEvaluateResponse) {
  const { major_id, major_name, college, current_semester, completed_credits, total_credits_required,
    completion_pct, module_gaps, has_detailed_dag, transfer_diff, course_nodes } = result;
  const names = new Map(course_nodes.map(c => [c.course_id, c.name]));
  const completed_course_ids = course_nodes.filter(c => c.status === "completed").map(c => c.course_id);
  const pending = course_nodes.filter(c => c.status !== "completed");
  const fields = ({ course_id, name, credits, recommended_semester, status, missing_prereqs }: typeof pending[number]) =>
    ({ course_id, name, credits, recommended_semester, status, missing_prereqs });
  return {
    major_id, major_name, college, current_semester, completed_credits, total_credits_required, completion_pct,
    module_gaps, has_detailed_dag, transfer_diff, completed_course_ids,
    remaining_credits: roundCredits(Math.max(0, total_credits_required - completed_credits)),
    needs_course_input: !completed_course_ids.length,
    pending_core_courses: pending.filter(c => c.is_core).map(fields),
    blocked_courses: pending.filter(c => c.missing_prereqs.length).map(c => ({
      ...fields(c), missing_prereq_names: c.missing_prereqs.map(id => names.get(id) ?? id),
    })),
  };
}

export function pushArtifactVersion(history: Partial<ArtifactHistory>, artifact: AgentArtifact): ArtifactHistory {
  const stack = (history[artifact.kind] ?? []).filter(a => a.version !== artifact.version || a.artifact_id !== artifact.artifact_id);
  return { ...emptyArtifacts(), ...history, [artifact.kind]: [...stack, artifact].sort((a,b) => a.version - b.version).slice(-12) };
}
export function latestArtifactsList(history: Partial<ArtifactHistory>) {
  return artifactKinds.flatMap(kind => history[kind]?.slice(-1) ?? []);
}

export function isArtifact(value: unknown): value is AgentArtifact {
  const a = value as AgentArtifact;
  return !!a && artifactKinds.includes(a.kind) && typeof a.artifact_id === "string" && !!a.artifact_id &&
    typeof a.title === "string" && Number.isSafeInteger(a.version) && a.version > 0 &&
    !!a.data && typeof a.data === "object" && !Array.isArray(a.data) &&
    [a.summary, a.revision_note, a.updated_at].every(v => v === undefined || typeof v === "string") &&
    [a.evidence_ids, a.source_urls].every(arr => Array.isArray(arr) && arr.every(v => typeof v === "string"));
}

// Versions are immutable. Editing a draft should not re-filter twelve unchanged course graphs per keystroke.
const cleanVersions = new WeakMap<AgentArtifact, AgentArtifact>();
function sanitizeStoredArtifact(item: AgentArtifact): AgentArtifact {
  const safe = cleanAgentData(item);
  if (item.kind !== "outreach_email") return safe;
  const rawEmail = typeof item.data.recipient_email === "string" ? item.data.recipient_email : "";
  const verifiedEmail = /^[\w+%.-]+@suda\.edu\.cn$/i.test(rawEmail) ? rawEmail : safe.data.recipient_email;
  const advisor = typeof item.data.advisor_name === "string" && item.data.advisor_name.trim() && item.data.lab_id
    ? item.data.advisor_name : safe.data.advisor_name;
  const labName = typeof item.data.lab_name === "string" && item.data.lab_name.trim() && item.data.lab_id
    ? item.data.lab_name : safe.data.lab_name;
  return { ...safe, data: { ...safe.data, advisor_name: advisor, lab_name: labName, recipient_email: verifiedEmail } };
}

export function saveArtifactsToStorage(history: ArtifactHistory) {
  try {
    const cleaned = emptyArtifacts();
    for (const kind of artifactKinds) {
      cleaned[kind] = (history[kind] ?? []).slice(-12).filter(isArtifact).map(item => {
        const cached = cleanVersions.get(item);
        if (cached) return cached;
        const safe = sanitizeStoredArtifact(item);
        cleanVersions.set(item, safe);
        return safe;
      });
    }
    localStorage.setItem(artifactKey, JSON.stringify(cleaned));
    return true;
  } catch { return false; }
}

export function loadArtifactsFromStorage() {
  let history = emptyArtifacts();
  try {
    const parsed = JSON.parse(localStorage.getItem(artifactKey) || "{}");
    for (const kind of artifactKinds) {
      if (!Array.isArray(parsed?.[kind])) continue;
      for (const a of parsed[kind].slice(-12)) {
        if (!isArtifact(a) || a.kind !== kind) continue;
        const safe = sanitizeStoredArtifact(a);
        if (kind === "outreach_email") Object.assign(safe.data, {
          recipient_email: /^[\w+%.-]+@suda\.edu\.cn$/i.test(String(safe.data.recipient_email ?? ""))
            ? safe.data.recipient_email : "请以学院官网公开邮箱为准",
          requires_confirmation: true, auto_send: false,
        });
        history = pushArtifactVersion(history, safe);
      }
    }
  } catch { /* Unavailable storage or a damaged snapshot. */ }
  return history;
}

function rating(v: unknown): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 5) throw new Error("评分和权重须为 1 至 5 的整数");
  return v;
}

export function rankDecisionOptions(criteria: DecisionCriterion[], options: DecisionOption[]) {
  const keys = new Set(criteria.map(c => c.key));
  if (keys.size !== criteria.length || criteria.length < 2 || criteria.length > 6 || options.length < 2 ||
      options.length > 4 || new Set(options.map(o => o.name)).size !== options.length ||
      criteria.some(c => !/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/.test(c.key) || /\d{8}/.test(c.key) || ["__proto__", "prototype", "constructor"].includes(c.key)))
    throw new Error("矩阵维度或选项无效");
  const total = criteria.reduce((sum, c) => sum + rating(c.weight), 0);
  return options.map(o => {
    if (!o.scores || Array.isArray(o.scores) || Object.keys(o.scores).length !== keys.size) throw new Error("缺少维度评分");
    const points = criteria.reduce((sum, c) => sum + c.weight * rating(o.scores[c.key]), 0);
    return { ...o, weighted_score: Math.round(points * 2000 / total) / 100 };
  }).sort((a, b) => b.weighted_score - a.weighted_score).map((o, i) => ({ ...o, rank: i + 1 }));
}

export function buildDecisionMatrix(args: Record<string, unknown>, evidence: AgentEvidenceItem[]) {
  const text = (v: unknown) => {
    if (typeof v !== "string" || !v.trim()) throw new Error("缺少决策内容");
    const { text, audit } = auditRedlines(v, evidence);
    if (audit.status === "warning" || /(?:\d+\s*[%％]|百分之[一二三四五六七八九十百]+|保证|一定).{0,6}(?:录取|保研|推免|上岸)/.test(text))
      return "以学院当年正式通知为准";
    const cleaned = text.trim();
    if (!cleaned) throw new Error("决策内容无效");
    return cleaned;
  };
  const list = (v: unknown) => {
    if (!Array.isArray(v)) throw new Error("缺少清单");
    return v.map(text);
  };
  if (!Array.isArray(args.criteria) || !Array.isArray(args.options)) throw new Error("缺少维度或选项");
  const criteria = args.criteria.map(c => ({ key: text(c.key), label: text(c.label), weight: rating(c.weight) }));
  const valid = new Set(evidence.filter((e, i) => e.eid === "E" + (i + 1)).map(e => e.eid));
  const cited = new Set<string>();
  const options = rankDecisionOptions(criteria, args.options.map(o => {
    if (!Array.isArray(o.evidence_ids)) throw new Error("缺少证据编号清单");
    const ids = Array.from(new Set<string>(
      o.evidence_ids
        .filter((id: unknown): id is string => typeof id === "string")
        .map((id: string) => id.trim().replace(/^\[|\]$/g, "").toUpperCase())
        .filter((id: string) => valid.has(id))
    ));
    ids.forEach(id => cited.add(id));
    return { name: text(o.name), tagline: text(o.tagline), fit_for: text(o.fit_for), scores: { ...o.scores },
      pros: list(o.pros), cons: list(o.cons), risks: list(o.risks), evidence_ids: ids };
  }));
  return { title: text(args.title), revision_note: args.revision_note ? text(args.revision_note) : "", data: { decision_question: text(args.decision_question), criteria, options,
    recommendation_summary: text(args.recommendation_summary), requires_confirmation: true },
    sources: evidence.filter(e => cited.has(e.eid)) };
}

type ReportSource = AgentCitedSource | AgentEvidenceItem;
type ReportInput = Partial<ArtifactHistory> | AgentArtifact[];
function reportLines(a: AgentArtifact) {
  const d = a.data;
  const list = (v: unknown): Record<string, unknown>[] => Array.isArray(v) ? v.filter(x => x && typeof x === "object") : [];
  const names = (v: unknown) => Array.isArray(v) ? v.join("、") : "";
  const actions = [d.advisor_notes, names(d.priority_actions)];
  switch (a.kind) {
    case "weekly_plan": return buildWeeklyPlanMarkdown(a).split("\n").slice(1);
    case "outreach_email": return ["收件方向 " + (d.lab_name ?? ""), "主题 " + d.subject, d.body,
      "发送前核对 " + names(d.prep_checklist), "仅为草稿，请自行核实收件人并确认发送。"];
    case "academic_checklist": return [
      ...list(d.pending_core_courses).map(c => "待修核心课 " + c.name + "（" + c.credits + " 学分）"),
      ...list(d.blocked_courses).map(c => c.name + " 尚缺先修课 " + names(c.missing_prereq_names ?? c.missing_prereqs)),
      ...actions];
    case "gpa_diagnostic": return [
      ...list(d.tracks).flatMap(t => [t.title + " · " + t.status, names(t.unmet), names(t.unknown), t.note]),
      ...actions, d.formula_note, d.disclaimer];
    case "decision_matrix": return [d.decision_question, "权重 " + list(d.criteria).map(c => c.label + " × " + c.weight).join("，"),
      ...list(d.options).flatMap(o => [o.rank + ". " + o.name + " · " + o.weighted_score + " / 100 · " + o.tagline,
        "适合 " + o.fit_for, "优势 " + names(o.pros), "代价 " + names(o.cons), "风险 " + names(o.risks),
        Array.isArray(o.evidence_ids) ? o.evidence_ids.map(id => "[" + id + "]").join(" ") : ""]), "加权分反映偏好，不代表录取概率。"];
  }
}

function escapeHtml(text: string) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

type StructuredReportBlock = { tag: "h1" | "h2" | "p" | "li"; text: string; url?: string };

function buildStructuredReport(input: ReportInput, sources: ReportSource[] = [], now = new Date()): StructuredReportBlock[] {
  const latest = Array.isArray(input) ? artifactKinds.flatMap(k =>
    input.filter(a => a.kind === k).sort((a, b) => b.version - a.version).slice(0, 1)) : latestArtifactsList(input);
  const { year, month, day } = shanghaiDate(now);
  const cleanLine = (value: unknown) => cleanAgentData(String(value ?? "")).replace(/\r\n/g, "\n").trim();
  const blocks: StructuredReportBlock[] = [
    { tag: "h1", text: "东吴学途 · 个人学业规划报告" },
    { tag: "p", text: `生成日期 ${year} 年 ${month} 月 ${day} 日 · 待确认草稿` },
  ];
  // New checkpoints carry only the source bindings from their originating turn. Legacy
  // stacks may have a flat pool. Resolve those by URL only when the binding is unique.
  const index = new Map<string, { id: number; title: string; url: string }>();
  const urlOf = (e: ReportSource) => "source_url" in e ? verifiedSourceUrl(e)
    : verifiedSourceUrl({ source_url: e.url, confidence_status: e.status });
  function add(url: string, title: string) {
    const safe = safeSourceUrl(url);
    if (!safe.passed || !safe.url) return;
    const key = JSON.stringify([url, title]);
    if (!index.has(key)) index.set(key, { id: index.size + 1, title, url });
    return index.get(key)!.id;
  }
  for (const item of latest) {
    const refs = new Map<string, number>();
    const ids = new Set<number>();
    const pool = item.citationSources ?? sources;
    const urls = item.source_urls;
    for (const eid of item.evidence_ids.filter(validEid)) {
      const candidates = pool.filter(e => e.eid === eid && urlOf(e) && (item.citationSources || urls.includes(urlOf(e))));
      const unique = new Map(candidates.map(e => [JSON.stringify([urlOf(e), e.title]), e]));
      const e = unique.size === 1 ? candidates[0] : undefined;
      const legacy = !item.citationSources && !sources.length && urls.length === 1 && item.evidence_ids.length === 1;
      const id = e ? add(urlOf(e), e.title) : legacy ? add(verifiedSourceUrl({ source_url: urls[0] }), "") : undefined;
      if (id) {
        refs.set(eid, id);
        ids.add(id);
      }
    }
    for (const url of urls) {
      if (Array.from(index.values()).some(entry => entry.url === url && ids.has(entry.id))) continue;
      const legacy = verifiedSourceUrl({ source_url: url });
      if (legacy && !pool.some(e => ("source_url" in e ? e.source_url : e.url) === url && !urlOf(e))) {
        const id = add(legacy, "");
        if (id) ids.add(id);
      }
    }
    const render = (v: unknown) => cleanLine(String(v).replace(/\[(E\d+)\]/g, (_, eid) =>
      refs.has(eid) ? "[E" + refs.get(eid) + "]" : "（本轮来源未存档）"));
    blocks.push({ tag: "h2", text: `${render(item.title)} · v${item.version}` });
    if (item.summary) blocks.push({ tag: "p", text: render(item.summary) });
    for (const row of reportLines(item).filter(Boolean)) {
      const rendered = render(row);
      if (rendered) blocks.push({ tag: "p", text: rendered });
    }
    if (ids.size) blocks.push({ tag: "p", text: "参见 " + Array.from(ids).map(id => `[E${id}]`).join(" ") });
  }
  for (const e of sources) add(urlOf(e), e.title);
  blocks.push({ tag: "h2", text: "校内来源索引" });
  index.forEach(({ id, title, url }) => {
    blocks.push({ tag: "li", text: `[E${id}] ${cleanLine(title || "校本资料")}`, url });
  });
  if (!index.size) blocks.push({ tag: "p", text: "本次未附可核实的来源链接。" });
  blocks.push({ tag: "p", text: "本报告仅供个人规划参考，不构成资格、录取或学位承诺。请以学校和学院当年正式通知为准。" });
  return blocks;
}

export function buildFullAcademicReportMarkdown(input: ReportInput, sources: ReportSource[] = [], now = new Date()) {
  const blocks = buildStructuredReport(input, sources, now);
  // Neutralize dangerous raw HTML tags and unsafe markdown URI schemes while keeping verified URLs and normal prose clean.
  const safeMd = (s: string) => s
    .replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/\]\(\s*(?:javascript|data|vbscript):[^)]*\)/gi, "](about:blank)");
  const lines: string[] = [];
  for (const b of blocks) {
    if (b.tag === "h1") lines.push(`# ${safeMd(b.text)}`, "");
    else if (b.tag === "h2") lines.push("", `## ${safeMd(b.text)}`, "");
    else if (b.tag === "li") lines.push(b.url ? `- ${safeMd(b.text)}：${b.url}` : `- ${safeMd(b.text)}`);
    else lines.push(safeMd(b.text));
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

export function buildFullAcademicReportPrintHtml(input: ReportInput, sources: ReportSource[] = [], now = new Date()) {
  const blocks = buildStructuredReport(input, sources, now);
  const body = blocks.map(b => {
    if (b.tag === "li") {
      const urlText = b.url ? " " + escapeHtml(b.url) : "";
      return `<p>- ${escapeHtml(b.text)}${urlText}</p>`;
    }
    return `<${b.tag}>${escapeHtml(b.text)}</${b.tag}>`;
  }).join("");
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>东吴学途 · 个人学业规划报告</title>' +
    '<style>@page{margin:20mm}body{margin:auto;max-width:46em;background:#fffdf7;color:#233d37;font:16px/1.7 serif}' +
    'h1,h2{break-after:avoid;border-bottom:1px solid #aac6be}p{white-space:pre-wrap;overflow-wrap:anywhere;margin:.45em 0}' +
    'b{float:right;color:#a64634;border:2px solid;padding:4px;letter-spacing:.15em}@media print{body{background:white}}</style>' +
    '<body><b>东吴学途</b>' + body + '</body></html>';
}
