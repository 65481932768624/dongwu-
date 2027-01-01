export type AgentPlanStepId = "plan_context" | "scout_retrieve" | "strategist_reason" | "deliver_canvas" | "critic_audit";
export type AgentPlanState = "pending" | "running" | "completed" | "skipped" | "failed";
export interface AgentPlanStepPayload {
  step_id: AgentPlanStepId;
  state: AgentPlanState;
  label: string;
  detail?: string;
  elapsed_ms?: number;
}
export type SemanticStatus = "not_required" | "completed" | "timeout" | "unavailable" | "failed";
