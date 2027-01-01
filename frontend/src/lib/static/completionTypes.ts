import type { MemoryFactInput } from "@/types/agentMemory";
import type { V22_OPENAI_TOOLS } from "../core/toolSchemas";

type Fields = Record<string, unknown>;
export type NativeCall = { id: string; type: "function"; function: { name: string; arguments: string } };
export type CompletionMessage = { role: "user" | "assistant" | "tool"; content: string; tool_calls?: NativeCall[]; tool_call_id?: string };
export type CompletionChunk = { type: "text_delta"; delta: string } |
  { type: "message_done"; content?: string; tool_calls?: NativeCall[]; finish_reason?: "stop" | "tool_calls"; model?: string };
export interface CompletionInput {
  messages: CompletionMessage[];
  tools: typeof V22_OPENAI_TOOLS;
  student_context: Fields & { review_only?: boolean; long_term_memory?: MemoryFactInput[] };
  artifacts: Fields[];
  model: string;
  signal?: AbortSignal;
}
export type StreamCompletionFn = (input: CompletionInput) => AsyncIterable<CompletionChunk>;
