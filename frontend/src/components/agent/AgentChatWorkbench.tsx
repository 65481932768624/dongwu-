"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowUp,
  ArrowUpRight,
  BookOpenCheck,
  Calculator,
  ChevronDown,
  FlaskConical,
  History,
  MessageSquarePlus,
  PanelRight,
  Route,
  ShieldCheck,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import type { AgentBackendMode, AgentChatTurn } from "@/types/agentStream";
import type { ResourceTarget } from "@/types/navigation";
import { api } from "@/lib/api";
import { usesServerAgent } from "@/lib/adapter/agentClient";
import { browserAgentMode } from "@/lib/adapter/agentStreamClient";
import {
  agentProxyUrl,
  clearSessionLlmConfig,
  loadSessionLlmConfig,
  localAgentUrl,
  saveSessionLlmConfig,
  validEndpoint,
  type SessionLlmConfig,
} from "@/lib/llmClient";
import type { AgentSession } from "@/lib/state/useAgentSession";
import { grades, undergraduateYears, type Profile } from "@/lib/core/profileConstants";
import { safeSourceUrl } from "@/lib/privacy";
import { DongwuSeal, JiangnanBannerBackdrop, JiangnanRibbon } from "../JiangnanArt";
import { MajorPicker, Modal } from "../WorkspaceUI";
import { AgentMarkdown } from "./AgentMarkdown";
import { EvidenceActionCards } from "./EvidenceActionCards";
import { SessionHistoryPopover } from "./SessionHistoryPopover";
import { RedlineAuditBadge, ToolStepTimeline } from "./ToolStepTimeline";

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

const direct = "https://api.deepseek.com/v1";
const labels: Record<AgentBackendMode, string> = {
  cloud_proxy: "DeepSeek 云端",
  cloud_api: "DeepSeek 云端",
  local_gguf: "本地模型",
  direct_api: "自定义 API",
  offline_hybrid: "离线检索兜底",
};
type Mode = "default" | NonNullable<SessionLlmConfig["agentMode"]>;

function Engine({ busy, last }: { busy: boolean; last?: AgentChatTurn }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>("default");
  const [active, setActive] = useState<AgentBackendMode>();
  const [base, setBase] = useState("");
  const [model, setModel] = useState("");
  const [key, setKey] = useState("");
  const [hint, setHint] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let live = true;
    const c = loadSessionLlmConfig();
    setActive(browserAgentMode(c));
    if (process.env.NEXT_PUBLIC_STATIC_DEMO !== "1" && usesServerAgent(c)) {
      void api.agentStatus(true).then(s => { if (live && s.backend_mode) setActive(s.backend_mode); }).catch(() => undefined);
    }
    return () => { live = false; };
  }, [revision]);
  useEffect(() => { if (last?.mode) setActive(last.mode); }, [last?.mode, last?.id]);

  function show() {
    const c = loadSessionLlmConfig();
    setMode(usesServerAgent(c) ? "default" : c.agentMode || "direct_api");
    setBase(c.baseUrl);
    setModel(c.model);
    setKey(c.apiKey);
    setHint("");
    setOpen(true);
  }
  function preset(next: Mode) {
    setMode(next);
    setBase(next === "direct_api" ? direct : next === "local_gguf" ? localAgentUrl : next === "cloud_proxy" ? agentProxyUrl : "");
    setModel(next === "direct_api" ? "deepseek-chat" : "");
    setKey("");
    setHint("");
  }
  function save() {
    const url = base.trim();
    if (mode === "default") clearSessionLlmConfig();
    else {
      if (mode !== "offline_hybrid" && !validEndpoint(url, mode === "local_gguf")) {
        setHint("请使用 HTTPS 地址，本地模型请使用回环地址。"); return;
      }
      if (mode === "direct_api" && !key.trim()) { setHint("请填写自己的 API Key。"); return; }
      if ((mode === "direct_api" || mode === "local_gguf") && !model.trim()) { setHint("请填写模型名称。"); return; }
      saveSessionLlmConfig({
        enabled: mode !== "offline_hybrid",
        agentMode: mode,
        model: model.trim(),
        baseUrl: url,
        apiKey: mode === "direct_api" || mode === "local_gguf" ? key.trim() : "",
      });
    }
    setKey(""); setOpen(false); setRevision(v => v + 1);
  }

  return <>
    <button type="button" className="aw-engine" disabled={busy} onClick={show} aria-label="配置模型服务" title="配置模型服务">
      <i data-offline={active === "offline_hybrid"} />{active ? labels[active] : "连接中"}<ChevronDown size={13} />
    </button>
    {open && <Modal open label="模型设置" onClose={() => setOpen(false)}>
      <div className="aw-config">
        <div className="aw-meter"><h2>模型设置</h2><button type="button" aria-label="关闭设置" onClick={() => setOpen(false)}><X size={18} /></button></div>
        <label className="aw-field">使用方式<select value={mode} onChange={e => preset(e.target.value as Mode)}>
          <option value="default">使用站点默认服务</option><option value="cloud_proxy">云端代理</option>
          <option value="direct_api">自定义 API</option><option value="local_gguf">本地模型</option>
          <option value="offline_hybrid">仅用离线检索</option>
        </select></label>
        {mode === "default" && <button type="button" className="aw-tint" onClick={() => preset("direct_api")}>一键切到 DeepSeek API（填 Key 即可用）</button>}
        {mode === "offline_hybrid" ? <p>仅查询本地校内目录，无法生成新草稿。</p> : mode !== "default" && <>
          {mode === "direct_api" && <button type="button" className="aw-tint" onClick={() => preset("direct_api")}>填入 DeepSeek 官方预设</button>}
          <label className="aw-field">服务地址<input value={base} type="url" placeholder="https://api.deepseek.com/v1" onChange={e => { setBase(e.target.value); setKey(""); }} /></label>
          <label className="aw-field">模型名称{mode === "cloud_proxy" && "（可选）"}<input maxLength={120} placeholder="deepseek-chat" value={model} onChange={e => setModel(e.target.value)} /></label>
          {mode !== "cloud_proxy" && <label className="aw-field">API Key{mode === "local_gguf" && "（可选）"}
            <input type="password" autoComplete="off" placeholder="sk-..." value={key} onChange={e => setKey(e.target.value)} /></label>}
          <small>请只使用信任的服务。设置仅保存在当前标签页会话中。</small>
        </>}
        {hint && <p role="alert">{hint}</p>}
        <button type="button" className="aw-primary" onClick={save}>保存设置</button>
      </div>
    </Modal>}
  </>;
}

function Reply({
  turn,
  live,
  status,
  busy,
  onAsk,
  onOpenResource,
}: {
  turn: AgentChatTurn;
  live: boolean;
  status: string;
  busy: boolean;
  onAsk: (text: string) => void;
  onOpenResource: (target: ResourceTarget) => void;
}) {
  const [count, setCount] = useState(live ? 0 : turn.content.length);
  const len = turn.content.length;
  useEffect(() => {
    if (!live || count >= len) return;
    const timer = setTimeout(() => setCount(c => Math.min(len, c + Math.ceil((len - c) / 12))), 20);
    return () => clearTimeout(timer);
  }, [count, len, live]);

  return (
    <article className="aw-reply">
      <div className="aw-author">
        <DongwuSeal size={26} />
        <span className="aw-author-name">东吴学途参谋</span>
        {turn.mode && (
          <small className="aw-mode-tag" data-offline={turn.mode === "offline_hybrid"}>
            {labels[turn.mode] || turn.mode}
          </small>
        )}
      </div>
      <ToolStepTimeline steps={turn.steps} />
      {live && !turn.content && !turn.steps.some(s => s.status === "running") && (
        <p className="aw-status" role="status"><i className="aw-pulse" />{status}</p>
      )}
      <AgentMarkdown text={live ? turn.content.slice(0, count) : turn.content} evidence={turn.evidence} streaming={live && !!turn.content} />
      {turn.stopped && <small className="aw-stopped-note">已停止生成</small>}
      {!live && !!turn.evidence.length && (
        <EvidenceActionCards evidence={turn.evidence} disabled={busy} onAsk={onAsk} onOpenResource={onOpenResource} />
      )}
      {!live && !!turn.content && (
        <div className="aw-reply-meta">
          <RedlineAuditBadge audit={turn.audit} notices={turn.notices} sourceCount={turn.sources.length} />
          {!!turn.sources.length && (
            <details className="aw-sources">
              <summary>本轮校内参考来源 · {turn.sources.length}</summary>
              {turn.sources.map(s => {
                const url = s.status === "已核实" && safeSourceUrl(s.url).url;
                return (
                  <div key={s.eid}>
                    [{s.eid}] {url ? <a href={url} target="_blank" rel="noopener noreferrer">{s.title} ↗</a> : s.title}
                    <small>{s.status} · {s.collected_at}</small>
                  </div>
                );
              })}
            </details>
          )}
        </div>
      )}
    </article>
  );
}

interface Props {
  profile: Profile;
  onProfile: (next: Profile) => void;
  duration?: number;
  session: AgentSession;
  onOpenResource?: (target: ResourceTarget) => void;
}

export function AgentChatWorkbench({ profile, onProfile, duration, session, onOpenResource }: Props) {
  const {
    turns,
    rightRailMode,
    setRightRailMode,
    canvasOpen,
    isStreaming,
    statusMessage,
    sendMessage,
    stopStreaming,
    resetSession,
    error,
    memoryChips,
    recentChipIds,
    dismissChip,
    lastRedaction,
    sessions,
    currentSessionId,
    switchSession,
    deleteSession,
  } = session;
  const [text, setText] = useState("");
  const [resetOpen, setResetOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const pin = useRef(true);
  const last = turns.at(-1);

  useEffect(() => {
    const box = scroll.current;
    if (!box) return;
    const follow = () => { if (pin.current) box.scrollTop = box.scrollHeight; };
    follow();
    if (typeof ResizeObserver === "undefined" || !box.firstElementChild) return;
    const observer = new ResizeObserver(follow);
    observer.observe(box.firstElementChild);
    return () => observer.disconnect();
  }, [last?.id, isStreaming]);

  useEffect(() => {
    const el = input.current;
    if (el) { el.style.height = "auto"; el.style.height = Math.min(156, el.scrollHeight) + "px"; }
  }, [text]);

  function submit(message = text) {
    if (isStreaming || !message.trim()) return;
    pin.current = true;
    if (message === text) setText("");
    void sendMessage(message);
  }

  function start(keep: boolean) {
    resetSession(keep); setResetOpen(false); setText(""); input.current?.focus();
  }

  const revisions = Object.values(session.artifactHistory).some(stack => stack.length);
  const railActive = rightRailMode !== "closed";
  const handleOpenResource = onOpenResource ?? (() => undefined);

  return (
    <section className="aw-chat" aria-label="东吴学途 Agent">
      <div className="aw-toolbar">
        <div className="aw-grades">
          {grades.slice(0, undergraduateYears(duration)).map((g, i) => (
            <button type="button" key={g} disabled={isStreaming} aria-pressed={profile.grade === i + 1}
              onClick={() => onProfile({ ...profile, grade: i + 1 })}>{g}</button>
          ))}
        </div>
        <div className="aw-major">
          <MajorPicker compact disabled={isStreaming} value={profile.major} onChange={major => onProfile({ ...profile, major })} />
        </div>
        <div className="aw-controls">
          <Engine busy={isStreaming} last={last} />
          <button type="button" onClick={() => setHistoryOpen(true)} title="查看本地历史对话">
            <History size={15} /><span>历史</span>{sessions.length > 0 && <small className="aw-count-badge">{sessions.length}</small>}
          </button>
          <button
            type="button"
            aria-pressed={canvasOpen || railActive}
            onClick={() => setRightRailMode(rightRailMode === "canvas" ? "snapshot" : rightRailMode === "snapshot" && !revisions ? "closed" : "canvas")}
            title={rightRailMode === "canvas" ? "切回学业快照" : "打开任务画布"}
          >
            <PanelRight size={15} /><span>{canvasOpen ? "任务画布" : revisions ? "任务画布" : "学业快照"}</span>{revisions && <i />}
          </button>
          <button type="button" onClick={() => revisions ? setResetOpen(true) : start(true)}>
            <MessageSquarePlus size={15} /><span>新对话</span>
          </button>
        </div>
      </div>

      {/* Active Multi-Turn Memory Constraint Strip */}
      {memoryChips.length > 0 && (turns.length > 0 || memoryChips.length > 1) && (
        <div className="aw-memory-bar" aria-label="当前生效对话记忆约束">
          <span className="aw-memory-title"><Sparkles size={12} />生效上下文</span>
          <div className="aw-memory-chips">
            {memoryChips.map(chip => (
              <span
                key={chip.id}
                className="aw-mem-chip"
                data-cat={chip.category}
                data-pulse={recentChipIds.includes(chip.id) || undefined}
              >
                {chip.label}
                {chip.removable && (
                  <button
                    type="button"
                    aria-label={`移除条件 ${chip.label}`}
                    onClick={() => dismissChip(chip.id)}
                  >
                    <X size={11} />
                  </button>
                )}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="aw-scroll" ref={scroll} onScroll={e => {
        const el = e.currentTarget;
        pin.current = el.scrollHeight - el.scrollTop - el.clientHeight < 76;
      }}>
        {!turns.length ? (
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
                <button type="button" key={label} data-tone={tone} onClick={() => submit(promptText)}>
                  <span><Icon size={17} />{label}<ArrowUpRight size={15} /></span>
                  <p>{promptText}</p>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="aw-thread">
            {turns.map(t => t.role === "user" ? (
              <div className="aw-user-wrap" key={t.id}>
                <div className="aw-user">{t.content}</div>
                {t.redaction?.redacted && (
                  <small className="aw-user-redact" role="status">
                    <ShieldCheck size={12} />{t.redaction.summary}
                  </small>
                )}
              </div>
            ) : (
              <Reply
                key={t.id}
                turn={t}
                live={isStreaming && last === t}
                status={statusMessage}
                busy={isStreaming}
                onAsk={submit}
                onOpenResource={handleOpenResource}
              />
            ))}
            {!isStreaming && last?.role === "assistant" && !last.stopped && (
              <div className="aw-suggestions">
                {last.suggestions.slice(0, 3).map(q => <button type="button" key={q} onClick={() => submit(q)}>{q}</button>)}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="aw-bottom">
        {lastRedaction?.redacted && (
          <p className="aw-redact-toast" role="status">
            <ShieldCheck size={14} />{lastRedaction.summary}
          </p>
        )}
        {error && (
          <p className="aw-error" role="alert">
            {error} {!isStreaming && <button type="button" onClick={() => submit(turns.at(-2)?.content)}>重试</button>}
          </p>
        )}
        <div className="aw-compose">
          <textarea
            aria-label="给东吴学途参谋发消息"
            rows={1}
            ref={input}
            value={text}
            maxLength={6000}
            placeholder="说说你的目标、困惑、GPA 冲刺需求，或想修改的画布计划…"
            onChange={e => setText(e.target.value)}
            onKeyDown={e => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                e.preventDefault(); submit();
              }
            }}
          />
          {isStreaming ? (
            <button type="button" className="aw-send" title="停止生成" aria-label="停止生成" onClick={stopStreaming}>
              <Square size={14} fill="currentColor" />
            </button>
          ) : (
            <button type="button" className="aw-send" aria-label="发送" disabled={!text.trim()} onClick={() => submit()}>
              <ArrowUp size={19} />
            </button>
          )}
        </div>
        <div className="aw-helper">
          <span><ShieldCheck size={13} />发送前本地自动脱敏学号/手机号与商业薪资</span>
          <span>Enter 发送 · Shift + Enter 换行</span>
        </div>
      </div>

      <SessionHistoryPopover
        open={historyOpen}
        sessions={sessions}
        currentId={currentSessionId}
        onClose={() => setHistoryOpen(false)}
        onSelect={switchSession}
        onDelete={deleteSession}
        onNewChat={() => start(true)}
      />

      {resetOpen && (
        <Modal open label="新对话" onClose={() => setResetOpen(false)}>
          <div className="aw-config">
            <h2>开启新对话</h2>
            <p>当前对话已自动归档至「历史对话」，是否继续保留右侧任务画布与历史版本？</p>
            <button type="button" className="aw-primary" onClick={() => start(true)}>保留画布开启新对话</button>
            <button type="button" className="aw-tint" onClick={() => start(false)}>同时清空画布</button>
            <button type="button" onClick={() => setResetOpen(false)}>取消</button>
          </div>
        </Modal>
      )}
    </section>
  );
}
