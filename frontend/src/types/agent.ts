import type {
  ActionRoadmapItem, CareerPlaybookItem, CompetitionItem, DirectionItem, GoalType,
  GraduateProgramItem, LabItem, OutletItem, PolicyCard, YrdCompanyItem,
} from "./catalog";

export type AgentBackendMode = "cloud_proxy" | "cloud_api" | "local_gguf" | "direct_api" | "offline_hybrid";
export type AgentActionType = "clarify" | "call_tools" | "direct_answer" | "refuse";
export type CriticStatus = "passed" | "patched_locally" | "repaired_by_llm" | "fallback_evidence";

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
