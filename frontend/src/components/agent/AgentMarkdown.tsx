"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { AgentEvidenceItem } from "@/types/agentStream";
import type { ResourceTarget } from "@/types/navigation";
import { resolveCitation, verifiedSourceUrl } from "@/lib/core/citationSafety";
import { EvidenceCitationPopover } from "./EvidenceCitationPopover";

const CITE_OPEN_EVENT = "soopath-citation-popover-open";

export interface EvidenceLinkProps {
  eid: string;
  evidence: AgentEvidenceItem[];
  streaming?: boolean;
  onCitationAsk?: (item: AgentEvidenceItem) => void;
  onOpenResource?: (target: ResourceTarget) => void;
  disabled?: boolean;
  openKey?: string | null;
  citeKey?: string;
  onToggleOpen?: (key: string | null) => void;
}

export function EvidenceLink({
  eid,
  evidence,
  streaming,
  onCitationAsk,
  onOpenResource,
  disabled,
  openKey,
  citeKey,
  onToggleOpen,
}: EvidenceLinkProps) {
  const autoId = useId();
  const key = citeKey ?? autoId;
  const popoverId = `aw-cite-pop-${autoId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [localOpen, setLocalOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout>>();

  const controlled = onToggleOpen !== undefined;
  const open = controlled ? openKey === key : localOpen;

  const setOpen = useCallback((next: boolean) => {
    if (controlled) onToggleOpen(next ? key : null);
    else setLocalOpen(next);
  }, [controlled, key, onToggleOpen]);

  const handleClose = useCallback(() => setOpen(false), [setOpen]);

  useEffect(() => () => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
  }, []);

  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const handleOtherOpen = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      if (detail !== popoverId) setOpen(false);
    };
    window.addEventListener(CITE_OPEN_EVENT, handleOtherOpen);
    return () => window.removeEventListener(CITE_OPEN_EVENT, handleOtherOpen);
  }, [open, popoverId, setOpen]);

  const item = resolveCitation(eid, evidence);

  if (!item) {
    if (streaming) {
      return <sup className="aw-cite-pending">[{eid}]</sup>;
    }
    return (
      <span className="aw-cite-missing" title={`${eid} 未找到本轮依据`}>
        未找到本轮依据
      </span>
    );
  }

  const url = verifiedSourceUrl(item);
  // Narrow backward-compatible anchor for minimal legacy evidence objects without popover metadata.
  const isLegacyAnchor =
    item.confidence_status === undefined &&
    !item.entity_type &&
    !item.snippet &&
    !item.matched_excerpt &&
    !item.official_policy_text &&
    !onCitationAsk &&
    !onOpenResource &&
    Boolean(url);

  if (isLegacyAnchor) {
    return (
      <a
        className="aw-cite"
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        referrerPolicy="no-referrer"
        title={item.title}
        aria-label={`${eid} ${item.title || ""}`.trim()}
      >
        {eid}
      </a>
    );
  }

  function toggle() {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    const next = !open;
    setOpen(next);
    if (next && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(CITE_OPEN_EVENT, { detail: popoverId }));
    }
  }

  return (
    <span
      className="aw-cite-anchor"
      onMouseEnter={() => {
        if (hoverTimer.current) clearTimeout(hoverTimer.current);
      }}
      onMouseLeave={() => {
        if (!open) return;
        hoverTimer.current = setTimeout(() => {
          // Keep open if keyboard focus or pointer is inside the portaled popover.
          const active = typeof document !== "undefined" ? document.activeElement : null;
          const pop = typeof document !== "undefined" ? document.getElementById(popoverId) : null;
          if (pop && ((active && pop.contains(active)) || pop.matches?.(":hover"))) return;
          setOpen(false);
        }, 260);
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className="aw-cite"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        title={item.title || eid}
        aria-label={`查看证据 ${eid} ${item.title || ""}`.trim()}
        onClick={toggle}
      >
        [{eid}]
      </button>
      {open && (
        <EvidenceCitationPopover
          item={item}
          popoverId={popoverId}
          triggerRef={triggerRef}
          onClose={handleClose}
          onAsk={onCitationAsk}
          onOpenResource={onOpenResource}
          disabled={disabled}
        />
      )}
    </span>
  );
}

export interface AgentMarkdownProps {
  text: string;
  evidence?: AgentEvidenceItem[];
  streaming?: boolean;
  onCitationAsk?: (item: AgentEvidenceItem) => void;
  onOpenResource?: (target: ResourceTarget) => void;
  disabled?: boolean;
}

export function AgentMarkdown({
  text,
  evidence = [],
  streaming,
  onCitationAsk,
  onOpenResource,
  disabled,
}: AgentMarkdownProps) {
  const [openKey, setOpenKey] = useState<string | null>(null);

  useEffect(() => {
    setOpenKey(null);
  }, [evidence]);

  function inline(line: string, path: string): ReactNode[] {
    return line.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*|\[E[1-9]\d*\])/g).map((part, i) => {
      if (i % 2 === 0) return part;
      if (part.startsWith("`")) return <code key={i}>{part.slice(1, -1)}</code>;
      if (part.startsWith("**")) return <strong key={i}>{inline(part.slice(2, -2), `${path}.${i}`)}</strong>;
      const eid = part.slice(1, -1);
      return (
        <EvidenceLink
          key={i}
          eid={eid}
          evidence={evidence}
          streaming={streaming}
          onCitationAsk={onCitationAsk}
          onOpenResource={onOpenResource}
          disabled={disabled}
          openKey={openKey}
          citeKey={`${path}-${i}-${eid}`}
          onToggleOpen={setOpenKey}
        />
      );
    });
  }

  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  const bullet = /^\s*[-*+]\s+/;
  const ordered = /^\s*\d+[.)、]\s*/;
  const quote = /^>\s?/;
  const heading = /^(#{1,3})\s+(.+)/;
  const fence = /^```/;
  let i = 0;
  while (i < lines.length) {
    const key = i;
    const line = lines[i];
    const title = line.match(heading);
    if (!line.trim()) { i++; continue; }
    if (fence.test(line)) {
      const source: string[] = [];
      i++;
      while (i < lines.length && !fence.test(lines[i])) source.push(lines[i++]);
      blocks.push(<pre key={key}><code>{source.join("\n")}</code></pre>);
      i++;
    } else if (title) {
      blocks.push(
        title[1].length === 3
          ? <h3 key={key}>{inline(title[2], String(key))}</h3>
          : <h2 key={key}>{inline(title[2], String(key))}</h2>,
      );
      i++;
    } else if (bullet.test(line) || ordered.test(line)) {
      const numbered = ordered.test(line);
      const rule = numbered ? ordered : bullet;
      const items: ReactNode[] = [];
      while (i < lines.length && rule.test(lines[i])) {
        items.push(<li key={i}>{inline(lines[i].replace(rule, ""), String(i))}</li>);
        i++;
      }
      blocks.push(numbered ? <ol key={key} start={parseInt(line, 10)}>{items}</ol> : <ul key={key}>{items}</ul>);
    } else if (quote.test(line)) {
      const rows: string[] = [];
      while (i < lines.length && quote.test(lines[i])) rows.push(lines[i++].replace(quote, ""));
      blocks.push(<blockquote key={key}>{inline(rows.join("\n"), String(key))}</blockquote>);
    } else {
      const rows = [line];
      i++;
      while (i < lines.length && lines[i].trim() && ![heading, bullet, ordered, quote, fence].some(r => r.test(lines[i]))) {
        rows.push(lines[i++]);
      }
      blocks.push(<p key={key}>{inline(rows.join("\n"), String(key))}</p>);
    }
  }
  return <div className={"aw-md" + (streaming ? " aw-writing" : "")}>{blocks}</div>;
}
