import type { AIRiskLevel, PolicyTab } from "./api";

export type ResourceTarget =
  | { view: "directions" | "labs" | "competitions" | "courses"; id: string; sectionId?: string; mode?: "all" | "skill_match" | "undecided_major_infer" }
  | { view: "outlets"; id: string; risk?: AIRiskLevel }
  | { view: "companies"; id: string; city?: string }
  | { view: "career_playbooks"; id: string }
  | { view: "grad_paths" | "public_party" | "awards_academies"; id: PolicyTab; sectionId?: string; jargon?: string; exam408?: boolean }
  | { view: "play"; id: "simulator" | "quiz" | "debates"; debateId?: string; archetypeId?: string }
  | { view: "toolbox"; id: "radar" | "gpa" | "eligibility" | "calendar" | "plan" };

export type ChatPrompt = { text: string; send?: boolean; interview?: boolean; candidateId?: string };
export type AskAdvisor = (text: string, candidateId?: string) => void;
export type AdvisorContext = (title: string, candidateId?: string) => void;

export function entityQuestion(name: string, candidateId: string) {
  if (candidateId.startsWith("cand_course_")) return `请核对「${name}」的先修课，哪些后续课程会因未修这门课而受阻？给我一个补修顺序。`;
  if (candidateId.startsWith("cand_lab_")) return `请对照「${name}」课题组的研究方向评估我的技能缺口，建议一个入门练习并起草联系导师的邮件。`;
  if (candidateId.startsWith("cand_comp_")) return `请把「${name}」竞赛备赛纳入我的每周时间预算，安排本周任务，并按可核实的报名节点生成 ICS 日程提醒。`;
  return directionQuestion(name);
}

export function directionQuestion(name: string) {
  return "我想深入了解「" + name + "」方向，我该学什么、大概要干什么、推荐哪些苏大课题组和比赛？";
}
