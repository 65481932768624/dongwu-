// 1:1 TypeScript contracts mirroring backend/app/schemas.py (v6.0)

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
  gpa_bearing?: boolean | null;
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
export type OutletFilters = {
  major_id?: string; category?: string; industry_sector?: string; skill?: string; q?: string;
  degree_preference?: string; cross_major_difficulty?: string; suzhou_ecosystem_fit?: string;
  ai_risk?: AIRiskLevel; prioritize_major_id?: string; strict_major?: boolean;
};
export type GraduateProgramFilters = {
  college?: string; degree_type?: string; study_mode?: string; discipline_category?: string;
  uses_408?: boolean; math_level?: string; major_id?: string; strict_major?: boolean; q?: string;
};
export type CompanyFilters = {
  city?: string; industry_sector?: string; company_type?: string; discipline_cluster?: string;
  major_id?: string; strict_major?: boolean; q?: string;
};
export type CompetitionFilters = { tier?: string; major_id?: string; q?: string; hard_tech_track?: string };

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
  campus?: string;
  secondary_campuses?: string[];
  department?: string;
  open_to_cross_majors?: boolean;
  match_score?: number | null;
  matched_skills?: string[];
  missing_skills?: string[];
  match_reason?: string;
  match_mode?: string;
  retrieval_hop?: 1 | 2;
  matched_field?: string;
  matched_excerpt?: string;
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
  hard_tech_track?: string;
  tier_reason?: string;
  aliases?: string[];
  registration_window?: string;
  school_selection_window?: string;
  preliminary_window?: string;
  final_window?: string;
  frequency?: string;
  timeline_months?: Record<string, number[]>;
  cross_major_team_blueprint?: string[];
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

export interface InterviewQuestionItem { q: string; tip: string }
export interface InterviewRoundItem { round: string; focus: string; sample_questions: InterviewQuestionItem[] }
export interface OutletResourcesResponse {
  outlet: OutletItem;
  matched_competitions: CompetitionItem[];
  matched_labs: LabItem[];
  matched_directions: DirectionItem[];
  matched_companies: YrdCompanyItem[];
}

export interface FreshGradRequirements {
  cohort_scope: string;
  target_grad_profile: string;
  campus_exam_format: string;
  must_pass_core: string[];
  resume_plus_points: string[];
  not_required_for_fresh_grad: string[];
  recruitment_sources: string[];
  recruitment_source_links: { name: string; url: string }[];
}

export interface OutletItem extends Provenance {
  fresh_grad_requirements?: FreshGradRequirements | null;
  ai_impact_warning?: AIImpactWarning | null;
  degree_preference?: string;
  degree_note?: string;
  cross_major_difficulty?: string;
  cross_major_bridge?: string;
  suzhou_ecosystem_fit?: string;
  suzhou_cluster_note?: string;
  daily_workflow?: string[];
  interview_rounds?: InterviewRoundItem[];
  resume_star_examples?: string[];
  career_ladder?: string[];
  reality_check_pitfalls?: string[];
  portfolio_checklist?: string[];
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

export type AIRiskLevel = "高冲击预警" | "中度重构" | "低冲击高壁垒";

export interface AIImpactWarning {
  risk_level: AIRiskLevel;
  risk_score: 1 | 2 | 3 | 4 | 5;
  summary: string;
  replaceable_tasks: string[];
  human_moat: string[];
  ai_augmented_skills: string[];
  fresh_grad_action: string;
  evidence_source: string;
}

export interface GraduateProgramItem extends Provenance {
  program_id: string;
  college: string;
  program_code: string;
  program_name: string;
  degree_type: "学术学位" | "专业学位";
  study_mode: "全日制" | "非全日制" | "全日制与非全日制";
  duration_years: string;
  discipline_category: string;
  preliminary_subjects: string[];
  uses_national_408: boolean;
  math_level: string;
  reexam_subjects_or_focus: string;
  research_directions: string[];
  tuition_note: string;
  exemption_baoyan_note: string;
  cross_major_requirements: string;
  recent_scoreline_note: string;
  related_undergrad_majors: string[];
}

export interface DoctoralDisciplineItem {
  discipline_code: string;
  discipline_name: string;
  degree_type: string;
  college: string;
  note: string;
}

export interface GraduateProgramsResponse extends Provenance {
  version: string;
  university: string;
  authority: string;
  official_url: string;
  overview: Record<string, unknown>;
  doctoral_disciplines_overview: DoctoralDisciplineItem[];
  total: number;
  colleges: string[];
  programs: GraduateProgramItem[];
}

export interface YrdCompanyItem extends Provenance {
  company_id: string;
  company_name: string;
  short_name: string;
  city: string;
  district_or_park: string;
  company_type: string;
  industry_sector: string;
  discipline_clusters: string[];
  suited_majors: string[];
  typical_intern_roles: string[];
  company_profile: string;
  public_highlights: string[];
  internship_mechanism: string;
  application_windows: string[];
  commute_from_suda_note: string;
  official_careers_url: string;
  public_channels: string[];
}

export interface CareerPlaybookItem extends Provenance {
  playbook_id: string;
  title: string;
  subtitle: string;
  market_reality_tag: string;
  covered_colleges: string[];
  covered_major_examples: string[];
  why_standard_tech_flow_fails: string;
  core_graduation_paths: { path_name: string; suitability: string; entry_hurdle: string; action_key: string }[];
  four_year_custom_timeline: { grade: string; focus_theme: string; concrete_actions: string[]; avoid_trap: string }[];
  cold_or_niche_major_breakthrough: {
    headline: string;
    tactics: { tactic_title: string; how_to_execute: string; real_pivot_roles: string[] }[];
    opc_and_ai_angle: string;
  };
  key_certifications_or_portfolios: string[];
  recommended_yrd_cities_and_hubs: string[];
  anti_anxiety_reality_check: string;
}

export interface CareerPlaybooksResponse extends Provenance {
  version: string;
  university: string;
  overview: string;
  major_to_playbook_map: Record<string, string>;
  playbooks: CareerPlaybookItem[];
  matched_playbook: CareerPlaybookItem | null;
}

export interface StudentAccount {
  student_id: string;
  name: string;
  major_id: string;
  major_name: string;
  class_name: string;
  must_change_password: boolean;
}

export interface StudentImportResult {
  imported: number;
  updated: number;
  skipped: number;
  total_roster: number;
  warnings: string[];
  default_password_hint: string;
}

export interface RosterSummaryResponse {
  total_students: number;
  by_major: { major_id: string; major_name: string; count: number }[];
  by_class_count: number;
}

export interface PoliciesBundle {
  military_service: Record<string, unknown>;
  policy_decoders: PolicyDecoders;
  financial_aid: Record<string, unknown>;
  campus_calendar: Record<string, unknown> & { events?: CalendarEvent[]; categories?: string[]; note?: string };
  scholarships_meta?: Record<string, unknown>;
  curriculum_credit_rules: Record<string, unknown>;
  advancement: Record<string, unknown>;
  scholarships: Array<Record<string, unknown>>;
  entrepreneurship: Record<string, unknown>;
  all_advancement: Record<string, unknown>;
  party_youth_league: Record<string, unknown>;
  study_abroad: Record<string, unknown>;
  scholarships_note: string;
  graduate_programs: Omit<GraduateProgramsResponse, "total" | "colleges">;
  transfer_minor_honors?: Record<string, unknown>;
  academic_rules_and_portals?: Record<string, unknown>;
  certs_and_academic_integrity?: Record<string, unknown>;
  baoyan_rules_and_campus_support?: Record<string, unknown>;
  extended_metadata?: Partial<Record<PolicyBundleKey, Provenance>>;
  metadata: Partial<Record<PolicyBundleKey, Provenance>>;
}

export type PolicyBundleKey = "military_service" | "policy_decoders" | "financial_aid" | "campus_calendar" | "advancement" | "scholarships" | "entrepreneurship" | "all_advancement" | "party_youth_league" | "study_abroad" | "curriculum_credit_rules" | "transfer_minor_honors" | "academic_rules_and_portals" | "certs_and_academic_integrity" | "baoyan_rules_and_campus_support";
export type PolicyTab = Exclude<PolicyBundleKey, "advancement"> | "postgrad_recommendation" | "exams" | "student_work_and_volunteer_strategy"
  | "domestic_kaoyan" | "public_exams" | "xuandiao" | "grassroots" | "opc_startup" | "graduate_programs";

export interface CalendarEvent extends Provenance {
  event_id: string;
  month: number;
  period_label: string;
  occurrence_date?: string;
  category: string;
  title: string;
  action_summary: string;
  target_grades: string[];
  urgency?: "红线必办" | "重点提前筹备" | "常规关注";
  prep_lead_days?: number;
  policy_view?: "courses" | "grad_paths" | "public_party" | "awards_academies" | "competitions";
  policy_tab?: PolicyTab | "gantt" | "credits";
  checklist_items?: string[];
}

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

export interface SupplementResponseItem {
  playbook_id: string;
  topic: string;
  user_cue: string;
  diagnosis_angle: string;
  concrete_advice: string;
  immediate_step: string;
  recommended_module: string;
}

export interface ActionRoadmapItem {
  horizon: string;
  time_budget: string;
  title: string;
  detail: string;
}

export interface AdvisorChatResponse {
  extracted_updates?: string[];
  supplement_responses?: SupplementResponseItem[];
  action_roadmap?: ActionRoadmapItem[];
  matched_companies?: YrdCompanyItem[];
  matched_graduate_programs?: GraduateProgramItem[];
  matched_playbook?: CareerPlaybookItem | null;
  reasoning_trace?: string[];
  top_three_actions?: string[];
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
  module_links?: { module: string; label: string; url: string }[];
  policy_cards: PolicyCard[];
}

export interface AdvisorIntake {
  step_notes?: Record<string, string>;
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

export interface PrerequisiteBottleneckItem {
  major_id: string;
  major_name: string;
  college: string;
  course_id: string;
  course_name: string;
  recommended_semester: number;
  credits: number;
  direct_blocked_count: number;
  transitive_blocked_count: number;
  core_blocked_count: number;
  max_chain_depth: number;
  blocked_course_names: string[];
  simulated_sample_size: number;
  collected_at: string;
  is_simulated: boolean;
  note?: string;
}

export interface CampusResearchGapItem {
  campus: string;
  direction: string;
  direct_hit_count: number;
  adjacent_hit_count: number;
  university_direct_hit_count: number;
  has_direct_gap: boolean;
  gap_status: string;
  collected_at: string;
  is_simulated: boolean;
  college_scope?: string;
}

export interface CounselorGovernanceSpec {
  data_mode: string;
  is_simulated: boolean;
  public_pages_notice: string;
  real_deployment_requirements: {
    authentication: string;
    role_and_college_isolation: string;
    k_anonymity_threshold: number;
    small_sample_suppression: string;
    prohibited_uploads: string[];
    consent_and_opt_in: string;
    export_audit: string;
  };
}

export interface CounselorOverviewResponse {
  selected_college?: string;
  colleges?: string[];
  stale_review_items?: ReviewItem[];
  prerequisite_bottlenecks?: PrerequisiteBottleneckItem[];
  prerequisite_bottlenecks_by_college?: Record<string, PrerequisiteBottleneckItem[]>;
  campus_research_gaps?: CampusResearchGapItem[];
  governance_spec?: CounselorGovernanceSpec;
  role_scope: "counselor_anonymized";
  generated_at: string;
  anonymization_note: string;
  total_simulated_students: number;
  major_distribution: Array<{ major: string; college?: string; count: number; avg_progress_pct: number }>;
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
  campus?: string;
  mode?: LabMode;
  known_skills?: string[];
  completed_skills?: string[];
  interests?: string[];
  college?: string;
  major_id?: string;
  skill?: string;
  q?: string;
}

export interface ReviewItem extends Provenance {
  collection: string;
  record_id: string;
  title: string;
  age_days: number | null;
  reasons: string[];
}

export interface PolicyEligibilityCondition {
  condition_name: string;
  exact_requirement: string;
  quantitative_threshold: string;
  veto_or_note: string;
  applies_to: string;
}

export interface PolicySubPolicyEntry {
  sub_policy_title: string;
  official_basis: string;
  core_benefit_or_goal: string;
  exact_conditions: string;
  key_numbers_or_quota: string;
  how_to_apply: string;
  common_trap: string;
}

export interface PolicyPlainScenario {
  student_profile: string;
  can_apply_verdict: string;
  step_by_step_explanation: string;
}

export interface PolicyDecoderGuide {
  tab_id: PolicyTab;
  headline: string;
  plain_tldr: { what_is_it: string; who_should_aim: string; three_hard_lines: string[]; latest_start_time: string };
  by_persona: Array<{ persona_id: string; label: string; verdict: string; top_3_actions: string[]; dont_worry_yet: string }>;
  journey_steps: Array<{ step_no: number; title: string; timing: string; gatekeeper: string; deliverables: string[]; approver: string }>;
  top_five_pitfalls: Array<{ myth: string; reality: string; fix_action: string }>;
  jargon_buster: Array<{ term: string; plain_meaning: string }>;
  kpi_cards?: Array<{ label: string; value: string; note: string; tone: "dongwu" | "lake" | "pine" | "ginkgo" }>;
  comparison_table?: { title: string; columns: string[]; rows: string[][] };
  required_materials_checklist?: string[];
  deep_faq?: Array<{ q: string; a: string }>;
  eligibility_conditions_matrix: PolicyEligibilityCondition[];
  sub_policies_encyclopedia: PolicySubPolicyEntry[];
  plain_language_scenarios: PolicyPlainScenario[];
}

export interface PolicyDecoders {
  version: string;
  title: string;
  institution: string;
  collected_at: string;
  description: string;
  guides: Partial<Record<PolicyTab, PolicyDecoderGuide>>;
}

export type LifeStat = "gpa" | "research" | "engineering" | "campus" | "energy";
export type LifeStats = Record<LifeStat, number>;
export type Rarity = "SSR" | "SR" | "R";
export type LifeDiscipline = "stem_hard" | "med_bio" | "biz_law" | "humanities_art";
export interface LifeOrigin {
  origin_id: string; name: string; campus: string; badge: string; description: string;
  stat_bonus: LifeStats; starting_item: string; passive_note: string;
  passive_key: "freshman_comeback" | "gpa_guard" | "lab_boost" | "hardware_edge" | "ai_cross" | "social_buff";
}
export type LifeTalent = { talent_id: string; name: string; rarity: Rarity; description: string } & (
  | { effect_type: "semester_energy"; effect_payload: { energy: number } }
  | { effect_type: "stat_multiplier"; effect_payload: { stat: LifeStat; multiplier: number } }
  | { effect_type: "check_bonus"; effect_payload: { check_bonus: number } }
  | { effect_type: "burnout_shield"; effect_payload: { burnout_reduction: number } }
  | { effect_type: "flat_bonus"; effect_payload: Partial<LifeStats> }
);
export interface SemesterAction { action_id: string; title: string; location: string; description: string; deltas: LifeStats }
export interface LifeSkillCheck {
  stat: LifeStat; threshold: number; success_text: string; success_deltas: LifeStats; fail_text: string; fail_deltas: LifeStats;
}
export interface LifeChoice {
  skill_check?: LifeSkillCheck;
  grants_item?: string;
  choice_id: string;
  label: string;
  outcome_text: string;
  deltas: LifeStats;
  unlocks_flag?: string;
}
export interface LifeEvent {
  campus_scene: string;
  discipline_group: LifeDiscipline | "all";
  require_flag?: string;
  forbid_flag?: string;
  event_id: string;
  semester: number;
  semester_label: string;
  tag: string;
  title: string;
  story: string;
  policy_hook: PolicyTab;
  policy_tip: string;
  choices: LifeChoice[];
}
export interface LifeEnding {
  rarity: Rarity;
  unlock_hint: string;
  ending_id: string;
  title: string;
  badge_color: string;
  subtitle: string;
  summary: string;
  conditions: Partial<Record<`min_${LifeStat}` | `max_${LifeStat}`, number>> & { required_flag?: string };
  real_world_advice: string;
}
export type PersonaDimension = "builder" | "thinker" | "storyteller" | "guardian" | "strategist" | "leader";
export interface PersonaArchetype {
  campus_landmark: string;
  rarity_tag: string;
  superpowers: string[];
  blind_spots: string[];
  best_partner_ids: string[];
  partner_synergy_note: string;
  first_week_micro_actions: string[];
  career_fit_summary: string;
  archetype_id: string;
  name: string;
  tagline: string;
  traits: string[];
  primary_dimension: PersonaDimension;
  secondary_dimension: PersonaDimension;
  dimension_weights?: Record<PersonaDimension, number>;
  recommended_direction_ids: string[];
  recommended_comp_ids: string[];
  recommended_outlet_keywords: string[];
  recommended_lab_keywords: string[];
  senior_message: string;
}
export type DebateCategory = "升学博弈" | "竞赛与科研" | "求职与地域" | "转专业与体制" | "军旅与留学";
export type DebatePoint = { id: string; claim: string; evidence: string };
export type DebateRound = { round_no: number; round_title: string; point_a: DebatePoint; point_b: DebatePoint };
export type DebateAxis = { axis_id: string; label: string; low_label: string; high_label: string; favors_when_high: "a" | "b" };
export type DebateStory = { persona: string; story: string; takeaway: string };
export interface CrossroadsDebateData {
  category: DebateCategory;
  hook_question: string;
  debater_a: { name: string; stance: string };
  debater_b: { name: string; stance: string };
  rounds: DebateRound[];
  weight_axes: DebateAxis[];
  senior_stories: { chose_a: DebateStory; chose_b: DebateStory; pitfall_warning: string };
  experiment_checklist: Array<{ phase: string; task: string; criterion: string }>;
  debate_id: string;
  title: string;
  option_a: string;
  option_b: string;
  pro_a: string[];
  cost_a_and_pro_b: string[];
  decision_matrix: Array<{ dimension: string; prefer_a: string; prefer_b: string }>;
  two_week_experiment: string;
  related_policy_tabs: PolicyTab[];
}
export interface CollegeDirectoryEntry {
  college: string;
  primary_campus: string;
  secondary_campuses: string[];
  official_site_url: string;
  faculty_directory_url: string;
  confidence_status: ConfidenceStatus;
  undergrad_research_tip: string;
}
export interface LabOutreachCoach {
  title: string;
  subtitle: string;
  personas: Array<{ persona_id: string; label: string; target_note: string; tone_tips: string[]; subject_template: string; opening_hook: string; body_framework: string }>;
  interview_questions: Array<{ domain: string; questions: Array<{ q: string; mentor_intent: string; framework: string }> }>;
  pre_send_red_flags: Array<{ red_flag_id: string; title: string; why_bad: string; fix: string }>;
}
export interface AchievementBadge {
  badge_id: string;
  title: string;
  subtitle: string;
  condition_key: string;
  target_view: string;
  icon: string;
}
export interface V6Experiences extends Provenance {
  version: string;
  life_simulator: {
    title: string;
    subtitle: string;
    recommended_cards_per_semester: number;
    play_mode_note: string;
    initial_stats: LifeStats;
    stat_meta: Record<LifeStat, { label: string; hint: string }>;
    energy_penalty_rule: { threshold: number; title: string; description: string; deltas: LifeStats };
    origins: LifeOrigin[];
    talents: LifeTalent[];
    semester_actions: SemesterAction[];
    semester_decks: LifeEvent[];
    endings: LifeEnding[];
  };
  persona_quiz: {
    title: string;
    subtitle: string;
    dimensions: Record<PersonaDimension, string>;
    questions: Array<{ question_id: string; prompt: string; mode: "quick" | "deep"; scene_tag: string; options: Array<{ option_id: string; label: string; micro_reaction: string; weights: Partial<Record<PersonaDimension, number>> }> }>;
    archetypes: PersonaArchetype[];
  };
  crossroads_debates: CrossroadsDebateData[];
  college_directory_and_campuses: CollegeDirectoryEntry[];
  lab_outreach_coach: LabOutreachCoach;
  achievement_badges: AchievementBadge[];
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
  major_aliases?: Record<string, string[]>;
  work_style_triggers?: Record<string, string[]>;
  pace_hour_triggers?: Partial<Record<"academic_pace" | "weekly_hours" | "special_concerns", Record<string, string[]>>>;
  goal_trigger_phrases?: Record<string, string[]>;
  supplement_situation_playbooks?: Array<Omit<SupplementResponseItem, "user_cue"> & { trigger_phrases: string[] }>;
  work_style_preferences: Array<{ pref_id: string; label: string; description: string; direction_ids: string[]; outlet_categories: string[]; trigger_phrases?: string[] }>;
  interview_scenarios: Array<{ scenario_id: string; label: string; prompt: string; tags: string[] }>;
}
