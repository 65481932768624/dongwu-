"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, BookOpen, MessageSquarePlus, ShieldCheck, ShieldQuestion, X } from "lucide-react";
import type { AgentEvidenceItem } from "@/types/agentStream";
import type { ResourceTarget } from "@/types/navigation";
import { citationExcerpt, citationMatchLabel, verifiedSourceUrl } from "@/lib/core/citationSafety";
import { resolveEvidenceResourceTarget } from "./agentUiTypes";

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

const ENTITY_TYPE_LABELS: Record<string, string> = {
  lab: "课题组",
  policy: "校本政策",
  major: "培养方案",
  competition: "学科竞赛",
  grad_program: "研招目录",
  grad: "研招目录",
  company: "实习企业",
  outlet: "就业方向",
  calendar: "校历节点",
};

export interface EvidenceCitationPopoverProps {
  item: AgentEvidenceItem;
  popoverId?: string;
  triggerRef: RefObject<HTMLButtonElement>;
  onClose: () => void;
  onAsk?: (item: AgentEvidenceItem) => void;
  onOpenResource?: (target: ResourceTarget) => void;
  disabled?: boolean;
}

export function EvidenceCitationPopover({
  item,
  popoverId,
  triggerRef,
  onClose,
  onAsk,
  onOpenResource,
  disabled,
}: EvidenceCitationPopoverProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  // Focus the popover only on mount so parent re-renders never steal keyboard focus from inside.
  useEffect(() => {
    dialogRef.current?.focus();
  }, []);

  useIsomorphicLayoutEffect(() => {
    if (typeof window === "undefined") return;

    function updatePosition() {
      if (window.innerWidth <= 640) {
        setPos(null);
        return;
      }
      const trigger = triggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      const dialog = dialogRef.current;
      const margin = 12;
      const gap = 6;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const popW = dialog?.offsetWidth || Math.min(350, vw - margin * 2);
      const popH = dialog?.offsetHeight || 260;

      const preferredLeft = rect.left + popW > vw - margin ? rect.right - popW : rect.left;
      const left = Math.max(margin, Math.min(preferredLeft, vw - margin - popW));

      const below = rect.bottom + gap;
      const above = rect.top - gap - popH;
      const top = below + popH <= vh - margin
        ? below
        : above >= margin
          ? above
          : Math.max(margin, Math.min(below, vh - margin - popH));

      setPos({ top: Math.round(top), left: Math.round(left) });
    }

    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [triggerRef]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        triggerRef.current?.focus();
      }
    }

    function handlePointerDown(e: PointerEvent) {
      const target = e.target as Node | null;
      if (!target) return;
      if (dialogRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      onClose();
    }

    document.addEventListener("keydown", handleKeyDown, true);
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown, true);
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [onClose, triggerRef]);

  const url = verifiedSourceUrl(item);
  const verified = item.confidence_status === "已核实";
  const matchLabel = citationMatchLabel(item.match_level);
  const excerpt = citationExcerpt(item);
  const resource = resolveEvidenceResourceTarget(item);
  const typeLabel = ENTITY_TYPE_LABELS[item.entity_type] || "校本资料";
  const metaParts = [item.advisor_name, item.campus, item.college].filter(Boolean).join(" · ");

  const popoverNode = (
    <div
      ref={dialogRef}
      id={popoverId}
      role="dialog"
      aria-modal="false"
      aria-label={`${item.eid} 证据溯源：${item.title || "校本资料"}`}
      tabIndex={-1}
      className="aw-cite-popover"
      style={pos ? { top: `${pos.top}px`, left: `${pos.left}px` } : undefined}
    >
      <div className="aw-cite-popover-head">
        <span className="aw-cite-popover-eid">{item.eid}</span>
        <span className="aw-cite-popover-type">{typeLabel}</span>
        <button
          type="button"
          className="aw-icon-btn aw-cite-popover-close"
          aria-label="关闭证据浮卡"
          onClick={() => {
            onClose();
            triggerRef.current?.focus();
          }}
        >
          <X size={14} />
        </button>
      </div>

      <b className="aw-cite-popover-title">{item.title || "校本资料"}</b>
      {metaParts && <small className="aw-cite-popover-meta">{metaParts}</small>}

      <div className="aw-cite-popover-badges">
        <span className="aw-cite-match-pill" data-level={item.match_level || "unknown"}>
          {matchLabel}
        </span>
        <span className="aw-cite-verify-pill" data-verified={verified}>
          {verified ? <ShieldCheck size={12} /> : <ShieldQuestion size={12} />}
          {verified ? "已核实" : "待核实"}
        </span>
      </div>

      {excerpt.text && (
        <div className="aw-cite-excerpt">
          <small className="aw-cite-excerpt-label">{excerpt.label}</small>
          <p>{excerpt.text}</p>
        </div>
      )}

      <div className="aw-cite-popover-date">
        采集日期：{item.collected_at || "待标注"}
      </div>

      <div className="aw-cite-popover-actions">
        {url && (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            referrerPolicy="no-referrer"
            className="aw-cite-action"
          >
            查看核实原文 <ArrowUpRight size={12} />
          </a>
        )}
        {resource && onOpenResource && (
          <button
            type="button"
            className="aw-cite-action"
            onClick={() => {
              onClose();
              onOpenResource(resource.target);
            }}
          >
            <BookOpen size={12} />
            查看校本详情
          </button>
        )}
        {onAsk && (
          <button
            type="button"
            className="aw-cite-action aw-cite-action-primary"
            disabled={disabled}
            onClick={() => {
              onClose();
              onAsk(item);
            }}
          >
            <MessageSquarePlus size={12} />
            以此继续追问
          </button>
        )}
      </div>
    </div>
  );

  return typeof document !== "undefined" && document.body
    ? createPortal(popoverNode, document.body)
    : popoverNode;
}
