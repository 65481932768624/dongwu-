import type { AgentEvidenceItem } from "@/types/agentStream";
import { safeSourceUrl } from "../privacy";

export const validEid = (value: unknown): value is string => typeof value === "string" && /^E[1-9]\d*$/.test(value);

export function resolveCitation(eid: string, turnEvidence: readonly AgentEvidenceItem[]) {
  if (!validEid(eid)) return;
  const matches = turnEvidence.filter(e => e.eid === eid);
  return matches.length === 1 ? matches[0] : undefined;
}

export function verifiedSourceUrl(item: { confidence_status?: string; source_url?: string }): string {
  if (typeof item.source_url !== "string") return "";
  const safe = safeSourceUrl(item.source_url);
  if (!safe.passed || !safe.url) return "";
  const legacy = item.confidence_status === undefined && /^https:\/\/www\.suda\.edu\.cn\/?$/i.test(safe.url);
  return item.confidence_status === "已核实" || legacy ? safe.url : "";
}

export function citationMatchLabel(level?: string) {
  return level === "exact" ? "原文直接命中" : level === "adjacent" ? "邻近方向扩展"
    : level === "filter_only" ? "仅满足筛选条件" : "匹配方式未记录";
}

export function citationExcerpt(item: Pick<AgentEvidenceItem, "matched_excerpt" | "official_policy_text" | "snippet">) {
  if (item.matched_excerpt?.trim()) return { label: "匹配原文", text: item.matched_excerpt.trim() };
  if (item.official_policy_text?.trim()) return { label: "政策原文", text: item.official_policy_text.trim() };
  return { label: "证据摘要", text: item.snippet?.trim() || "" };
}
