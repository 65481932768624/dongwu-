import type {
  ActionRoadmapItem, AdvisorChatResponse, CompetitionItem, DirectionItem, GraduateProgramItem,
  OutletItem, PolicyCard, SupplementResponseItem, YrdCompanyItem,
} from "@/types/api";
import type { AdvisorCatalog } from "@/types/advisorCatalog";
import type { understandQuery } from "./staticIntent";
import { catalogMajorRank, includesTerm, majorFit, searchKey } from "./matching";
import { safeSourceUrl } from "./privacy";

type Signals = ReturnType<typeof understandQuery>;

export function suitableOutlet(row: OutletItem, avoid: string[]) {
  if (avoid.includes("no_high_ai_risk") && row.ai_impact_warning?.risk_level === "高冲击预警") return false;
  if (avoid.includes("no_hardware") && /硬件|单片机|嵌入式|FPGA|电路|芯片|半导体/.test(row.title + row.category)) return false;
  return !(avoid.includes("no_heavy_coding") && /开发|程序员|算法工程|前端|后端|软件工程|架构师|编程|全栈|系统工程/.test(row.title));
}

export function catalogReply(data: AdvisorCatalog, majorId: string, signals: Signals, report = false, goals: string[] = []) {
  const { positive: message, modules } = signals;
  const lines: string[] = [], cards: PolicyCard[] = [];
  const links: NonNullable<AdvisorChatResponse["module_links"]> = [], citations: AdvisorChatResponse["cited_sources"] = [];
  let companies: YrdCompanyItem[] = [], programs: GraduateProgramItem[] = [], outlets: OutletItem[] = [];
  const majors = data.majors_catalog.majors;
  const major = data.major_plans[majorId] ?? majors.find((row) => row.major_id === majorId);
  const major_id = major ? majorId : "";
  const fit = catalogMajorRank(major_id, majors, major?.major_name);
  const playbookId = data.career_playbooks?.major_to_playbook_map[major_id];
  const playbook = report || modules.includes("career_playbooks")
    ? data.career_playbooks?.playbooks.find((row) => row.playbook_id === playbookId) ?? null : null;
  const city = message.match(/苏州(?!大学)|上海|杭州|南京|无锡|宁波|合肥|常州|南通/g)?.find((name) =>
    data.yrd_companies?.some((row) => row.city === name)) ?? (message.includes("园区") ? "苏州" : "");

  function link(module: string, label: string, path: string, filters: Record<string, string> = {}) {
    const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value)).toString();
    links.push({ module, label, url: "/api/v1/" + path + (query ? "?" + query : "") });
  }
  function cite(title: string, source: {source_url: string; confidence_status: string; collected_at?: string}) {
    if (safeSourceUrl(source.source_url).url) citations.push({ title, url: source.source_url,
      status: source.confidence_status, collected_at: source.collected_at ?? "" });
  }
  if (signals.tabs.includes("opc_startup")) {
    const section = message.includes("休学创业") ? "campus_startup_support" : "suzhou_opc_and_city_policies";
    const card = data.advisor.startup_cards?.find((row) => row.policy_section_id === section);
    if (card) {
      lines.push(card.summary);
      cards.push(card);
      cite(card.title, card);
      link("opc_startup", "校内创业与苏州 OPC 一人公司", "policies");
    }
  }
  if (data.graduate_programs && (modules.includes("graduate_programs") || new RegExp(data.advisor.supplement_rules.grad).test(message)
    || goals.some((g) => ["postgrad_exam", "postgrad_recommend"].includes(g)))) {
    const exam = message.includes("408");
    const rows = data.graduate_programs.programs.filter((row) => !exam || row.uses_national_408)
      .sort((a, b) => fit(b.related_undergrad_majors) - fit(a.related_undergrad_majors));
    if (message.includes("跨考法硕")) rows.sort((a, b) => Number(b.program_name.includes("非法学")) - Number(a.program_name.includes("非法学")));
    else if (message.includes("跨考计算机")) rows.sort((a, b) => Number(b.uses_national_408) - Number(a.uses_national_408));
    programs = rows.slice(0, 3);
    if (modules.includes("graduate_programs")) {
      const names = programs.map((row) => row.college + " · " + row.program_name).join("、");
      lines.push(`苏大研究生招生目录收录 ${rows.length} 个${exam ? "考 408 的" : ""}硕士专业方向。` +
        (names ? `可先对照这些方向的初试科目和跨考条件：${names}。` : "可查看其他考试科目。"));
      rows.slice(0, 2).forEach((row) => cite(row.program_name, row));
    }
    link("graduate_programs", "苏大研究生招生专业全库", "graduate-programs", { major_id, uses_408: exam ? "true" : "" });
  }
  if (data.yrd_companies?.length && (report || modules.includes("yrd_companies") || city && message.includes("实习"))) {
    const score = (row: YrdCompanyItem) => fit(row.suited_majors) ||
      Number(Boolean(playbookId && row.discipline_clusters.some((id) => searchKey(id) === searchKey(playbookId))));
    const rows = data.yrd_companies.filter((row) => !city || row.city === city).sort((a, b) => score(b) - score(a));
    companies = rows.slice(0, 4);
    if (modules.includes("yrd_companies")) {
      const examples = rows.slice(0, 3).map((row) => `${row.company_name}（${row.city}）`).join("、");
      lines.push(`${city || "江浙沪"}实习企业库有 ${rows.length} 家企业。可从 ${examples} 的官方招聘入口核对实习岗位和投递时间。`);
      rows.slice(0, 2).forEach((row) => cite(row.company_name, row));
    }
    link("yrd_companies", "江浙沪优质实习企业库", "companies", { major_id, city });
  }
  if (data.career_playbooks && (report || modules.includes("career_playbooks"))) {
    if (modules.includes("career_playbooks")) {
      if (playbook) {
        lines.push(`你的专业对应「${playbook.title}」。可以先按这条路线准备：${playbook.subtitle}。`);
        cite(playbook.title, playbook);
      } else {
        lines.push(`分学科求职攻略提供 ${data.career_playbooks.playbooks.length} 条路线，可按行业门槛、实习节奏和作品要求对照。`);
        cite("分学科求职攻略", data.career_playbooks);
      }
    }
    link("career_playbooks", "分学科求职攻略", "career-playbooks", { major_id });
  }
  if ((modules.includes("ai_risk") || signals.excludedTags.includes("no_high_ai_risk")) && data.outlets.length) {
    const risk = signals.excludedTags.includes("no_high_ai_risk") ? "低冲击高壁垒" :
      ["高冲击预警", "中度重构", "低冲击高壁垒"].find((value) => message.includes(value)) ?? "";
    const score = (row: OutletItem) => major ? majorFit(row.related_majors, major_id, major.major_name) : 0;
    outlets = data.outlets.filter((row) => row.ai_impact_warning && (!risk || row.ai_impact_warning.risk_level === risk))
      .sort((a, b) => Number(message.includes(searchKey(b.title))) - Number(message.includes(searchKey(a.title))) ||
        score(b) - score(a)).slice(0, 3);
    if (modules.includes("ai_risk")) for (const row of outlets) {
      const warning = row.ai_impact_warning!;
      lines.push(`「${row.title}」为${warning.risk_level}（${warning.risk_score}/5）。${warning.fresh_grad_action}`);
      cite(row.title, row);
    }
    link("ai_risk", "岗位 AI 冲击预警", "outlets", { ai_risk: risk, prioritize_major_id: major_id });
  }
  if (/纠结|犹豫|还是|两难|选哪|辩论台|要不要考研/.test(message)) link("play_debates", "人生十字路口辩论台", "experiences", { tab: "debates" });
  return {
    reply: lines.join("\n"), cited_sources: citations, policy_cards: cards, recommended_outlets: outlets,
    module_links: links, matched_companies: companies, matched_graduate_programs: programs, matched_playbook: playbook,
  };
}


interface Recommendations {
  grade: number; major: string; note: string; context: string; hours: string; pace: string; level: string;
  known: string[]; signals: Signals; directions: DirectionItem[]; outlets: OutletItem[];
  competitions: CompetitionItem[]; policies: PolicyCard[]; report?: boolean; plan?: boolean;
}

function situationResponses(data: AdvisorCatalog, { note, context, major, directions: [direction], outlets: [outlet] }: Recommendations): SupplementResponseItem[] {
  const ranked: { priority: number; count: number; length: number; item: SupplementResponseItem }[] = [];
  for (const { trigger_phrases, ...play } of data.intent_taxonomy?.supplement_situation_playbooks ?? []) {
    const pattern = data.advisor.supplement_rules.situations[play.playbook_id];
    for (const priority of [0, 1]) {
      const text = priority === 0 ? note : context;
      const value = searchKey(text);
      const terms = trigger_phrases.filter((word) => includesTerm(searchKey(word), value)).sort((a, b) => b.length - a.length);
      const keyword = terms.length ? searchKey(terms[0]) : pattern && new RegExp(pattern).exec(value)?.[0];
      if (!keyword) continue;
      const cue = text.split(/[,，。；;!！?？\n]/).find((part) => searchKey(part).includes(keyword))?.trim() ?? keyword;
      ranked.push({ priority, count: terms.length, length: keyword.length, item: { ...play, user_cue: Array.from(cue).slice(0, 100).join("") } });
      break;
    }
  }
  if (ranked.length) return ranked.sort((a, b) => a.priority - b.priority || b.count - a.count || b.length - a.length)
    .slice(0, 3).map(({ item }) => item);
  if (!note) return [];
  const cue = Array.from(note.replace(/\[(?:已脱敏[^\]]*|相关内容已隐藏)\]/g, "").replace(/^[ ，,。；;\n]+|[ ，,。；;\n]+$/g, "")).slice(-100).join("") || "个人情况已脱敏";
  const subject = direction?.name || major || "本专业";
  const task = direction?.what_to_do[0] ?? "整理一份课程作业，写下方法、结果和遇到的问题。";
  const checkpoint = outlet ? `对照「${outlet.title}」的必备技能` : "对照培养方案的核心课程";
  return [{
    playbook_id: "custom_note_synthesis", topic: "你的补充与下一步", user_cue: cue,
    diagnosis_angle: `你提到「${cue}」。先从「${subject}」中选一个能验证这个想法的小任务。`,
    concrete_advice: `${task} 完成后${checkpoint}，记下一个优势和一个需要补齐的环节。`,
    immediate_step: `本周用 30 分钟把「${cue}」写成一个可核对的问题，再用 30 分钟收集一份课堂或项目证据。`,
    recommended_module: direction ? "directions" : "courses",
  }];
}

export function enrich(data: AdvisorCatalog, catalog: ReturnType<typeof catalogReply>, options: Recommendations) {
  const { grade, major, context, hours, pace, level, known, signals, directions: [direction], outlets: [outlet],
    competitions, policies, report, plan } = options;
  const responses = situationResponses(data, options);
  const { matched_graduate_programs: programs, matched_companies: companies, module_links, matched_playbook } = catalog;
  let subject = direction?.name || outlet?.title || major || "本专业";
  if (competitions.length && signals.competitions.length) subject = competitions[0].name;
  else if (programs.length && !direction) subject = programs[0].program_name;
  else if (companies.length && !direction && !outlet) subject = companies[0].short_name + "的实习要求";
  const budget = "每周 " + (hours || "先试 3 小时");
  const blocks = pace === "先稳住课程与绩点" ? "一次 30 分钟" : ({
    "3 小时以内": "两次 30 分钟", "3–6 小时": "两次 60 分钟", "7–12 小时": "三次 90 分钟", "12 小时以上": "四次 90 分钟",
  }[hours] ?? "两次 45 分钟");
  const start = level === "零基础" || !known.length ? "跟做一个入门示例" : `用${known[0]}做一次小练习`;
  let deliverable = grade <= 2 ? "一份可复现的练习记录" : "一份可用于申请的作品和复盘";
  if (pace === "想加速探索" && hours && hours !== "3 小时以内") deliverable += "，并请同伴做一次评审";
  let watch = policies[0]?.title ?? "必修学分和考试周";
  if (policies.some((p) => p.policy_tab === "military_service")) watch = "征兵报名与学籍保留手续";
  else if (responses[0]?.playbook_id === "failed_course_gpa_recovery") watch = "补考、重修与先修依赖";
  const gradeLabel = ["大一", "大二", "大三", "大四", "大五"][grade - 1];
  const roadmap: ActionRoadmapItem[] = report || plan || hours ? [
    { horizon: "本周起步", time_budget: budget, title: `试做「${subject}」`,
      detail: `安排${blocks}，${start}。写下一个卡点，预留其余时间给课业。` },
    { horizon: "本月交付", time_budget: budget, title: "留下可验证的成果",
      detail: `围绕「${subject}」完成${deliverable}。每周末记录进度和下一步。` },
    { horizon: "本学期主攻", time_budget: budget, title: `${gradeLabel} · ${pace || "按部就班"}`,
      detail: data.advisor.interview.stage_advice[grade - 1] + (outlet ? `对照「${outlet.title}」检查作品里的技能证据。` : "") },
    { horizon: "关键红线盯防", time_budget: "从预算中留出 15 分钟复核", title: watch,
      detail: "按当年校院通知核对资格、材料和截止日。遇到考试周先保核心课，暂停新增任务。" },
  ] : [];
  const trace = [
    "画像解析：" + [gradeLabel, major, pace, hours ? budget : "", level].filter(Boolean).join(" · "),
    `自由补充识别：${responses.length} 条回应，${signals.excludedTags.length} 项规避偏好。`,
    `检索范围：${data.directions.directions.length} 方向 / ${data.outlets.length} 岗位 / ${data.labs.length} 课题组 / ` +
      `${data.competitions.length} 竞赛 / ${data.yrd_companies?.length ?? 0} 企业 / ${data.graduate_programs?.programs.length ?? 0} 研招。`,
  ];
  if (direction) trace.push(`方向匹配：结合专业、兴趣词和排除偏好，首选「${direction.name}」。`);
  if (companies.length) trace.push(`企业匹配：按专业相关度排序，首个结果位于${companies[0].city}。`);
  if (programs.length) trace.push("研招匹配：按本科专业相关度排序" + (signals.positive.includes("408") ? "，限定全国统考 408。" : "。"));
  return { module_links, matched_playbook, matched_companies: companies, matched_graduate_programs: programs,
    supplement_responses: responses, action_roadmap: roadmap, reasoning_trace: trace };
}

export function diagnosisDetail(extra: ReturnType<typeof enrich>, known: string[], pace: string) {
  const lines = [];
  const { supplement_responses: [item], action_roadmap: [start], matched_companies: [company], matched_graduate_programs: [program] } = extra;
  if (known.length) lines.push("你已经掌握" + known.slice(0, 3).join("、") + "，先用现有技能做出第一版，再根据能力差距补课。");
  if (item) lines.push(`针对你补充的「${item.user_cue}」：${item.immediate_step}`);
  lines.push(`按「${pace || "按部就班"}」的节奏，${start.time_budget}。${start.detail}`);
  if (company) lines.push(`实习可从${company.city}的${company.short_name}开始，先在官方招聘入口核对岗位、地点和开放时间。`);
  if (program) {
    const exam = program.uses_national_408 ? "考 408" : "不考 408";
    lines.push(`升学可对照${program.college}的「${program.program_name}」，目录标注${exam}，数学要求为${program.math_level}。以当年招生简章为准。`);
  }
  return lines.join("\n");
}
