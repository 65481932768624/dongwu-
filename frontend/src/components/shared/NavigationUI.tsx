"use client";

import { ArrowRight } from "lucide-react";

export { directionQuestion, type ChatPrompt, type ResourceTarget } from "@/types/navigation";

export function Tier({ tier }: { tier: string }) {
  const style =
    tier === "T0"
      ? "studio-tag-brand"
      : tier === "T1"
        ? "studio-tag-lake"
        : tier === "T2"
          ? "studio-tag-pine"
          : "studio-tag-neutral";
  return <span className={"studio-tag " + style}>{tier}</span>;
}

export function ResourceButton({ children, onClick }: { children: string; onClick: () => void }) {
  return (
    <button type="button" className="resource-link" onClick={onClick}>
      {children}
      <ArrowRight size={14} className="shrink-0" />
    </button>
  );
}
