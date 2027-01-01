import type { NativeToolName } from "@/types/agentAudit";
const text = { type: "string" };
const texts = { type: "array", items: text };
const integer = (maximum: number) => ({ type: "integer", minimum: 1, maximum });
const choice = (...values: string[]) => ({ type: "string", enum: values });
const search = { query: text, top_k: integer(5) };
const plan = { major_id: text, target_transfer_major_id: text, current_semester: integer(10) };
const object = (properties: Record<string, unknown>, required: string[]) =>
  ({ type: "object", properties, required, additionalProperties: false });
const tool = (name: NativeToolName, description: string, fields: Record<string, unknown>, required: string[] = []) =>
  ({ type: "function", function: { name, description, parameters: object(fields, required) } });
const task = object({
  title: text, category: text, minutes: { type: "integer", minimum: 0 },
  day_hint: text, deliverable: text, evidence_id: text,
}, ["title", "category", "minutes", "deliverable"]);

export const V22_OPENAI_TOOLS = [
  tool("search_suda_labs", "按方向或导师查苏大课题组。细分方向可附邻近检索词。", {
    ...search, campus: choice("未来校区", "天赐庄校区", "独墅湖校区", "阳澄湖校区"),
    college: text, expanded_queries: { ...texts, maxItems: 3 },
  }, ["query"]),
  tool("query_major_plan", "查专业培养方案、分学期课程、先修和转专业要求。", { ...plan, major_query: text }),
  tool("lookup_suda_policies", "查苏大政策、推免、奖助、征兵、选调与校历。", {
    query: text, month: integer(12), grade: integer(5),
  }, ["query"]),
  tool("search_competitions_and_grad", "查学科竞赛白名单或研究生招生目录及考试科目。", {
    ...search, scope: choice("competition", "grad", "both"), tier: choice("T0", "T1", "T2", "T3"), uses_408: { type: "boolean" },
  }, ["scope", "query"]),
  tool("search_career_and_companies", "查职业方向、岗位能力和长三角实习企业。", {
    ...search, scope: choice("outlet", "company", "both"), city: text,
  }, ["scope", "query"]),
  tool("upsert_weekly_plan", "创建或修订周计划。提交完整任务列表，分钟合计应等于每周小时数乘 60。", {
    title: text, weekly_hours: { type: "number", exclusiveMinimum: 0, maximum: 168 },
    focus_summary: text, tasks: { type: "array", items: task, minItems: 1, maxItems: 64 }, revision_note: text,
  }, ["title", "weekly_hours", "focus_summary", "tasks"]),
  tool("draft_outreach_email", "结合学生经历和已核实方向撰写或润色完整套磁信草稿，仅供确认。", {
    lab_id: text, advisor_name: text, lab_name: text, subject: text, body: text, prep_checklist: texts, revision_note: text,
  }, ["advisor_name", "lab_name", "subject", "body", "prep_checklist"]),
  tool("build_academic_checklist", "按已修课程重算学分、先修缺口和转专业补修，附上建议与行动。", {
    ...plan, advisor_notes: text, priority_actions: texts, revision_note: text,
  }, ["advisor_notes", "priority_actions"]),
  tool("evaluate_gpa_and_eligibility", "按苏大4.0抛物线绩点公式反推目标GPA所需均分，并确定性诊断推免、奖助、转专业与选调资格，生成或更新诊断画布。", {
    current_gpa: { type: "number", minimum: 0, maximum: 4 },
    completed_gpa_credits: { type: "number", minimum: 0, maximum: 300 },
    remaining_gpa_credits: { type: "number", minimum: 0, maximum: 300 },
    target_gpa: { type: "number", minimum: 1, maximum: 4 },
    rank_pct: { type: "number", minimum: 1, maximum: 100 },
    comprehensive_rank_pct: { type: "number", minimum: 1, maximum: 100 },
    cet4_score: { type: "integer", minimum: 0, maximum: 710 },
    cet6_score: { type: "integer", minimum: 0, maximum: 710 },
    has_failed_course: { type: "boolean" },
    volunteer_hours: { type: "number", minimum: 0, maximum: 2000 },
    focus_tracks: { type: "array", items: choice("postgrad", "scholarship", "transfer", "xuandiao"), maxItems: 4 },
    advisor_notes: text, priority_actions: texts, revision_note: text,
  }, ["advisor_notes", "priority_actions"]),
  tool("request_student_clarification", "关键条件缺失且猜测会影响规划时，提出可跳过的单选或多选问题。禁止索取隐私。", {
    title: text, reason: text,
    questions: { type: "array", minItems: 1, maxItems: 3, items: object({
      id: text, question: text, multi_select: { type: "boolean" }, options: { ...texts, minItems: 2, maxItems: 6 },
    }, ["id", "question", "multi_select", "options"]) },
  }, ["title", "reason", "questions"]),
  tool("build_decision_matrix", "比较多个方案，生成可调权重的决策矩阵草稿。只引用本轮证据，不估计录取概率。", {
    title: text, decision_question: text,
    criteria: { type: "array", minItems: 2, maxItems: 6,
      items: object({ key: text, label: text, weight: integer(5) }, ["key", "label", "weight"]) },
    options: { type: "array", minItems: 2, maxItems: 4, items: object({
      name: text, tagline: text, fit_for: text, scores: { type: "object", additionalProperties: integer(5) },
      pros: texts, cons: texts, risks: texts, evidence_ids: texts,
    }, ["name", "tagline", "fit_for", "scores", "pros", "cons", "risks", "evidence_ids"]) },
    recommendation_summary: text, revision_note: text,
  }, ["title", "decision_question", "criteria", "options", "recommendation_summary"]),
];
export const V22_TOOL_NAMES: string[] = V22_OPENAI_TOOLS.map(t => t.function.name);
export const V22_READ_TOOLS = new Set(V22_TOOL_NAMES.slice(0, 5));
export const V22_ARTIFACT_TOOLS = new Set(V22_TOOL_NAMES.slice(5).filter(n => n !== "request_student_clarification"));
export const CLARIFICATION_SKIP_LABEL = "暂不提供 / 按常规估算";
export const V22_TOOL_LABELS: Record<string, string> = {
  search_suda_labs: "查阅苏大课题组目录",
  query_major_plan: "核对培养方案",
  lookup_suda_policies: "查阅校内政策与校历",
  search_competitions_and_grad: "核对竞赛与研招目录",
  search_career_and_companies: "查阅就业与企业目录",
  upsert_weekly_plan: "更新周行动计划",
  draft_outreach_email: "起草导师套磁信",
  build_academic_checklist: "核算学分与先修缺口",
  evaluate_gpa_and_eligibility: "测算 GPA 与四轨资格",
  request_student_clarification: "确认规划条件",
  build_decision_matrix: "比较方案与权重",
};
