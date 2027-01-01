import type { AcademicSkillId, AgentArtifact, AgentEvidenceItem } from "@/types/agentStream";
import { academicSkill } from "./academicSkills";

const actions: Record<string, string> = {
    weekly_plan: "把这份周计划压缩到考试周也能坚持的最低用时。",
    outreach_email: "检查草稿里哪些经历还需要作品或数据支撑。",
    academic_checklist: "按解锁后续课程的数量给补修任务排序。",
    gpa_diagnostic: "对比剩余课程平均 85 分和 90 分时的最终绩点。",
    decision_matrix: "把排名第一的方案拆成下周能执行的三个小任务。",
    search_suda_labs: "按研究方向和入门技能筛出两个适合联系的课题组。",
    query_major_plan: "帮我查下一学期核心课的先修要求。",
    lookup_suda_policies: "把已查到的政策整理成申请条件、材料和时间节点。",
    search_competitions_and_grad: "根据查到的报名条件列一份准备清单。",
    search_career_and_companies: "对照岗位要求找出我最需要补的一项技能。",
};
const topics: [RegExp, string][] = [
  [/推免|保研|绩点|GPA/i, "帮我列出测算目标绩点所需的首修成绩和学分数据。"],
  [/选课|转专业|学分/i, "哪些先修要求需要在选课前向学院确认？"],
  [/研究|论文|复现|实验/i, "帮我把第一篇论文拆成阅读、复现和验证三个步骤。"],
  [/求职|面试|实习/i, "给我一道能检验岗位核心技能的练习题。"],
  [/考试|考研|复习/i, "用三道小题帮我定位复习薄弱点。"],
  [/入门|学习|怎么学|如何学/i, "按先修知识、入门练习和验收标准列一个学习顺序。"],
];
const defaults = ["帮我选一个今天就能开始的小任务。", "结合我本学期的课程，哪些准备可以延后？", "怎样在一周后判断这个方向是否适合我？"];

export function buildDynamicFollowups(toolNames: string[], artifacts: AgentArtifact[], evidence: AgentEvidenceItem[], skill?: AcademicSkillId | null, message = "") {
  const choices = [academicSkill(skill)?.followup, ...artifacts.map(a => actions[a.kind]),
    evidence.length ? "围绕「" + evidence[0].title.slice(0, 40) + "」，我还需要核实哪些条件？" : "",
    ...toolNames.map(name => actions[name]),
    ...topics.filter(([pattern]) => pattern.test(message)).map(([, prompt]) => prompt), ...defaults];
  return Array.from(new Set(choices.filter((s): s is string => !!s))).slice(0, 3);
}
