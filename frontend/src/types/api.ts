// 1:1 TypeScript contracts mirroring backend/app/schemas.py (v5.0)

export type ConfidenceStatus = "已核实" | "待核实" | "未检索到";

export type GoalType =
  | "study_abroad"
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
  listed_credits?: number;
  description: string;
}

export interface CourseItem {
  course_type?: string;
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
  semester_course_plan?: Array<Record<string, unknown>>;
  major_core_skills?: string[];
  curriculum_highlights?: string[];
  credits_note?: string;
  duration_years: number;
  has_detailed_dag: boolean;
  curriculum_requirements: Record<string, unknown> | null;
  core_courses_by_stage: Record<string, string[]>;
  postgrad_exam_focus: string;
  recommended_career_keywords: string[];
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
  has_detailed_dag: boolean;
  major_id: string;
  major_name: string;
  college: string;
  college_url: string;
  degree: string;
  total_credits_required: number;
  course_count: number;
}

export interface CatalogMajorItem extends Provenance {
  semester_course_plan?: Array<Record<string, unknown>>;
  major_core_skills?: string[];
  curriculum_highlights?: string[];
  credits_note?: string;
  major_id: string;
  major_name: string;
  major_code: string;
  college: string;
  college_url: string;
  discipline_category: string;
  degree: string;
  duration_years: number;
  first_class_level: string;
  has_detailed_dag: boolean;
  total_credits_reference: number;
  module_credits: Record<string, number>;
  core_courses_by_stage: Record<string, string[]>;
  postgrad_exam_focus: string;
  recommended_career_keywords: string[];
  transfer_notes: string;
}

export interface AllMajorsCatalogResponse {
  version: string;
  university: string;
  collected_at: string;
  total: number;
  colleges: string[];
  discipline_categories: string[];
  academy_system_notes: Record<string, unknown>;
  university_wide_credit_rules_summary: Record<string, unknown>;
  majors: CatalogMajorItem[];
}

export type MajorCatalogFilters = { college?: string; discipline_category?: string; has_detailed_dag?: boolean; q?: string };
export type OutletFilters = { major_id?: string; category?: string; industry_sector?: string; skill?: string; q?: string };

export interface PaperItem {
  title: string;
  venue: string;
  year?: number | null;
  url?: string;
}

export interface LabRequiredSkills {
  programming_and_tools?: string[];
  math_and_theory?: string[];
  research_and_soft_skills?: string[];
  core_tech: string[];
  nice_to_have: string[];
  freshman_prep_advice: string;
}

export interface LabItem extends Provenance {
  department?: string;
  open_to_cross_majors?: boolean;
  match_score?: number | null;
  matched_skills?: string[];
  missing_skills?: string[];
  match_reason?: string;
  match_mode?: string;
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
  in_cahe_whitelist?: boolean;
  suitable_majors?: string[];
  schedule?: string;
  prep_strategy?: string;
  suda_bonus_reference?: string;
  official_url?: string;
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
  industry_sector: string;
  hard_skills_matrix: Record<string, string[]>;
  typical_employers: string[];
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
  financial_aid: Record<string, unknown>;
  campus_calendar: Record<string, unknown>;
  scholarships_meta?: Record<string, unknown>;
  curriculum_credit_rules: Record<string, unknown>;
  advancement: Record<string, unknown>;
  scholarships: Array<Record<string, unknown>>;
  entrepreneurship: Record<string, unknown>;
  all_advancement: Record<string, unknown>;
  party_youth_league: Record<string, unknown>;
  study_abroad: Record<string, unknown>;
  scholarships_note: string;
  metadata: Partial<Record<PolicyBundleKey, Provenance>>;
}

export type PolicyBundleKey = "financial_aid" | "campus_calendar" | "advancement" | "scholarships" | "entrepreneurship" | "all_advancement" | "party_youth_league" | "study_abroad" | "curriculum_credit_rules";
export type PolicyTab = Exclude<PolicyBundleKey, "advancement"> | "postgrad_recommendation" | "exams" | "student_work_and_volunteer_strategy"
  | "domestic_kaoyan" | "public_exams" | "xuandiao" | "grassroots";

export interface DirectionWhatToLearn {
  extracurricular_skills?: string[];
  recommended_resources?: string[];
  extracurricular_core: string[];
  campus_foundations: string[];
  advanced_topics: string[];
}

export interface DirectionItem extends Provenance {
  suitable_majors?: string[];
  suitable_disciplines?: string[];
  direction_id: string;
  name: string;
  domain_group: string;
  tagline: string;
  not_limited_to_major: boolean;
  suitable_for: string;
  summary: string;
  languages_and_tools: string[];
  what_to_learn: DirectionWhatToLearn;
  what_to_do: string[];
  recommended_skills: string[];
  related_comp_keywords: string[];
  related_lab_keywords: string[];
  related_outlet_keywords?: string[];
}

export interface DirectionsCatalogResponse {
  version: string;
  collected_at: string;
  total: number;
  domain_groups: string[];
  directions: DirectionItem[];
}

export interface DirectionDetailResponse {
  direction: DirectionItem;
  matched_labs: LabItem[];
  matched_competitions: CompetitionItem[];
  matched_outlets: OutletItem[];
}

export interface CourseTreeNode {
  course_type?: string;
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
  has_credit_table?: boolean;
  major_core_skills?: string[];
  curriculum_highlights?: string[];
  has_detailed_dag: boolean;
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

export interface AdvisorChatRequest {
  major_id: string;
  grade: number;
  goals: GoalType[];
  message: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  profile_context?: string;
  model_name?: string;
}

export interface PolicyCard {
  title: string;
  summary: string;
  official_policy_text?: string;
  policy_tab: PolicyTab;
  policy_view?: "courses" | "grad_paths" | "public_party" | "awards_academies";
  policy_target_tab?: PolicyTab;
  policy_section_id?: string;
  source_url: string;
  confidence_status: string;
  collected_at?: string;
}

export interface AdvisorChatResponse {
  understood_signals?: string[];
  excluded_notes?: string[];
  skill_gap_summary?: Record<string, unknown>;
  reply: string;
  cited_sources: Array<{ title: string; url: string; status: string; collected_at: string }>;
  suggested_actions: string[];
  model_used: string;
  guardrail_passed: boolean;
  intent_mode: "targeted_recommendation" | "undecided_explore_all" | "policy_guidance" | "general_guidance";
  follow_up_questions: string[];
  show_all_directions_picker: boolean;
  recommended_directions: DirectionItem[];
  recommended_outlets: OutletItem[];
  recommended_labs: LabItem[];
  recommended_competitions: CompetitionItem[];
  policy_cards: PolicyCard[];
}

export interface AdvisorIntake {
  known_skills?: string[];
  prior_achievements?: string[];
  work_styles?: string[];
  excluded_preferences?: string[];
  academic_pace?: string;
  weekly_hours?: string;
  special_concerns?: string[];
  step: number;
  grade?: number | null;
  major_id?: string | null;
  major_name?: string | null;
  college?: string | null;
  primary_goals: string[];
  interest_areas: string[];
  skill_level: string;
  extra_notes: string;
}

export interface AdvisorInterviewRequest {
  protocol_version?: 4 | 5;
  intake?: AdvisorIntake;
  user_input?: string;
  generate_now?: boolean;
}

export interface AdvisorInterviewResponse extends AdvisorChatResponse {
  intake: AdvisorIntake;
  completed: boolean;
  question: string;
  quick_options: Record<string, Array<{ value: string; label: string }>>;
  diagnosis_summary: string;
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

export type LabSkills = LabRequiredSkills;
export type LabMode = "all" | "skill_match" | "undecided_major_infer";
export interface LabFilters {
  mode?: LabMode;
  known_skills?: string[];
  completed_skills?: string[];
  interests?: string[];
  college?: string;
  major_id?: string;
  skill?: string;
  q?: string;
}

export interface IntentTaxonomy {
  version: string;
  collected_at: string;
  description: string;
  stats: Record<string, number>;
  colloquial_synonyms: Record<string, { intent: string; canonical: string; keywords?: string[]; direction_ids?: string[] }>;
  negative_constraints: Array<{
    constraint_id: string;
    label: string;
    trigger_phrases: string[];
    downweight_direction_ids: string[];
    downweight_keywords: string[];
    recommended_alternative_tags: string[];
    recommended_direction_ids: string[];
    gentle_note: string;
  }>;
  known_skills_by_discipline: { groups: Record<string, string[]>; common_foundations_and_achievements: string[] };
  work_style_preferences: Array<{ pref_id: string; label: string; description: string; direction_ids: string[]; outlet_categories: string[] }>;
  interview_scenarios: Array<{ scenario_id: string; label: string; prompt: string; tags: string[] }>;
}
