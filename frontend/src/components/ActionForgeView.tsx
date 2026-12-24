"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Check, Clipboard, Clock3, ExternalLink, Mail, RotateCcw } from "lucide-react";
import { api } from "@/lib/api";
import { grades, useRemote, type Profile } from "@/lib/workspace";
import type { LabItem, OutletItem } from "@/types/api";
import { Failure, Loading, PageHeading } from "./WorkspaceUI";

type EmailTemplate = {
  id: "undergrad_lab" | "baoyan_camp" | "kaoyan_retest" | "competition_mentor";
  title: string;
  subtitle: string;
  subject_pattern: string;
  word_range: [number, number];
  must_have_checks: string[];
  attachment_rule: string;
  red_flags: string[];
  source_url: string;
};

type ResumeRules = {
  weak_verbs: { weak: string; better: string[]; reason: string }[];
  quant_patterns: { domain: string; label: string; formula: string; example_template: string; metric_hints: string[] }[];
  domain_keywords: Record<string, { label: string; core_keywords: string[]; project_templates: string[] }>;
};

type Question = {
  id: string;
  discipline: string;
  difficulty: string;
  question: string;
  follow_up: string;
  scoring_points: string[];
  good_keywords: string[];
  pitfalls: string[];
  high_score_framework: string;
};

type Track = {
  id: string;
  title: string;
  interviewer_personas: { id: string; name: string; opening: string; style_note: string }[];
  questions: Question[];
};

type Bank = {
  cold_email_templates: EmailTemplate[];
  resume_star_rules: ResumeRules;
  mock_interview_tracks: Track[];
};

type Student = { profile: Profile; majorName: string; skills: string[] };

function assetUrl(path: string) {
  return (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/$/, "") + path;
}

async function loadBank(): Promise<Bank> {
  const response = await fetch(assetUrl("/data-chunks/action_forge_bank.json"));
  if (!response.ok) throw new Error("兵器库资料加载失败，请重试。");
  const bank: Bank = await response.json();
  if (!bank.cold_email_templates?.length || !bank.resume_star_rules?.domain_keywords || !bank.mock_interview_tracks?.length) {
    throw new Error("兵器库资料不完整，请重新加载。");
  }
  return bank;
}

const tabs = ["✉️ 导师套磁信 / 进组申请锻造器", "📄 简历 STAR 诊断与岗位能力雷达", "🎙️ 四大考场高压模拟面试官"];
const columns = "grid items-start gap-4 xl:grid-cols-2";
const row = "grid gap-3 sm:grid-cols-2";
const panel = "studio-panel space-y-4 p-4 sm:p-5";
const inset = "rounded-lg border border-stone bg-canvas p-4";
const actions = "flex flex-wrap items-center gap-2";
const field = "studio-input mt-1 block w-full min-w-0";
const pine = "text-[var(--jn-pine,#1E6358)]";
const red = "text-[var(--jn-crimson,#8E1F32)]";
const blue = "text-[var(--jn-indigo,#23527C)]";

export function ActionForgeView(student: Student) {
  const bank = useRemote("action-forge-bank", loadBank);
  const skills = Array.from(new Set([...(student.profile.knownSkills ?? []), ...student.skills]));
  const [tab, setTab] = useState(0);
  const [visited, setVisited] = useState([0]);
  function activate(index: number) {
    setTab(index);
    if (!visited.includes(index)) setVisited([...visited, index]);
  }

  return <div className="space-y-4 break-words text-sm leading-6">
    <PageHeading title="实战兵器库 · 把规划变成上岸交付件"
      description={`${student.majorName} · ${grades[student.profile.grade - 1]}　草稿和答题内容仅在当前页面处理。`} />
    <div className="section-tabs" role="tablist" aria-label="实战工作室">
      {tabs.map((title, i) => <button key={title} type="button" role="tab" id={`forge-tab-${i}`}
        className="grow" aria-controls={`forge-panel-${i}`} aria-selected={tab === i} aria-pressed={tab === i}
        tabIndex={tab === i ? 0 : -1} onClick={() => activate(i)}
        onKeyDown={(event) => {
          const next = ({ ArrowRight: (i + 1) % 3, ArrowLeft: (i + 2) % 3, Home: 0, End: 2 } as Record<string, number>)[event.key];
          if (next === undefined) return;
          event.preventDefault();
          activate(next);
          document.getElementById(`forge-tab-${next}`)?.focus();
        }}>{title}</button>)}
    </div>
    {bank.loading && <Loading label="正在打开兵器库…" />}
    {bank.error && <Failure message={bank.error} retry={bank.retry} />}
    {tabs.map((title, i) => <section key={title} id={`forge-panel-${i}`} role="tabpanel" aria-labelledby={`forge-tab-${i}`}
      hidden={tab !== i} tabIndex={0}>
      {bank.data && visited.includes(i) && <>
        {i === 0 && <EmailStudio {...student} skills={skills} templates={bank.data.cold_email_templates} />}
        {i === 1 && <ResumeStudio {...student} skills={skills} rules={bank.data.resume_star_rules} />}
        {i === 2 && <InterviewStudio {...student} tracks={bank.data.mock_interview_tracks} active={tab === i} />}
      </>}
    </section>)}
  </div>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block min-w-0 font-medium text-ink-secondary">{label}{children}</label>;
}

function Input({ label, value, change, placeholder }: {
  label: string; value: string; change: (s: string) => void; placeholder?: string;
}) {
  return <Field label={label}><input className={field} value={value} placeholder={placeholder}
    onChange={event => change(event.target.value)} /></Field>;
}

function Picker({ label, options, value, change }: {
  label: string; options: { id: string; title: string }[]; value: string; change: (id: string) => void;
}) {
  return <Field label={label}><select className={field} value={value} onChange={event => change(event.target.value)}>
    {options.map(option => <option key={option.id} value={option.id}>{option.title}</option>)}
  </select></Field>;
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [status, setStatus] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus("已复制");
    } catch {
      setStatus("复制失败，请手动选择文字复制");
    }
  }
  useEffect(() => {
    if (!status) return;
    const timeout = window.setTimeout(() => setStatus(""), 2500);
    return () => window.clearTimeout(timeout);
  }, [status]);
  return <span className={actions}>
    <button type="button" className="studio-button" onClick={copy}><Clipboard size={15} />{label}</button>
    <span role="status" className="text-xs">{status}</span>
  </span>;
}

function List({ items }: { items: string[] }) {
  return <ul className="list-disc space-y-1 pl-5">{items.map(item => <li key={item}>{item}</li>)}</ul>;
}

function Score({ title, value }: { title: string; value: number }) {
  return <div className="space-y-2">
    <div className="flex items-center justify-between gap-2">
      <h2 className="section-title">{title}</h2>
      <strong className={`font-serif text-2xl tabular-nums ${value >= 75 ? pine : red}`}>{value} 分</strong>
    </div>
    <div className="h-1.5 overflow-hidden rounded-full bg-stone" role="meter" aria-label={title}
      aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}>
      <div className={`h-full transition-all ${value >= 75 ? "bg-pine" : "bg-dongwu"}`} style={{ width: value + "%" }} />
    </div>
  </div>;
}

function directoryLabel(item: LabItem | OutletItem) {
  return "lab_id" in item ? `${item.advisor_name} · ${item.college} · ${item.lab_name}` : `${item.title} · ${item.category}`;
}

function useDirectory<T extends LabItem | OutletItem>(items: T[] | undefined, label: string, hint: string) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const terms = query.toLowerCase().trim().split(/\s+/);
  const options = (items ?? []).map(item => {
    const extras = "lab_id" in item ? item.research_directions : item.must_have_skills;
    return { item, id: "lab_id" in item ? item.lab_id : item.outlet_id, title: directoryLabel(item), extras };
  }).filter(({ title, extras }) => {
    const text = [title, ...extras].join(" ").toLowerCase();
    return terms.every(term => text.includes(term));
  });
  const current = options.find(option => option.id === selected) ?? options[0];
  return {
    item: current?.item,
    picker: <div className="space-y-2">
      <Input label={`搜索${label}（共 ${items?.length ?? 0} 个）`} value={query} change={setQuery} placeholder={hint} />
      {current ? <Picker label={`${label} · 匹配 ${options.length} 个`} options={options} value={current.id} change={setSelected} />
        : <p role="status">没有匹配的{label}，请换个关键词。</p>}
    </div>,
  };
}

const scenarios = {
  undergrad_lab: {
    purpose: "希望申请加入您的课题组，接受本科生科研训练",
    plan: "我想先旁听组会，整理一份文献对照表，列出各篇论文的问题、方法与局限。若有适合本科生的基础任务，我会按组内规范记录过程，每周汇报进展与疑问。",
    ask: "请问近期是否有旁听或参加基础训练的机会？随信附上单页简历和阶段成绩单，供您参考。",
  },
  baoyan_camp: {
    purpose: "计划申请贵院夏令营或预推免，希望在硕士阶段继续深入研究",
    plan: "若有机会进入课题组，我想先梳理代表性工作的研究假设与验证方法，再从一个范围明确的小问题入手，设计对照方案，记录结果和不适用的条件，并在组会上汇报。",
    ask: "请问您建议我优先补充哪些基础知识，或阅读哪些文献？我会遵循学院公布的申请和考核流程，期待在考核期间向您进一步请教。随信附上学术简历、成绩单、排名证明与项目摘要。",
  },
  kaoyan_retest: {
    purpose: "正在准备硕士研究生复试，希望提前了解您的研究方向",
    plan: "我会以学院当年公布的细则为准，认真准备专业笔试、外语听说与综合考核，并结合毕业设计整理研究方法、验证过程及目前的局限，方便在交流时具体说明。",
    ask: "如您方便，能否推荐一两篇适合作为起点的文献？我会遵守学院统一复试和双向选择安排。随信附上个人简历、本科成绩单和项目简介。",
  },
  competition_mentor: {
    purpose: "拟与同学申报大学生创新训练项目，诚邀您担任指导教师",
    plan: "我们计划先完成需求调研与文献梳理，再通过小规模试验验证方案，按申报、中期检查和结项三个节点整理成果。每次请教前，我们会提前发送阶段记录和待讨论的问题。",
    ask: "希望能请您重点指点选题边界和验证方案。若您方便，我们可按您的时间线上或线下汇报十五分钟。随信附上一页项目概要及成员简表。",
  },
};

function EmailStudio({ profile, majorName, skills, templates }: Student & { templates: EmailTemplate[] }) {
  const labs = useRemote("forge-labs", () => api.listLabs());
  const directory = useDirectory(labs.data, "课题组", "导师姓名、学院、研究方向");
  const [scenario, setScenario] = useState<string>(templates[0].id);
  const template = templates.find(t => t.id === scenario)!;
  const script = scenarios[template.id];
  const [external, setExternal] = useState(false);
  const [advisor, setAdvisor] = useState("");
  const [school, setSchool] = useState("");
  const [topic, setTopic] = useState("");
  const [mail, setMail] = useState("");
  const [name, setName] = useState("");
  const [rank, setRank] = useState("");
  const [hours, setHours] = useState("12");
  const [ability, setAbility] = useState<string>();
  const [highlight, setHighlight] = useState(profile.priorAchievements?.join("；") ?? "");
  const [interest, setInterest] = useState("");
  const [extra, setExtra] = useState("");
  const lab = external ? undefined : directory.item;
  const teacher = (external ? advisor : lab?.advisor_name)?.trim() || "【导师姓名】";
  const college = (external ? school : lab?.college)?.trim() || "【院校及学院】";
  const directions = external ? [topic.trim()].filter(Boolean) : lab?.research_directions ?? [];
  const direction = directions[0] || "【研究方向】";
  const required = lab?.required_skills.core_tech ?? [];
  const recipient = (external ? mail : lab?.public_email ?? "").trim();
  const valid = /^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/.test(recipient);
  const grade = grades[profile.grade - 1] ?? "本科";
  const author = name.trim() || "【姓名】";
  const abilities = ability ?? skills.slice(0, 5).join("、");
  const purpose = extra.trim() || script.purpose;
  const subjects = {
    undergrad_lab: `本科生科研训练申请-${majorName}-${grade}-${author}（拟旁听组会）`,
    baoyan_camp: `【夏令营/预推免申请】苏州大学-${majorName}-${author}-拟申请硕士-${direction}`,
    kaoyan_retest: `【考研复试自荐】苏州大学-${majorName}-${author}-报考${college}${direction}`,
    competition_mentor: `【指导教师邀请】大创项目-${direction}-${majorName}/${grade}/${author}`,
  };
  const subject = subjects[template.id];
  const body = [
    `尊敬的${teacher.replace(/老师$|教授$/, "")}老师：`,
    `您好！我是苏州大学${majorName}专业${grade}学生${author}${rank.trim() ? "，" + rank.trim() : ""}。${purpose.replace(/[。！]$/, "")}。`,
    `我关注到您在${college}开展的“${direction}”方向研究。${profile.direction ? "结合我对" + profile.direction + "的兴趣，" : ""}${interest.trim() || "【请补充具体论文或子方向，以及你的理解或疑问】"}`,
    `我的技能基础包括${abilities.trim() || "【已修课程与技能】"}。${highlight.trim() || "【请补充项目中本人承担的任务、方法与结果】"}${required.length ? "针对课题组需要的" + required.slice(0, 2).join("和") + "，我愿意结合具体任务补足短板。" : ""}`,
    `我计划每周投入${hours.trim() || "【时长】"}小时。${script.plan}`,
    script.ask,
    "感谢您拨冗阅读，期待您的指教！\n祝工作顺利！",
    `${author}\n苏州大学 · ${majorName} · ${grade}`,
  ].join("\n\n");
  const length = body.replace(/\s/g, "").length;
  const [min, max] = template.word_range;
  const flags = (subject + body).match(/老板|大佬|稳不稳|保底发论文|包发论文|求收留|随便安排|保证发论文|内定名额|稳进名单|口头承诺|求带飞|海投/g) ?? [];
  const checks = [
    { ok: length >= min && length <= max, text: `正文 ${length} 字，建议 ${min}–${max} 字` },
    { ok: directions.length > 0 && interest.trim().length >= 6, text: "论文或子方向与个人理解" },
    { ok: !!abilities.trim() && !!highlight.trim(), text: "技能与个人项目证据" },
    { ok: !flags.length, text: flags.length ? "请改写：" + flags.join("、") : "未发现冒犯或功利措辞" },
    { ok: !body.includes("【") && Number(hours) > 0 && Number(hours) <= 168, text: "已填写姓名、补齐材料并确认投入时间" },
  ];
  const mailto = `mailto:${recipient}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body.replace(/\n/g, "\r\n"))}`;

  return <div className={columns}>
    <div className={panel}>
      <h2 className="section-title">申请场景与收件人</h2>
      <Picker label="申请场景" options={templates} value={scenario} change={setScenario} />
      <p className={blue}>{template.subtitle}</p>
      <div className={actions} role="group" aria-label="导师来源">
        {["苏大课题组", "自定义校外导师"].map((title, index) =>
          <button key={title} className={external === !!index ? "studio-primary" : "studio-button"}
            aria-pressed={external === !!index} onClick={() => setExternal(!!index)}>{title}</button>)}
      </div>
      {external ? <div className={row}>
        <Input label="导师姓名" value={advisor} change={setAdvisor} />
        <Input label="学校 / 学院" value={school} change={setSchool} />
        <Input label="研究方向" value={topic} change={setTopic} />
        <Input label="导师邮箱（选填）" value={mail} change={setMail} />
      </div> : labs.error ? <Failure message={labs.error} retry={labs.retry} /> : labs.loading ? <Loading /> : directory.picker}
      {lab && <div className={`${inset} space-y-1`}>
        <strong className={blue}>{lab.advisor_name} · {lab.college}</strong>
        <p>研究方向　{directions.join("、")}</p>
        <p>所需技能　{required.join("、")}</p>
        <p className={pine}>公开邮箱　{valid ? recipient : "暂无已核实邮箱"}</p>
      </div>}
      <h2 className="section-title border-t border-stone pt-4">个人材料</h2>
      <div className={row}>
        <Input label="姓名" value={name} change={setName} placeholder="张同学" />
        <Input label="GPA / 排名（选填）" value={rank} change={setRank} placeholder="专业排名前 10%" />
        <Input label="每周可投入（小时）" value={hours} change={setHours} />
        <Input label="课程与技能" value={abilities} change={setAbility} placeholder="请填写实际掌握的技能" />
      </div>
      <Input label="申请意向（选填，可补充学位、初试成绩或赛事）" value={extra} change={setExtra} placeholder={script.purpose} />
      <Field label="项目 / 竞赛亮点"><textarea className={field} rows={3} value={highlight}
        placeholder="我独立承担了什么，采用什么方法，交付了什么？" onChange={event => setHighlight(event.target.value)} /></Field>
      <Field label="具体论文或研究方向与个人理解"><textarea className={field} rows={3} value={interest}
        placeholder={`围绕${direction}，写出读过的论文、方法和一个想追问的问题。`} onChange={event => setInterest(event.target.value)} /></Field>
    </div>
    <div className="min-w-0 space-y-4">
      <div className={panel}>
        <h2 className="section-title">邮件预览</h2>
        <div className={actions}>
          <CopyButton label="复制标题与正文" text={subject + "\n\n" + body} />
          {valid && <a className="studio-primary" href={mailto}><Mail size={16} />唤起邮箱客户端</a>}
        </div>
        <div className="border-y border-stone py-3"><span className={red}>主题　</span><strong>{subject}</strong></div>
        <p className="whitespace-pre-wrap font-serif text-[15px] leading-7">{body}</p>
        <p className="text-xs text-ink-secondary">发送前请替换【】中的内容，并核对称呼、附件和每周投入时间。</p>
      </div>
      <div className={panel}>
        <Score title="套磁红黑避坑体检单" value={checks.filter(check => check.ok).length * 20} />
        <ul>{checks.map(check => <li key={check.text} className={check.ok ? pine : red}>
          {check.ok ? "✓ 已通过" : "△ 待核对"}　{check.text}</li>)}</ul>
        <details className="space-y-2">
          <summary className="cursor-pointer font-semibold">发送前核对 · 附件规范 · 避坑清单</summary>
          <p>{template.subject_pattern}</p>
          <List items={template.must_have_checks} />
          <p className={blue}>{template.attachment_rule}</p>
          <div className={red}><List items={template.red_flags} /></div>
          {(() => {
            try {
              const parsed = new URL(template.source_url);
              if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
              return (
                <a href={parsed.toString()} className="studio-tag inline-flex items-center gap-1" target="_blank" rel="noreferrer">
                  官方来源 · {parsed.hostname}<ExternalLink size={13} />
                </a>
              );
            } catch {
              return null;
            }
          })()}
        </details>
      </div>
    </div>
  </div>;
}

const clusters = {
  engineering_cs: { exam: "engineering", patterns: ["engineering", "research"], example: "单元测试", match: /计算机|软件|人工智能|电子|通信|网络|智能|电气|自动化|机械|工程|车辆|数据|物联网|机器人|光电|集成电路/ },
  science_materials: { exam: "science", patterns: ["research", "data_analytics"], example: "对照实验设计", match: /数[学理]|统计|材料|化学|物理|纳米|能源|高分子|纺织|轻化|环境|金属/ },
  medicine_bio: { exam: "medicine", patterns: ["medicine_lab", "research"], example: "循证检索", match: /医|药|护理|生物|生命|口腔|放射|康复|卫生|食品/ },
  finance_econ_mgmt: { exam: "econ_law", patterns: ["business_ops", "data_analytics"], example: "行业研究", match: /金融|会计|经济|财|管理|工商|贸易|营销|经贸|商务|物流/ },
  law_public_policy: { exam: "econ_law", patterns: ["law_writing", "research"], example: "类案检索", match: /法学|政治|行政|公共管理|社会|政策|党史|马克思|知识产权|国际事务/ },
  humanities_design_edu: { exam: "humanities", patterns: ["humanities_edu", "business_ops"], example: "深度访谈", match: /文|语|艺术|设计|新闻|教育|体育|学前|心理|历史|哲学|传播|音乐|美术|翻译|戏剧|舞蹈|广告|播音/ },
};

type Cluster = keyof typeof clusters;

function inferCluster(major: string): Cluster {
  const priority: Cluster[] = ["medicine_bio", "law_public_policy", "science_materials", "finance_econ_mgmt", "engineering_cs", "humanities_design_edu"];
  return priority.find(key => clusters[key].match.test(major)) ?? "engineering_cs";
}

function keywordsIn(text: string, keywords: string[]) {
  const normalized = text.toLowerCase().replace(/\s/g, "");
  return keywords.filter(keyword => normalized.includes(keyword.toLowerCase().replace(/\s/g, "")));
}

const numberEvidence = /\d+(?:[.,]\d+)?\s*(?:%|％|倍|万|千|人|例|份|条|个|项|组|次|分|页|篇|篇次|场|天|小时|秒|元|家|套|件|ms|秒钟|gb|mb|qps)|[一二三四五六七八九十百千万]+倍|(?:提升|增加|提高|下降|减少|节省|缩短|增长|降至|达到|从|由|样本量|覆盖率|准确率|营收|成本|时延|耗时|效率|转化率|满意度|得分|排名|规模|指标)\s*[:：约为至了]?\s*\d/i;
const resultWords = /实现|提升|降低|降至|提高|增加|减少|缩短|节省|增长|扩大|达成|达到|覆盖|交付|产出|通过|获得|获奖|落地|完成|上线|降幅|准确率|成本|时延|效率|改善|结果|最终|result|improv|reduc|achiev/i;

function ResumeStudio({ rules, majorName, skills }: Student & { rules: ResumeRules }) {
  const outlets = useRemote("forge-outlets", () => api.listOutlets());
  const directory = useDirectory(outlets.data, "岗位", "岗位名称、类别或技能");
  const [cluster, setCluster] = useState<Cluster>(() => inferCluster(majorName));
  const [draft, setDraft] = useState("");
  const domain = rules.domain_keywords[cluster];
  const config = clusters[cluster];
  const role = directory.item;
  const terms = Array.from(new Set([...(role?.must_have_skills ?? []), ...domain.core_keywords]));
  const matched = keywordsIn([draft, ...skills].join("\n"), terms);
  const missed = terms.filter(term => !matched.includes(term));
  const weak = rules.weak_verbs.filter(verb => draft.includes(verb.weak));
  const quantified = numberEvidence.test(draft);
  const star = [
    { title: "S 情境", ok: /针对|面对|背景|由于|情境|期间|项目中|为解决|痛点|在.+中|现状|瓶颈|问题|场景|挑战/.test(draft), hint: "交代背景或痛点" },
    { title: "T 任务", ok: /目标|需[要求]|旨在|负责|承担|任务|以期|为了|我主导|我牵头|职责|我的工作/.test(draft), hint: "写清个人目标与边界" },
    { title: "A 行动", ok: /设计|搭建|分析|构建|开发|部署|重构|引入|通过|采用|使用|基于|主导|撰写|制定|调研|组织|建立|协调|检索|验证|实施|独立/.test(draft), hint: "说明方法和关键动作" },
    { title: "R 量化结果", ok: quantified && resultWords.test(draft), hint: "补充指标、基线和结果" },
  ];
  function example() {
    const method = role?.must_have_skills[0] || domain.core_keywords[0];
    setDraft(`针对课题组资料分散、复核耗时的问题，我负责了流程改进，目标是缩短复核时间。我参与了${config.example}，采用${method}搭建验证流程，覆盖 120 条记录，将单次复核耗时从 30 分钟缩短到 12 分钟。`);
  }

  return <div className={columns}>
    <div className="min-w-0 space-y-4">
      <div className={panel}>
        <h2 className="section-title">目标岗位与经历</h2>
        <Picker label="专业集群" value={cluster} change={id => setCluster(id as Cluster)}
          options={Object.entries(rules.domain_keywords).map(([id, item]) => ({ id, title: item.label }))} />
        {outlets.error ? <Failure message={outlets.error} retry={outlets.retry} /> : outlets.loading ? <Loading /> : directory.picker}
        <button className="studio-button" onClick={example}>填入示例草稿体验诊断</button>
        <Field label="项目 / 实习 / 竞赛经历">
          <textarea rows={6} className={field} value={draft} onChange={event => setDraft(event.target.value)}
            placeholder="粘贴一段简历原文，实时检查关键词、动词和量化证据。" />
        </Field>
        <p className="text-xs text-ink-muted">示例数据仅供练习。请用自己的贡献与可核实数据替换。</p>
      </div>
      <div className={panel}>
        <h2 className="section-title">量化表达与项目模板</h2>
        {rules.quant_patterns.filter(pattern => [...config.patterns, "competitions"].includes(pattern.domain)).map(pattern =>
          <details key={pattern.domain} className="space-y-2 border-b border-stone pb-3">
            <summary className={`cursor-pointer font-medium ${blue}`}>{pattern.label}</summary>
            <p>{pattern.formula}</p><p>{pattern.example_template}</p>
            <p className="text-ink-muted">{pattern.metric_hints.join(" · ")}</p>
          </details>)}
        {domain.project_templates.map((text, index) => <div key={text} className="space-y-2">
          <p>{text}</p><CopyButton text={text} label={`复制项目模板 ${index + 1}`} />
        </div>)}
      </div>
    </div>
    <div className="min-w-0 space-y-4">
      <div className={panel}>
        <Score title="岗位能力命中率" value={Math.round(100 * matched.length / terms.length)} />
        <p className="text-xs text-ink-muted">简历与个人技能共命中 {matched.length} / {terms.length} 个去重关键词 · 岗位必备技能与专业核心词等权计分</p>
        <h3 className={`font-semibold ${pine}`}>✅ 已命中核心词</h3>
        <div className={actions}>{matched.length ? matched.map(word => <span key={word} className="studio-tag bg-pine-soft text-pine">{word}</span>) : "暂无命中"}</div>
        <h3 className={`font-semibold ${blue}`}>🎯 建议补充高价值词</h3>
        <div className={actions}>{missed.map(word => <span key={word} className="studio-tag studio-tag-neutral">{word}</span>)}</div>
      </div>
      <div className={panel}>
        <h2 className="section-title">STAR 四要素体检</h2>
        <div className={row}>{star.map(item => <div key={item.title} className={inset}>
          <strong className={item.ok ? pine : red}>{item.title}　{item.ok ? "✓" : "待补"}</strong>
          {!item.ok && <p>{item.hint}</p>}
        </div>)}</div>
        {!quantified && <p className={red}>缺少量化证据。可补充前后变化、百分比、倍数或样本规模。</p>}
      </div>
      <div className={panel}>
        <h2 className="section-title">弱动词揪错与强动词替换 · {weak.length} 处用词</h2>
        {!weak.length && <p>{draft ? "未发现词库中的弱动词。" : "输入经历后，将逐项匹配弱动词。"}</p>}
        {weak.map(verb => <div key={verb.weak} className="border-t border-stone pt-3">
          <mark className="bg-dongwu-soft font-semibold text-dongwu">{verb.weak}</mark> → <strong className={pine}>{verb.better.join(" / ")}</strong>
          <p>{verb.reason}</p>
        </div>)}
      </div>
    </div>
  </div>;
}

const disciplines = [
  { id: "all", title: "全部学科" }, { id: "engineering", title: "工科与信息" },
  { id: "science", title: "理学与材料" }, { id: "medicine", title: "医学与生科" },
  { id: "econ_law", title: "经管与法政" }, { id: "humanities", title: "人文与艺术教育" },
];

function questionSet(track: Track, discipline: string) {
  const general = track.questions.filter(q => q.discipline === "general");
  const relevant = track.questions.filter(q => q.discipline === discipline);
  const pool = discipline === "all" ? track.questions : [...relevant, ...general];
  const opening = general.find(q => q.difficulty === "基础") ?? pool[0];
  const ranks = ["基础", "追问", "高压"];
  const chosen = new Set<Question>([opening, ...relevant]);
  // Include a discipline question even if the track opens with several general questions.
  if (discipline === "all") {
    const specialist = pool.find(q => q.discipline !== "general");
    if (specialist) chosen.add(specialist);
  }
  for (const level of ["高压", "追问"]) {
    const candidate = pool.find(q => q.difficulty === level);
    if (candidate) chosen.add(candidate);
  }
  for (const q of pool) {
    if (chosen.size >= 5) break;
    chosen.add(q);
  }
  return Array.from(chosen).sort((a, b) => ranks.indexOf(a.difficulty) - ranks.indexOf(b.difficulty));
}

function evaluate(question: Question, answer: string) {
  const hits = keywordsIn(answer, question.good_keywords);
  const logic = [
    /首先|第一|背景|面对|针对|我认为|我的观点|起初|问题|目标|因为|first|my major|because/i,
    /其次|第二|然后|通过|采用|因此|具体|方法|一方面|行动|步骤|设计|负责|分析|then|by |used/i,
    /最后|第三|结果|所以|最终|综上|反思|局限|总结|结论|下一步|复盘|finally|result|therefore/i,
  ].filter(pattern => pattern.test(answer)).length;
  const evidence = [
    numberEvidence.test(answer),
    /例如|比如|案例|项目|实验|实习|调研|课程|举例|project|example|experiment/i.test(answer),
    /我(?:本人|曾|独立|主导|负责|提出|设计|会|用|选择|先|将)|验证|对照|数据|记录|报告|证据|证明|I (?:led|built|verified|designed)/i.test(answer),
  ].filter(Boolean).length;
  // Pitfalls describe behaviors. Match quoted phrases and literal fragments, then show all cautions for review.
  const signals = question.pitfalls.flatMap(pitfall => {
    const quotes = Array.from(pitfall.matchAll(/“([^”]+)”/g), match => match[1]);
    const phrases = keywordsIn(answer, [...quotes, pitfall]);
    if (phrases.length) return phrases.filter(phrase => phrase !== "我们" || !/我(?!们)/.test(answer));
    // Catch unquoted warnings when the answer repeats a substantial phrase.
    const fragments = pitfall.match(/[\u4e00-\u9fff]{5,}/g) ?? [];
    for (const fragment of fragments) {
      for (let i = 0; i <= fragment.length - 5; i++) {
        const phrase = fragment.slice(i, i + 5);
        if (answer.includes(phrase)) return [phrase];
      }
    }
    return [];
  });
  const risks = Array.from(new Set([...signals, ...(answer.match(/随便|一概不|不知道|肯定能|绝对没问题|凑数据|编数据/g) ?? [])]));
  const substantive = answer.replace(/\s/g, "").length >= 15;
  const dimensions = [
    { title: "逻辑框架", score: Math.round(logic * 25 / 3), note: `识别到 ${logic}/3 段线索，依次交代问题、行动与结论。` },
    { title: "专业关键词命中率", score: Math.round(25 * hits.length / question.good_keywords.length),
      note: `命中 ${hits.length}/${question.good_keywords.length}（${Math.round(100 * hits.length / question.good_keywords.length)}%）　${hits.join("、")}` },
    { title: "证据具体度", score: Math.round(evidence * 25 / 3), note: `识别到 ${evidence}/3 类证据线索：数据、实例、个人行动或验证。` },
    { title: "避坑检查", score: substantive ? Math.max(0, 25 - risks.length * 10) : 0,
      note: risks.length ? `请结合上下文复核“${risks.join("、")}”。` : substantive ? "未命中风险措辞，请对照下方扣分点自查。" : "回答不足 15 字，请展开说明。" },
  ];
  return { question, answer, dimensions, score: dimensions.reduce((sum, d) => sum + d.score, 0) };
}

type Round = ReturnType<typeof evaluate>;

function Timer({ active }: { active: boolean }) {
  const [remaining, setRemaining] = useState(90000);
  const [deadline, setDeadline] = useState<number>();
  useEffect(() => {
    if (!deadline) return;
    function tick() {
      const left = Math.max(0, deadline! - Date.now());
      setRemaining(left);
      if (left === 0) setDeadline(undefined);
    }
    tick();
    if (!active) {
      setDeadline(undefined);
      return;
    }
    const interval = window.setInterval(tick, 200);
    return () => window.clearInterval(interval);
  }, [deadline, active]);

  return <div className={actions}>
    <Clock3 size={17} />
    <strong className={`tabular-nums ${remaining <= 15000 ? red : blue}`}>90 秒回答计时器 · {Math.ceil(remaining / 1000)} 秒</strong>
    <button className="studio-button" disabled={!remaining} onClick={() => {
      if (deadline) setRemaining(Math.max(0, deadline - Date.now()));
      setDeadline(deadline ? undefined : Date.now() + remaining);
    }}>{deadline ? "暂停" : remaining === 90000 ? "开始" : "继续"}</button>
    <button className="studio-button" onClick={() => { setDeadline(undefined); setRemaining(90000); }}><RotateCcw size={14} />重置</button>
    {!remaining && <span role="status" className={red}>时间到，可继续答题。</span>}
  </div>;
}

function Guidance({ question }: { question: Question }) {
  return <div className={`${inset} space-y-2`}>
    <h3 className={`font-semibold ${pine}`}>高分框架</h3>
    <p>{question.high_score_framework}</p>
    <h3 className="font-semibold">评分点</h3>
    <List items={question.scoring_points} />
    <p className={blue}>专业关键词　{question.good_keywords.join(" · ")}</p>
    <div className={red}><h3 className="font-semibold">易失分点</h3><List items={question.pitfalls} /></div>
  </div>;
}

function Report({ rounds, context }: { rounds: Round[]; context: string }) {
  const average = Math.round(rounds.reduce((sum, round) => sum + round.score, 0) / rounds.length);
  const best = rounds.reduce((a, b) => a.score >= b.score ? a : b);
  const weakest = rounds.reduce((a, b) => a.score <= b.score ? a : b);
  const title = "《东吴模拟面试复盘成绩单》";
  const summary = `已完成 ${rounds.length}/5 轮 · 平均 ${average} 分`;
  const strengths = `最强题 · ${best.score} 分　${best.question.question}`;
  const focus = `最弱题 · ${weakest.score} 分　${weakest.question.question}`;
  const notes = [title, context, summary, strengths, focus,
    ...rounds.map(({ question, answer, dimensions, score }, i) => [
      `第 ${i + 1} 题（${score} 分）　${question.question}`,
      "高压追问　" + question.follow_up, "我的回答　" + answer,
      ...dimensions.map(d => `${d.title} ${d.score}/25　${d.note}`),
      "高分框架　" + question.high_score_framework, "评分点　" + question.scoring_points.join("；"),
      "专业关键词　" + question.good_keywords.join("、"), "易失分点　" + question.pitfalls.join("；"),
    ].join("\n")),
  ].join("\n\n");

  return <div className={panel}>
    <h2 className="section-title">{title}</h2>
    <p className={`font-semibold ${pine}`}>{summary}</p>
    <p>{strengths}</p><p>{focus}</p>
    <CopyButton text={notes} label="复制完整复盘笔记" />
    {rounds.map(({ question, answer, score }) => <details key={question.id}>
      <summary className="cursor-pointer">{score} 分 · {question.question}</summary>
      <p className="my-2 whitespace-pre-wrap">{answer}</p>
      <Guidance question={question} />
    </details>)}
  </div>;
}

function InterviewStudio({ profile, majorName, tracks, active }: Student & { tracks: Track[]; active: boolean }) {
  const preferred = profile.goals.includes("civil_service") ? "civil_service" : profile.goals.includes("postgrad_exam")
    ? "kaoyan" : profile.goals.includes("direct_employment") ? "campus_hire" : "baoyan";
  const [trackId, setTrack] = useState(preferred);
  const track = tracks.find(t => t.id === trackId) ?? tracks[0];
  const [personaId, setPersona] = useState("");
  const persona = track.interviewer_personas.find(p => p.id === personaId) ?? track.interviewer_personas[0];
  const [discipline, setDiscipline] = useState(clusters[inferCluster(majorName)].exam);
  const [started, setStarted] = useState(false);
  const [rounds, setRounds] = useState<Round[]>([]);
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState("");
  const [follow, setFollow] = useState(false);
  const [hint, setHint] = useState(false);
  const questions = questionSet(track, discipline);
  const current = questions[index];
  const result = rounds[index];
  const done = rounds.length === 5;

  function advance(next: number) {
    setIndex(next);
    setAnswer("");
    setFollow(false);
    setHint(false);
  }

  function restart() {
    setStarted(false);
    setRounds([]);
    advance(0);
  }

  return <div className="space-y-4">
    <div className={panel}>
      <fieldset disabled={started} className="grid gap-3 md:grid-cols-3">
        <Picker label="考场" options={tracks} value={track.id} change={id => { setTrack(id); setPersona(""); }} />
        <Picker label="面试官" options={track.interviewer_personas.map(p => ({ id: p.id, title: p.name }))}
          value={persona.id} change={setPersona} />
        <Picker label="学科筛选" options={disciplines} value={discipline} change={setDiscipline} />
      </fieldset>
      <div className={`${inset} space-y-2 border-l-4 border-l-pine`}>
        <h2 className={`font-serif text-lg font-bold ${pine}`}>{persona.name}</h2>
        <p>{persona.opening}</p><p className="text-xs text-ink-secondary">{persona.style_note}</p>
      </div>
      {started && <button className="studio-button" onClick={() => {
        if (done || window.confirm("重新开场会清空本次答题与复盘，确认重开？")) restart();
      }}><RotateCcw size={15} />重新开场</button>}
    </div>
    <div className={columns}>
      <div className={panel}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="section-title">第 {index + 1}/5 题</h2>
          <span className={`studio-tag ${current.difficulty === "高压" ? "bg-dongwu-soft text-dongwu" : "bg-ginkgo-soft text-ginkgo"}`}>{current.difficulty}</span>
        </div>
        <p className="font-serif text-lg font-semibold leading-8">{current.question}</p>
        <button className="studio-button" aria-expanded={follow} onClick={() => setFollow(!follow)}>{follow ? "收起" : "揭晓"}高压追问</button>
        {follow && <p className={`${inset} ${red}`}>{current.follow_up}</p>}
        {!result && <Timer key={track.id + discipline + persona.id + current.id} active={active} />}
        <Field label="我的回答"><textarea className={field} rows={7} readOnly={!!result} placeholder="用具体经历回答，说明你的判断依据和可验证结果。"
          value={answer} onChange={event => {
            setAnswer(event.target.value);
            if (!rounds.length) setStarted(!!event.target.value.trim());
          }} /></Field>
        <div className={actions}>
          {!result && <>
            <button className="studio-primary" disabled={!answer.trim()} onClick={() => setRounds([...rounds, evaluate(current, answer.trim())])}>提交回答</button>
            <button className="studio-button" aria-expanded={hint} disabled={!answer.trim()} onClick={() => setHint(!hint)}>{hint ? "收起答题思路卡" : "看答题思路卡"}</button>
          </>}
          {result && !done && <button className="studio-primary" onClick={() => advance(index + 1)}>下一题</button>}
          {done && <strong className={pine}>五轮面试已完成</strong>}
        </div>
        {(hint || result) && <Guidance question={current} />}
      </div>
      <div className="min-w-0 space-y-4">
        <div className={panel} aria-live="polite">
          {result ? <>
            <Score title="本轮结构化评估" value={result.score} />
            {result.dimensions.map(d => <div key={d.title} className="border-t border-stone pt-3">
              <h3 className={`flex justify-between font-semibold ${blue}`}>{d.title}<span>{d.score}/25</span></h3>
              <p>{d.note}</p>
            </div>)}
          </> : <>
            <h2 className="section-title">本轮评估标准</h2>
            <p>逻辑框架、专业关键词命中率、证据具体度、避坑检查各占 25 分。提交后可对照题库的高分框架和评分点复盘。</p>
          </>}
        </div>
        {!!rounds.length && <Report rounds={rounds} context={track.title + " · " + persona.name} />}
      </div>
    </div>
  </div>;
}
