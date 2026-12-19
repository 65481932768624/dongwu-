"use client";

import React from "react";
import { AlertTriangle, CheckCircle2, ExternalLink, HelpCircle } from "lucide-react";
import type { ConfidenceStatus } from "@/types/api";

interface ProvenanceBadgeProps {
  status?: ConfidenceStatus | string;
  sourceUrl?: string;
  collectedAt?: string;
  staleWarning?: boolean;
  compact?: boolean;
}

export function ProvenanceBadge({
  status = "待核实",
  sourceUrl,
  collectedAt,
  staleWarning = false,
  compact = false,
}: ProvenanceBadgeProps) {
  const isVerified = status === "已核实";
  const isMissing = status === "未检索到";
  const collectedTime = collectedAt ? Date.parse(collectedAt) : NaN;
  const needsReview = staleWarning || (Number.isFinite(collectedTime) && Date.now() - collectedTime > 90 * 86400000);
  const hasUrl = Boolean(
    sourceUrl && (sourceUrl.startsWith("http://") || sourceUrl.startsWith("https://"))
  );

  const badgeStyle = isVerified
    ? "bg-pine-soft text-pine border-pine-border"
    : isMissing
      ? "bg-stone/40 text-ink-muted border-stone"
      : "bg-ginkgo-soft text-ginkgo border-ginkgo-border";

  return (
    <div className="inline-flex flex-wrap items-center gap-2 text-xs">
      <span
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-chip border font-medium ${badgeStyle}`}
      >
        {isVerified ? (
          <CheckCircle2 className="w-3.5 h-3.5" />
        ) : isMissing ? (
          <HelpCircle className="w-3.5 h-3.5" />
        ) : (
          <AlertTriangle className="w-3.5 h-3.5" />
        )}
        <span>{status}</span>
      </span>

      {!compact && (
        <span className="font-mono text-[11px] text-ink-muted tabular-nums">
          {collectedAt ? `核验日期 ${collectedAt}` : "核验日期未提供"}
        </span>
      )}

      {needsReview && (
        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-chip bg-ginkgo-soft text-ginkgo border border-ginkgo-border text-[11px]">
          超过90天 · 建议复核官网
        </span>
      )}

      {hasUrl && (
        <a
          href={sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-lake hover:underline font-medium"
        >
          <span>官方来源</span>
          <ExternalLink className="w-3 h-3" />
        </a>
      )}
    </div>
  );
}
