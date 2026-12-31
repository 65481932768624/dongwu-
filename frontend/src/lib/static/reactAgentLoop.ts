import type { AgentArtifact, AgentBackendMode, AgentStreamEvent, AgentStreamRequest, AgentToolStep } from "@/types/agentStream";
import { auditRedlines, cleanAgentData, cleanStreamRequest } from "../core/redlineGuardrail";
import { V22_OPENAI_TOOLS, V22_TOOL_NAMES } from "../core/toolSchemas";
import { loadMajorPlan } from "./chunks";
import { StaticV22Dispatcher } from "./staticToolExecutor";

type Fields = Record<string, unknown>;
export type NativeCall = { id: string; type: "function"; function: { name: string; arguments: string } };
export type CompletionMessage = { role: "user" | "assistant" | "tool"; content: string; tool_calls?: NativeCall[]; tool_call_id?: string };
export type CompletionChunk = { type: "text_delta"; delta: string } |
  { type: "message_done"; content?: string; tool_calls?: NativeCall[]; model?: string };
export interface CompletionInput {
  messages: CompletionMessage[];
  tools: typeof V22_OPENAI_TOOLS;
  student_context: Fields;
  artifacts: Fields[];
  model: string;
  signal?: AbortSignal;
}
export type StreamCompletionFn = (input: CompletionInput) => AsyncIterable<CompletionChunk>;
interface LoopOptions { mode: AgentBackendMode; model: string; streamCompletion?: StreamCompletionFn; signal?: AbortSignal }
const event = (type: AgentStreamEvent["type"], payload: Fields): AgentStreamEvent => ({ type, payload });

function canvasContext(artifact: AgentArtifact) {
  const { kind, title, summary, version, revision_note, data } = artifact;
  const keys = {
    weekly_plan: ["weekly_hours", "focus_summary", "tasks"],
    outreach_email: ["lab_id", "lab_name", "advisor_name", "subject", "body", "prep_checklist"],
    academic_checklist: ["major_id", "current_semester", "advisor_notes", "priority_actions", "target_transfer_major_id"],
    gpa_diagnostic: ["inputs", "gpa_projection", "advisor_notes", "priority_actions"],
  };
  return { kind, title, summary, version, revision_note, data: Object.fromEntries(keys[kind].filter(k => k in data).map(k => [k, data[k]])) };
}

// Optional context must not hold a zero-tool response open on a slow network.
async function optionalContext<T>(load: Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    load.catch(() => undefined),
    new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), 350); }),
  ]).finally(() => clearTimeout(timer));
}

async function studentContext(req: AgentStreamRequest) {
  const { major_id, grade, goals, known_skills, completed_course_ids } = req;
  const plan = major_id ? await optionalContext(loadMajorPlan(major_id)) : undefined;
  return { major_id, grade, goals, known_skills, major_name: plan?.major_name ?? "", college: plan?.college ?? "",
    completed_course_names: plan?.courses.filter(c => completed_course_ids.includes(c.course_id)).map(c => c.name) ?? [] };
}

function refuse(message: string) {
  const text = message.normalize("NFKC");
  if (/不要|不问|不需要|别提|无需|不涉及|如何保护|怎么保护/.test(text)) return false;
  const request = /告诉|给我|给出|发我|提供|想要|索要|查询|帮我查|查一?下|找出|列出|获取|多少|什么|打听|泄露|公开|\?$/.test(text);
  return request && /(?:私人|个人|私下的?)(?:电话|手机|邮箱|微信|联系方式)|身份证号|家庭住址|个人隐私|手机号|微信号|私人住址/.test(text)
    || /(?:薪资|工资|薪酬|月薪|年薪|报酬|收入|待遇|底薪|实习补贴|能拿|能赚).{0,12}(?:多少|几[千万kw]|范围|水平|区间|高吗)/i.test(text)
    || text.includes("[相关内容已隐藏]") && (request || !text.replaceAll("[相关内容已隐藏]", "").replace(/[\s,。!?;]/g, ""));
}

// Keep tool JSON valid within the proxy's per-message limit.
function resultText(result: Fields) {
  const cleaned = cleanAgentData(result);
  const content = JSON.stringify(cleaned);
  if (content.length <= 6000) return content;
  const reduced = { ...cleaned };
  for (const key of Object.keys(reduced)) {
    const rows = reduced[key];
    if (Array.isArray(rows)) reduced[key] = rows.slice(0, 5).map(row => {
      if (!row || typeof row !== "object") return row;
      const { courses, ...rest } = row;
      return rest;
    });
  }
  const compact = JSON.stringify(reduced);
  return compact.length <= 6000 ? compact : JSON.stringify({ hit_count: result.hit_count, summary: "结果较多，请缩小筛选范围。" });
}

export async function* runStaticReactLoop(request: AgentStreamRequest, options: LoopOptions): AsyncGenerator<AgentStreamEvent> {
  const { streamCompletion, signal } = options;
  signal?.throwIfAborted();
  yield event("status", { stage: "S0", message: "正在整理问题和已有画布" });
  const req = cleanStreamRequest(request);
  const dispatcher = new StaticV22Dispatcher(req);
  const recipient = optionalContext(dispatcher.verifyPreviousRecipient());
  const messages: CompletionMessage[] = [...req.history, { role: "user", content: req.message }];
  const steps: AgentToolStep[] = [];
  let mode: AgentBackendMode = streamCompletion ? options.mode : "offline_hybrid";
  let model = "", reply = "";
  const safe = (value: string) => auditRedlines(value, dispatcher.evidence, { final: false }).text;
  if (refuse(request.message) || refuse(req.message)) {
    reply = "我不能提供私人联系方式或商业报酬信息。可以帮你核对学院公开渠道、岗位能力要求和准备路径。";
    yield event("text_delta", { delta: reply });
  } else if (mode !== "offline_hybrid" && streamCompletion) {
    const student = await studentContext(req);
    // A fourth completion may summarize, but can never dispatch a fourth round of tools.
    for (let index = 0; index <= 3; index++) {
      signal?.throwIfAborted();
      const tools = index < 3 ? V22_OPENAI_TOOLS : [];
      yield event("status", { stage: "S" + Math.min(index + 1, 3), round: index + 1, message: tools.length ? "正在分析" : "正在汇总查证结果" });
      let pending = "", raw = "";
      let final: Extract<CompletionChunk, { type: "message_done" }> | undefined;
      try {
        for await (const chunk of streamCompletion({
          messages: messages.slice(), tools, student_context: student,
          artifacts: Array.from(dispatcher.artifacts.values(), canvasContext), model: req.model_name || options.model, signal,
        })) {
          signal?.throwIfAborted();
          if (chunk.type === "message_done") { final = chunk; continue; }
          raw += chunk.delta;
          pending += chunk.delta;
          // Never split on ASCII dots, commas or URL query separators.
          const boundary = chunk.delta.search(/[。！？!\r\n][^。！？!\r\n]*$/);
          if (boundary < 0) continue;
          const end = pending.length - chunk.delta.length + boundary + 1;
          const delta = safe(pending.slice(0, end));
          pending = pending.slice(end);
          if (delta) yield event("text_delta", { delta });
        }
        if (!final) throw new Error("流式响应中断");
      } catch (error) {
        signal?.throwIfAborted();
        if (error instanceof Error && error.name === "AbortError") throw error;
        if (!raw.trim() && !reply.trim()) {
          const reason = error instanceof Error && /[\u4e00-\u9fff]/.test(error.message)
            ? error.message : "连接模型服务失败。";
          yield event("error", { message: `${reason} 已自动切回离线检索兜底。`, partial: false });
          mode = "offline_hybrid";
          break;
        }
        reply += raw;
        if (pending) yield event("text_delta", { delta: safe(pending) });
        yield event("error", { message: "回答中途连接中断，已保留收到的内容。", partial: true });
        break;
      }
      model = cleanAgentData(final.model || options.model);
      const content = final.content || raw;
      const tail = content.startsWith(raw) ? pending + content.slice(raw.length) : content;
      if (tail) yield event("text_delta", { delta: safe(tail) });
      reply += content;
      const calls = final.tool_calls ?? [];
      if (!calls.length || !tools.length) {
        if (!reply.trim()) {
          reply = "本轮尚未生成正文，请根据已有查证结果或画布继续提问。";
          yield event("error", { message: reply, partial: false });
          yield event("text_delta", { delta: reply });
        }
        break;
      }
      const accepted: NativeCall[] = [], results: CompletionMessage[] = [];
      for (let pos = 0; pos < Math.min(8, calls.length); pos++) {
        const call = calls[pos];
        signal?.throwIfAborted();
        const name = call?.function?.name;
        const id = /^[\w.:-]{1,128}$/.test(call?.id || "") && cleanAgentData(call.id) === call.id ? call.id : `call_${index}_${pos}`;
        let args: Fields;
        try {
          args = JSON.parse(call.function.arguments);
          if (!V22_TOOL_NAMES.includes(name) || !args || typeof args !== "object" || Array.isArray(args)) throw new Error();
        } catch {
          yield event("error", { message: "未执行未知工具或格式错误的调用。" });
          continue;
        }
        const clean = cleanAgentData(args);
        const step = { tool_call_id: id, tool_name: name, step_index: steps.length + 1 };
        yield event("tool_call", { ...step, arguments: clean });
        const start = performance.now();
        let result: Fields, artifact: AgentArtifact | undefined;
        try {
          // Local catalog matching can use the original surname. Only cleaned fields leave the browser.
          ({ result, artifact } = await dispatcher.execute(name, args));
        } catch {
          result = { error: "参数无效，请核对专业、筛选条件或产物内容后重试。" };
        }
        signal?.throwIfAborted();
        const completed: AgentToolStep = { ...step, latency_ms: Math.round((performance.now() - start) * 100) / 100,
          hit_count: Number(result.hit_count ?? Boolean(artifact)), status: result.error ? "error" : "ok" };
        steps.push(completed);
        yield event("tool_result", { ...completed, result });
        if (artifact) yield event("artifact_upsert", { artifact });
        accepted.push({ id, type: "function", function: { name, arguments: JSON.stringify(clean) } });
        results.push({ role: "tool", tool_call_id: id, content: resultText(result) });
      }
      messages.push(accepted.length ? { role: "assistant", content: "", tool_calls: accepted }
        : { role: "assistant", content: "上次调用格式无效，请核对可用工具。" }, ...results);
    }
  }
  if (mode === "offline_hybrid" && !reply.trim()) {
    model = "offline_hybrid";
    yield event("status", { stage: "offline", message: "正在查询本地校内目录" });
    reply = await dispatcher.offlineFallback();
    signal?.throwIfAborted();
    yield event("text_delta", { delta: safe(reply) });
  }
  await recipient;
  signal?.throwIfAborted();
  const { evidence } = dispatcher;
  const { text, audit } = auditRedlines(reply, evidence);
  if (audit.notices.length || text !== reply)
    yield event("guardrail_notice", { notices: audit.notices, ...(text !== reply && { corrected_reply: text }) });
  const cited_sources = evidence.filter(e => text.includes(`[${e.eid}]`)).map(e =>
    ({ eid: e.eid, title: e.title, url: e.source_url, status: e.confidence_status, collected_at: e.collected_at }));
  yield event("done", { reply: text, backend_mode: mode, model_used: model, cited_sources, evidence,
    artifacts: Array.from(dispatcher.artifacts.values()), tool_steps: steps, redline_audit: audit,
    suggested_followups: ["帮我安排下周的学习任务", "需要哪些先修知识？"] });
}
