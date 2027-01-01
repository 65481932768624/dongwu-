import type { AcademicSkillId } from "@/types/agentStream";

export interface AcademicSkill {
  id: AcademicSkillId;
  command: string;
  instruction: string;
  tools: string[];
  query: string;
  followup: string;
}

export const ACADEMIC_SKILLS: AcademicSkill[] = [
  { id: "baoyan_checkup", command: "/保研体检", instruction: "核对首修成绩、剩余学分、排名和当年推免细则，诊断目标后安排周计划。 流程：evaluate_gpa_and_eligibility → lookup_suda_policies → upsert_weekly_plan",
    tools: ["evaluate_gpa_and_eligibility", "lookup_suda_policies", "upsert_weekly_plan"], query: "推免 首修 发展素质", followup: "按首修成绩和发展素质分别列出我还能改善的项目。" },
  { id: "lab_outreach", command: "/导师套磁", instruction: "先核实方向和公开邮箱，缺少真实经历先澄清，只生成待确认草稿。 流程：search_suda_labs → request_student_clarification → draft_outreach_email",
    tools: ["search_suda_labs", "request_student_clarification", "draft_outreach_email"], query: "课题组", followup: "帮我把已有项目改写成两句适合联系导师的介绍。" },
  { id: "transfer_eval", command: "/转专业评估", instruction: "核对目标学院首修要求和补修缺口，再比较转入与留在原专业。 流程：query_major_plan → lookup_suda_policies → build_academic_checklist → build_decision_matrix",
    tools: ["query_major_plan", "lookup_suda_policies", "build_academic_checklist", "build_decision_matrix"], query: "转专业 补修", followup: "对比转入后和留在本专业的毕业时间与补修压力。" },
  { id: "credit_audit", command: "/学分排雷", instruction: "查证重修、缓考和学业警示，按先修依赖排补修顺序。 流程：lookup_suda_policies → build_academic_checklist",
    tools: ["lookup_suda_policies", "build_academic_checklist"], query: "重修 缓考 学业警示", followup: "哪些必修课再推迟一学期会影响毕业？" },
  { id: "competition_gantt", command: "/竞赛甘特", instruction: "查证赛事节点，倒排组队、训练、提交里程碑，提醒导出 .ics。 流程：search_competitions_and_grad → upsert_weekly_plan",
    tools: ["search_competitions_and_grad", "upsert_weekly_plan"], query: "竞赛", followup: "从报名截止日倒推组队和第一次模拟赛的时间。" },
  { id: "research_onboarding", command: "/科研入门", instruction: "查图书馆数据库和 AIGC 学术规范，拟定阅读、复现与记录计划。 流程：lookup_suda_policies → search_suda_labs → upsert_weekly_plan",
    tools: ["lookup_suda_policies", "search_suda_labs", "upsert_weekly_plan"], query: "图书馆 AIGC 学术诚信", followup: "帮我选一个能在两周内完成的最小复现实验。" },
  { id: "public_sector", command: "/考公选调", instruction: "查证选调与党团条件，核对专业、应届身份和资格缺口。 流程：lookup_suda_policies → evaluate_gpa_and_eligibility",
    tools: ["lookup_suda_policies", "evaluate_gpa_and_eligibility"], query: "选调 党团", followup: "列出选调报名时要向学院核实的资格材料。" },
  { id: "decision_compare", command: "/多方案权衡", instruction: "查证关键约束，标明假设和风险，用加权矩阵比较备选路径。 流程：lookup_suda_policies → build_decision_matrix",
    tools: ["lookup_suda_policies", "build_decision_matrix"], query: "升学 推免 考研", followup: "如果优先降低时间成本，推荐顺序会怎样变化？" },
];

export const academicSkill = (id?: AcademicSkillId | null) => ACADEMIC_SKILLS.find(s => s.id === id);
