import type { AdvisorChatResponse, AdvisorIntake, AdvisorInterviewResponse, GoalType, SessionMemoryState } from "@/types/api";
import opening from "./interviewOpening.json";
import { redactActiveStudent, safeSourceUrl, safeStudentText } from "./privacy";
import { goalLabels, grades, type Profile } from "./core/profileConstants";

const aliases = new Set(Object.values(opening.major_aliases).flat());
const names = new Set(opening.majors.map((row) => row.major_name));
const labels: Record<string, string> = {
  ...opening.goals, ...goalLabels, ...opening.profile_labels,
  ...Object.fromEntries(opening.preferences.map(({ value, label }) => [value, label])),
};
export const profileLabel = (value: string) => labels[value] ?? value;
export const profileMajor = (id: string) => opening.majors.find((row) => row.major_id === id)?.major_name ?? id;
export const advisorText = (value: string, official = false) =>
  safeStudentText(redactActiveStudent(value), names, official, official, aliases);

export function profileLines(intake: AdvisorIntake) {
  return [
    [grades[(intake.grade ?? 0) - 1], intake.college, intake.major_name].filter(Boolean).join(" · "),
    intake.primary_goals.length && "主线意向 " + intake.primary_goals.map(profileLabel).join("、"),
    intake.known_skills?.length && "已会技能：" + intake.known_skills.join("、"),
    intake.prior_achievements?.length && "已有成果 " + intake.prior_achievements.join("、"),
    intake.interest_areas.length && "兴趣 " + intake.interest_areas.join("、"),
    intake.work_styles?.length && "做事方式 " + intake.work_styles.map(profileLabel).join("、"),
    intake.skill_level && "基础 " + intake.skill_level,
    [intake.academic_pace, intake.weekly_hours && "每周 " + intake.weekly_hours].filter(Boolean).join(" · "),
    intake.special_concerns?.length && "关切 " + intake.special_concerns.join("、"),
    intake.excluded_preferences?.length && "规避 " + intake.excluded_preferences.map(profileLabel).join("、"),
    intake.extra_notes && "补充 " + intake.extra_notes,
  ].filter((value): value is string => typeof value === "string" && !!value).map((line) => advisorText(line));
}

export function advisorContext(profile: Profile) {
  const lines = profile.interviewContext?.split("\n") ?? [];
  if (profile.knownSkills?.length && !lines.some((line) => line.startsWith("已会技能"))) {
    lines.unshift("已会技能：" + profile.knownSkills.join("、"));
  }
  return advisorText(lines.join("\n")).slice(0, 6000);
}

// Entity IDs travel separately in session memory.
export function assistantHistory(answer: AdvisorChatResponse) {
  return advisorText(answer.reply.replace(/\s+/g, " ").trim()).slice(0, 260);
}

export function reportMemory(report: AdvisorInterviewResponse): SessionMemoryState {
  const p = report.intake;
  // Match the citation order of interview_evidence() on the server.
  const groups = [
    report.recommended_directions?.map(r=>["direction",r.direction_id,r.name]),
    report.recommended_labs?.map(r=>["lab",r.lab_id,r.lab_name]),
    report.recommended_outlets?.map(r=>["outlet",r.outlet_id,r.title]),
    report.recommended_competitions?.map(r=>["competition",r.comp_id,r.name]),
    report.policy_cards?.map((r,i)=>["policy","report_policy_"+i,r.title]),
  ];
  const shown: NonNullable<SessionMemoryState["last_shown_entities"]> = [];
  for (let i=0; i<8; i++) for (const group of groups) {
    const item = group?.[i];
    if (!item || shown.length >= 8) continue;
    const [entity_type,entity_id,title] = item;
    shown.push({eid:"E"+(shown.length+1),entity_type,entity_id,title});
  }
  const hours = Array.from((p.extra_notes || "").matchAll(/(?:每周|一周|周末|^)(?:只|能|可|有|投入|大约|约|腾出|安排|\s)*(\d{1,2})\s*(?:个?小时|h)(?!以上|以内)/gi)).at(-1)?.[1]
    ?? p.weekly_hours?.match(/^\s*(\d+)\s*(?:小时|h)$/i)?.[1];
  const exactHours = Number(hours) >= 1 && Number(hours) <= 84 ? Number(hours) : null;
  const goals = p.primary_goals.filter((g): g is GoalType => Object.hasOwn(goalLabels,g));
  const interests = p.interest_areas.slice(0,16);
  return {
    major_id:p.major_id || "", grade:p.grade, goals, active_goals:goals, interests, active_interests:interests,
    known_skills:p.known_skills?.slice(0,24) ?? [], excluded_preferences:p.excluded_preferences?.slice(0,12) ?? [],
    weekly_hours:exactHours ? exactHours+"小时" : p.weekly_hours?.slice(0,40) || "", weekly_hours_num:exactHours,
    academic_pace:p.academic_pace?.slice(0,60) || "", special_concerns:p.special_concerns?.slice(0,12) ?? [],
    last_shown_entities:shown, clarify_rounds_used:0, asked_slots:[], skipped_slots:[],
  };
}

export function displayReply(answer: AdvisorChatResponse) {
  const official = new Set(answer.policy_cards?.flatMap((card) => card.official_policy_text ? [card.title + "：" + card.official_policy_text] : []));
  return answer.reply.split("\n").map((line) => advisorText(line, official.has(line))).join("\n");
}

export function reportSections(answer: AdvisorInterviewResponse): [string, string[]][] {
  const book = answer.matched_playbook;
  const sections: [string, string[]][] = [
    ["学途画像", profileLines(answer.intake)],
    ["定制诊断", displayReply(answer).split("\n")],
    ["针对你的自由补充", (answer.supplement_responses ?? []).flatMap((row) =>
      [row.topic + " · " + row.user_cue, row.diagnosis_angle, row.concrete_advice, row.immediate_step])],
    ["分阶段行动路线", (answer.action_roadmap ?? []).map((row) =>
      [row.horizon, row.time_budget, row.title, row.detail].join(" · "))],
    ["三行核心行动", answer.top_three_actions ?? []],
    ["能力差距", ["top_matched_skills", "priority_gap_skills"].flatMap((field, i) => {
      const values = answer.skill_gap_summary?.[field];
      return Array.isArray(values) && values.length ? [(i ? "建议补齐 " : "已有重合 " ) + values.join("、")] : [];
    })],
    ["分学科求职攻略", book ? [book.title, book.subtitle, ...book.key_certifications_or_portfolios] : []],
    ["推荐岗位", answer.recommended_outlets.map((row) => [row.title, row.ai_impact_warning?.risk_level,
      row.must_have_skills.join("、")].filter(Boolean).join(" · "))],
    ["实习企业", (answer.matched_companies ?? []).map((row) => [row.company_name, row.city, row.typical_intern_roles.join("、"),
      safeSourceUrl(row.official_careers_url).url].join(" · "))],
    ["苏大研招方向", (answer.matched_graduate_programs ?? []).map((row) => [row.college, row.program_name,
      row.uses_national_408 ? "考 408" : "不考 408", row.math_level].join(" · "))],
    ["学习方向", answer.recommended_directions.map((row) => row.name + " · " + (row.what_to_do[0] ?? row.tagline))],
    ["课题组", answer.recommended_labs.map((row) => [row.college, row.lab_name, row.research_directions.slice(0, 2).join("、")].join(" · "))],
    ["竞赛", answer.recommended_competitions.map((row) => [row.name, row.tier, row.registration_window || "报名时间以当年通知为准"].join(" · "))],
    ["政策", answer.policy_cards.map((row) => row.title + " · " + (row.official_policy_text || row.summary))],
    ["推理与检索依据", [...(answer.reasoning_trace ?? []), ...(answer.excluded_notes ?? [])]],
    ["参考来源", answer.cited_sources.map((row) => row.title + " · " + safeSourceUrl(row.url).url)],
  ];
  const official = new Set(answer.policy_cards.flatMap((row) => row.official_policy_text ?
    [row.title + " · " + row.official_policy_text, row.title + "：" + row.official_policy_text] : []));
  return sections.filter(([, rows]) => rows.length).map(([title, rows]) =>
    [title, rows.map((line) => advisorText(line, official.has(line)))]);
}

const reportTitle = "东吴学途参谋 · 全景定制诊断书";
export function reportMarkdown(answer: AdvisorInterviewResponse) {
  const escape = (line: string) => line.replace(/[\r\n]+/g, " ").replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/[\\`*_\[\]]/g, "\\$&");
  return ["# " + reportTitle, ...reportSections(answer).map(([title, rows]) =>
    "## " + title + "\n\n" + rows.map((line) => "- " + escape(line)).join("\n"))].join("\n\n") + "\n";
}

export function downloadReport(answer: AdvisorInterviewResponse) {
  const href = URL.createObjectURL(new Blob([reportMarkdown(answer)], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");
  link.download = "东吴学途诊断书.md";
  link.href = href;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(href), 1000);
}

export function printReport(answer: AdvisorInterviewResponse) {
  const page = document.createElement("article");
  page.className = "advisor-print";
  const add = (tag: string, value: string) => {
    const node = document.createElement(tag);
    node.textContent = value;
    page.append(node);
  };
  add("h1", reportTitle);
  for (const [title, rows] of reportSections(answer)) {
    add("h2", title);
    rows.forEach((row) => add("p", row));
  }
  document.body.append(page);
  try { window.print(); } finally { page.remove(); }
}

