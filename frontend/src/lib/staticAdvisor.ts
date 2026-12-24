import opening from "./interviewOpening.json";
import type {
  AdvisorChatRequest, AdvisorChatResponse, CompetitionItem, DirectionDetailResponse, DirectionItem,
  AdvisorIntake, AdvisorInterviewRequest, AdvisorInterviewResponse, AllMajorsCatalogResponse,
  DirectionsCatalogResponse, LabItem, MajorPlan, OutletItem, OutletFilters, PolicyCard, PolicyTab, Provenance, IntentTaxonomy,
} from "@/types/api";
import { safeSourceUrl, safeStudentText } from "./privacy";

import { exclusionPenalty, freshGradReference, includesTerm, majorFit, matchLabs, matchesMajor, outletMatchesFilters, outletSkills, rankDirectionsForMajor, searchKey, skillTokens, unique } from "./matching";
import { statedSkills, understandQuery, type ExcludedCareerFilters } from "./staticIntent";
export { matchesMajor, searchKey } from "./matching";

interface IndexedPolicy extends PolicyCard {
  name: string;
  aliases: string[];
  search_text: string;
  collected_at: string;
  stale_warning: boolean;
}

export interface AdvisorIndex {
  direction_aliases: Record<string, string[]>;
  competition_aliases?: Record<string, string[]>;
  competition_editions?: Record<string, string>;
  competition_shortcuts?: Record<string, string[]>;
  policy_patterns?: Partial<Record<PolicyTab, string>>;
  lab_skill_aliases: Record<string, string[]>;
  policies: IndexedPolicy[];
  policy_terms: Partial<Record<PolicyTab, string[]>>;
  word_stop: string[];
  undecided_pattern: string;
  follow_up_pattern: string;
  policy_cue_pattern: string;
  direction_cue_pattern: string;
  profile_intro_pattern: string;
  career_cue_pattern: string;
  interview: {
    skill_buckets_by_major?: Record<string, string>;
    academic_paces?: string[];
    weekly_hours?: string[];
    special_concerns?: string[];
    goals: Record<string, string[]>;
    interests: string[];
    levels: string[];
    questions: string[];
    stage_advice: string[];
    goal_revision_pattern: string;
    level_pattern: string;
    policy_terms: Record<string, string[]>;
    policy_cards: (PolicyCard & { topic: string })[];
  };
}

export interface AdvisorCatalog {
  advisor: AdvisorIndex;
  intent_taxonomy?: IntentTaxonomy;
  directions: DirectionsCatalogResponse;
  direction_matches: Record<string, { labs: string[]; competitions: string[]; outlets: string[] }>;
  labs: LabItem[];
  competitions: CompetitionItem[];
  outlets: OutletItem[];
  major_plans: Record<string, MajorPlan>;
  majors_catalog: AllMajorsCatalogResponse;
}

export function filterDirections(data: AdvisorCatalog, group = "", q = ""): DirectionsCatalogResponse {
  const query = searchKey(q);
  const directions = data.directions.directions.filter((row) => (!group || searchKey(group) === searchKey(row.domain_group)) &&
    [row.name, row.direction_id, row.domain_group, row.tagline, row.summary, ...row.languages_and_tools, ...row.recommended_skills,
      ...(data.advisor.direction_aliases[row.direction_id] ?? []), ...Object.values(row.what_to_learn).flat()]
      .some((field) => searchKey(field).includes(query)));
  return { ...data.directions, directions, total: directions.length };
}

export function directionDetail(data: AdvisorCatalog, id: string): DirectionDetailResponse {
  const direction = data.directions.directions.find((row) => row.direction_id === id);
  if (!direction) throw new Error("未找到对应学习方向。");
  const matches = data.direction_matches[id];
  function resolve<T>(ids: string[], rows: T[], getId: (row: T) => string) {
    const byId = new Map(rows.map((row) => [getId(row), row]));
    return ids.flatMap((id) => {
      const row = byId.get(id);
      return row ? [row] : [];
    });
  }
  return {
    direction,
    matched_labs: resolve(matches.labs, data.labs, (row) => row.lab_id),
    matched_competitions: resolve(matches.competitions, data.competitions, (row) => row.comp_id),
    matched_outlets: resolve(matches.outlets, data.outlets, (row) => row.outlet_id),
  };
}

function wordSet(value: string, stop: string[]) {
  const words = new Set(value.match(/[a-z][a-z0-9+#.-]+/g) ?? []);
  for (const phrase of value.match(/[\u3400-\u9fff]+/g) ?? []) {
    for (let i = 0; i < phrase.length - 1; i++) words.add(phrase.slice(i, i + 2));
  }
  stop.forEach((word) => words.delete(word));
  return words;
}

function directAidMatches(message: string, index: AdvisorIndex) {
  if (/当兵.*(?:学费|多少钱)|入伍.*学费|退役.*补偿/.test(message)) {
    return index.policies.filter((row) => row.policy_tab === "military_service" && row.policy_section_id === "financial_and_tuition_benefits");
  }
  if (/多少钱|多少元|金额|奖学金标准|国奖.*国励|国励.*国奖/.test(message)) {
    return index.policies.filter((row) => row.policy_tab === "scholarships" &&
      ["sch_national", "sch_national_励志"].includes(row.policy_section_id ?? "") &&
      row.aliases.some((alias) => includesTerm(searchKey(alias), message)));
  }
  return [];
}

function policyMatches(message: string, index: AdvisorIndex, allowedTab?: PolicyTab): IndexedPolicy[] {
  const scopes = Object.fromEntries(Object.entries(index.policy_terms).map(([tab, terms]) =>
    [tab, terms.filter((term) => includesTerm(term, message))])) as Record<PolicyTab, string[]>;
  if (/二等功/.test(message)) (scopes.military_service ??= []).push("二等功");
  if (!Object.values(scopes).some((terms) => terms.length)) return [];
  const words = wordSet(message, index.word_stop);
  function overlap(value: string) {
    return Array.from(wordSet(value, index.word_stop)).filter((word) => words.has(word)).length;
  }
  const ranked = index.policies.flatMap((row) => {
    if (allowedTab && row.policy_tab !== allowedTab) return [];
    const title = searchKey(row.name);
    const search = searchKey(row.search_text);
    const aliases = row.aliases.filter((alias) => includesTerm(searchKey(alias), message));
    const topic = scopes[row.policy_tab] ?? [];
    if (row.policy_tab === "military_service" && !topic.length) return [];
    const titleHits = topic.filter((term) => includesTerm(term, title));
    const bodyHits = topic.filter((term) => includesTerm(term, search));
    if (!aliases.length && !titleHits.length && !bodyHits.length) return [];
    const priority = row.policy_tab === "military_service" && row.policy_section_id === "financial_and_tuition_benefits"
      && /优待|待遇|补贴|福利|好处|多少钱|补偿|代偿|减免/.test(message) ? 30 : 0;
    const score = priority + (title && includesTerm(title, message) ? 25 : 0) + 5 * Math.min(3, overlap(title))
      + Math.min(10, overlap(search)) + 12 * aliases.length + 9 * titleHits.length + 2 * bodyHits.length;
    return [{ score, row }];
  }).sort((a, b) => b.score - a.score);
  if (!ranked.length) return [];
  const relevant = ranked.filter(({ score }) => score >= Math.max(6, ranked[0].score * 0.54)).map(({ row }) => row);
  const firstPerTab = new Map<PolicyTab, IndexedPolicy>();
  for (const row of relevant) if (!firstPerTab.has(row.policy_tab)) firstPerTab.set(row.policy_tab, row);
  for (const { row, score } of ranked) {
    if (score >= 9 && scopes[row.policy_tab]?.length && !firstPerTab.has(row.policy_tab)) firstPerTab.set(row.policy_tab, row);
  }
  let options = Array.from(firstPerTab.values()).slice(0, 4);
  if (scopes.military_service?.length && /有(?:什么|哪些|啥)(?:优待|福利|好处)/.test(message)) {
    const ids = ["financial_and_tuition_benefits", "academic_and_transfer_benefits", "postgrad_and_baoyan_benefits"];
    options = [...ids.flatMap((id) => index.policies.find((row) => row.policy_tab === "military_service" && row.policy_section_id === id) ?? []),
      ...options.filter((row) => row.policy_tab !== "military_service")];
  }
  const compareRegions = (scopes.study_abroad?.length ?? 0) >= 3;
  if (compareRegions) {
    for (const { score, row } of ranked) {
      if (score >= 14 && row.title.includes(" · ") && !options.includes(row)
        && row.aliases.some((alias) => includesTerm(alias, message))) options.push(row);
    }
  }
  return [...options, ...relevant.filter((row) => !options.includes(row))].slice(0, compareRegions ? 6 : 4);
}

function directionMatches(message: string, data: AdvisorCatalog, signals = understandQuery(message, data),
  rows = data.directions.directions, styleIds: string[] = []) {
  const query = signals.positive.replace(new RegExp(data.advisor.profile_intro_pattern, "g"), "");
  const broad = new Set(["人工智能", "软件", "网络", "数据", "视觉", "电子", "控制", "设计", "工程", "创新", "应用", "交叉",
    "科研", "前沿", "挑战杯", "国创赛", "互联网+", "统计", "技术", "python", "c++", "linux", "git"]);
  const ranked = rows.flatMap((row) => {
    const name = searchKey(row.name);
    const aliases = data.advisor.direction_aliases[row.direction_id] ?? [];
    const terms = unique([...row.recommended_skills, ...row.languages_and_tools, ...(row.suitable_majors ?? []),
      ...row.related_comp_keywords, ...row.related_lab_keywords, ...(row.related_outlet_keywords ?? [])].map(searchKey));
    const exact = includesTerm(name, query) || includesTerm(row.direction_id, query);
    const selected = query.includes("「" + name + "」") || query.includes("“" + name + "”");
    const score = (selected ? 100 : exact ? 35 : 0)
      + aliases.filter((term) => includesTerm(term, query)).reduce((sum, term) => sum + 5 + Math.min(term.length, 9), 0)
      + Math.min(12, terms.filter((term) => !broad.has(term) && !aliases.includes(term) && includesTerm(term, query)).length * 3)
      + 7 * Number(signals.directionIds.includes(row.direction_id) || styleIds.includes(row.direction_id))
      + 12 * Number(signals.alternativeIds.includes(row.direction_id))
      - (selected ? 0 : 36 * Number(signals.excludedIds.includes(row.direction_id)) + exclusionPenalty(signals.excludedKeywords, row.name, ...terms));
    return score >= 3 ? [{ row, score }] : [];
  }).sort((a, b) => b.score - a.score);
  return ranked.filter(({ score }) => score >= Math.max(3, ranked[0].score * 0.28)).slice(0, 3).map(({ row }) => row);
}

function diverseLabs(labs: LabItem[], limit: number) {
  const colleges = new Set<string>();
  const first = labs.filter((row) => {
    if (colleges.has(row.college)) return false;
    colleges.add(row.college);
    return true;
  });
  return unique([...first, ...labs]).slice(0, limit);
}

function skillGap(known: string[], achievements: string[], labs: LabItem[], grade: number, data: AdvisorCatalog) {
  const matched = unique(labs.flatMap((row) => row.matched_skills ?? []));
  const tokens = (value: string) => skillTokens(value);
  const owned = new Set(known.flatMap(tokens));
  return { known_skills: known, prior_achievements: achievements, top_matched_skills: matched.slice(0, 6),
    priority_gap_skills: unique(labs.flatMap((row) => row.missing_skills ?? []))
      .filter((value) => !matched.includes(value) && !tokens(value).some((token) => owned.has(token))).slice(0, 6),
    starting_stage_advice: data.advisor.interview.stage_advice[grade - 1] };
}

function citation(title: string, source: Provenance) {
  return { title, url: source.source_url, status: source.confidence_status, collected_at: source.collected_at };
}

function interleave<T>(groups: T[][], getId: (row: T) => string): T[] {
  const result = new Map<string, T>();
  for (let index = 0; index < Math.max(...groups.map((group) => group.length)); index++) {
    for (const group of groups) {
      const row = group[index];
      if (row && !result.has(getId(row))) result.set(getId(row), row);
    }
  }
  return Array.from(result.values()).slice(0, 5);
}

export function chatFromSnapshot(data: AdvisorCatalog, payload: AdvisorChatRequest): AdvisorChatResponse {
  const majorNames = new Set(data.majors_catalog.majors.map((row) => row.major_name));
  const clean = (value: string, preserveAid = false) => safeStudentText(value, majorNames, preserveAid, preserveAid);
  const message = clean(payload.message);
  const history = payload.history.map((turn) => ({ ...turn, content: clean(turn.content).slice(0, 6000) }));
  const context = clean(payload.profile_context ?? "").slice(0, 6000);
  const response: AdvisorChatResponse = {
    reply: "", cited_sources: [], suggested_actions: [], follow_up_questions: [], show_all_directions_picker: false,
    model_used: "offline-deterministic-v2", guardrail_passed: message === payload.message && context === (payload.profile_context ?? "") &&
      history.every((turn, index) => turn.content === payload.history[index].content),
    intent_mode: "general_guidance", recommended_directions: [], recommended_outlets: [], recommended_labs: [], recommended_competitions: [], policy_cards: [],
  };
  const query = searchKey(message.slice(0, 1200));
  const index = data.advisor;
  const statedMajor = [...data.majors_catalog.majors].sort((a, b) => b.major_name.length - a.major_name.length)
    .find((row) => /我是|我读|我学|就读于|专业:/.test(query) && query.includes(searchKey(row.major_name)) || includesTerm(row.major_id, query));
  const majorId = data.major_plans[payload.major_id] ? payload.major_id : statedMajor?.major_id ?? payload.major_id;
  const signals = understandQuery(query, data, majorId, understandQuery(context, data).excludedTags);
  response.understood_signals = signals.signals;
  response.excluded_notes = signals.notes;
  let directions = directionMatches(query, data, signals);
  const directAid = directAidMatches(signals.positive, index);
  let policies = directAid.length ? directAid : policyMatches(signals.positive, index);
  for (const tab of directAid.length ? [] : signals.tabs) {
    if (policies.some((row) => row.policy_tab === tab)) continue;
    const expansion = tab === "financial_aid" ? "国家助学金 家庭经济困难认定"
      : tab === "military_service" ? "征兵报名 应征入伍" : searchKey([...signals.canonical, ...signals.keywords].join(" "));
    policies.push(...policyMatches(expansion, index, tab).slice(0, 1));
  }
  const known = statedSkills(context, message);
  const labQuery = /课题组|进组|实验室|科研团队/.test(query);
  const hasCareerFilters = Boolean(Object.keys(signals.careerFilters).length || Object.keys(signals.excludedCareerFilters).length);
  const freshGrad = FRESH_GRAD_CUE.test(signals.positive);
  const careerIntent = hasCareerFilters || signals.interviewPrep || freshGrad;
  const competitionIntent = Boolean(signals.competitions.length || signals.tracks.size);
  const targeted = competitionIntent || signals.notes.length > 0 || careerIntent;
  const explicitPolicies = policies.filter((row) => signals.tabs.includes(row.policy_tab));
  const mixedPolicy = careerIntent && explicitPolicies.length > 0;
  if (mixedPolicy) {
    directions = [];
    policies = explicitPolicies;
  }
  if (!targeted && !labQuery && new RegExp(index.undecided_pattern).test(query) && (query.includes("看看所有方向") ||
    (!policies.length && !signals.directionIds.length && !directions.some((row) => query.includes(searchKey(row.name)))))) {
    return { ...response, top_three_actions: groundedActions(response), intent_mode: "undecided_explore_all", show_all_directions_picker: true,
      recommended_directions: data.directions.domain_groups.flatMap((group) =>
        data.directions.directions.filter((row) => row.domain_group === group).slice(0, 1)),
      reply: "还没想好很正常。可以先挑一件愿意试的小事：写个小工具、做一款游戏、跑一次实验，或者策划一期内容。"
        + "下面按领域整理了学习方向，点一个就能继续聊。也可以告诉我，最近哪门课、哪次活动或哪件事让你有点好奇？",
      follow_up_questions: ["我想试做机器人或单片机，应该先学什么？", "我喜欢分析和写作，想看看数据分析和新媒体。"],
      suggested_actions: ["从全景方向选择盘挑一个方向试着了解。"],
    };
  }

  const policyDirections = new Set(["overseas_grad_study", "civil_service_jiangsu_xuandiao", "innovation_entrepreneurship_dachuang"]);
  const explicitDirection = directions.some((row) => query.includes("「" + searchKey(row.name) + "」") || query.includes("“" + searchKey(row.name) + "”"));
  let policyIntent = mixedPolicy || directAid.length > 0 || (!targeted && policies.length > 0 && !explicitDirection && (!directions.length ||
    (!new RegExp(index.direction_cue_pattern).test(query) && (new RegExp(index.policy_cue_pattern).test(query) ||
      signals.tabs.length > 0 || directions.every((row) => policyDirections.has(row.direction_id))))));
  if (!targeted && !policyIntent && new RegExp(index.follow_up_pattern).test(query) && !/换(?:个|成)|改(?:问|成)|另外|转向/.test(query)) {
    const priorMessages = [context, ...history.filter((turn) => turn.role === "user").map((turn) => turn.content)];
    for (const content of priorMessages.reverse()) {
      const previous = searchKey(content);
      const prior = directionMatches(previous, data);
      if (
        prior.length &&
        (!directions.length ||
          (/我(?:现在|目前)?(?:只会|只学过|会一点)/.test(query) &&
            !/想(?:改|转|换)?学|改学|改成|换学|转向/.test(query)))
      ) {
        directions = prior;
        break;
      }
      if (prior.length || policies.length) break;
      const priorPolicies = policyMatches(previous, index);
      if (priorPolicies.length && !directions.length) {
        policies = priorPolicies;
        policyIntent = true;
        break;
      }
    }
  }

  if ((!targeted && !directions.length && policies.length) || (!signals.competitions.length && policies.some((row) => row.policy_tab === "military_service"))) policyIntent = true;
  response.recommended_outlets = rankOutlets(data, majorId, signals.positive, directions, false, signals.excludedKeywords, [], signals.careerFilters, signals.interviewPrep, signals.excludedCareerFilters);
  if (policyIntent) {
    response.intent_mode = "policy_guidance";
    response.reply = policies.map((row) => row.title + "：" + row.summary).join("\n")
      + "\n具体资格、材料和截止时间请对照当年正式通知。";
    response.suggested_actions = ["打开对应政策页，对照官方通知核对条件、材料和时间。"];
    response.follow_up_questions = ["「" + policies[0].name + "」我可以先准备哪些材料？"];
  } else if (directions.length) {
    response.intent_mode = "targeted_recommendation";
    response.recommended_directions = directions;
    const details = directions.map((row) => directionDetail(data, row.direction_id));
    const labs = interleave(details.map((detail) => detail.matched_labs), (row) => row.lab_id);
    const competitions = interleave(details.map((detail) => detail.matched_competitions), (row) => row.comp_id);
    response.recommended_labs = labs;
    response.recommended_competitions = competitions;
    const lead = directions[0];
    const defaultPolicy = lead.domain_group === "升学体制与留学"
      ? (lead.direction_id.includes("dachuang") ? "大创 立项" : "苏大交换生 留学")
      : lead.direction_id.includes("civil_service") ? "考公 选调"
        : ["经管与法政", "理工科研"].includes(lead.domain_group) ? "大创 立项" : "大创 双创学分";
    if (!policies.length) policies = policyMatches(defaultPolicy, index).slice(0, 2);
    if (/零基础|没基础|只会|从哪|新手/.test(query)) {
      response.reply = lead.what_to_do.length ? "先从「" + lead.name + "」的起步阶段做一个小练习：" + lead.what_to_do[0] : lead.summary;
    } else if (/进组|课题组|科研/.test(query) && labs.length) {
      response.reply = "可以沿「" + lead.name + "」来准备进组。先用一个小项目展示" + lead.recommended_skills.slice(0, 3).join("、")
        + "，再对照" + labs[0].advisor_name + "老师等课题组的公开研究方向和入门技能。";
    } else if (/参赛|比赛|竞赛/.test(query) && competitions.length && !competitionIntent) {
      response.reply = "可以从「" + lead.name + "」做一个能展示的项目，再核对「" + competitions[0].name + "」的当年赛程与组队要求。";
    } else {
      response.reply = "可以先从「" + lead.name + "」入手。" + (lead.tagline || lead.summary) + "。下面可以对照校内基础课、课外练习和相关课题组。";
    }
    response.cited_sources = directions.map((item) => citation(item.name, item));
    response.suggested_actions = ["试做方向卡上的一个起步项目，再决定是否深入。"];
    response.follow_up_questions = ["我目前是零基础，「" + lead.name + "」应该先学什么？", "「" + lead.name + "」如果想进组，怎样准备作品和自荐？"];
  } else if (response.recommended_outlets.length) {
    const lead = response.recommended_outlets[0].title;
    response.intent_mode = "targeted_recommendation";
    response.reply = "可以先对照「" + lead + "」的岗位要求与四年路线，挑一项必备技能做成小项目。";
    response.follow_up_questions = ["「" + lead + "」的入门项目可以怎么做？", "我该怎么安排实习投递和作品集？"];
  } else if (labQuery || targeted || known.length || signals.canonical.length) {
    response.intent_mode = "targeted_recommendation";
    response.reply = "可以从一项两周内能完成的小练习开始，结合本学期课程和感兴趣的主题再调整。";
    response.follow_up_questions = ["你最想试哪类任务？", "本学期每周能投入多少课外时间？"];
    if (policies.length) {
      response.reply = policies.map((row) => row.title + "：" + row.summary).join("\n") + "\n具体资格、材料和截止时间请对照当年正式通知。";
      response.follow_up_questions = ["「" + policies[0].name + "」我可以先准备哪些材料？"];
    }
  } else {
    return sanitizeAdvisorOutput(generalReply(data, payload, query, response), clean);
  }

  if (labQuery || known.length || signals.excludedKeywords.length) {
    const interests = [...signals.keywords, ...directions.flatMap((row) => row.recommended_skills)];
    const infer = new RegExp(index.undecided_pattern).test(query) && /专业|培养方案|未来|会学/.test(query) || !(known.length || interests.length);
    const labs = matchLabs(data, { major_id: majorId, known_skills: known, interests,
      mode: infer ? "undecided_major_infer" : "skill_match" }, signals.excludedKeywords);
    if (known.length || signals.excludedKeywords.length || !response.recommended_labs.length || infer) {
      response.recommended_labs = diverseLabs(labs, 5);
    } else {
      const annotated = new Map(labs.map((row) => [row.lab_id, row]));
      response.recommended_labs = response.recommended_labs.map((row) => annotated.get(row.lab_id) ?? row);
    }
    const [lead] = response.recommended_labs;
    if (labQuery && !directions.length && lead) response.reply += " 可以看看「" + lead.lab_name + "」的研究方向与技能要求。";
    response.cited_sources.push(...response.recommended_labs.slice(0, 2).map((row) => citation(row.lab_name, row)));
  }
  if (known.length) response.skill_gap_summary = skillGap(known, [], response.recommended_labs, payload.grade, data);
  if (competitionIntent) {
    response.recommended_competitions = signals.competitions;
    const [lead] = response.recommended_competitions;
    if (lead) {
      const schedule = response.recommended_competitions.map(competitionSchedule).join("\n");
      response.reply = schedule + "\n核对当年赛程、参赛资格和组队要求。\n" + response.reply;
      if (lead.tier_reason) response.reply += "\n「" + lead.name + "」的定级依据：" + lead.tier_reason;
    } else response.reply = "竞赛库暂时没有符合所选赛道与分档的条目。\n" + response.reply;
  }
  response.cited_sources.push(...competitionCitations(response.recommended_competitions));
  if (!policyIntent && directions.length && (signals.notes.length || signals.tabs.some((tab) => tab === "financial_aid" || tab === "military_service"))) {
    response.reply += policies.filter((row) => signals.tabs.includes(row.policy_tab)).map((row) => "\n" + row.title + "：" + row.summary).join("");
  }

  if (policies.some((row) => row.policy_tab === "military_service") && !response.reply.includes(policies.find((row) => row.policy_tab === "military_service")!.summary)) {
    response.reply += policies.filter((row) => row.policy_tab === "military_service").map((row) => "\n" + row.title + "：" + row.summary).join("");
  }
  response.policy_cards = policies.map(({ name, aliases, search_text, stale_warning, ...card }) => card);
  response.cited_sources.push(...policies.map((row) => ({
    title: row.title, url: row.source_url, collected_at: row.collected_at,
    status: row.confidence_status + (row.stale_warning || Date.now() - Date.parse(row.collected_at) > 90 * 86400000
      ? " · 待复核（采集已超过90天）" : ""),
  })));
  if (careerIntent) {
    const [lead] = response.recommended_outlets;
    if (lead) {
      let guidance = outletGuidance(lead, signals.careerFilters, signals.interviewPrep, freshGrad);
      if (freshGrad) {
        response.cited_sources.push(...freshGradCitations(lead));
        const { languages, roles } = freshGradQuery(signals.positive);
        if (!languages.length && !roles.length && !signals.positive.includes(searchKey(lead.title))) {
          guidance += "\n" + freshGradPrompt;
          response.follow_up_questions.unshift("你想准备哪个校招岗位？");
        }
      }
      response.reply = competitionIntent || policyIntent ? response.reply + "\n" + guidance : guidance;
      response.cited_sources.push(citation(lead.title, lead));
      if (signals.interviewPrep && lead.interview_rounds?.length) {
        response.suggested_actions.unshift("按三轮校招面试练习，用自己的项目证据复盘每道题。");
      }
    } else if (freshGrad) {
      response.reply += "\n" + freshGradPrompt;
      response.follow_up_questions.unshift("你想准备哪个校招岗位？");
    } else if (hasCareerFilters) {
      response.reply += "\n岗位库暂时没有同时符合这些条件的条目，可以先选择一项最重要的条件。";
    }
  }
  response.cited_sources = response.cited_sources.filter((item) => /^https?:\/\//.test(item.url));
  return sanitizeAdvisorOutput(response, clean);
}

function groundedActions(response: AdvisorChatResponse) {
  const [policy] = response.policy_cards;
  const [contest] = response.recommended_competitions;
  const [direction] = response.recommended_directions;
  const [lab] = response.recommended_labs;
  const [job] = response.recommended_outlets;
  const watch = policy ? `核对「${policy.title}」的适用条件与截止日。` : "每周检查核心课与通识学分进度。";
  const actions = (week: string, semester: string, deadline = watch) =>
    [`本周行动：${week}`, `本学期主攻：${semester}`, `重点盯防：${deadline}`];
  if (response.policy_cards.some((card) => card.policy_tab === "military_service")) return actions(
    "向学校人武部核对当年报名窗口和保留学籍材料。", "和辅导员梳理在校入伍及退役复学的学业衔接安排。",
    "记录学费补偿和退役复学的办理期限，核对当年官方通知。");
  if (contest) return actions(`核对「${contest.name}」当年报名和校内选拔。`,
    `用${contest.required_skills.slice(0, 2).join("、") || "答辩与演示"}做一个参赛作品。`, policy ? watch : "标记报名截止日和决赛周。");
  if (direction) return actions(`从「${direction.name}」选一个入门练习。`,
    `集中练习${direction.recommended_skills.slice(0, 2).join("、") || direction.name}，整理一份可展示的成果。`);
  if (policy) return actions(`打开「${policy.title}」的官方通知，列出待核对的问题。`, "按适用条件补齐证明材料，预留提交时间。");
  if (lab) return actions(`查阅「${lab.lab_name}」的公开项目与进组要求。`, "围绕课题组技能做一次可复现的小练习。", "核对导师公开联络方式和本科生招募安排。");
  if (job) return actions(`对照「${job.title}」做一份技能差距表。`, "练习一项岗位核心技能并整理成作品。", "提前核对实习和课程考试时间。");
  return actions("选一个感兴趣的方向，用一小时完成入门练习。", "每两周做一个小项目，用成果比较两个方向。");
}

function sanitizeAdvisorOutput<T extends AdvisorChatResponse>(response: T, clean: (value: string, preserveAid?: boolean) => string): T {
  const redact = (value: string, preserveAid = false) => {
    const filtered = clean(value, preserveAid);
    response.guardrail_passed &&= filtered === value;
    return filtered;
  };
  const cleanUrl = (value: string) => {
    const result = safeSourceUrl(value);
    response.guardrail_passed &&= result.passed;
    return result.url;
  };
  const officialLines = new Set(response.policy_cards.flatMap((card) => card.official_policy_text ? [card.title + "：" + card.official_policy_text] : []));
  response.reply = response.reply.split("\n").map((line) => redact(line, officialLines.has(line))).join("\n");
  response.understood_signals = response.understood_signals?.map((value) => redact(value));
  response.excluded_notes = response.excluded_notes?.map((value) => redact(value));
  if (response.skill_gap_summary) response.skill_gap_summary = Object.fromEntries(Object.entries(response.skill_gap_summary)
    .map(([key, value]) => [key, Array.isArray(value) ? value.map((item) => typeof item === "string" ? redact(item) : item)
      : typeof value === "string" ? redact(value) : value]));
  response.top_three_actions = groundedActions(response).map((value) => redact(value));
  response.suggested_actions = response.suggested_actions.map((value) => redact(value));
  response.follow_up_questions = response.follow_up_questions.map((value) => redact(value));
  response.policy_cards = response.policy_cards.map((row) => {
    const official = row.official_policy_text ? redact(row.official_policy_text, true) : undefined;
    return { ...row, title: redact(row.title), summary: official ?? redact(row.summary), official_policy_text: official,
      source_url: /^https?:\/\//.test(row.source_url) ? cleanUrl(row.source_url) : "" };
  });
  response.cited_sources = response.cited_sources.map((row) => ({ ...row, title: redact(row.title), url: cleanUrl(row.url) }))
    .filter((row) => row.url);
  return response;
}

function generalReply(data: AdvisorCatalog, payload: AdvisorChatRequest, query: string, response: AdvisorChatResponse) {
  const words = wordSet(query, data.advisor.word_stop);
  const overlap = (value: string) => Array.from(wordSet(searchKey(value), data.advisor.word_stop)).filter((word) => words.has(word)).length;
  const ranking = <T,>(rows: T[], getText: (row: T) => string) =>
    [...rows].map((row) => ({ row, score: overlap(getText(row)) })).sort((a, b) => b.score - a.score)[0]?.row;
  const major = data.major_plans[payload.major_id];
  if (/导师|进组|课题组|实验室|自荐/.test(query) && data.labs.length) {
    const lab = ranking(data.labs, (row) => [row.advisor_name, row.lab_name, ...row.research_directions].join(" "))!;
    response.reply = lab.lab_name + "的公开研究方向包括" + lab.research_directions.slice(0, 4).join("、")
      + "。可以先做一个练习，再核对学院公布的进组与联系渠道。";
    response.cited_sources = [citation(lab.lab_name, lab)];
  } else if (/比赛|竞赛|参赛|赛程/.test(query) && data.competitions.length) {
    const item = ranking(data.competitions, (row) => [row.name, ...row.required_skills].join(" "))!;
    response.reply = item.name + "在本目录中为 " + item.tier + "。" + item.typical_schedule;
    response.cited_sources = [citation(item.name, item)];
  } else if (major) {
    const courses = major.courses.filter((item) => [payload.grade * 2 - 1, payload.grade * 2].includes(item.recommended_semester));
    response.reply = "可以先从" + major.major_name + "培养方案核对课程与先修关系。"
      + (courses.length ? "当前年级可查看 " + courses.slice(0, 5).map((row) => row.name).join("、") + "。" : "");
    response.cited_sources = [citation(major.major_name + "培养方案", major)];
  } else {
    response.reply = "可以先告诉我你感兴趣的一门课、做过的小项目，或正在考虑的比赛。我可以帮你对照学习方向。";
  }
  response.reply = safeStudentText(response.reply);
  response.cited_sources = response.cited_sources.filter((item) => /^https?:\/\//.test(item.url));
  response.suggested_actions = ["补充感兴趣的课程、赛事或课题组名称。"];
  response.follow_up_questions = ["我还没想好，帮我看看所有方向。", "我想先了解怎么准备科研进组。"];
  return response;
}

function competitionCitations(rows: CompetitionItem[]) {
  return rows.map((row) => citation(row.name, { ...row, source_url: row.official_url || row.source_url }))
    .filter((source) => /^https?:\/\//.test(source.url));
}

function competitionSchedule(row: CompetitionItem) {
  return "「" + row.name + "」" + row.tier + " " + (row.hard_tech_track ?? "") + "｜报名：" +
    (row.registration_window || "查当年通知") + "；决赛：" + (row.final_window || "查当年通知") + "。";
}

const FRESH_GRAD_CUE = /应届生(?:招聘|校招|要求|条件|门槛|怎么准备|要会什么|需要什么技能)|应届(?:毕业)?生.{0,12}(?:要求|门槛|笔试|考什么)|(?:校招|校园招聘|秋招|春招).{0,12}(?:笔试|测评|考试|考什么|要求)|机考/;

const freshGradPrompt = "如果你有目标岗位，可以告诉我岗位名称，我会按该岗位细化备考建议。";
const roleLanguages = new Set(["python", "java", "golang", "cpp", "csharp", "javascript", "typescript", "rust", "kotlin", "swift"]);
const roleTerms = /后端|前端|笔译|口译|本地化|公务员|选调|律师|法务|医师|护理|会计|审计|测试|产品经理/g;

function freshGradQuery(query: string) {
  return { languages: skillTokens(query).filter((token) => roleLanguages.has(token)), roles: unique(query.match(roleTerms) ?? []) };
}

function freshGradRoleScore(row: OutletItem, { languages, roles }: ReturnType<typeof freshGradQuery>) {
  const title = new Set(skillTokens(row.title));
  const languageCount = languages.filter((language) => title.has(language)).length;
  const roleCount = roles.filter((role) => (row.title + row.category).includes(role)).length;
  return (languages.length && !languageCount) || (roles.length && !roleCount) ? -1 : languageCount * 10 + roleCount;
}

function freshGradCitations(row: OutletItem) {
  return (row.fresh_grad_requirements?.recruitment_source_links ?? []).map(({ name, url }) =>
    ({ title: name, url, status: "官方招聘入口", collected_at: "2026-12-21" }));
}

function outletGuidance(row: OutletItem, filters: OutletFilters, interviewPrep: boolean, freshGrad = false) {
  const lines = ["可以先对照「" + row.title + "」准备。"];
  if ((filters.degree_preference || interviewPrep) && row.degree_note) lines.push(row.degree_preference + "。" + row.degree_note);
  if (filters.cross_major_difficulty && row.cross_major_bridge) lines.push(row.cross_major_difficulty + "。" + row.cross_major_bridge);
  if (filters.suzhou_ecosystem_fit && row.suzhou_cluster_note) lines.push(row.suzhou_ecosystem_fit + "。" + row.suzhou_cluster_note);
  if (freshGrad && row.fresh_grad_requirements) {
    const { campus_exam_format, must_pass_core } = row.fresh_grad_requirements;
    lines.push(freshGradReference);
    if (campus_exam_format) lines.push("典型校招考核形式：" + campus_exam_format);
    if (must_pass_core.length) lines.push("应届生核心备考主题", ...must_pass_core.slice(0, 2).map((item) => "• " + item));
  }
  if (interviewPrep && row.interview_rounds?.length) {
    lines.push("校招面试备考");
    for (const stage of row.interview_rounds) {
      lines.push(stage.round + "｜" + stage.focus);
      const [question] = stage.sample_questions;
      if (question) lines.push("模拟题：" + question.q + "\n答题思路：" + question.tip);
    }
  }
  return lines.join("\n");
}

function rankOutlets(data: AdvisorCatalog, majorId: string, query: string, directions: DirectionItem[] = [], fallback = false, excluded: string[] = [], categories: string[] = [], filters: OutletFilters = {}, interviewPrep = false,
  excludedFilters: ExcludedCareerFilters = {}) {
  const words = wordSet(query, data.advisor.word_stop);
  const major = data.major_plans[majorId];
  const directionScores = new Map<string, number>();
  for (const direction of directions) {
    data.direction_matches[direction.direction_id].outlets.forEach((id, rank) =>
      directionScores.set(id, Math.max(directionScores.get(id) ?? 0, 24 - rank * 2)));
  }
  const overlap = (value: string) => Array.from(wordSet(searchKey(value), data.advisor.word_stop)).filter((word) => words.has(word)).length;
  const filtered = Boolean(Object.keys(filters).length || Object.keys(excludedFilters).length);
  const fit = (row: OutletItem) => major ? majorFit(row.related_majors, majorId, major.major_name) : 0;
  const ranked = data.outlets.filter((row) => outletMatchesFilters(row, filters) &&
    !Object.entries(excludedFilters).some(([field, values]) => values.includes(row[field as keyof ExcludedCareerFilters] ?? ""))).map((row) => {
    const exact = row.title.split(/[/（(]/).map(searchKey).some((part) => part.length > 2 && includesTerm(part, query));
    const score = 60 * Number(exact) + 5 * fit(row) + (directionScores.get(row.outlet_id) ?? 0)
      + Math.min(20, 4 * overlap(row.title)) + Math.min(10, overlap(outletSkills(row).join(" ")))
      + 8 * Number(categories.includes(row.category)) + 8 * Number(interviewPrep && Boolean(row.interview_rounds?.length))
      - exclusionPenalty(excluded, row.title, row.role_summary, ...outletSkills(row), ...row.jd_core_requirements);
    return { row, score };
  });
  if (FRESH_GRAD_CUE.test(query)) {
    const role = freshGradQuery(query);
    const candidates = ranked.filter(({ row }) => row.fresh_grad_requirements).map((entry) =>
      ({ ...entry, exact: query.includes(searchKey(entry.row.title)), role: freshGradRoleScore(entry.row, role) }));
    const selected = role.languages.length || role.roles.length || candidates.some((entry) => entry.exact)
      ? candidates.filter((entry) => entry.exact || entry.role >= 0)
        .sort((a, b) => Number(b.exact) - Number(a.exact) || b.role - a.role || b.score - a.score)
      : candidates.filter(({ row }) => fit(row) >= 2).sort((a, b) => fit(b.row) - fit(a.row) || b.score - a.score);
    return selected.slice(0, 5).map(({ row }) => row);
  }
  return ranked.sort((a, b) => b.score - a.score)
    .filter(({ row, score }) => fallback || filtered || interviewPrep || FRESH_GRAD_CUE.test(query) || new RegExp(data.advisor.career_cue_pattern).test(query)
      || directionScores.has(row.outlet_id) || score >= 60)
    .slice(0, 5).map(({ row }) => row);
}

const grades = ["大一", "大二", "大三", "大四", "大五"];

type InterviewMajor = Pick<AllMajorsCatalogResponse["majors"][number], "major_id" | "major_name" | "college" | "duration_years">;

function interviewInput<T extends InterviewMajor>(majors: T[], payload: AdvisorInterviewRequest) {
  const original: AdvisorIntake = { step: 1, primary_goals: [], interest_areas: [], skill_level: "", extra_notes: "", ...payload.intake };
  const majorNames = new Set(majors.map((row) => row.major_name));
  const clean = (value: string, preserveAid = false) => safeStudentText(value, majorNames, preserveAid, preserveAid);
  const answer = clean(payload.user_input ?? "").slice(0, 1200).trim();
  const query = searchKey(answer);
  const selected = original.major_id ? majors.find((row) => searchKey(row.major_id) === searchKey(clean(original.major_id!))) : undefined;
  const major = selected ?? majors.filter((row) =>
    (!original.college || clean(original.college) === row.college) &&
    (Boolean(original.major_name && searchKey(row.major_name) === searchKey(clean(original.major_name))) ||
      (original.step === 1 && [row.major_name, row.major_id].some((name) => includesTerm(searchKey(name), query))))
  ).sort((a, b) => b.major_name.length - a.major_name.length)[0];
  const gradeText = original.step === 1 ? query.match(/(?:大|本科)(?:学)?([一二三四五1-5])|([1-5])年级/) : null;
  const enteredGrade = gradeText ? "一二三四五12345".indexOf(gradeText[1] || gradeText[2]) % 5 + 1 : original.grade;
  const eligibleGrades = major && major.duration_years >= 5 ? 5 : 4;
  const grade = major && enteredGrade && enteredGrade > eligibleGrades ? null : enteredGrade;
  const textLists = ["known_skills", "prior_achievements", "work_styles", "excluded_preferences", "special_concerns"] as const;
  const cleanLists = Object.fromEntries(textLists.map((field) => [field, unique((original[field] ?? [])
    .map((value) => clean(value).slice(0, 100))).slice(0, 24)])) as Record<(typeof textLists)[number], string[]>;
  const pace = clean(original.academic_pace ?? "").slice(0, 150);
  const hours = clean(original.weekly_hours ?? "").slice(0, 150);
  const freeText = [payload.user_input ?? "", original.extra_notes, original.skill_level,
    original.major_id ?? "", original.major_name ?? "", original.college ?? "", ...original.primary_goals, ...original.interest_areas,
    ...textLists.flatMap((field) => original[field] ?? []), original.academic_pace ?? "", original.weekly_hours ?? ""];
  return { original, clean, answer, query, major, eligibleGrades, grade, textLists, cleanLists, pace, hours,
    passed: freeText.every((value) => clean(value) === value) };
}

function interviewResponse(intake: AdvisorIntake, completed: boolean, passed: boolean): AdvisorInterviewResponse {
  return {
    intake, completed, question: "", quick_options: {}, diagnosis_summary: "", reply: "", cited_sources: [],
    suggested_actions: [], model_used: "offline-deterministic-v2", guardrail_passed: passed,
    intent_mode: "general_guidance", follow_up_questions: [], show_all_directions_picker: false,
    recommended_directions: [], recommended_outlets: [], recommended_labs: [], recommended_competitions: [], policy_cards: [],
  };
}

function enrollmentOptions(majors: InterviewMajor[], eligibleGrades: number) {
  return {
    grade: grades.slice(0, eligibleGrades).map((label, i) => ({ value: String(i + 1), label })),
    major_id: majors.map((row) => ({ value: row.major_id, label: row.major_name, college: row.college })),
  };
}

function resolveGoals(goals: string[]) {
  return goals.some((goal) => goal !== "undecided") ? goals.filter((goal) => goal !== "undecided") : goals;
}

export function openingInterview(payload: AdvisorInterviewRequest): AdvisorInterviewResponse {
  const { original, clean, major, eligibleGrades, grade, cleanLists, pace, hours, passed } = interviewInput(opening.majors, payload);
  const step = grade && major ? 2 : 1;
  const goals = unique(original.primary_goals.map((goal) => clean(goal)).filter((goal) => Object.hasOwn(opening.goals, goal)));
  const intake: AdvisorIntake = {
    step, grade: grade ?? null, major_id: major?.major_id ?? null, major_name: major?.major_name ?? null,
    college: major?.college ?? null, primary_goals: resolveGoals(goals),
    interest_areas: unique(original.interest_areas.map((value) => clean(value).slice(0, 100))).slice(0, 24),
    skill_level: clean(original.skill_level).slice(0, 150), extra_notes: clean(original.extra_notes).slice(0, 2400),
    ...cleanLists, academic_pace: pace, weekly_hours: hours,
  };
  const question = step === 2 && major ? "从" + major.major_name + "出发，" + opening.questions[1] : opening.questions[0];
  const reply = clean(question);
  return {
    ...interviewResponse(intake, false, passed && reply === question),
    question: reply, reply,
    quick_options: step === 1 ? enrollmentOptions(opening.majors, eligibleGrades) : {
      primary_goals: Object.entries(opening.goals).map(([value, label]) => ({ value, label })),
      excluded_preferences: opening.preferences.map(({ value, label }) => ({ value, label })),
    },
  };
}

export function interviewFromSnapshot(data: AdvisorCatalog, payload: AdvisorInterviewRequest): AdvisorInterviewResponse {
  const { goals: goalOptions, questions, levels, interests: interestOptions, policy_terms, policy_cards, stage_advice,
    goal_revision_pattern, level_pattern } = data.advisor.interview;
  const majors = data.majors_catalog.majors;
  const { original, clean, answer, query, major, eligibleGrades, grade, textLists, cleanLists, pace, hours, passed } =
    interviewInput(majors, payload);
  const answerSignals = understandQuery(query, data, major?.major_id, cleanLists.excluded_preferences);
  const goalQuery = answerSignals.positive;
  const goals = resolveGoals(unique([...original.primary_goals.map((goal) => clean(goal)).filter((goal) => Object.hasOwn(goalOptions, goal)),
    ...Object.keys(goalOptions).filter((goal) => (original.step === 2 || new RegExp(goal_revision_pattern).test(goalQuery)) &&
      goalOptions[goal].some((term) => includesTerm(searchKey(term), goalQuery)))]));
  const legacy = payload.protocol_version === 4 || (payload.protocol_version === undefined && original.step === 4 &&
    ![...textLists, "academic_pace", "weekly_hours"].some((field) => Object.hasOwn(original, field)));
  const legacyInterest = legacy && original.step === 3;
  const interestText = legacyInterest || legacy && original.step === 4
    ? answer.replace(new RegExp(level_pattern, "g"), "").replace(/^[ ，,。；;、!?！？]+|[ ，,。；;、!?！？]+$/g, "") : "";
  const matchedInterests = interestText ? directionMatches(searchKey(interestText), data).map((row) => row.name) : [];
  const interests = unique([...original.interest_areas.map((value) => clean(value).slice(0, 100)),
    ...(matchedInterests.length || !interestText || !legacyInterest ? matchedInterests : [interestText.slice(0, 100)])]).slice(0, 24);
  let known = cleanLists.known_skills;
  let achievements = cleanLists.prior_achievements;
  if (original.step === 3 && answer && !legacyInterest) {
    const skills = [...known];
    const results = [...achievements];
    const levelOnly = new RegExp(level_pattern + "|没基础|没有基础|不会|小白");
    for (const raw of answer.split(/[、，,。；;\n]/)) {
      const part = raw.trim();
      if (/^(?:过了?|已过|通过|拿过|考过|取得|获得|参与过|主持过|带过|做过|获奖|曾获)|(?:证书|获奖|[一二三]等奖|国奖|立项|结项|发表论文)$/.test(part)) {
        results.push(part.slice(0, 100));
      } else {
        const skill = part.replace(/^(?:已掌握|已会技能|已会|学过|只会|我会|会用)\s*[:：=]?\s*/, "");
        if (skill && !levelOnly.test(skill)) skills.push(skill.slice(0, 100));
      }
    }
    known = unique(skills).slice(0, 24);
    achievements = unique(results).slice(0, 24);
  }
  let level = levels.find((value) => original.step === 3 && answer.includes(value)) ?? clean(original.skill_level).slice(0, 150);
  if (original.step === 3 && /没基础|没有基础|不会|小白/.test(answer)) level = "零基础";
  const legacyFinal = original.step === 4 && legacy;
  const completed = Boolean(grade && major && (payload.generate_now || original.step === 6 || legacyFinal));
  let step = original.step;
  if (!grade || !major) step = 1;
  else if (!completed && (step === 1 || step === 2 && goals.length ||
    step === 3 && (known.length || interests.length || level || answer || cleanLists.prior_achievements.length) || step === 4 || step === 5)) step += 1;
  const notes = [clean(original.extra_notes), completed || step > original.step ? answer : ""].filter(Boolean).join("。").slice(0, 2400);
  const intake: AdvisorIntake = {
    step, grade: grade ?? null, major_id: major?.major_id ?? null, major_name: major?.major_name ?? null,
    college: major?.college ?? null, primary_goals: goals, interest_areas: interests, skill_level: level, extra_notes: notes,
    ...cleanLists, known_skills: known, prior_achievements: achievements,
    excluded_preferences: unique([...cleanLists.excluded_preferences, ...answerSignals.excludedTags]),
    academic_pace: pace, weekly_hours: hours,
  };
  const directionsByMajor = rankDirectionsForMajor(data.directions.directions, major);
  const taxonomy = data.intent_taxonomy;
  const response = interviewResponse(intake, completed, passed);
  const goalNames = goals.map((goal) => goalOptions[goal][0]).join("、");
  const options = (values: string[]) => values.map((label) => ({ value: label, label }));
  if (!completed || !grade || !major) {
    response.question = questions[step - 1];
    if (step === 2 && major) response.question = "从" + major.major_name + "出发，" + response.question;
    if (step === 3 && goals.length) response.question = "围绕" + goalNames + "，" + response.question;
    const safeQuestion = clean(response.question);
    response.guardrail_passed &&= safeQuestion === response.question;
    response.question = safeQuestion;
    response.reply = response.question;
    const interview = data.advisor.interview;
    const skillPool = taxonomy?.known_skills_by_discipline;
    response.quick_options = [
      enrollmentOptions(majors, eligibleGrades),
      { primary_goals: Object.entries(goalOptions).map(([value, [label]]) => ({ value, label })),
        excluded_preferences: (taxonomy?.negative_constraints ?? []).map((row) => ({ value: row.constraint_id, label: row.label })) },
      { known_skills: options(skillPool?.groups[interview.skill_buckets_by_major?.[major?.major_id ?? ""] ?? ""] ?? []),
        prior_achievements: options(skillPool?.common_foundations_and_achievements ?? []),
        interest_areas: options(interestOptions), skill_level: options(levels) },
      { work_styles: (taxonomy?.work_style_preferences ?? []).map((row) => ({ value: row.pref_id, label: row.label })),
        interest_areas: directionsByMajor.map((row) => ({ value: row.direction_id, label: row.name })),
        extra_notes: options(interview.special_concerns ?? []) },
      { academic_pace: options(interview.academic_paces ?? []), weekly_hours: options(interview.weekly_hours ?? []),
        special_concerns: options(interview.special_concerns ?? []) },
      { interview_scenarios: (taxonomy?.interview_scenarios ?? []).map((row) => ({ value: row.prompt, label: row.label, scenario_id: row.scenario_id })) },
    ][step - 1];
    return response;
  }

  const focus = searchKey([...interests, ...cleanLists.special_concerns, notes].join(" "));
  const signals = understandQuery(focus, data, major.major_id, intake.excluded_preferences);
  const styles = (taxonomy?.work_style_preferences ?? []).filter((row) => cleanLists.work_styles.includes(row.pref_id) || cleanLists.work_styles.includes(row.label));
  const candidates = directionsByMajor.filter((row) => !signals.excludedIds.includes(row.direction_id));
  const matches = directionMatches(focus, data, signals, directionsByMajor, styles.flatMap((row) => row.direction_ids));
  const directions = matches.length ? matches : candidates.slice(0, 3);
  const outlets = rankOutlets(data, major.major_id, signals.positive, directions, true, signals.excludedKeywords, styles.flatMap((row) => row.outlet_categories), signals.careerFilters, signals.interviewPrep, signals.excludedCareerFilters);
  const relevantCompetitions = new Set(directions.flatMap((row) => data.direction_matches[row.direction_id].competitions));
  const competitionIntent = Boolean(signals.competitions.length || signals.tracks.size);
  const undecided = goals.includes("undecided") || (!goals.length && new RegExp(data.advisor.undecided_pattern).test(focus));
  known = unique([...known, ...statedSkills(notes)]).filter((value) => !intake.prior_achievements?.includes(value));
  const labs = diverseLabs(matchLabs(data, { major_id: major.major_id, known_skills: known,
    mode: undecided || !(known.length || interests.length || styles.length) ? "undecided_major_infer" : "skill_match",
    interests: [...interests, ...directions.flatMap((row) => row.recommended_skills)] }, signals.excludedKeywords), 4);
  const competitions = competitionIntent ? signals.competitions : [...data.competitions].sort((a, b) =>
    exclusionPenalty(signals.excludedKeywords, a.name, ...a.required_skills) - exclusionPenalty(signals.excludedKeywords, b.name, ...b.required_skills) ||
    Number(relevantCompetitions.has(b.comp_id)) - Number(relevantCompetitions.has(a.comp_id)) ||
    Number(matchesMajor(b.suitable_majors?.length ? b.suitable_majors : b.related_majors, major.major_id, major.major_name)) -
      Number(matchesMajor(a.suitable_majors?.length ? a.suitable_majors : a.related_majors, major.major_id, major.major_name)) ||
    Number(b.suitable_grades.includes(grades[grade - 1])) - Number(a.suitable_grades.includes(grades[grade - 1])) ||
    Number(b.tier === (grade === 1 ? "T3" : "T1")) - Number(a.tier === (grade === 1 ? "T3" : "T1"))).slice(0, 4);
  const topics = new Set(["credits", ...goals, ...Object.keys(policy_terms).filter((topic) =>
    policy_terms[topic].some((term) => includesTerm(searchKey(term), focus)))]);
  const tabTopics: Partial<Record<PolicyTab, string>> = { financial_aid: "financial_aid", military_service: "military_service", scholarships: "scholarship",
    party_youth_league: "party", study_abroad: "study_abroad", postgrad_recommendation: "postgrad_recommend", entrepreneurship: "entrepreneurship" };
  signals.tabs.forEach((tab) => { if (tabTopics[tab]) topics.add(tabTopics[tab]!); });
  for (const goal of ["civil_service", "postgrad_exam"]) {
    if (goalOptions[goal].some((term) => includesTerm(searchKey(term), signals.positive))) topics.add(goal);
  }
  if (topics.has("civil_service")) topics.add("xuandiao");
  const lead = directions[0];
  let summary = "你现在是" + grades[grade - 1] + major.major_name + "，当前主线是" + (goalNames || "探索毕业方向") + "。" + stage_advice[grade - 1];
  if (lead) {
    summary += "先沿「" + lead.name + "」做一次小实践。";
    const foundation = lead.what_to_learn.campus_foundations.slice(0, 2).join("、");
    if (foundation) summary += "课内可优先补齐" + foundation + "。";
    if (level) summary += level === "零基础" ? "从一个可复现的练习起步，记录遇到的问题。" : "选已有作品做一轮改进，把过程和结果整理成可分享的材料。";
  }
  if (undecided) summary += "可以从全景方向盘选两项尝试，再根据体验收窄方向。";
  if (pace || hours) summary += "按你选择的学业节奏和每周时间预算，先安排一个可完成的小任务。";
  const cards = policy_cards.filter(({ topic }) => topics.has(topic)).map(({ topic, ...card }) => card);
  if (competitionIntent && competitions.length) summary += "\n" + competitions.map(competitionSchedule).join("\n");
  if (FRESH_GRAD_CUE.test(signals.positive)) {
    if (outlets.length) {
      summary += "\n" + outletGuidance(outlets[0], {}, false, true);
      response.cited_sources.push(...freshGradCitations(outlets[0]));
    }
    const { languages, roles } = freshGradQuery(signals.positive);
    if (!outlets.length || (!languages.length && !roles.length && !signals.positive.includes(searchKey(outlets[0].title)))) {
      summary += "\n" + freshGradPrompt;
    }
  }
  summary += cards.flatMap((card) => card.official_policy_text ? ["\n" + card.title + "：" + card.official_policy_text] : []).join("");
  const result = sanitizeAdvisorOutput<AdvisorInterviewResponse>({
    ...response, diagnosis_summary: "", reply: summary, show_all_directions_picker: undecided,
    intent_mode: undecided ? "undecided_explore_all" : "targeted_recommendation",
    understood_signals: signals.signals, excluded_notes: signals.notes, skill_gap_summary: skillGap(known, achievements, labs, grade, data),
    recommended_directions: undecided ? unique(candidates.map((row) => row.domain_group)).flatMap((group) =>
      [...directions, ...candidates].filter((row) => row.domain_group === group && !signals.excludedIds.includes(row.direction_id)).slice(0, 1)) : directions,
    recommended_outlets: outlets, recommended_labs: labs,
    recommended_competitions: competitions, policy_cards: cards, cited_sources: [...response.cited_sources, ...competitionCitations(competitions)],
    follow_up_questions: [...(outlets.length ? ["我想了解「" + outlets[0].title + "」，应该先补哪项技能？"] : []),
      "我的" + major.major_name + "培养方案中，哪些课可以作为下一步的基础？", "怎样把推荐的竞赛或课题组安排到这个学期？"],
  }, clean);
  return { ...result, diagnosis_summary: result.reply };
}
