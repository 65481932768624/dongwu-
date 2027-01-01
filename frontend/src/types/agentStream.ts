import type { AgentBackendMode } from "./agent";
export type { AgentBackendMode };

import type { MemoryCandidate, MemoryFactInput } from "./agentMemory";
import type { AgentPlanStepPayload, SemanticStatus } from "./agentPlan";
import type { AgentArtifactKind } from "./agentAudit";
export type * from "./agentMemory";
export type * from "./agentPlan";
export type * from "./agentAudit";

export interface AgentTaskLaunch {
  message: string;
  active_skill_id: AcademicSkillId | null;
  collaboration_mode: "fast" | "deep_multi_agent";
  pinned_entities: PinnedEntityRef[];
}
export interface ArtifactVersionRef {
  kind: AgentArtifactKind;
  artifact_id: string;
  version: number;
}
export type AcademicRevisionMode = "follow_profile" | "restored_snapshot";
export type RestoreResult = { ok: true; version: number }
  | { ok: false; reason: "busy" | "missing" | "stale" | "invalid" | "already_latest" };
export interface StreamIdentity { sessionId: string; assistantTurnId: number; epoch: number }

export interface AgentArtifact {
  artifact_id: string;
  kind: AgentArtifactKind;
  title: string;
  version: number;
  summary: string;
  updated_at: string;
  revision_note: string;
  data: Record<string, unknown>;
  evidence_ids: string[];
  source_urls: string[];
  // Local metadata. Never include in the request or model context.
  citationSources?: AgentCitedSource[];
  academicRevisionMode?: AcademicRevisionMode;
}
export type ArtifactHistory = Record<AgentArtifactKind, AgentArtifact[]>;
export interface WeeklyTask {
  title: string;
  category: string;
  minutes: number;
  day_hint?: string;
  deliverable: string;
  evidence_id?: string;
  done?: boolean;
}
export interface MemoryConstraintChip {
  id: string;
  category: "profile" | "goal" | "hours" | "gpa" | "focus" | "exclude" | "campus";
  label: string;
  value: string;
  removable?: boolean;
  highlight?: boolean;
}
export interface OutboundRedactionInfo {
  redacted: boolean;
  categories: string[];
  summary: string;
}

export interface RedlineNotice {
  code: string;
  severity: string;
  message: string;
  action_taken: string;
}
export interface RedlineAudit {
  status: "passed" | "sanitized" | "warning";
  notices: RedlineNotice[];
  guardrail_passed: boolean;
  checked_evidence_count: number;
  latency_ms: number;
}
export interface AgentEvidenceItem {
  eid: string;
  entity_type: string;
  entity_id: string;
  title: string;
  snippet: string;
  source_url: string;
  confidence_status: string;
  collected_at: string;
  match_level?: string;
  advisor_name?: string;
  public_email?: string;
  lab_id?: string;
  lab_name?: string;
  official_policy_text?: string;
  campus?: string;
  college?: string;
  matched_field?: string;
  matched_excerpt?: string;
  retrieval_hop?: number;
  total_credits_required?: number;
}
export interface AgentCitedSource {
  eid: string;
  title: string;
  url: string;
  status: string;
  collected_at: string;
}
export interface AgentToolStep {
  tool_call_id: string;
  tool_name: string;
  step_index: number;
  arguments?: Record<string, unknown>;
  latency_ms?: number;
  hit_count?: number;
  status: "running" | "ok" | "error";
  summary?: string;
}
export interface AgentHistoryMessage {
  role: "user" | "assistant";
  content: string;
}
export type AcademicSkillId = "baoyan_checkup" | "lab_outreach" | "transfer_eval" | "credit_audit" |
  "competition_gantt" | "research_onboarding" | "public_sector" | "decision_compare";
export interface PinnedEntityRef {
  entity_type: "lab" | "major" | "competition" | "policy" | "artifact";
  entity_id: string;
  title: string;
}
export interface LocalAttachmentSummary {
  doc_type: "transcript" | "resume";
  course_count: number;
  matched_course_ids: string[];
  estimated_credits: number | null;
  estimated_gpa: number | null;
  skills: string[];
  project_domains: string[];
  redacted_count: number;
  confirmed_by_user: boolean;
}
export interface ClarificationRequest {
  clarification_id: string;
  round: number;
  max_rounds: 2;
  title: string;
  reason: string;
  questions: { id: string; question: string; multi_select: boolean; allow_skip: true; options: string[] }[];
}
export interface AgentHandoff {
  role: "scout" | "strategist" | "critic";
  label: string;
  state: "started" | "completed" | "skipped";
  summary: string;
}
export interface CriticReview {
  semantic_status?: SemanticStatus;
  status: "passed" | "caution" | "revised" | "skipped";
  deterministic_checks: string[];
  notes: string[];
  latency_ms: number;
}
export interface AgentStreamDone {
  reply: string;
  backend_mode: AgentBackendMode;
  model_used: string;
  tool_steps: AgentToolStep[];
  cited_sources: AgentCitedSource[];
  evidence: AgentEvidenceItem[];
  artifacts: AgentArtifact[];
  waiting_for_input: boolean;
  status?: "waiting_for_input";
  redline_audit?: RedlineAudit;
  crisis_level?: "L1" | "L2" | "L3";
  partial?: boolean;
  suggested_followups: string[];
}
export interface DecisionCriterion { key: string; label: string; weight: number }
export interface DecisionOption {
  name: string; tagline: string; fit_for: string; scores: Record<string, number>;
  pros: string[]; cons: string[]; risks: string[]; evidence_ids: string[];
}
export interface AgentStreamRequest {
  stream_protocol?: "v24" | "v25";
  long_term_memory?: MemoryFactInput[];
  pinned_entities?: PinnedEntityRef[];
  active_skill_id?: AcademicSkillId | null;
  collaboration_mode?: "fast" | "deep_multi_agent";
  attachment_summary?: LocalAttachmentSummary | null;
  clarification_round?: number;
  resolved_clarification_fields?: string[];
  major_id: string;
  grade: number;
  goals: string[];
  known_skills: string[];
  completed_course_ids: string[];
  message: string;
  history: AgentHistoryMessage[];
  artifacts: AgentArtifact[];
  model_name?: string | null;
}
export interface AgentStreamEvent {
  seq?: number;
  type: "status" | "plan_step" | "tool_call" | "tool_result" | "artifact_upsert" | "text_delta" | "guardrail_notice" | "clarification_request" | "agent_handoff" | "critic_review" | "done" | "error";
  payload: Record<string, unknown> & Partial<Omit<AgentStreamDone, "status">>;
}
export interface AgentChatTurn extends AgentHistoryMessage {
  id: number;
  steps: AgentToolStep[];
  planSteps?: AgentPlanStepPayload[];
  memoryCandidates?: MemoryCandidate[];
  artifactRefs?: ArtifactVersionRef[];
  artifactEvidenceIds?: string[];
  unarchivedEvidenceIds?: string[];
  partial?: boolean;
  failed?: boolean;
  sources: AgentCitedSource[];
  evidence: AgentEvidenceItem[];
  notices: RedlineNotice[];
  suggestions: string[];
  mode?: AgentBackendMode;
  stopped?: boolean;
  redaction?: OutboundRedactionInfo;
  audit?: RedlineAudit;
  // Replayable routing state only. Attachments are never part of a turn.
  context?: Pick<AgentStreamRequest, "active_skill_id" | "pinned_entities" | "collaboration_mode" |
    "clarification_round" | "resolved_clarification_fields">;
  priorVersions?: Partial<Record<AgentArtifactKind, number>>;
  clarification?: ClarificationRequest;
  waitingForInput?: boolean;
  clarificationSummary?: string;
  handoffs?: AgentHandoff[];
  criticReview?: CriticReview;
  crisisLevel?: "L1" | "L2" | "L3";
  feedback?: "helpful" | "improve";
}
export interface StoredAgentSession {
  id: string;
  title: string;
  updatedAt: string;
  majorId: string;
  grade: number;
  turns: AgentChatTurn[];
  dismissedChips: string[];
  artifacts: ArtifactHistory;
}
