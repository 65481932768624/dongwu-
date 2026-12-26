"use client";

import { useEffect, useState } from "react";
import { ArrowRight, Check, Copy, Cpu, Download, ExternalLink, Printer, Search } from "lucide-react";
import type { AdvisorChatResponse, AdvisorInterviewResponse, SupplementResponseItem } from "@/types/api";
import { advisorContext, advisorText, displayReply, downloadReport, printReport, profileLabel, profileMajor, reportMarkdown } from "@/lib/advisorPresentation";
import { activeLlmMode, clearSessionLlmConfig, getEnvProxyUrl, loadSessionLlmConfig, saveSessionLlmConfig, type SessionLlmConfig } from "@/lib/llmClient";
import { safeSourceUrl } from "@/lib/privacy";
import { grades, officialModels, type Profile } from "@/lib/workspace";
import type { ResourceTarget } from "./ConversationalHubView";
import { DongwuSeal } from "./JiangnanArt";
import { Source, Tags } from "./WorkspaceUI";

type Open = (target: ResourceTarget) => void;

function CopyButton({ label, text }: { label: string; text: () => string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text());
      setState("done");
      window.setTimeout(() => setState("idle"), 2500);
    } catch { setState("failed"); }
  }
  return <div className="advisor-copy">
    <button type="button" className="studio-button" onClick={copy} aria-live="polite">
      {state === "done" ? <Check size={15} /> : <Copy size={15} />}{state === "done" ? "已复制" : label}
    </button>
    {state === "failed" && <label>浏览器无法自动复制，请选中下方文字复制
      <textarea readOnly className="studio-input w-full" value={text()} onFocus={(event) => event.target.select()} />
    </label>}
  </div>;
}

export function ReportBanner({ answer, onChat }: { answer: AdvisorInterviewResponse; onChat: () => void }) {
  return <header className="advisor-seal-banner">
    <div className="flex items-center gap-3"><DongwuSeal size={48} />
      <div><p>苏州大学 · 东吴学途参谋</p><h3>{grades[(answer.intake.grade ?? 1) - 1]} · {answer.intake.major_name}学途诊断书</h3></div>
    </div>
    <div className="flex flex-wrap items-start gap-2">
      <CopyButton label="一键复制 Markdown 诊断书" text={() => reportMarkdown(answer)} />
      <button type="button" className="studio-button" onClick={() => downloadReport(answer)}><Download size={15} />导出 .md 文件</button>
      <button type="button" className="studio-button" onClick={() => printReport(answer)}><Printer size={15} />打印 / 另存 PDF</button>
      <button type="button" className="studio-primary" onClick={onChat}>带着这份画像继续多轮追问<ArrowRight size={15} /></button>
    </div>
  </header>;
}

export function ConversationMemory({ profile, onClear, onInterview, disabled, last }: {
  profile: Profile; onClear: () => void; onInterview?: () => void; disabled: boolean; last?: AdvisorChatResponse;
}) {
  const context = advisorContext(profile);
  const signals = last?.understood_signals?.filter((text) => /当前专业|负向偏好/.test(text)) ?? [];
  return <details className="advisor-memory">
    <summary>当前对话记忆画像 <span>{grades[profile.grade - 1]} · {profileMajor(profile.major)}</span></summary>
    <p>{profile.goals.map(profileLabel).join(" · ") || "主线待探索"}</p>
    <p className="whitespace-pre-line">{context || "尚未填写访谈补充。可以在对话中继续补充技能和偏好。"}</p>
    {!!signals.length && <Tags items={signals} color="lake" />}
    <div className="flex flex-wrap gap-3">
      {onInterview && <button type="button" className="text-link" onClick={onInterview}>回访谈更新画像</button>}
      <button type="button" className="text-link" disabled={disabled} onClick={onClear}>清空对话</button>
    </div>
  </details>;
}

export function ContextQuestions({ profile, last, onAsk, busy, compact }: {
  profile: Profile; last?: AdvisorChatResponse; onAsk: (value: string) => void; busy: boolean; compact?: boolean;
}) {
  const hours = profile.interviewContext?.match(/每周\s*(\d+(?:–\d+)?\s*小时(?:以内|以上)?)/)?.[1];
  const grad = profile.goals.some((goal) => goal.startsWith("postgrad")) || /考研|408/.test(profile.interviewContext ?? "");
  const internship = "查本专业江浙沪实习企业与岗位 AI 冲击";
  const exam = "考研 408 与苏大研招怎么选？";
  const questions = [
    last?.follow_up_questions?.[0],
    profile.knownSkills?.length || profile.interviewContext?.includes("已会技能") ? "按我的已会技能配课题组" : "零基础怎么准备进组？",
    grad ? exam : internship,
    "帮我按每周" + (hours ?? "可用时间") + "排本学期行动",
    grad ? internship : exam,
  ].filter((text): text is string => !!text);
  return <div className="advisor-pills" aria-label="情境快捷提问">
    {Array.from(new Set(questions)).slice(0, compact ? 3 : 5).map((text) =>
      <button type="button" key={text} disabled={busy} onClick={() => onAsk(text)}>{advisorText(text)}</button>)}
  </div>;
}

export function ReplyTools({ answer, report = false }: { answer: AdvisorChatResponse; report?: boolean }) {
  return <div className="advisor-reply-tools">
    {!report && <CopyButton label="复制回复" text={() => [displayReply(answer), ...answer.top_three_actions ?? [],
      ...(answer.supplement_responses ?? []).map((row) => row.immediate_step)].join("\n")} />}
    {!!answer.reasoning_trace?.length && <details>
      <summary>{report ? "AI 参谋推理与检索依据" : "展开推理轨迹"}</summary>
      <ol>{answer.reasoning_trace.map((item) => <li key={item}>{advisorText(item)}</li>)}</ol>
    </details>}
  </div>;
}

function situationTarget(item: SupplementResponseItem, answer: AdvisorChatResponse): [string, ResourceTarget] {
  const id = item.playbook_id;
  switch (item.recommended_module) {
    case "directions": return ["查看方向", { view: "directions", id: answer.recommended_directions[0]?.direction_id ?? "" }];
    case "awards_academies": return ["查看资助政策", { view: "awards_academies", id: "financial_aid" }];
    case "play_debates": return ["进入辩论台", { view: "play", id: "debates" }];
    case "play_simulator": return ["试试人生模拟器", { view: "play", id: "simulator" }];
    case "grad_paths": return id === "dilemma_abroad_vs_domestic" ? ["比较留学路径", { view: "grad_paths", id: "study_abroad" }] :
      ["查看研招目录", { view: "grad_paths", id: "graduate_programs", exam408: item.user_cue.includes("408") }];
    case "career_playbooks": return ["查看求职攻略", { view: "career_playbooks", id: answer.matched_playbook?.playbook_id ?? "" }];
    case "outlets": return ["对照岗位风险", { view: "outlets", id: answer.recommended_outlets[0]?.outlet_id ?? "" }];
    case "companies": return ["查看实习企业", { view: "companies", id: "", city: answer.matched_companies?.[0]?.city }];
    case "labs": return ["查看课题组", { view: "labs", id: answer.recommended_labs[0]?.lab_id ?? "" }];
    case "competitions": return ["查看竞赛", { view: "competitions", id: "" }];
    case "public_party": return id === "military_service_plan" ? ["查看入伍优待", { view: "public_party", id: "military_service" }] :
      ["查看选调政策", { view: "public_party", id: "xuandiao" }];
    default: return ["核对培养方案", { view: "courses", id: "" }];
  }
}

export function SupplementInsights({ answer, onOpen }: { answer: AdvisorChatResponse; onOpen?: Open }) {
  if (!answer.supplement_responses?.length) return null;
  return <section className="advisor-situations">
    <h3 className="section-title">针对你的自由补充 · 逐条精准回应</h3>
    {answer.supplement_responses.map((row) => {
      const [label, target] = situationTarget(row, answer);
      return <article key={row.playbook_id}>
        <h4>{row.topic}</h4>
        {onOpen && <><blockquote>「{advisorText(row.user_cue)}」</blockquote>
          <p>{advisorText(row.diagnosis_angle)}</p><p>{advisorText(row.concrete_advice)}</p></>}
        <p className="advisor-first-action"><strong>本周第一步</strong> {advisorText(row.immediate_step)}</p>
        {onOpen && <button type="button" className="resource-link" onClick={() => onOpen(target)}>{label}<ArrowRight size={14} /></button>}
      </article>;
    })}
  </section>;
}

export function ActionRoadmap({ answer }: { answer: AdvisorChatResponse }) {
  if (!answer.action_roadmap?.length) return null;
  return <section><h3 className="section-title mb-3">分阶段时间预算行动路线图</h3>
    <ol className="advisor-roadmap">{answer.action_roadmap.map((row, index) =>
      <li key={row.horizon}>
        <div><span>0{index + 1}</span>{row.horizon}</div>
        <small>{advisorText(row.time_budget)}</small>
        <h4>{advisorText(row.title)}</h4><p>{advisorText(row.detail)}</p>
      </li>)}</ol>
  </section>;
}

export function FilterableChoiceGroup({
  options,
  selected,
  limit,
  placeholder,
  expandLabel,
  gridClass,
  useLabelToken = false,
  onToggle,
}: {
  options: Array<{ value: string; label: string }>;
  selected: string[];
  limit: number;
  placeholder: string;
  expandLabel: (total: number) => string;
  gridClass: string;
  useLabelToken?: boolean;
  onToggle: (token: string, pressed: boolean) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const keyword = query.trim().toLowerCase();
  const matched = keyword
    ? options.filter((opt) => opt.label.toLowerCase().includes(keyword) || opt.value.toLowerCase().includes(keyword))
    : options;
  const visible = keyword || expanded || matched.length <= limit
    ? matched
    : matched.filter((opt, index) => index < limit || selected.includes(useLabelToken ? opt.label : opt.value));

  return <div className="space-y-2.5">
    {options.length > limit && <div className="advisor-option-filter">
      <Search size={14} aria-hidden="true" />
      <input
        type="search"
        className="studio-input"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
      />
      <span className="text-xs text-ink-muted tabular-nums">共 {matched.length} 项</span>
    </div>}
    <div className={gridClass}>
      {visible.map(({ value, label }) => {
        const token = useLabelToken ? label : value;
        const pressed = selected.includes(token);
        return <button key={value} type="button" className={pressed ? "studio-primary" : "studio-button"} aria-pressed={pressed}
          onClick={() => onToggle(token, pressed)}>{label}</button>;
      })}
      {!visible.length && <p className="text-xs text-ink-muted">未找到匹配的选项，可以直接写在下方自由补充框里。</p>}
    </div>
    {!keyword && matched.length > limit && <button type="button" className="text-link text-sm"
      aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? "收起更多选项" : expandLabel(matched.length)}
    </button>}
  </div>;
}

export function LlmEngineBar() {
  const [config, setConfig] = useState<SessionLlmConfig>(() => loadSessionLlmConfig());
  const [savedTip, setSavedTip] = useState("");
  useEffect(() => { setConfig(loadSessionLlmConfig()); }, []);
  const mode = activeLlmMode(config);
  const envProxy = getEnvProxyUrl();
  const statusLabel = mode === "proxy"
    ? `云端赛事大模型代理 · ${config.model}`
    : mode === "direct"
      ? `会话大模型 RAG 增强 · ${config.model}`
      : "内置精准混合检索引擎（零幻觉 · 零配置即用）";

  function apply(next: SessionLlmConfig, tip: string) {
    setConfig(next);
    saveSessionLlmConfig(next);
    setSavedTip(tip);
    window.setTimeout(() => setSavedTip(""), 2600);
  }

  return <details className="advisor-engine-bar studio-panel">
    <summary>
      <span className="flex items-center gap-2 font-medium"><Cpu size={15} className="text-dongwu" /> 推理引擎：{statusLabel}</span>
      <span className="text-xs text-ink-muted">支持接入赛事 8 款大模型 / 自动降级</span>
    </summary>
    <div className="advisor-engine-body">
      <p className="text-xs leading-6 text-ink-muted">
        默认采用<strong>「混合检索 + 重排 + 苏大真实数据裁判」</strong>双底座（0 幻觉、任意电脑打开即用）。
        如需体验真大模型深度润色，可部署免费 Cloudflare Worker 云端代理（见仓库 <code>deploy/llm-proxy/</code>），
        或在下方临时填入 OpenAI 兼容接口（<strong>仅存当前浏览器会话内存，关闭页面自动销毁，绝不上传或写入代码</strong>）。
      </p>
      <div className="advisor-engine-grid">
        <label className="text-xs font-medium">目标模型（大赛官方清单）
          <select className="studio-input mt-1 w-full" value={config.model}
            onChange={(event) => apply({ ...config, model: event.target.value }, "已切换模型")}>
            {officialModels.map((m) => <option key={m} value={m}>{m}</option>)}
            <option value="deepseek-chat">deepseek-chat</option>
            <option value="qwen-plus">qwen-plus</option>
            <option value="glm-4-flash">glm-4-flash</option>
          </select>
        </label>
        <label className="text-xs font-medium">OpenAI 兼容接口地址（HTTPS，留空走云端代理）
          <input className="studio-input mt-1 w-full" type="url" value={config.baseUrl}
            placeholder={envProxy ? `已配置云端代理 (${envProxy})` : "例如 https://api.deepseek.com/v1"}
            onChange={(event) => setConfig({ ...config, baseUrl: event.target.value })} />
        </label>
        <label className="text-xs font-medium">临时 API Key（仅存本页 sessionStorage）
          <input className="studio-input mt-1 w-full" type="password" autoComplete="off" value={config.apiKey}
            placeholder="可选；填后自动启用 RAG 增强综合"
            onChange={(event) => setConfig({ ...config, apiKey: event.target.value })} />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="studio-primary" onClick={() => apply({ ...config, enabled: true }, "已启用大模型 RAG 增强（失败时自动回退本地精准引擎）")}>
          启用并保存本页配置
        </button>
        <button type="button" className="studio-button" onClick={() => {
          clearSessionLlmConfig();
          const reset = { enabled: false, model: config.model, baseUrl: "", apiKey: "" };
          setConfig(reset);
          setSavedTip("已切回纯本地混合检索引擎并清除临时密钥");
          window.setTimeout(() => setSavedTip(""), 2600);
        }}>切回纯本地并清除密钥</button>
        {savedTip && <span className="text-xs text-pine" role="status">{savedTip}</span>}
      </div>
    </div>
  </details>;
}

export function CareerInsights({ answer, onOpen }: { answer: AdvisorChatResponse; onOpen: Open }) {
  const book = answer.matched_playbook;
  return <>
    {book && <section className="advisor-book">
      <h3 className="section-title">分学科求职攻略 · {book.title}</h3>
      <p>{book.subtitle}</p>
      <Tags items={book.key_certifications_or_portfolios.slice(0, 4)} color="pine" />
      <p>{book.anti_anxiety_reality_check}</p>
      <button className="resource-link" type="button" onClick={() => onOpen({ view: "career_playbooks", id: book.playbook_id })}>
        阅读四年行动攻略 <ArrowRight size={14} /></button>
    </section>}
    {!!answer.matched_companies?.length && <section><h3 className="section-title mb-2">江浙沪实习企业</h3>
      <div className="advisor-cards direction-cards">{answer.matched_companies.map((row) => {
        const url = safeSourceUrl(row.official_careers_url).url;
        return <article className="advisor-card" key={row.company_id}>
          <p className="text-xs text-ink-muted">{row.city} · {row.district_or_park} · {row.industry_sector}</p>
          <h4>{row.company_name}</h4><Tags items={row.typical_intern_roles.slice(0, 4)} color="lake" />
          <p>{row.internship_mechanism}</p>
          <div className="flex flex-wrap gap-3">
            <button type="button" className="resource-link" onClick={() => onOpen({ view: "companies", id: row.company_id, city: row.city })}>企业详情</button>
            {url && <a className="resource-link" href={url} target="_blank" rel="noopener noreferrer">官方招聘入口<ExternalLink size={14} /></a>}
          </div>
        </article>;
      })}</div>
    </section>}
    {!!answer.matched_graduate_programs?.length && <section><h3 className="section-title mb-2">苏大研招方向速览</h3>
      <div className="advisor-cards">{answer.matched_graduate_programs.map((row) =>
        <article className="advisor-card" key={row.program_id}>
          <p className="text-xs text-ink-muted">{row.college} · {row.degree_type}</p>
          <h4>{row.program_name}</h4>
          <Tags items={[row.uses_national_408 ? "考 408" : "不考 408", "数学要求 · " + row.math_level]} color="lake" />
          <p>{row.preliminary_subjects.join(" · ")}</p>
          <Source value={row} compact />
          <button className="resource-link" type="button" onClick={() => onOpen({ view: "grad_paths", id: "graduate_programs",
            sectionId: row.program_id, exam408: row.uses_national_408 })}>核对招生目录与跨考条件<ArrowRight size={14} /></button>
        </article>)}</div>
    </section>}
  </>;
}

