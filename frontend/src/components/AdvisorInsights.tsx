"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, Check, Copy, Cpu, Download, ExternalLink, Printer, Search } from "lucide-react";
import type { AdvisorChatResponse, AdvisorInterviewResponse, SupplementResponseItem } from "@/types/api";
import { advisorContext, advisorText, displayReply, downloadReport, printReport, profileLabel, profileMajor, reportMarkdown } from "@/lib/advisorPresentation";
import { activeAgentMode, agentProxyUrl, localAgentUrl, loadSessionLlmConfig, saveSessionLlmConfig, type SessionLlmConfig } from "@/lib/llmClient";
import { api } from "@/lib/api";
import { AGENT_RUNTIME_EVENT, lastRuntimeMode, usesServerAgent, type AgentStatus } from "@/lib/adapter/agentClient";
import { safeCopyText } from "@/lib/core/browserSafety";
import { safeSourceUrl } from "@/lib/privacy";
import { grades, officialModels, type Profile } from "@/lib/workspace";
import type { ResourceTarget } from "@/types/navigation";
import { DongwuSeal } from "./JiangnanArt";
import { Source, Tags } from "./WorkspaceUI";

type Open = (target: ResourceTarget) => void;

function CopyButton({ label, text }: { label: string; text: () => string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  async function copy() {
    if (await safeCopyText(text())) {
      setState("done");
      window.setTimeout(() => setState("idle"), 2500);
    } else { setState("failed"); }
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

const engines = {
  cloud_proxy: "云端智能体代理", local_gguf: "本地自训东吴 3B", direct_api: "自定义 API", offline_hybrid: "离线混合检索",
};
type Engine = keyof typeof engines;
const engineFor = (status: AgentStatus): Engine => status.backend_mode === "cloud_api" ? "cloud_proxy" : status.backend_mode;
const honestStateMeta: Record<Engine, { label: string; tone: "cloud" | "local" | "offline" }> = {
  cloud_proxy: { label: "云端代理", tone: "cloud" },
  direct_api: { label: "自定义 API", tone: "cloud" },
  local_gguf: { label: "本地 3B 已连接", tone: "local" },
  offline_hybrid: { label: "离线规则检索", tone: "offline" },
};

export function LlmEngineBar() {
  const [config, setConfig] = useState<SessionLlmConfig>(() => loadSessionLlmConfig());
  const [active,setActive] = useState<Engine>("offline_hybrid");
  const [runtime, setRuntime] = useState<AgentStatus["backend_mode"]>();
  const [managed,setManaged] = useState<AgentStatus>();
  const [discovering,setDiscovering] = useState(false);
  const [tip,setTip] = useState("");
  const configVersion = useRef(0);
  useEffect(() => {
    const saved = loadSessionLlmConfig();
    setConfig(saved);
    setRuntime(lastRuntimeMode());
    const onRuntime = (event: Event) => setRuntime((event as CustomEvent<AgentStatus["backend_mode"]>).detail);
    window.addEventListener(AGENT_RUNTIME_EVENT, onRuntime);
    const version = ++configVersion.current;
    void api.agentStatus().then(status => {
      if (version !== configVersion.current) return;
      const mode = engineFor(status);
      if (process.env.NEXT_PUBLIC_STATIC_DEMO !== "1" && usesServerAgent(saved) &&
          (mode === "local_gguf" || mode === "cloud_proxy")) setManaged(status);
      setActive(mode);
    }).catch(() => { if (version === configVersion.current) setActive(activeAgentMode(saved)); });
    return () => { configVersion.current++; window.removeEventListener(AGENT_RUNTIME_EVENT, onRuntime); };
  }, []);
  const selected = config.serverManaged ? active : config.agentMode ?? active;
  const managedMode = managed && engineFor(managed);
  const actual = runtime === "cloud_api" ? "cloud_proxy" : runtime ?? active;
  const pendingLocal = !runtime && active === "local_gguf" && managedMode !== "local_gguf";
  const honest = pendingLocal
    ? { label: "本地 3B（已配置待连接）", tone: "local" }
    : honestStateMeta[actual];
  function choose(mode: Engine) {
    const next = { enabled:mode !== "offline_hybrid", agentMode:mode, model:mode === "local_gguf" ? "soopath-3b" : "deepseek-chat",
      baseUrl:mode === "local_gguf" ? localAgentUrl : mode === "cloud_proxy" ? agentProxyUrl : "", apiKey:"" };
    const version = ++configVersion.current;
    setDiscovering(false);
    const useServer = (status: AgentStatus) => {
      const server = { ...next, serverManaged:true, model:status.model_used, baseUrl:"" };
      setManaged(status);
      setConfig(server);
      save(server);
    };
    if (managed && managedMode === mode) return useServer(managed);
    if ((mode === "local_gguf" || mode === "cloud_proxy") && process.env.NEXT_PUBLIC_STATIC_DEMO !== "1") {
      setDiscovering(true);
      void api.agentStatus(true).then(status => {
        if (version !== configVersion.current) return;
        setDiscovering(false);
        if (engineFor(status) === mode) useServer(status);
      }).catch(() => {
        if (version === configVersion.current) setDiscovering(false);
      });
    }
    setConfig(next);
    setTip("");
    if (!next.enabled) save(next);
  }
  function save(next: SessionLlmConfig) {
    const mode = activeAgentMode(next);
    if (next.enabled && mode === "offline_hybrid") {
      setTip("请核对地址和密钥。本地服务需使用环回地址，外部服务需使用 HTTPS。");
      return;
    }
    configVersion.current++;
    const stored = saveSessionLlmConfig(next);
    setActive(mode);
    setRuntime(undefined);
    setTip(!stored ? "当前会话仅内存生效（浏览器禁用了 sessionStorage）" : mode === "offline_hybrid" ? "已清除本页密钥，后续对话使用本地检索。" : "已保存，下轮生效。连接失败时自动使用离线资料。");
  }
  return <details className="advisor-engine-bar studio-panel">
    <summary>
      <span className="engine-summary-left">
        <span className="engine-active"><Cpu size={15} /> 已配置 · {active === "cloud_proxy" && managedMode === active ?
          "云端大模型（服务托管）" : engines[active]}</span>
        {runtime && <span>上轮实际使用</span>}
        <span className="engine-honest-pill" data-state={honest.tone}>{honest.label}</span>
      </span>
      <span>切换对话引擎</span>
    </summary>
    <div className="advisor-engine-body">
      <div className="agent-choices" aria-label="对话引擎">{(Object.keys(engines) as Engine[]).map(mode =>
        <button type="button" key={mode} aria-pressed={selected === mode} onClick={() => choose(mode)}>{engines[mode]}</button>)}</div>
      <p className="text-xs leading-6 text-ink-muted">{selected === "offline_hybrid" ? "在浏览器内检索苏大资料，无需模型密钥。" :
        selected === "cloud_proxy" && managedMode === selected ? `由本机 FastAPI 托管云端大模型（${managed?.model_used}），当前标签页无需填写密钥。` :
        selected === "local_gguf" && managedMode === selected ? "由本机 FastAPI 管理模型和检索，下一轮继续使用本地服务。" :
        selected === "local_gguf" ? "请先启动本机 Ollama 或 llama-server，填入已安装的模型名。" :
        "启用后会将脱敏问题、近期对话和检索依据发往所选服务。配置仅保存在当前标签页的会话存储中。"}</p>
      <div className="engine-honest-disclosure">
        <span className="block text-xs leading-5 text-ink-muted">
          透明说明：GitHub Pages 静态公开页本身不在浏览器端执行本地 3B 权重推理；请先在本机启动推理服务并连接环回地址。连接失败时自动使用离线规则检索。
        </span>
      </div>
      {selected !== "offline_hybrid" && selected !== managedMode && <>
        <div className="advisor-engine-grid">
          {selected !== "cloud_proxy" && <label>模型名
            <input className="studio-input mt-1 w-full" list="agent-models" value={config.model}
              onChange={e => setConfig({ ...config, model:e.target.value })} />
            <datalist id="agent-models">{[...officialModels,"deepseek-chat","qwen-plus","glm-4-flash","soopath-3b"].map(m => <option value={m} key={m} />)}</datalist>
          </label>}
          <label>{selected === "cloud_proxy" ? "已部署的 Agent 代理根地址或以 /v1/agent 结尾的地址" : "OpenAI 兼容接口地址"}
            <input type="url" className="studio-input mt-1 w-full" value={config.baseUrl}
              placeholder={selected === "local_gguf" ? localAgentUrl : "https://…/v1"}
              onChange={e => setConfig({ ...config, baseUrl:e.target.value.trim() })} />
          </label>
          {selected === "direct_api" && <label>临时 API Key
            <input type="password" autoComplete="off" className="studio-input mt-1 w-full" value={config.apiKey}
              onChange={e => setConfig({ ...config, apiKey:e.target.value.trim() })} />
          </label>}
        </div>
        <button className="studio-primary" type="button" disabled={discovering}
          onClick={() => { if (!discovering) save({ ...config, agentMode:selected, enabled:true }); }}>启用并保存本页配置</button>
      </>}
      {tip && <p role="status" className="text-xs">{tip}</p>}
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

