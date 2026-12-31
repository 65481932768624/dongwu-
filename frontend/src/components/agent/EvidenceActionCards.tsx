"use client";

import { useState } from "react";
import {
  BookOpenCheck,
  BriefcaseBusiness,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FlaskConical,
  GraduationCap,
  Mail,
  Sparkles,
  Trophy,
} from "lucide-react";
import type { AgentEvidenceItem } from "@/types/agentStream";
import type { ResourceTarget } from "@/types/navigation";

interface EvidenceActionCardsProps {
  evidence: AgentEvidenceItem[];
  disabled?: boolean;
  onAsk: (prompt: string) => void;
  onOpenResource: (target: ResourceTarget) => void;
}

function resolveResourceTarget(item: AgentEvidenceItem): { label: string; target: ResourceTarget } | null {
  switch (item.entity_type) {
    case "lab":
      return { label: "课题组详情", target: { view: "labs", id: item.lab_id || item.entity_id } };
    case "competition":
      return { label: "竞赛甘特图", target: { view: "competitions", id: item.entity_id } };
    case "major":
      return { label: "先修图谱", target: { view: "courses", id: item.entity_id } };
    case "grad_program":
      return { label: "研招目录", target: { view: "grad_paths", id: "graduate_programs" } };
    case "company":
      return { label: "企业目录", target: { view: "companies", id: item.entity_id } };
    case "outlet":
      return { label: "岗位能力", target: { view: "outlets", id: item.entity_id } };
    case "policy": {
      const text = `${item.title} ${item.snippet}`;
      if (/推免|保研|考研|留学/.test(text)) {
        return { label: "查看政策原文", target: { view: "grad_paths", id: "postgrad_recommendation" } };
      }
      if (/考公|选调|征兵|入伍|入党/.test(text)) {
        return { label: "查看政策原文", target: { view: "public_party", id: "xuandiao" } };
      }
      return { label: "查看政策原文", target: { view: "awards_academies", id: "all_advancement" } };
    }
    default:
      return null;
  }
}

function typeBadge(type: string) {
  switch (type) {
    case "lab": return { label: "课题组", tone: "crimson", icon: FlaskConical };
    case "competition": return { label: "竞赛", tone: "gilt", icon: Trophy };
    case "major": return { label: "培养方案", tone: "celadon", icon: BookOpenCheck };
    case "grad_program": return { label: "研招目录", tone: "indigo", icon: GraduationCap };
    case "company":
    case "outlet": return { label: "就业能力", tone: "indigo", icon: BriefcaseBusiness };
    default: return { label: "校本政策", tone: "celadon", icon: BookOpenCheck };
  }
}

export function EvidenceActionCards({ evidence, disabled, onAsk, onOpenResource }: EvidenceActionCardsProps) {
  const [expanded, setExpanded] = useState(false);
  const actionable = evidence.filter(e => e.title && e.entity_type);
  if (!actionable.length) return null;

  const visible = expanded ? actionable.slice(0, 8) : actionable.slice(0, 4);
  const extraCount = Math.min(8, actionable.length) - visible.length;

  return (
    <div className="aw-ev-wrap" aria-label="校本实证行动卡">
      <div className="aw-ev-head">
        <span>校本实证行动卡 · {actionable.length} 项查证</span>
        {actionable.length > 4 && (
          <button type="button" className="aw-inline-link" onClick={() => setExpanded(v => !v)}>
            {expanded ? <>收起 <ChevronUp size={12} /></> : <>展开其余 {extraCount} 项 <ChevronDown size={12} /></>}
          </button>
        )}
      </div>
      <div className="aw-ev-grid">
        {visible.map(item => {
          const meta = typeBadge(item.entity_type);
          const Icon = meta.icon;
          const jump = resolveResourceTarget(item);
          const matchBadge = item.match_level === "adjacent"
            ? "邻近衔接"
            : item.match_level === "filter_only"
              ? "条件筛选"
              : "目录直达";
          const sub = [item.advisor_name, item.campus, item.college].filter(Boolean).join(" · ")
            || item.snippet.slice(0, 56);

          return (
            <div key={item.eid} className="aw-ev-card" data-tone={meta.tone}>
              <div className="aw-ev-card-top">
                <span className="aw-ev-eid">{item.eid}</span>
                <span className="aw-ev-type"><Icon size={12} />{meta.label}</span>
                <small className="aw-ev-match" data-level={item.match_level || "exact"}>{matchBadge}</small>
              </div>
              <b className="aw-ev-title">{item.title}</b>
              <p className="aw-ev-sub">{sub}</p>
              <div className="aw-ev-actions">
                {item.entity_type === "lab" && (
                  <button
                    type="button"
                    className="aw-ev-btn aw-ev-btn-primary"
                    disabled={disabled}
                    onClick={() => onAsk(`请基于 [${item.eid}]「${item.title}」（导师：${item.advisor_name || "该课题组导师"}，lab_id=${item.lab_id || item.entity_id}）为我起草一封导师套磁信放入画布，缺少经历处留空让我补充。`)}
                  >
                    <Mail size={12} />起草套磁信
                  </button>
                )}
                {item.entity_type === "competition" && (
                  <button
                    type="button"
                    className="aw-ev-btn aw-ev-btn-primary"
                    disabled={disabled}
                    onClick={() => onAsk(`请把 [${item.eid}]「${item.title}」的备赛节奏拆解进我每周 6 小时的周行动计划并更新画布。`)}
                  >
                    <Sparkles size={12} />排入周计划
                  </button>
                )}
                {jump && (
                  <button
                    type="button"
                    className="aw-ev-btn"
                    onClick={() => onOpenResource(jump.target)}
                  >
                    <ExternalLink size={12} />{jump.label}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
