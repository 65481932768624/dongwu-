import type { AgentBackendMode } from "./agent";

export type AgentArtifactKind = "weekly_plan" | "outreach_email" | "academic_checklist" | "gpa_diagnostic" | "decision_matrix";
export type NativeToolName =
  | "search_suda_labs" | "query_major_plan" | "lookup_suda_policies" | "search_competitions_and_grad"
  | "search_career_and_companies" | "upsert_weekly_plan" | "draft_outreach_email" | "build_academic_checklist"
  | "evaluate_gpa_and_eligibility" | "request_student_clarification" | "build_decision_matrix";
export type AuditNoticeCode = "PII" | "COMMERCIAL_PAY" | "UNVERIFIED_EMAIL" | "UNVERIFIED_URL"
  | "INVALID_CITATION" | "UNVERIFIED_PROBABILITY" | "POLICY_GUARANTEE";

export interface SanitizedAuditV1 {
  schema_version: "soopath.audit.v1";
  app_version: "25.0";
  turn_count: number;
  totals: {
    tool_calls: number;
    tool_errors: number;
    verified_citations: number;
    redacted_turns: number;
    warning_turns: number;
  };
  turns: {
    index: number;
    mode: AgentBackendMode | "unknown";
    outcome:
      | "completed"
      | "waiting_for_input"
      | "partial"
      | "stopped"
      | "error";
    tools: {
      index: number;
      name: NativeToolName;
      status: "ok" | "error" | "stopped";
      hit_count: number;
      latency_bucket: "lt100" | "lt1000" | "lt5000" | "gte5000";
    }[];
    evidence_ids: string[];
    artifacts: {
      kind: AgentArtifactKind;
      version: number;
    }[];
    redline: {
      status: "passed" | "sanitized" | "warning" | "not_run";
      codes: AuditNoticeCode[];
    };
    critic: "passed" | "caution" | "skipped" | "not_run";
  }[];
}
