// 1:1 TypeScript contracts mirroring backend/app/schemas.py (v2.0)

export type ConfidenceStatus = "已核实" | "待核实" | "未检索到";

export type GoalType =
  | "direct_employment"
  | "postgrad_exam"
  | "postgrad_recommend"
  | "civil_service"
  | "research_lab"
  | "major_transfer"
  | "scholarship"
  | "entrepreneurship";

export type CourseNodeStatus = "completed" | "unlocked" | "locked_by_prereq";
export type CompetitionTier = "T0" | "T1" | "T2" | "T3";

export interface Provenance {
  source_url: string;
  collected_at: string;
  confidence_status: ConfidenceStatus;
  stale_warning?: boolean;
}

export interface ModuleRequirement {
  module_id: string;
  module_name: string;
  required_credits: number;
  description: string;
}

export interface CourseItem {
  course_id: string;
  name: string;
  credits: number;
  recommended_semester: number;
  module: string;
  prerequisites: string[];
  is_core: boolean;
  skills_gained: string[];
  description?: string;
}

export interface TransferEquivalence {
  source_course_id?: string;
  source_course_name: string;
  target_course_id?: string;
  target_course_name: string;
  credit_ratio?: number;
  note?: string;
}

export interface TransferRules {
  gpa_requirement: string;
  assessment_method: string;
  common_equivalences: TransferEquivalence[];
  tips: string[];
}

export interface MajorPlan extends Provenance {
  major_id: string;
  major_name: string;
  college: string;
  college_url: string;
  degree: string;
  total_credits_required: number;
  modules: ModuleRequirement[];
  courses: CourseItem[];
  transfer_rules?: TransferRules | null;
}

export interface MajorSummary extends Provenance {
  major_id: string;
  major_name: string;
  college: string;
  college_url: string;
  degree: string;
  total_credits_required: number;
  course_count: number;
}

export interface PaperItem {
  title: string;
  venue: string;
  year?: number | null;
  url?: string;
}

export interface LabRequiredSkills {
  core_tech: string[];
  nice_to_have: string[];
  freshman_prep_advice: string;
}

export interface LabItem extends Provenance {
  lab_id: string;
  lab_name: string;
  college: string;
  related_majors: string[];
  advisor_name: string;
  advisor_title: string;
  research_directions: string[];
  achievements: string[];
  representative_papers?: PaperItem[];
  required_skills: LabRequiredSkills;
  public_email: string;
  homepage_url: string;
}

export interface CrossMajorRole {
  role: string;
  recommended_majors: string[];
  responsibilities: string;
}

export interface CompetitionItem extends Provenance {
  comp_id: string;
  name: string;
  tier: CompetitionTier;
  tier_label: string;
  in_84_whitelist: boolean;
  organizer: string;
  related_majors: string[];
  enterprise_recognition: string;
  postgrad_recognition: string;
  suitable_grades: string[];
  typical_schedule: string;
  required_skills: string[];
  cross_major_roles: CrossMajorRole[];
  suda_prep_tips: string;
}

export interface WhitelistSummaryItem {
  index: number;
  name: string;
  category: string;
  organizer?: string;
  suitable_disciplines: string[];
}

export interface WhitelistCatalogMeta extends Provenance {
  edition: string;
  total_count: number;
  items: WhitelistSummaryItem[];
}

export interface RoadmapStage {
  stage: string;
  focus: string;
  topics: string[];
  deliverables: string[];
}

export interface OutletItem extends Provenance {
  outlet_id: string;
  title: string;
  category: string;
  related_majors: string[];
  role_summary: string;
  jd_core_requirements: string[];
  learning_roadmap: RoadmapStage[];
  must_have_skills: string[];
  bonus_skills: string[];
  recommended_projects: string[];
  recommended_certs_or_tools: string[];
  internship_timeline: string;
}

export interface PoliciesBundle {
  advancement: Record<string, unknown>;
  scholarships: Array<Record<string, unknown>>;
  entrepreneurship: Record<string, unknown>;
  metadata: Partial<Record<"advancement" | "scholarships" | "entrepreneurship", Provenance>>;
}

export interface CourseTreeNode {
  course_id: string;
  name: string;
  credits: number;
  recommended_semester: number;
  module: string;
  prerequisites: string[];
  is_core: boolean;
  skills_gained: string[];
  status: CourseNodeStatus;
  missing_prereqs: string[];
}

export interface ModuleGapItem {
  module_name: string;
  required_credits: number;
  completed_credits: number;
  remaining_credits: number;
  completion_pct: number;
}

export interface TransferDiffResult {
  target_major_id: string;
  target_major_name: string;
  gpa_requirement: string;
  assessment_method: string;
  recognized_courses: string[];
  recognized_credits: number;
  required_makeup_courses: string[];
  makeup_credits: number;
  tips: string[];
}

export interface AcademicEvaluateResponse {
  major_id: string;
  major_name: string;
  college: string;
  current_semester: number;
  total_credits_required: number;
  completed_credits: number;
  completion_pct: number;
  course_nodes: CourseTreeNode[];
  module_gaps: ModuleGapItem[];
  unlocked_next_courses: CourseTreeNode[];
  acquired_skills: string[];
  transfer_diff?: TransferDiffResult | null;
  provenance: Provenance;
}

export interface SkillGapItem {
  skill: string;
  priority: "核心必备" | "进阶加分";
  status: "已具备" | "待补齐";
  suggested_action: string;
}

export interface RecommendedLab {
  lab: LabItem;
  match_score: number;
  matched_skills: string[];
  missing_skills: string[];
  match_reason: string;
}

export interface RecommendedCompetition {
  competition: CompetitionItem;
  match_score: number;
  match_reason: string;
}

export interface PathwayRecommendResponse {
  major_id: string;
  grade: number;
  goals: GoalType[];
  matched_outlets: OutletItem[];
  recommended_labs: RecommendedLab[];
  recommended_competitions: RecommendedCompetition[];
  skill_gaps: SkillGapItem[];
  policy_highlights: string[];
  disclaimer: string;
}

export interface EmailDraftResponse {
  lab_id: string;
  advisor_name: string;
  public_email: string;
  subject: string;
  body: string;
  checklist: string[];
  guardrail_passed: boolean;
}

export interface TaskItem {
  task_id: string;
  horizon: "semester" | "month" | "week";
  title: string;
  category:
    | "课程与绩点"
    | "科研进组"
    | "竞赛冲刺"
    | "就业实战"
    | "奖学金与综测"
    | "志愿与双创";
  estimated_hours: number;
  deadline_hint: string;
  detail: string;
  completed: boolean;
}

export interface PlannerResponse {
  plan_id: string;
  summary: string;
  weekly_planned_hours: number;
  overload_warning?: string | null;
  tasks: TaskItem[];
  advisor_reply: string;
  model_used: string;
  guardrail_passed: boolean;
}

export interface AdvisorChatResponse {
  reply: string;
  cited_sources: Array<{ title: string; url: string; status: string; collected_at: string }>;
  suggested_actions: string[];
  model_used: string;
  guardrail_passed: boolean;
}

export interface CounselorOverviewResponse {
  role_scope: "counselor_anonymized";
  generated_at: string;
  anonymization_note: string;
  total_simulated_students: number;
  major_distribution: Array<{ major: string; count: number; avg_progress_pct: number }>;
  top_student_concerns: Array<{ topic: string; share_pct: number; trend: string }>;
  workload_alert_stats: {
    healthy_pct: number;
    watch_pct: number;
    overload_pct: number;
  };
  data_freshness_summary: {
    verified_count: number;
    pending_count: number;
    stale_count: number;
  };
  guardrail_audit_summary: {
    salary_blocked: number;
    phone_blocked: number;
    student_id_blocked: number;
    email_blocked: number;
    name_blocked: number;
    hallucination_flagged: number;
    status: string;
  };
}
