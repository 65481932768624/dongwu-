"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { safeCopyText } from "@/lib/core/browserSafety";

export function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

export function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

export function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function CopyInlineButton({ label, getText }: { label: string; getText: () => string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  async function handleCopy() {
    if (await safeCopyText(getText())) {
      setState("done");
      window.setTimeout(() => setState("idle"), 2400);
    } else {
      setState("failed");
    }
  }
  return (
    <div className="advisor-copy">
      <button type="button" className="studio-button" onClick={handleCopy}>
        {state === "done" ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
        {state === "done" ? "已复制" : label}
      </button>
      {state === "failed" && (
        <label className="mt-1 block text-xs text-dongwu">
          浏览器无法自动复制，请手动选中复制：
          <textarea
            readOnly
            rows={3}
            className="studio-input mt-1 w-full"
            value={getText()}
            onFocus={(event) => event.target.select()}
          />
        </label>
      )}
    </div>
  );
}
