import type { AgentArtifact, AgentEvidenceItem, AgentStreamRequest, CriticReview, RedlineAudit } from "@/types/agentStream";
import { auditRedlines } from "../core/redlineGuardrail";
import type { StreamCompletionFn } from "./completionTypes";

type Row = Record<string, unknown>;
const rows = (v: unknown): Row[] => {
  if (!Array.isArray(v)) throw new Error("缺少清单");
  return v;
};
const ids = (v: unknown): string[] => {
  if (!Array.isArray(v) || v.some(id => typeof id !== "string")) throw new Error("缺少课程标识");
  return v;
};
const bounded = (n: unknown, max: number) => typeof n === "number" && n >= 0 && n <= max;
const incomplete = "自动语义复核未完成，以下已完成确定性规则核验。";

function deterministicChecks(artifacts: AgentArtifact[], text: string, audit: RedlineAudit) {
  const checks = ["个人信息、商业报酬与引用核验", "政策承诺与学术诚信"];
  const notes = audit.notices.map(n => n.message);
  if (/论文|毕设|AIGC|代写|生成式人工智能/i.test(text))
    notes.push("不得用 AI 代写或伪造数据，按学院当年规定披露使用情况并核对原始引用。");
  for (const { kind, data: d } of artifacts) {
    try {
      if (kind === "weekly_plan") {
        checks.push("周计划分钟守恒");
        const minutes = rows(d.tasks).map(t => t.minutes);
        const sum = minutes.reduce<number>((s, n) => s + Number(n), 0);
        if (!minutes.length || minutes.some(n => !Number.isInteger(n) || Number(n) < 0) || sum !== d.total_minutes ||
            !bounded(d.weekly_hours, 168) || !d.weekly_hours || Math.abs(Number(d.weekly_hours) * 60 - sum) > 1e-7)
          notes.push("周计划时长与任务合计不一致，请重新分配。");
      } else if (kind === "gpa_diagnostic") {
        checks.push("GPA 数学边界");
        const p = d.gpa_projection as Row;
        if (typeof p.has_projection !== "boolean") throw new Error();
        if (p.has_projection && (![p.current_gpa, p.target_gpa, p.max_possible_gpa].every(n => bounded(n, 4)) ||
            p.achievable && (!bounded(p.required_future_gpa, 4) || Number(p.target_gpa) > Number(p.max_possible_gpa)) ||
            p.required_future_score !== null && !(bounded(p.required_future_score, 100) && Number(p.required_future_score) >= 60)))
          notes.push("绩点目标与可达上限冲突，请核对首修成绩和剩余学分。");
      } else if (kind === "academic_checklist") {
        checks.push("先修阻塞一致性");
        const done = new Set(ids(d.completed_course_ids));
        const blocked = new Map(rows(d.blocked_courses).map(c => [c.course_id, new Set(ids(c.missing_prereqs))]));
        if (Array.from(blocked).some(([id, missing]) => typeof id !== "string" || done.has(id) || !missing.size || Array.from(missing).some(p => done.has(p))) ||
            rows(d.pending_core_courses).some(c => {
              const missing = ids(c.missing_prereqs), expected = blocked.get(c.course_id);
              return typeof c.course_id !== "string" || done.has(c.course_id) || missing.length !== (expected?.size ?? 0) || missing.some(k => !expected?.has(k));
            })) notes.push("先修阻塞与已修清单冲突，选课前请向教务老师核实。");
      } else if (kind === "decision_matrix") {
        checks.push("决策矩阵权重与证据核验");
        const criteria = rows(d.criteria);
        const options = rows(d.options);
        const keys = new Set(criteria.map(c => String(c.key ?? "")).filter(Boolean));
        if (criteria.length < 2 || criteria.length > 6 || options.length < 2 || options.length > 4 ||
            options.some(o => {
              const scores = o.scores as Record<string, unknown> | undefined;
              return !scores || typeof scores !== "object" || Object.keys(scores).length !== keys.size ||
                Array.from(keys).some(k => !(k in scores));
            })) notes.push("决策矩阵维度或评分不完整，请重新生成后再权衡。");
      }
    } catch { notes.push("画布数据不完整，无法核验，请重新生成。"); }
  }
  return { checks, notes };
}

export async function criticReview(req: AgentStreamRequest, artifacts: AgentArtifact[], evidence: AgentEvidenceItem[],
  reply: string, audit: RedlineAudit, deadline: number, model: string, stream?: StreamCompletionFn, signal?: AbortSignal): Promise<CriticReview> {
  const start = performance.now();
  const { checks, notes } = deterministicChecks(artifacts, req.message + "\n" + reply, audit);
  let semantic_status: CriticReview["semantic_status"] = "not_required";
  let status: CriticReview["status"] = notes.length ? "caution" : "passed";
  const high = /保研|推免|转专业|退学|学业警示|选调|资格|决策|权衡|录取|奖学金|毕业|学位|挂科|考研|留学|对比|比较|GPA/i.test(req.message) ||
    ["baoyan_checkup", "decision_compare", "transfer_eval", "public_sector"].includes(req.active_skill_id ?? "") ||
    artifacts.some(a => a.kind === "decision_matrix" || a.kind === "gpa_diagnostic") || artifacts.length > 1;
  if (!high) notes.push("本轮仅执行确定性规则核验。");
  else {
    const controller = new AbortController();
    const abort = signal ? AbortSignal.any([controller.signal, signal]) : controller.signal;
    const ms = Math.min(6000, deadline - performance.now());
    const timer = setTimeout(() => controller.abort(), Math.max(0, ms));
    try {
      if (!stream || !evidence.length || ms <= 0) throw new Error();
      const content = "只审校下列草稿，逐行列出两至三条简短风险提示，不补造事实或数字，不调用工具。\n" + JSON.stringify({
        question: req.message.slice(0, 300), draft: reply.slice(0, 900), sources: evidence.slice(0, 6).map(r => [r.eid, r.snippet.slice(0, 120)]),
        canvases: artifacts.map(a => a.summary.slice(0, 120)),
      });
      const review = async (call: StreamCompletionFn) => {
        for await (const part of call({ messages: [{ role: "user", content }], tools: [], artifacts: [],
          student_context: { review_only: true }, model, signal: abort })) {
          abort.throwIfAborted();
          if (part.type === "message_done" && !part.tool_calls?.length) {
            const safe = auditRedlines((part.content ?? "").slice(0, 600), evidence);
            if (safe.text.trim() && !safe.audit.notices.length)
              return safe.text.split(/\r?\n/).map(s => s.trim()).filter(Boolean).slice(0, 3);
          }
        }
        throw new Error();
      };
      abort.throwIfAborted();
      const result = await Promise.race([review(stream), new Promise<never>((_, reject) =>
        abort.addEventListener("abort", () => reject(abort.reason), { once: true }))]);
      semantic_status = "completed";
      notes.push(...result);
      status = "caution";
    } catch {
      signal?.throwIfAborted();
      semantic_status = ms <= 0 || controller.signal.aborted ? "timeout" : !stream || !evidence.length ? "unavailable" : "failed";
      notes.unshift(incomplete);
      status = notes.length > 1 ? "caution" : "skipped";
    } finally { clearTimeout(timer); controller.abort(); }
  }
  return { status, semantic_status, notes, deterministic_checks: checks, latency_ms: Math.round(performance.now() - start) };
}
