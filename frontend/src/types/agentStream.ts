import type { AgentBackendMode } from "./agent";
export type { AgentBackendMode };

export type AgentArtifactKind = "weekly_plan" | "outreach_email" | "academic_checklist" | "gpa_diagnostic";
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
export interface AgentStreamRequest {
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
  type: "status" | "tool_call" | "tool_result" | "artifact_upsert" | "text_delta" | "guardrail_notice" | "done" | "error";
  payload: Record<string, unknown>;
}
export interface AgentChatTurn extends AgentHistoryMessage {
  id: number;
  steps: AgentToolStep[];
  sources: AgentCitedSource[];
  evidence: AgentEvidenceItem[];
  notices: RedlineNotice[];
  suggestions: string[];
  mode?: AgentBackendMode;
  stopped?: boolean;
  redaction?: OutboundRedactionInfo;
  audit?: RedlineAudit;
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
