import type {
  ActionRoadmapItem, CareerPlaybookItem, CompetitionItem, DirectionItem, GoalType,
  GraduateProgramItem, LabItem, OutletItem, PolicyCard, YrdCompanyItem,
} from "./catalog";

export type AgentBackendMode = "cloud_proxy" | "cloud_api" | "local_gguf" | "direct_api" | "offline_hybrid";
export type AgentActionType = "clarify" | "call_tools" | "direct_answer" | "refuse";
export type CriticStatus = "passed" | "patched_locally" | "repaired_by_llm" | "fallback_evidence";
export type GuideChipKind = "direction" | "lab" | "competition" | "course" | "policy";
export type CandidateScope = "official_major_track" | "research_interest";
export type ActionProposalKind =
  | "weekly_plan"
  | "outreach_email"
  | "credit_checklist"
  | "competition_ics"
  | "compare_add"
  | "tool_shortcut";

export interface DynamicGuideChip {
  chip_id: string;
  label: string;
  prompt_text: string;
  kind: GuideChipKind;
  reason?: string;
  candidate_id?: string;
  entity_id?: string;
  evidence_ids?: string[];
  source_url?: string;
  collected_at?: string;
}

export interface ControlledCandidate {
  candidate_id: string;
  kind: GuideChipKind;
  scope: CandidateScope;
  scope_label: string;
  label: string;
  subtitle: string;
  entity_id: string;
  prompt_text: string;
  source_url: string;
  collected_at: string;
  semester?: number | null;
  credits?: number | null;
  campus?: string;
  advisor_name?: string;
}

export interface MajorCurriculumSummary {
  confidence_status?: string;
  stale_warning?: boolean;
  total_credits_required: number;
  course_count: number;
  has_detailed_dag: boolean;
  has_prerequisites: boolean;
  current_semester: number;
  stage_core_courses: Array<{
    course_id: string;
    name: string;
    credits: number;
    recommended_semester: number;
    module: string;
    prerequisites: string[];
  }>;
  major_core_skills: string[];
  official_tracks: string[];
}

export interface MajorGuideResponse {
  major_id: string;
  major_name: string;
  college: string;
  grade: number;
  duration_years: number;
  catalog_version: string;
  collected_at: string;
  source_url: string;
  plan_verified: boolean;
  missing_plan_notice: string;
  curriculum_summary: MajorCurriculumSummary;
  starter_chips: DynamicGuideChip[];
  controlled_candidates: ControlledCandidate[];
}

export interface WeeklyPlanTaskAllocation {
  task_id: string;
  title: string;
  category: string;
  minutes: number | null;
  deliverable: string;
  evidence_id: string;
  locked?: boolean;
}

export interface ActionProposal {
  proposal_id: string;
  kind: ActionProposalKind;
  title: string;
  summary: string;
  entity_ids: string[];
  evidence_ids: string[];
  catalog_version: string;
  parameters: Record<string, unknown>;
  preview: Record<string, unknown>;
  requires_confirmation: boolean;
}

export interface SessionMemoryState {
  major_id: string;
  grade?: number | null;
  goals: GoalType[];
  known_skills: string[];
  interests: string[];
  excluded_preferences: string[];
  weekly_hours: string;
  academic_pace: string;
  special_concerns: string[];
  active_topic?: string;
  active_goals?: GoalType[];
  active_interests?: string[];
  active_query_terms?: string[];
  active_campus?: string;
  excluded_terms?: string[];
  open_to_cross_majors?: boolean | null;
  top_k?: number | null;
  last_shown_entities?: Array<{ eid: string; entity_id: string; entity_type: string; title: string }>;
  weekly_hours_num?: number | null;
  asked_slots?: string[];
  skipped_slots?: string[];
  clarify_rounds_used: number;
}

export interface FollowUpOption {
  option_id: string;
  label: string;
  slot_patch: Record<string, unknown>;
  prompt_text: string;
}

export interface FollowUpCard {
  card_id: string;
  question: string;
  reason: string;
  target_slot: NonNullable<AgentTurnRequest["target_slot"]>;
  allow_custom_input: boolean;
  options: FollowUpOption[];
}

export interface DecisionTradeoff {
  option_title: string;
  fit_for: string;
  upside: string;
  risk_warning: string;
  evidence_ids: string[];
}

export interface ToolTraceStep {
  step_index: number;
  stage: "guardrail_in" | "planner" | "tool_exec" | "hop2_expand" | "hybrid_rerank" | "synthesizer" | "critic";
  tool_name: string;
  summary: string;
  arguments_preview: Record<string, unknown>;
  hit_count: number;
  latency_ms: number;
  status: "ok" | "fallback" | "skipped" | "repaired";
}

export interface GroundingIssue {
  code:
    | "FABRICATED_EMAIL" | "UNGROUNDED_ADVISOR" | "INVENTED_ADVISOR"
    | "UNGROUNDED_ENTITY" | "UNVERIFIED_POLICY" | "UNVERIFIED_NUMBER" | "INVALID_CITATION" | "COMPLIANCE_REDACTED";
  severity: "minor" | "major" | "critical";
  span: string;
  action_taken: string;
}

export interface GroundingAudit {
  status: CriticStatus;
  critic_latency_ms: number;
  extra_llm_calls: number;
  checked_evidence_count: number;
  issues: GroundingIssue[];
  guardrail_passed: boolean;
}

export interface AgentTurnRequest {
  major_id: string;
  grade: number;
  goals: GoalType[];
  message: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  profile_context?: string;
  session_memory?: SessionMemoryState;
  selected_option_id?: string | null;
  target_slot?: "goals" | "weekly_hours" | "academic_pace";
  force_skip_clarify?: boolean;
  model_name?: string;
  completed_course_ids?: string[];
  guide_mode?: boolean;
  selected_candidate_id?: string | null;
}

export interface AgentTurnResponse {
  action_taken: AgentActionType;
  reply: string;
  backend_mode: AgentBackendMode;
  model_used: string;
  guardrail_passed: boolean;
  updated_memory: SessionMemoryState;
  tool_trace: ToolTraceStep[];
  follow_up_cards: FollowUpCard[];
  decision_tradeoffs: DecisionTradeoff[];
  grounding_audit: GroundingAudit;
  dynamic_chips?: DynamicGuideChip[];
  action_proposals?: ActionProposal[];
  top_three_actions: string[];
  follow_up_questions: string[];
  understood_signals: string[];
  excluded_notes: string[];
  cited_sources: Array<{ title: string; url: string; status: string; collected_at: string }>;
  recommended_directions: DirectionItem[];
  recommended_outlets: OutletItem[];
  recommended_labs: LabItem[];
  recommended_competitions: CompetitionItem[];
  matched_companies: YrdCompanyItem[];
  matched_graduate_programs: GraduateProgramItem[];
  matched_playbook: CareerPlaybookItem | null;
  policy_cards: PolicyCard[];
  module_links: { module: string; label: string; url: string }[];
  action_roadmap: ActionRoadmapItem[];
}
