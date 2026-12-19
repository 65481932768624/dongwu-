import type {
  AdvisorChatRequest, AdvisorChatResponse, CompetitionItem, DirectionDetailResponse, DirectionItem,
  AdvisorIntake, AdvisorInterviewRequest, AdvisorInterviewResponse, AllMajorsCatalogResponse,
  DirectionsCatalogResponse, LabItem, MajorPlan, OutletItem, PolicyCard, PolicyTab, Provenance,
} from "@/types/api";
import { safeSourceUrl, safeStudentText } from "./privacy";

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
  policy_terms: Partial<Record<PolicyTab, string[]>>;
  word_stop: string[];
  undecided_pattern: string;
  follow_up_pattern: string;
  policy_cue_pattern: string;
  direction_cue_pattern: string;
  profile_intro_pattern: string;
  career_cue_pattern: string;
  interview: {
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
  directions: DirectionsCatalogResponse;
  direction_matches: Record<string, { labs: string[]; competitions: string[]; outlets: string[] }>;
  labs: LabItem[];
  competitions: CompetitionItem[];
  outlets: OutletItem[];
  major_plans: Record<string, MajorPlan>;
  majors_catalog: AllMajorsCatalogResponse;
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

export function matchesMajor(related: string[], id: string, name = id) {
  const allowed = new Set([searchKey(id), searchKey(name), "全学科", "全专业", "不限"]);
  return !id || related.some((field) => field.trim() && allowed.has(searchKey(field)));
}

export function outletSkills(row: OutletItem) {
  return [...row.must_have_skills, ...row.bonus_skills, ...Object.values(row.hard_skills_matrix).flat()];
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
  const majorNames = new Set(data.majors_catalog.majors.map((row) => row.major_name));
  const clean = (value: string) => safeStudentText(value, majorNames);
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

  response.recommended_outlets = rankOutlets(data, payload.major_id, query, policyIntent ? [] : directions);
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
  } else if (response.recommended_outlets.length) {
    const lead = response.recommended_outlets[0].title;
    response.intent_mode = "targeted_recommendation";
    response.reply = "可以先对照「" + lead + "」的岗位要求与四年路线，挑一项必备技能做成小项目。";
    response.follow_up_questions = ["「" + lead + "」的入门项目可以怎么做？", "我该怎么安排实习投递和作品集？"];
  } else {
    return sanitizeAdvisorOutput(generalReply(data, payload, query, response), clean);
  }

  response.policy_cards = policies.map(({ name, aliases, search_text, stale_warning, ...card }) => card);
  response.cited_sources.push(...policies.map((row) => ({
    title: row.title, url: row.source_url, collected_at: row.collected_at,
    status: row.confidence_status + (row.stale_warning || Date.now() - Date.parse(row.collected_at) > 90 * 86400000
      ? " · 待复核（采集已超过90天）" : ""),
  })));
  response.cited_sources = response.cited_sources.filter((item) => /^https?:\/\//.test(item.url));
  return sanitizeAdvisorOutput(response, clean);
}

function sanitizeAdvisorOutput<T extends AdvisorChatResponse>(response: T, clean: (value: string) => string): T {
  const redact = (value: string) => {
    const filtered = clean(value);
    response.guardrail_passed &&= filtered === value;
    return filtered;
  };
  const cleanUrl = (value: string) => {
    const result = safeSourceUrl(value);
    response.guardrail_passed &&= result.passed;
    return result.url;
  };
  response.reply = redact(response.reply);
  response.suggested_actions = response.suggested_actions.map(redact);
  response.follow_up_questions = response.follow_up_questions.map(redact);
  response.policy_cards = response.policy_cards.map((row) => ({ ...row, title: redact(row.title), summary: redact(row.summary),
    source_url: /^https?:\/\//.test(row.source_url) ? cleanUrl(row.source_url) : "" }));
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

function rankOutlets(data: AdvisorCatalog, majorId: string, query: string, directions: DirectionItem[] = [], fallback = false) {
  const words = wordSet(query, data.advisor.word_stop);
  const major = data.major_plans[majorId];
  const directionScores = new Map<string, number>();
  for (const direction of directions) {
    data.direction_matches[direction.direction_id].outlets.forEach((id, rank) =>
      directionScores.set(id, Math.max(directionScores.get(id) ?? 0, 24 - rank * 2)));
  }
  const overlap = (value: string) => Array.from(wordSet(searchKey(value), data.advisor.word_stop)).filter((word) => words.has(word)).length;
  return data.outlets.map((row) => {
    const exact = row.title.split(/[/（(]/).map(searchKey).some((part) => part.length > 2 && includesTerm(part, query));
    const related = major && matchesMajor(row.related_majors, majorId, major.major_name);
    const score = 60 * Number(exact) + 12 * Number(Boolean(related)) + (directionScores.get(row.outlet_id) ?? 0)
      + Math.min(20, 4 * overlap(row.title)) + Math.min(10, overlap(outletSkills(row).join(" ")));
    return { row, score };
  }).sort((a, b) => b.score - a.score)
    .filter(({ row, score }) => fallback || new RegExp(data.advisor.career_cue_pattern).test(query)
      || directionScores.has(row.outlet_id) || score >= 60)
    .slice(0, 5).map(({ row }) => row);
}

const grades = ["大一", "大二", "大三", "大四", "大五"];

export function interviewFromSnapshot(data: AdvisorCatalog, payload: AdvisorInterviewRequest): AdvisorInterviewResponse {
  const original: AdvisorIntake = payload.intake ?? { step: 1, primary_goals: [], interest_areas: [], skill_level: "", extra_notes: "" };
  const { goals: goalOptions, questions, levels, interests: interestOptions, policy_terms, policy_cards, stage_advice,
    goal_revision_pattern, level_pattern } = data.advisor.interview;
  const majors = data.majors_catalog.majors;
  const majorNames = new Set(majors.map((row) => row.major_name));
  const clean = (value: string) => safeStudentText(value, majorNames);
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
  let goals = Array.from(new Set([...original.primary_goals.map(clean).filter((goal) => Object.hasOwn(goalOptions, goal)),
    ...Object.keys(goalOptions).filter((goal) => ([2, 4].includes(original.step) || new RegExp(goal_revision_pattern).test(query)) &&
      goalOptions[goal].some((term) => includesTerm(searchKey(term), query)))]));
  if (goals.some((goal) => goal !== "undecided")) goals = goals.filter((goal) => goal !== "undecided");
  const interestText = original.step === 3 ? answer.replace(new RegExp(level_pattern, "g"), "").replace(/^[ ，,。；;、!?！？]+|[ ，,。；;、!?！？]+$/g, "") : "";
  const matchedInterests = interestText ? directionMatches(searchKey(interestText), data).map((row) => row.name) : [];
  const interests = Array.from(new Set([...original.interest_areas.map((value) => clean(value).slice(0, 100)),
    ...(matchedInterests.length || !interestText ? matchedInterests : [interestText.slice(0, 100)])])).slice(0, 24);
  let level = levels.find((value) => original.step === 3 && answer.includes(value)) ?? clean(original.skill_level).slice(0, 150);
  if (original.step === 3 && /没基础|没有基础|不会|小白/.test(answer)) level = "零基础";
  const completed = Boolean(grade && major && (payload.generate_now || original.step === 4));
  let step = original.step;
  if (!grade || !major) step = 1;
  else if (!completed && (step === 1 || (step === 2 && goals.length) || (step === 3 && (interests.length || level || answer)))) step += 1;
  const notes = [clean(original.extra_notes), completed || step > original.step ? answer : ""].filter(Boolean).join("。").slice(0, 2400);

  const intake: AdvisorIntake = {
    step, grade: grade ?? null, major_id: major?.major_id ?? null, major_name: major?.major_name ?? null,
    college: major?.college ?? null, primary_goals: goals, interest_areas: interests, skill_level: level, extra_notes: notes,
  };
  const freeText = [payload.user_input ?? "", original.extra_notes, original.skill_level,
    original.major_id ?? "", original.major_name ?? "", original.college ?? "", ...original.primary_goals, ...original.interest_areas];
  const response: AdvisorInterviewResponse = {
    intake, completed, question: "", quick_options: {}, diagnosis_summary: "", reply: "", cited_sources: [],
    suggested_actions: [], model_used: "offline-deterministic-v2", guardrail_passed: freeText.every((value) => clean(value) === value),
    intent_mode: "general_guidance", follow_up_questions: [], show_all_directions_picker: false,
    recommended_directions: [], recommended_outlets: [], recommended_labs: [], recommended_competitions: [], policy_cards: [],
  };
  const goalNames = goals.map((goal) => goalOptions[goal][0]).join("、");
  const options = (values: string[]) => values.map((label) => ({ value: label, label }));
  if (!completed || !grade || !major) {
    response.question = questions[step - 1];
    if (step === 2 && major) response.question = "从" + major.major_name + "出发，" + response.question;
    if (step === 3 && goals.length) response.question = "围绕" + goalNames + "，" + response.question;
    if (step === 4 && grade && major) response.question = "你目前是" + grades[grade - 1] + major.major_name + "，在考虑" + goalNames + "。"
      + (interests.length ? "你提到的兴趣有" + interests.slice(0, 3).join("、") + "。" : "") + response.question;
    const safeQuestion = clean(response.question);
    response.guardrail_passed &&= safeQuestion === response.question;
    response.question = safeQuestion;
    response.reply = response.question;
    response.quick_options = [
      { grade: grades.slice(0, eligibleGrades).map((label, i) => ({ value: String(i + 1), label })) },
      { primary_goals: Object.entries(goalOptions).slice(0, 8).map(([value, [label]]) => ({ value, label })) },
      { interest_areas: options(interestOptions), skill_level: options(levels) },
      { extra_notes: options(["转专业", "入团入党", "奖学金", "大创", "通识与新生研讨课"]) },
    ][step - 1];
    return response;
  }

  const focus = searchKey([...interests, notes].join(" "));
  const context = searchKey([major.major_name, ...major.recommended_career_keywords, ...goals.map((goal) => goalOptions[goal][0])].join(" "));
  let directions = directionMatches(focus, data);
  if (!directions.length) directions = directionMatches(context, data);
  if (!directions.length) {
    const outlets = rankOutlets(data, major.major_id, focus || context, [], true);
    directions = directionMatches(searchKey(outlets.slice(0, 2).map((row) => [row.title, ...row.must_have_skills].join(" ")).join(" ")), data);
    if (!directions.length) directions = data.directions.directions.slice(0, 1);
  }
  const outlets = rankOutlets(data, major.major_id, focus || context, directions, true);
  const details = directions.map((row) => directionDetail(data, row.direction_id));
  const related = (row: { related_majors: string[] }) => Number(matchesMajor(row.related_majors, major.major_id, major.major_name));
  const rankedLabs = [...details.flatMap((detail) => detail.matched_labs), ...[...data.labs].sort((a, b) => related(b) - related(a))];
  const labColleges = new Set<string>();
  const labPool = Array.from(new Map(rankedLabs.map((row) => [row.lab_id, row])).values());
  const labs = labPool.filter((row) => {
    if (labColleges.has(row.college)) return false;
    labColleges.add(row.college);
    return true;
  });
  const rankedComps = [...data.competitions].sort((a, b) =>
    related(b) - related(a) || Number(b.suitable_grades.includes(grades[grade - 1])) - Number(a.suitable_grades.includes(grades[grade - 1]))
    || Number(b.tier === (grade === 1 ? "T3" : "T1")) - Number(a.tier === (grade === 1 ? "T3" : "T1")));
  const competitions = Array.from(new Map([...details.flatMap((detail) => detail.matched_competitions), ...rankedComps]
    .map((row) => [row.comp_id, row])).values()).slice(0, 4);
  const topics = new Set(["credits", ...goals, ...Object.keys(policy_terms).filter((topic) =>
    policy_terms[topic].some((term) => includesTerm(searchKey(term), focus)))]);
  if (topics.has("civil_service")) topics.add("xuandiao");
  const undecided = goals.includes("undecided") || (!goals.length && new RegExp(data.advisor.undecided_pattern).test(query));
  const lead = directions[0];
  let summary = "你现在是" + grades[grade - 1] + major.major_name + "，当前主线是" + (goalNames || "探索毕业方向") + "。" + stage_advice[grade - 1];
  if (lead) {
    summary += "先沿「" + lead.name + "」做一次小实践。";
    const foundation = lead.what_to_learn.campus_foundations.slice(0, 2).join("、");
    if (foundation) summary += "课内可优先补齐" + foundation + "。";
    if (level) summary += level === "零基础" ? "从一个可复现的练习起步，记录遇到的问题。" : "选已有作品做一轮改进，把过程和结果整理成可分享的材料。";
  }
  if (undecided) summary += "可以从全景方向盘选两项尝试，再根据体验收窄方向。";
  const result = sanitizeAdvisorOutput<AdvisorInterviewResponse>({
    ...response, diagnosis_summary: "", reply: summary, show_all_directions_picker: undecided,
    intent_mode: undecided ? "undecided_explore_all" : "targeted_recommendation",
    recommended_directions: undecided ? data.directions.domain_groups.flatMap((group) =>
      data.directions.directions.filter((row) => row.domain_group === group).slice(0, 1)) : directions,
    recommended_outlets: outlets, recommended_labs: Array.from(new Set([...labs, ...labPool])).slice(0, 4),
    recommended_competitions: competitions, policy_cards: policy_cards.filter(({ topic }) => topics.has(topic)),
    follow_up_questions: [...(outlets.length ? ["我想了解「" + outlets[0].title + "」，应该先补哪项技能？"] : []),
      "我的" + major.major_name + "培养方案中，哪些课可以作为下一步的基础？", "怎样把推荐的竞赛或课题组安排到这个学期？"],
  }, clean);
  return { ...result, diagnosis_summary: result.reply };
}
