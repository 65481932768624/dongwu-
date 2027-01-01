import type { AgentArtifact } from "@/types/agentStream";

export interface ArtifactChange {
  type: "added" | "removed" | "changed";
  path: string;
  before?: unknown;
  after?: unknown;
  delta_minutes?: number;
}
type Row = Record<string, unknown>;
function indexed(values: unknown, key: string) {
  const result = new Map<string, Row>();
  if (Array.isArray(values)) for (const row of values) {
    if (!row || typeof row !== "object") continue;
    const name = String(row[key]);
    let id = name, n = 1;
    while (result.has(id)) id = name + "#" + (++n);
    result.set(id, row);
  }
  return result;
}

export function diffArtifacts(previous: AgentArtifact, current: AgentArtifact): ArtifactChange[] {
  if (previous.artifact_id !== current.artifact_id || previous.kind !== current.kind || previous.version + 1 !== current.version)
    throw new Error("请选择同一画布的相邻版本");
  const changes: ArtifactChange[] = [];
  const compare = (path: string, before: unknown, after: unknown, minutes = false) => {
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    const duration = (row: unknown) => Number((row as Row | undefined)?.minutes ?? 0);
    changes.push({ type: before === undefined ? "added" : after === undefined ? "removed" : "changed",
      path, before, after, ...(minutes && { delta_minutes: duration(after) - duration(before) }) });
  };
  const a = previous.data, b = current.data;
  const fields = (...keys: string[]) => keys.forEach(k => compare(k, a[k], b[k]));
  const rows = (field: string, key: string) => {
    const left = indexed(a[field], key), right = indexed(b[field], key);
    new Set(Array.from(left.keys()).concat(Array.from(right.keys()))).forEach(id =>
      compare(field + "." + id, left.get(id), right.get(id), field === "tasks"));
  };
  compare("title", previous.title, current.title);
  switch (current.kind) {
    case "weekly_plan":
      fields("weekly_hours", "total_minutes", "focus_summary");
      rows("tasks", "title");
      break;
    case "outreach_email": {
      fields("subject", "prep_checklist", "recipient_email");
      const left = String(a.body ?? "").split(/\r?\n/), right = String(b.body ?? "").split(/\r?\n/);
      let i = 0, j = 0;
      // Re-align at inserted/deleted lines so a greeting does not mark the entire draft changed.
      while (i < left.length || j < right.length) {
        if (left[i] === right[j]) { i++; j++; continue; }
        const path = "body." + (j + 1);
        if (i === left.length || (j < right.length && right.indexOf(left[i], j + 1) >= 0))
          compare(path, undefined, right[j++]);
        else if (j === right.length || left.indexOf(right[j], i + 1) >= 0)
          compare(path, left[i++], undefined);
        else compare(path, left[i++], right[j++]);
      }
      break;
    }
    case "academic_checklist":
      fields("completed_credits", "remaining_credits", "completed_course_ids", "transfer_diff", "priority_actions");
      rows("blocked_courses", "course_id");
      rows("pending_core_courses", "course_id");
      break;
    case "gpa_diagnostic":
      for (const key of ["target_gpa", "required_future_gpa", "required_future_score", "max_possible_gpa", "achievable"]) {
        const value = (d: Row) => (d.gpa_projection as Row)?.[key] ?? (d.inputs as Row)?.[key];
        compare("gpa_projection." + key, value(a), value(b));
      }
      rows("tracks", "track_id");
      break;
    case "decision_matrix":
      fields("decision_question", "recommendation_summary");
      rows("criteria", "key");
      rows("options", "name");
  }
  return changes;
}

export function diffArtifactVersions(stack: AgentArtifact[], version = stack.at(-1)?.version) {
  const current = stack.find(a => a.version === version);
  const previous = current && stack.find(a => a.version === current.version - 1);
  return current && previous ? diffArtifacts(previous, current) : [];
}
