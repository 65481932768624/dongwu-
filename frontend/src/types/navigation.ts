import type { AIRiskLevel, PolicyTab } from "./api";

export type ResourceTarget =
  | { view: "directions" | "labs" | "competitions" | "courses"; id: string; sectionId?: string; mode?: "all" | "skill_match" | "undecided_major_infer" }
  | { view: "outlets"; id: string; risk?: AIRiskLevel }
  | { view: "companies"; id: string; city?: string }
  | { view: "career_playbooks"; id: string }
  | { view: "grad_paths" | "public_party" | "awards_academies"; id: PolicyTab; sectionId?: string; jargon?: string; exam408?: boolean }
  | { view: "play"; id: "simulator" | "quiz" | "debates"; debateId?: string; archetypeId?: string }
  | { view: "toolbox"; id: "radar" | "gpa" | "eligibility" | "calendar" | "plan" };

export type ChatPrompt = { text: string; send?: boolean; interview?: boolean };

export function directionQuestion(name: string) {
  return "我想深入了解「" + name + "」方向，我该学什么、大概要干什么、推荐哪些苏大课题组和比赛？";
}
