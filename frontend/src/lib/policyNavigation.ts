import type { PolicyTab } from "@/types/api";

export type PolicySection = "grad_paths" | "public_party" | "awards_academies";

export const policySections: Record<PolicySection, { title: string; tabs: ReadonlyArray<readonly [PolicyTab, string]> }> = {
  grad_paths: { title: "考研 · 保研 · 海外留学", tabs: [
    ["domestic_kaoyan", "国内考研全景"], ["postgrad_recommendation", "保研推免全通道"], ["study_abroad", "海外与港澳台留学"],
  ] },
  public_party: { title: "考公 · 选调 · 当兵 · 党团", tabs: [
    ["public_exams", "国考与江苏省考"], ["xuandiao", "江苏名校优生与乡镇选调"], ["grassroots", "军队文职与西部计划 / 三支一扶"],
    ["military_service", "征兵入伍与退役优待"], ["party_youth_league", "入团与入党五阶段"], ["student_work_and_volunteer_strategy", "学生干部与志愿时长"],
  ] },
  awards_academies: { title: "奖助学金 · 双创 · 书院", tabs: [
    ["financial_aid", "贫困助学金与资助体系"],
    ["scholarships", "苏大 7 项奖学金"], ["entrepreneurship", "大创、双创学分与孵化"],
    ["all_advancement", "书院、转专业、辅修与学业预警"],
  ] },
};

const policyAliases: Partial<Record<PolicyTab, readonly string[]>> = {
  military_service: ["当兵", "征兵", "入伍"],
  postgrad_recommendation: ["保研", "推免"],
  domestic_kaoyan: ["考研"],
  public_exams: ["考公"],
  xuandiao: ["选调"],
  financial_aid: ["助学金", "贷款", "困难"],
  party_youth_league: ["入党", "入团"],
  study_abroad: ["留学", "出国"],
  entrepreneurship: ["大创", "创业"],
};

export const policyTabs = (Object.keys(policySections) as PolicySection[]).flatMap((view) =>
  policySections[view].tabs.map(([id, label]) => ({ view, id, label, aliases: policyAliases[id] ?? [] })));
