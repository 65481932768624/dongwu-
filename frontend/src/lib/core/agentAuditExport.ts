import type { AgentChatTurn, AuditNoticeCode, NativeToolName, SanitizedAuditV1 } from "@/types/agentStream";
import { validMode } from "./agentEventValidation";
import { artifactKinds } from "./artifactStore";
import { resolveCitation, validEid } from "./citationSafety";
import { V22_TOOL_NAMES } from "./toolSchemas";

const codes: AuditNoticeCode[] = ["PII", "COMMERCIAL_PAY", "UNVERIFIED_EMAIL", "UNVERIFIED_URL",
  "INVALID_CITATION", "UNVERIFIED_PROBABILITY", "POLICY_GUARANTEE"];
type AuditTurn = SanitizedAuditV1["turns"][number];
const count = (v?: number) => Number.isSafeInteger(v) && v! >= 0 && v! <= 100000 ? v! : 0;
function bucket(ms = 0) {
  return ms < 100 ? "lt100" : ms < 1000 ? "lt1000" : ms < 5000 ? "lt5000" : "gte5000";
}

export function buildSanitizedAudit(turns: readonly AgentChatTurn[]): SanitizedAuditV1 {
  const totals = { tool_calls: 0, tool_errors: 0, verified_citations: 0, redacted_turns: 0, warning_turns: 0 };
  const rows: AuditTurn[] = [];
  turns.forEach((turn, i) => {
    if (turn.role !== "assistant") return;
    const status = turn.audit?.status, critic = turn.criticReview?.status;
    const tools: AuditTurn["tools"] = [];
    for (const step of turn.steps ?? []) {
      if (!V22_TOOL_NAMES.includes(step.tool_name)) continue;
      const result = step.status === "ok" ? "ok" : step.status === "running" || turn.stopped && step.summary === "已停止" ? "stopped" : "error";
      tools.push({ index: tools.length + 1, name: step.tool_name as NativeToolName,
        status: result, hit_count: count(step.hit_count), latency_bucket: bucket(step.latency_ms) });
      totals.tool_calls++;
      if (result === "error") totals.tool_errors++;
    }
    const ids = new Set([...(turn.sources ?? []).map(s => s.eid), ...(turn.artifactEvidenceIds ?? []),
      ...Array.from(turn.content.matchAll(/\[(E[1-9]\d*)\]/g), m => m[1])]);
    const evidence_ids = Array.from(ids).filter(id => {
      if (!validEid(id) || id.length > 6) return false;
      const e = resolveCitation(id, turn.evidence ?? []);
      if (e?.confidence_status === "已核实") totals.verified_citations++;
      return !!e;
    });
    const prior = turns[i - 1];
    if (turn.redaction?.redacted || prior?.role === "user" && prior.redaction?.redacted || status === "sanitized")
      totals.redacted_turns++;
    if (status === "warning") totals.warning_turns++;
    rows.push({
      index: rows.length + 1, mode: validMode(turn.mode) ? turn.mode : "unknown",
      outcome: turn.stopped ? "stopped" : turn.partial ? "partial" : turn.failed ? "error" :
        turn.waitingForInput ? "waiting_for_input" : "completed",
      tools, evidence_ids,
      artifacts: (turn.artifactRefs ?? []).flatMap(({ kind, version }) =>
        artifactKinds.includes(kind) && count(version) ? [{ kind, version }] : []),
      redline: {
        status: status === "passed" || status === "warning" || status === "sanitized" ? status : "not_run",
        codes: codes.filter(code => [...(turn.audit?.notices ?? []), ...(turn.notices ?? [])].some(n => n.code === code)),
      },
      critic: critic === "passed" || critic === "caution" || critic === "skipped" ? critic : "not_run",
    });
  });
  return { schema_version: "soopath.audit.v1", app_version: "25.0", turn_count: rows.length, totals, turns: rows };
}

// Always build from turns here. Never stringify a caller-provided object with unreviewed extra fields.
export function serializeSanitizedAudit(turns: readonly AgentChatTurn[]) {
  return JSON.stringify(buildSanitizedAudit(turns), null, 2);
}
