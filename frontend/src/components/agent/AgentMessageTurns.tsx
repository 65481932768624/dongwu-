"use client";

import { useContext, useEffect, useState } from "react";
import {
  ArrowUpRight,
  BookOpenCheck,
  BookmarkPlus,
  Calculator,
  FlaskConical,
  HeartHandshake,
  PencilLine,
  RefreshCw,
  Route,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
} from "lucide-react";
import type { AgentChatTurn } from "@/types/agentStream";
import type { ResourceTarget } from "@/types/navigation";
import { verifiedSourceUrl } from "@/lib/core/citationSafety";
import { CRISIS_REPLY } from "@/lib/core/crisisGuardrail";
import type { AgentSession } from "@/lib/state/useAgentSession";
import { DongwuSeal, JiangnanBannerBackdrop, JiangnanRibbon } from "../JiangnanArt";
import { CorrectionContext } from "../WorkspaceUI";
import { AgentMarkdown } from "./AgentMarkdown";
import { CopyButton } from "./ArtifactActions";
import { ClarificationCard } from "./ClarificationCard";
import { EvidenceActionCards } from "./EvidenceActionCards";
import { RedlineAuditBadge, ToolStepTimeline } from "./ToolStepTimeline";
import { buildCitationAskTask, ENGINE_MODE_LABELS } from "./agentUiTypes";

const starters = [
  { icon: Route, tone: "crimson", label: "规划前沿学习路线", text: "零基础学 3DGS，如何入门？帮我排一份每周 6 小时的行动计划。" },
  { icon: FlaskConical, tone: "celadon", label: "查找苏大课题组", text: "苏大有哪些做计算机视觉或三维重建的课题组？请核对导师、校区和官网。" },
  { icon: Calculator, tone: "gilt", label: "GPA 冲刺与四轨资格", text: "我当前均绩 3.4、已修 45 学分，剩余 40 学分想冲到 3.65 保研，每门至少考多少分？顺便诊断保研与国奖资格。" },
  { icon: BookOpenCheck, tone: "indigo", label: "核对学分与套磁准备", text: "核对我的培养方案与已修课生成学分核对单，并讲清下学期先选哪些核心课。" },
];

const kbAnchors = [
  { num: "143", label: "本科专业培养方案" },
  { num: "1,105", label: "全校 29 院课题组" },
  { num: "175", label: "分级竞赛白名单" },
  { num: "227", label: "研招与 408 目录" },
  { num: "235", label: "长三角实习企业" },
  { num: "60天", label: "校历政策红线" },
];

export function WelcomeEmptyState({ onPickStarter }: { onPickStarter: (promptText: string) => void }) {
  return (
    <div className="aw-welcome">
      <div className="aw-intro">
        <JiangnanBannerBackdrop />
        <div className="aw-intro-body">
          <div className="aw-landscape" aria-hidden="true"><DongwuSeal size={44} /></div>
          <h1>同学，今天想从哪里开始？</h1>
          <p>我是东吴学途参谋 · 苏州大学校本学业智能体。硬事实查校内真目录，学习与规划放手深度推理，把想法落成可演进的行动方案。</p>
          <JiangnanRibbon />
        </div>
      </div>
      <dl className="aw-kb-strip" aria-label="苏大校本知识库底座规模">
        {kbAnchors.map(item => (
          <div key={item.label}>
            <dd className="tabular-nums">{item.num}</dd>
            <dt>{item.label}</dt>
          </div>
        ))}
      </dl>
      <div className="aw-starters">
        {starters.map(({ icon: Icon, tone, label, text: promptText }) => (
          <button type="button" key={label} data-tone={tone} onClick={() => onPickStarter(promptText)}>
            <span><Icon size={17} />{label}<ArrowUpRight size={15} /></span>
            <p>{promptText}</p>
          </button>
        ))}
      </div>
    </div>
  );
}

export function UserTurn({ turn, session }: { turn: AgentChatTurn; session: AgentSession }) {
  const [draft, setDraft] = useState<string>();
  return (
    <div className="aw-user-wrap">
      {draft !== undefined ? (
        <form
          className="aw-edit"
          onSubmit={e => {
            e.preventDefault();
            if (draft.trim() && !session.isStreaming && session.editAndResendTurn(turn.id, draft)) {
              setDraft(undefined);
            }
          }}
        >
          <label className="aw-field">
            编辑问题
            <textarea autoFocus rows={4} maxLength={6000} value={draft} onChange={e => setDraft(e.target.value)} />
          </label>
          <small>原对话将备份至历史，后续轮次在新分支中重写。附件不会重发。</small>
          <div className="aw-actions">
            <button type="button" onClick={() => setDraft(undefined)}>取消</button>
            <button type="submit" className="aw-tint" disabled={!draft.trim() || session.isStreaming}>备份并重发</button>
          </div>
        </form>
      ) : (
        <>
          {!!turn.context?.pinned_entities?.length && (
            <small className="aw-turn-pins">
              {turn.context.pinned_entities.map(p => "@" + p.title).join(" · ")}
            </small>
          )}
          <div className="aw-user">{turn.content}</div>
          <div className="aw-turn-tools">
            {turn.redaction?.redacted && (
              <small className="aw-user-redact" role="status">
                <ShieldCheck size={12} />{turn.redaction.summary}
              </small>
            )}
            <button type="button" disabled={session.isStreaming} onClick={() => setDraft(turn.content)}>
              <PencilLine size={13} />编辑重发
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export function GuardCard() {
  return (
    <section className="aw-guard" role="alert">
      <h3><HeartHandshake size={21} />先照顾好你的安全</h3>
      {CRISIS_REPLY.split("\n").map((line, i) => (
        <p key={i}>
          {line.split(/(12356|0512-65880110|「苏大心理」|120|110)/).map((part, j) =>
            j % 2 === 0 ? part : part.startsWith("「") ? <strong key={j}>{part}</strong>
              : <a key={j} href={"tel:" + part}>{part}</a>,
          )}
        </p>
      ))}
    </section>
  );
}

export interface ReplyProps {
  turn: AgentChatTurn;
  session: AgentSession;
  context: AgentChatTurn["context"];
  live: boolean;
  status: string;
  busy: boolean;
  onAsk: (text: string) => void;
  onOpenResource: (target: ResourceTarget) => void;
}

export function Reply({
  turn,
  session,
  context,
  live,
  status,
  busy,
  onAsk,
  onOpenResource,
}: ReplyProps) {
  const correct = useContext(CorrectionContext);
  const [count, setCount] = useState(live ? 0 : turn.content.length);
  const len = turn.content.length;

  useEffect(() => {
    if (!live || count >= len) return;
    const timer = setTimeout(() => setCount(c => Math.min(len, c + Math.ceil((len - c) / 12))), 20);
    return () => clearTimeout(timer);
  }, [count, len, live]);

  if (turn.crisisLevel === "L3") return <article className="aw-reply"><GuardCard /></article>;

  const citationBusy = busy || Boolean(session.pendingClarification);

  return (
    <article className="aw-reply">
      <div className="aw-author">
        <DongwuSeal size={26} />
        <span className="aw-author-name">东吴学途参谋</span>
        {turn.mode && (
          <small className="aw-mode-tag" data-offline={turn.mode === "offline_hybrid"}>
            {ENGINE_MODE_LABELS[turn.mode] || turn.mode}
          </small>
        )}
      </div>
      <ToolStepTimeline turn={turn} context={context} live={live} />
      {live && !turn.content && !turn.steps.some(s => s.status === "running") && (
        <p className="aw-status" role="status"><i className="aw-pulse" />{status}</p>
      )}
      <AgentMarkdown
        text={live ? turn.content.slice(0, count) : turn.content}
        evidence={turn.evidence}
        streaming={live && !!turn.content}
        disabled={citationBusy}
        onOpenResource={onOpenResource}
        onCitationAsk={item => void session.launchTask(buildCitationAskTask(item))}
      />
      {!live && turn.clarification && (
        <ClarificationCard
          card={turn.clarification}
          summary={turn.clarificationSummary}
          pending={session.pendingClarification?.id === turn.id}
          busy={busy}
          onSubmit={(answers, skipped) => void session.submitClarificationAnswers(turn.id, answers, skipped)}
        />
      )}
      {turn.stopped && <small className="aw-stopped-note">已停止生成</small>}
      {!live && !turn.clarification && !!turn.evidence.length && (
        <EvidenceActionCards evidence={turn.evidence} disabled={citationBusy} onAsk={onAsk} onOpenResource={onOpenResource} />
      )}
      {!live && !!turn.memoryCandidates?.length && (
        <div className="aw-mem-candidates" role="region" aria-label="长期学业记忆确认建议">
          {turn.memoryCandidates.map((cand, idx) => (
            <div key={`${cand.canonical.key}-${String(cand.canonical.value)}-${idx}`} className="aw-mem-cand-row">
              <BookmarkPlus size={14} />
              <span>
                记住：<b>{cand.text}</b>
                {cand.replacesId ? "（将更新原记录）" : ""}？
              </span>
              <div className="aw-mem-cand-actions">
                <button
                  type="button"
                  className="aw-tint"
                  onClick={() => session.confirmMemoryCandidate(turn.id, cand)}
                >
                  记住
                </button>
                <button
                  type="button"
                  onClick={() => session.dismissMemoryCandidate(turn.id, cand)}
                >
                  忽略
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {!live && !!turn.content && (
        <div className="aw-reply-meta">
          {turn.audit && <RedlineAuditBadge audit={turn.audit} notices={turn.notices} sourceCount={turn.sources.length} />}
          {!!turn.sources.length && (
            <details className="aw-sources">
              <summary>本轮校内参考来源 · {turn.sources.length}</summary>
              {turn.sources.map(s => {
                const url = verifiedSourceUrl({ source_url: s.url, confidence_status: s.status });
                return (
                  <div key={s.eid}>
                    [{s.eid}]{" "}
                    {url ? (
                      <a href={url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
                        {s.title} ↗
                      </a>
                    ) : s.title}
                    <small>{s.status} · {s.collected_at}</small>
                  </div>
                );
              })}
            </details>
          )}
        </div>
      )}
      {!live && !turn.clarification && (
        <>
          <div className="aw-turn-tools">
            {!!turn.content && <CopyButton label="复制 Markdown" value={turn.content} />}
            <button type="button" disabled={busy} onClick={() => void session.regenerateTurn(turn.id)}>
              <RefreshCw size={13} />重新生成
            </button>
            {!!turn.content && (
              <>
                <button
                  type="button"
                  aria-pressed={turn.feedback === "helpful"}
                  onClick={() => session.setFeedback(turn.id, turn.feedback === "helpful" ? undefined : "helpful")}
                >
                  <ThumbsUp size={13} />有用
                </button>
                <button
                  type="button"
                  aria-pressed={turn.feedback === "improve"}
                  onClick={() => session.setFeedback(turn.id, turn.feedback === "improve" ? undefined : "improve")}
                >
                  <ThumbsDown size={13} />待改进
                </button>
                {turn.feedback === "improve" && (
                  <button type="button" onClick={() => correct()}>数据纠错 ↗</button>
                )}
              </>
            )}
          </div>
          {!turn.stopped && (
            <div className="aw-suggestions">
              {turn.suggestions.slice(0, 3).map(q => (
                <button type="button" disabled={citationBusy} key={q} onClick={() => onAsk(q)}>{q}</button>
              ))}
            </div>
          )}
        </>
      )}
    </article>
  );
}
