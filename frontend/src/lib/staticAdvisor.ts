import type {
  AdvisorChatRequest, AdvisorChatResponse, CompetitionItem, DirectionDetailResponse, DirectionItem,
  DirectionsCatalogResponse, LabItem, MajorPlan, OutletItem, PolicyCard, PolicyTab, Provenance,
} from "@/types/api";
import { safeStudentText } from "./privacy";

interface IndexedPolicy extends PolicyCard {
  name: string;
  aliases: string[];
  search_text: string;
  collected_at: string;
  stale_warning: boolean;
}

export interface AdvisorIndex {
  direction_aliases: Record<string, string[]>;
  lab_skill_aliases: Record<string, string[]>;
  policies: IndexedPolicy[];
  policy_terms: Record<PolicyTab, string[]>;
  word_stop: string[];
  undecided_pattern: string;
  follow_up_pattern: string;
  policy_cue_pattern: string;
  direction_cue_pattern: string;
  profile_intro_pattern: string;
}

export interface AdvisorCatalog {
  advisor: AdvisorIndex;
  directions: DirectionsCatalogResponse;
  direction_matches: Record<string, { labs: string[]; competitions: string[]; outlets: string[] }>;
  labs: LabItem[];
  competitions: CompetitionItem[];
  outlets: OutletItem[];
  major_plans: Record<string, MajorPlan>;
}

export function searchKey(value: string) {
  return value.normalize("NFKC").trim().toLowerCase();
}

function includesTerm(term: string, value: string) {
  if (/^[a-z0-9+#. -]+$/.test(term)) {
    const escaped = term.replace(/[+#.]/g, (character) => "\\" + character);
    return new RegExp("(?<![a-z0-9])" + escaped + "(?![a-z0-9])").test(value);
  }
  return value.includes(term);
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

function policyMatches(message: string, index: AdvisorIndex): IndexedPolicy[] {
  const scopes = Object.fromEntries(Object.entries(index.policy_terms).map(([tab, terms]) =>
    [tab, terms.filter((term) => includesTerm(term, message))])) as Record<PolicyTab, string[]>;
  if (!Object.values(scopes).some((terms) => terms.length)) return [];
  const words = wordSet(message, index.word_stop);
  function overlap(value: string) {
    return Array.from(wordSet(value, index.word_stop)).filter((word) => words.has(word)).length;
  }
  const ranked = index.policies.flatMap((row) => {
    const title = searchKey(row.name);
    const search = searchKey(row.search_text);
    const aliases = row.aliases.filter((alias) => includesTerm(searchKey(alias), message));
    const topic = scopes[row.policy_tab];
    const titleHits = topic.filter((term) => includesTerm(term, title));
    const bodyHits = topic.filter((term) => includesTerm(term, search));
    if (!aliases.length && !titleHits.length && !bodyHits.length) return [];
    const score = (title && includesTerm(title, message) ? 25 : 0) + 5 * Math.min(3, overlap(title))
      + Math.min(10, overlap(search)) + 12 * aliases.length + 9 * titleHits.length + 2 * bodyHits.length;
    return [{ score, row }];
  }).sort((a, b) => b.score - a.score);
  if (!ranked.length) return [];
  const relevant = ranked.filter(({ score }) => score >= Math.max(6, ranked[0].score * 0.54)).map(({ row }) => row);
  const firstPerTab = new Map<PolicyTab, IndexedPolicy>();
  for (const row of relevant) if (!firstPerTab.has(row.policy_tab)) firstPerTab.set(row.policy_tab, row);
  for (const { row, score } of ranked) {
    if (score >= 9 && scopes[row.policy_tab].length && !firstPerTab.has(row.policy_tab)) firstPerTab.set(row.policy_tab, row);
  }
  const options = Array.from(firstPerTab.values()).slice(0, 4);
  const compareRegions = scopes.study_abroad.length >= 3;
  if (compareRegions) {
    for (const { score, row } of ranked) {
      if (score >= 14 && row.title.includes(" · ") && !options.includes(row)
        && row.aliases.some((alias) => includesTerm(alias, message))) options.push(row);
    }
  }
  return [...options, ...relevant.filter((row) => !options.includes(row))].slice(0, compareRegions ? 6 : 4);
}

function directionMatches(message: string, data: AdvisorCatalog): DirectionItem[] {
  const query = message.replace(new RegExp(data.advisor.profile_intro_pattern, "g"), "");
  const ranked = data.directions.directions.flatMap((row) => {
    const name = searchKey(row.name);
    const hits = (data.advisor.direction_aliases[row.direction_id] ?? []).filter((term) => includesTerm(term, query));
    const exact = includesTerm(name, query);
    if (!exact && !hits.length) return [];
    const selected = query.includes("「" + name + "」") || query.includes("“" + name + "”");
    return [{ row, score: (selected ? 80 : exact ? 28 : 0) + hits.reduce((sum, term) => sum + 5 + Math.min(term.length, 9), 0) }];
  }).sort((a, b) => b.score - a.score);
  if (!ranked.length) return [];
  return ranked.filter(({ score }) => score >= Math.max(6, ranked[0].score * 0.30)).slice(0, 3).map(({ row }) => row);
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
  const message = safeStudentText(payload.message);
  const history = payload.history.map((turn) => ({ ...turn, content: safeStudentText(turn.content) }));
  const response: AdvisorChatResponse = {
    reply: "", cited_sources: [], suggested_actions: [], follow_up_questions: [], show_all_directions_picker: false,
    model_used: "offline-deterministic-v2", guardrail_passed: message === payload.message &&
      history.every((turn, index) => turn.content === payload.history[index].content),
    intent_mode: "general_guidance", recommended_directions: [], recommended_labs: [], recommended_competitions: [], policy_cards: [],
  };
  const query = searchKey(message);
  const index = data.advisor;
  let directions = directionMatches(query, data);
  let policies = policyMatches(query, index);
  if (new RegExp(index.undecided_pattern).test(query) && (query.includes("看看所有方向") || (!directions.length && !policies.length))) {
    return { ...response, intent_mode: "undecided_explore_all", show_all_directions_picker: true,
      recommended_directions: data.directions.domain_groups.flatMap((group) =>
        data.directions.directions.filter((row) => row.domain_group === group).slice(0, 1)),
      reply: "还没想好很正常。可以先挑一件愿意试的小事：写个小工具、做一款游戏、跑一次实验，或者策划一期内容。"
        + "下面按领域整理了学习方向，点一个就能继续聊。也可以告诉我，最近哪门课、哪次活动或哪件事让你有点好奇？",
      follow_up_questions: ["我想试做机器人或单片机，应该先学什么？", "我喜欢分析和写作，想看看数据分析和新媒体。"],
      suggested_actions: ["从全景方向选择盘挑一个方向试着了解。"],
    };
  }

  const policyDirections = new Set(["overseas_grad_study", "civil_service_jiangsu_xuandiao", "innovation_entrepreneurship_dachuang"]);
  let policyIntent = policies.length > 0 && (!directions.length || (!new RegExp(index.direction_cue_pattern).test(query) &&
    (new RegExp(index.policy_cue_pattern).test(query) || directions.every((row) => policyDirections.has(row.direction_id)))));
  if (!policyIntent && new RegExp(index.follow_up_pattern).test(query) && !/换(?:个|成)|改(?:问|成)|另外|转向/.test(query)) {
    for (const turn of [...history].reverse()) {
      if (turn.role !== "user") continue;
      const previous = searchKey(turn.content);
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
    policies = (policies.length ? policies : policyMatches(defaultPolicy, index)).slice(0, 2);
    if (/零基础|没基础|只会|从哪|新手/.test(query)) {
      response.reply = lead.what_to_do.length ? "先从「" + lead.name + "」的起步阶段做一个小练习：" + lead.what_to_do[0] : lead.summary;
    } else if (/进组|课题组|科研/.test(query) && labs.length) {
      response.reply = "可以沿「" + lead.name + "」来准备进组。先用一个小项目展示" + lead.recommended_skills.slice(0, 3).join("、")
        + "，再对照" + labs[0].advisor_name + "老师等课题组的公开研究方向和入门技能。";
    } else if (/参赛|比赛|竞赛/.test(query) && competitions.length) {
      response.reply = "可以从「" + lead.name + "」做一个能展示的项目，再核对「" + competitions[0].name + "」的当年赛程与组队要求。";
    } else {
      response.reply = "可以先从「" + lead.name + "」入手。" + (lead.tagline || lead.summary) + "。下面可以对照校内基础课、课外练习和相关课题组。";
    }
    response.cited_sources = directions.map((item) => citation(item.name, item));
    response.suggested_actions = ["试做方向卡上的一个起步项目，再决定是否深入。"];
    response.follow_up_questions = ["我目前是零基础，「" + lead.name + "」应该先学什么？", "「" + lead.name + "」如果想进组，怎样准备作品和自荐？"];
  } else {
    return generalReply(data, payload, query, response);
  }

  response.policy_cards = policies.map(({ title, summary, policy_tab, source_url, confidence_status, collected_at }) =>
    ({ title, summary, policy_tab, source_url, confidence_status, collected_at }));
  response.cited_sources.push(...policies.map((row) => ({
    title: row.title, url: row.source_url, collected_at: row.collected_at,
    status: row.confidence_status + (row.stale_warning || Date.now() - Date.parse(row.collected_at) > 90 * 86400000
      ? " · 待复核（采集已超过90天）" : ""),
  })));
  response.cited_sources = response.cited_sources.filter((item) => /^https?:\/\//.test(item.url));
  const clean = safeStudentText(response.reply);
  response.guardrail_passed &&= clean === response.reply;
  response.reply = clean;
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
