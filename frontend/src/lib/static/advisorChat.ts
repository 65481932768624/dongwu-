import type { AdvisorChatRequest, AdvisorChatResponse } from "@/types/api";
import type { AdvisorCatalog } from "@/types/advisorCatalog";
import { matchLabs, searchKey, unique } from "../matching";
import { safeStudentText } from "../privacy";
import { statedGrade, statedMajor, statedSkills, supplementFeatures, understandQuery, weeklyBudget } from "../staticIntent";
import { catalogReply, enrich, suitableOutlet } from "../staticReport";
import {
  competitionCitations,
  competitionSchedule,
  directionDetail,
  directionMatches,
  diverseLabs,
  FRESH_GRAD_CUE,
  freshGradCitations,
  freshGradPrompt,
  freshGradQuery,
  interleave,
  orderedDirectionsForMajor,
  outletGuidance,
  rankOutlets,
  skillGap,
  viableDirections,
} from "./advisorDirections";
import {
  advisorAliases,
  citation,
  directAidMatches,
  extraDefaults,
  groundedActions,
  policyMatches,
  sanitizeAdvisorOutput,
} from "./advisorPolicy";

function resolveReference(data: AdvisorCatalog, message: string, history: AdvisorChatRequest["history"]) {
  const ref = new RegExp(data.advisor.supplement_rules.reference).exec(message);
  if (!ref) return;
  const position = ref[1] ? "一二三四五12345".indexOf(ref[1]) % 5 : 0;
  const groups = [
    { pattern: /方向/, entries: data.directions.directions.map((row) => ({ kind: "direction" as const, row, name: row.name })) },
    { pattern: /岗位|工作/, entries: data.outlets.map((row) => ({ kind: "outlet" as const, row, name: row.title })) },
    { pattern: /课题组|实验室/, entries: data.labs.map((row) => ({ kind: "lab" as const, row, name: row.lab_name })) },
    { pattern: /竞赛|比赛|赛事/, entries: data.competitions.map((row) => ({ kind: "contest" as const, row, name: row.name })) },
  ];
  const entries = groups.find(({ pattern }) => pattern.test(message))?.entries ?? groups.map((group) => group.entries).flat();
  const names = new Map(entries.map((entry) => [searchKey(entry.name), entry] as const));
  for (const turn of [...history].reverse()) {
    if (turn.role !== "assistant") continue;
    const hits = unique(Array.from(turn.content.matchAll(/「([^」]+)」/g), (match) => searchKey(match[1])).filter((key) => names.has(key)));
    if (hits.length) return names.get(hits[position]);
  }
}

function generalReply(data: AdvisorCatalog, payload: AdvisorChatRequest, response: AdvisorChatResponse) {
  const major = data.major_plans[payload.major_id];
  if (major) {
    const courses = major.courses.filter((item) => [payload.grade * 2 - 1, payload.grade * 2].includes(item.recommended_semester));
    response.reply =
      "可以先从" +
      major.major_name +
      "培养方案核对课程与先修关系。" +
      (courses.length ? "当前年级可查看 " + courses.slice(0, 5).map((row) => row.name).join("、") + "。" : "");
    response.cited_sources = [citation(major.major_name + "培养方案", major)];
  } else {
    response.reply = "可以先告诉我你感兴趣的一门课、做过的小项目，或正在考虑的比赛。我可以帮你对照学习方向。";
  }
  response.cited_sources = response.cited_sources.filter((item) => /^https?:\/\//.test(item.url));
  response.suggested_actions = ["补充感兴趣的课程、赛事或课题组名称。"];
  response.follow_up_questions = ["我还没想好，帮我看看所有方向。", "我想先了解怎么准备科研进组。"];
  return response;
}

function coreReply(
  data: AdvisorCatalog,
  response: AdvisorChatResponse,
  query: string,
  context: string,
  history: AdvisorChatRequest["history"],
  majorId: string,
  grade: number,
  signals: ReturnType<typeof understandQuery>,
  known: string[],
): AdvisorChatResponse | undefined {
  const index = data.advisor;
  const positive = signals.positive.replace(new RegExp(index.profile_intro_pattern, "g"), "");
  response.understood_signals = signals.signals;
  response.excluded_notes = signals.notes;
  let directions = directionMatches(query, data, signals);
  const directAid = directAidMatches(positive, index);
  let policies = directAid.length ? directAid : policyMatches(positive, index);
  for (const tab of directAid.length ? [] : signals.tabs) {
    if (policies.some((row) => row.policy_tab === tab)) continue;
    const expansion =
      tab === "financial_aid"
        ? "国家助学金 家庭经济困难认定"
        : searchKey([...signals.canonical, ...signals.keywords].join(" "));
    policies.push(...policyMatches(expansion, index, tab).slice(0, 1));
  }
  const labQuery = /课题组|进组|实验室|科研团队/.test(query);
  const hasCareerFilters = Boolean(Object.keys(signals.careerFilters).length || Object.keys(signals.excludedCareerFilters).length);
  const freshGrad = FRESH_GRAD_CUE.test(signals.positive);
  const careerIntent = hasCareerFilters || signals.interviewPrep || freshGrad;
  const competitionIntent = Boolean(signals.competitions.length || signals.tracks.size);
  const targeted = competitionIntent || signals.notes.length > 0 || careerIntent;
  const explicitPolicies = policies.filter((row) => signals.tabs.includes(row.policy_tab));
  const mixedPolicy = careerIntent && !competitionIntent && explicitPolicies.length > 0;
  if (mixedPolicy) {
    directions = [];
    policies = explicitPolicies;
  }
  if (
    !targeted &&
    !labQuery &&
    new RegExp(index.undecided_pattern).test(query) &&
    (query.includes("看看所有方向") ||
      (!policies.length && !signals.directionIds.length && !directions.some((row) => query.includes(searchKey(row.name)))))
  ) {
    return {
      ...response,
      top_three_actions: groundedActions(response),
      intent_mode: "undecided_explore_all",
      show_all_directions_picker: true,
      recommended_directions: unique(data.directions.directions.map((row) => row.domain_group)).flatMap((group) =>
        data.directions.directions.filter((row) => row.domain_group === group).slice(0, 1),
      ),
      reply:
        "还没想好很正常。可以先挑一件愿意试的小事：写个小工具、做一款游戏、跑一次实验，或者策划一期内容。" +
        "下面按领域整理了学习方向，点一个就能继续聊。也可以告诉我，最近哪门课、哪次活动或哪件事让你有点好奇？",
      follow_up_questions: ["我想试做机器人或单片机，应该先学什么？", "我喜欢分析和写作，想看看数据分析和新媒体。"],
      suggested_actions: ["从全景方向选择盘挑一个方向试着了解。"],
    };
  }

  const policyDirections = new Set(["overseas_grad_study", "civil_service_jiangsu_xuandiao", "innovation_entrepreneurship_dachuang"]);
  const explicitDirection = directions.some(
    (row) => query.includes("「" + searchKey(row.name) + "」") || query.includes("“" + searchKey(row.name) + "”"),
  );
  let policyIntent =
    mixedPolicy ||
    directAid.length > 0 ||
    (!targeted &&
      policies.length > 0 &&
      !explicitDirection &&
      (!directions.length ||
        (!new RegExp(index.direction_cue_pattern).test(query) &&
          (new RegExp(index.policy_cue_pattern).test(query) ||
            signals.tabs.length > 0 ||
            directions.every((row) => policyDirections.has(row.direction_id))))));
  if (!targeted && !policyIntent && new RegExp(index.follow_up_pattern).test(query) && !/换(?:个|成)|改(?:问|成)|另外|转向/.test(query)) {
    const priorMessages = [context, ...history.filter((turn) => turn.role === "user").map((turn) => turn.content)];
    for (const content of priorMessages.reverse()) {
      const previous = searchKey(content);
      const prior = directionMatches(previous, data);
      if (
        prior.length &&
        (!directions.length ||
          (/我(?:现在|目前)?(?:只会|只学过|会一点)/.test(query) && !/想(?:改|转|换)?学|改学|改成|换学|转向/.test(query)))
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

  if (!targeted && !directions.length && policies.length) policyIntent = true;
  if (policyIntent) directions = [];
  else if (!directions.length && /学习方向|学什么/.test(query) && signals.modules.length) {
    const major = data.majors_catalog.majors.find((row) => row.major_id === majorId);
    directions = viableDirections(data, orderedDirectionsForMajor(data, major), signals).slice(0, 3);
  }
  response.recommended_outlets = rankOutlets(
    data,
    majorId,
    signals.positive,
    directions,
    false,
    signals.excludedKeywords,
    [],
    signals.careerFilters,
    signals.interviewPrep,
    signals.excludedCareerFilters,
    signals.excludedTags,
  );
  if (policyIntent) {
    response.intent_mode = "policy_guidance";
    response.reply =
      policies.map((row) => row.title + "：" + row.summary).join("\n") + "\n具体资格、材料和截止时间请对照当年正式通知。";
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
    const defaultPolicy =
      lead.domain_group === "升学体制与留学"
        ? lead.direction_id.includes("dachuang")
          ? "大创 立项"
          : "苏大交换生 留学"
        : lead.direction_id.includes("civil_service")
          ? "考公 选调"
          : ["经管与法政", "理工科研"].includes(lead.domain_group)
            ? "大创 立项"
            : "大创 双创学分";
    if (!policies.length) policies = policyMatches(defaultPolicy, index).slice(0, 2);
    if (/零基础|没基础|只会|从哪|新手/.test(query)) {
      response.reply = lead.what_to_do.length
        ? "先从「" + lead.name + "」的起步阶段做一个小练习：" + lead.what_to_do[0]
        : lead.summary;
    } else if (/进组|课题组|科研/.test(query) && labs.length) {
      response.reply =
        "可以沿「" +
        lead.name +
        "」来准备进组。先用一个小项目展示" +
        lead.recommended_skills.slice(0, 3).join("、") +
        "，再对照" +
        labs[0].advisor_name +
        "老师等课题组的公开研究方向和入门技能。";
    } else if (/参赛|比赛|竞赛/.test(query) && competitions.length && !competitionIntent) {
      response.reply = "可以从「" + lead.name + "」做一个能展示的项目，再核对「" + competitions[0].name + "」的当年赛程与组队要求。";
    } else {
      response.reply = "可以先从「" + lead.name + "」入手。" + (lead.tagline || lead.summary) + "。下面可以对照校内基础课、课外练习和相关课题组。";
    }
    response.cited_sources = directions.map((item) => citation(item.name, item));
    response.suggested_actions = ["试做方向卡上的一个起步项目，再决定是否深入。"];
    response.follow_up_questions = [
      "我目前是零基础，「" + lead.name + "」应该先学什么？",
      "「" + lead.name + "」如果想进组，怎样准备作品和自荐？",
    ];
  } else if (response.recommended_outlets.length && !targeted && !labQuery && !signals.canonical.length && !known.length) {
    const lead = response.recommended_outlets[0].title;
    response.intent_mode = "targeted_recommendation";
    response.reply = "可以先对照「" + lead + "」的岗位要求与四年路线，挑一项必备技能做成小项目。";
    response.follow_up_questions = ["「" + lead + "」的入门项目可以怎么做？", "我该怎么安排实习投递和作品集？"];
  } else if (labQuery || targeted || known.length || signals.canonical.length) {
    response.intent_mode = "targeted_recommendation";
    response.reply = "可以从一项两周内能完成的小练习开始，结合本学期课程和感兴趣的主题再调整。";
    response.follow_up_questions = ["你最想试哪类任务？", "本学期每周能投入多少课外时间？"];
    if (policies.length) {
      response.suggested_actions = ["打开对应政策页，对照官方通知核对条件、材料和时间。"];
      response.reply = policies.map((row) => row.title + "：" + row.summary).join("\n") + "\n具体资格、材料和截止时间请对照当年正式通知。";
      response.follow_up_questions = ["「" + policies[0].name + "」我可以先准备哪些材料？"];
    }
  } else {
    return;
  }

  if (labQuery || known.length || signals.excludedKeywords.length) {
    const preferredLabIds = response.recommended_labs.map((row) => row.lab_id);
    const interests = [
      ...signals.keywords,
      ...directions.map((row) => row.name),
      ...directions.flatMap((row) => row.related_lab_keywords.slice(0, 4)),
      ...directions.flatMap((row) => row.recommended_skills.slice(0, 4)),
    ];
    const infer =
      (new RegExp(index.undecided_pattern).test(query) && /专业|培养方案|未来|会学/.test(query)) ||
      !(known.length || interests.length);
    const labs = matchLabs(
      data,
      { major_id: majorId, known_skills: known, interests, mode: infer ? "undecided_major_infer" : "skill_match" },
      signals.excludedKeywords,
      infer ? [] : preferredLabIds,
    );
    if (known.length || signals.excludedKeywords.length || !response.recommended_labs.length || infer) {
      response.recommended_labs = diverseLabs(labs, 5, infer ? 1 : 2);
    } else {
      const annotated = new Map(labs.map((row) => [row.lab_id, row]));
      response.recommended_labs = response.recommended_labs.map((row) => annotated.get(row.lab_id) ?? row);
      if (response.recommended_labs.length < 3) {
        const ids = new Set(response.recommended_labs.map((row) => row.lab_id));
        response.recommended_labs = [
          ...response.recommended_labs,
          ...diverseLabs(labs, 5, 2).filter((row) => !ids.has(row.lab_id)),
        ].slice(0, 5);
      }
    }
    const [lead] = labs;
    if (labQuery && !directions.length && lead) response.reply += " 可以看看「" + lead.lab_name + "」的研究方向与技能要求。";
    response.cited_sources.push(...response.recommended_labs.slice(0, 2).map((row) => citation(row.lab_name, row)));
  }
  if (known.length) response.skill_gap_summary = skillGap(known, [], response.recommended_labs, grade, data);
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
  if (
    !policyIntent &&
    directions.length &&
    (signals.notes.length || signals.tabs.some((tab) => tab === "financial_aid" || tab === "military_service"))
  ) {
    response.reply += policies
      .filter((row) => signals.tabs.includes(row.policy_tab))
      .map((row) => "\n" + row.title + "：" + row.summary)
      .join("");
  }

  response.policy_cards = policies.map(({ name, aliases, search_text, stale_warning, ...card }) => card);
  response.cited_sources.push(
    ...policies.map((row) => ({
      title: row.title,
      url: row.source_url,
      collected_at: row.collected_at,
      status: row.confidence_status + (row.stale_warning ? " · 待复核（采集已超过90天）" : ""),
    })),
  );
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
  response.top_three_actions = groundedActions(
    signals.competitions.length || /比赛|竞赛|参赛/.test(query)
      ? response
      : { ...response, recommended_competitions: [] },
  );
  return response;
}

export function chatFromSnapshot(data: AdvisorCatalog, payload: AdvisorChatRequest): AdvisorChatResponse {
  const majorNames = new Set(data.majors_catalog.majors.map((row) => row.major_name));
  const clean = (value: string, preserveAid = false) => safeStudentText(value, majorNames, preserveAid, preserveAid, advisorAliases);
  const message = clean(payload.message.trim()).slice(0, 1200);
  const history = (payload.history ?? []).map((turn) => ({ ...turn, content: clean(turn.content).slice(0, 6000) }));
  const context = clean(payload.profile_context ?? "").slice(0, 6000);
  const empty: AdvisorChatResponse = {
    ...extraDefaults(),
    reply: "",
    cited_sources: [],
    suggested_actions: [],
    follow_up_questions: [],
    show_all_directions_picker: false,
    model_used: "offline-deterministic-v2",
    guardrail_passed:
      message === payload.message.trim() &&
      context === (payload.profile_context ?? "") &&
      history.every((turn, index) => turn.content === payload.history[index].content),
    intent_mode: "general_guidance",
    recommended_directions: [],
    recommended_outlets: [],
    recommended_labs: [],
    recommended_competitions: [],
    policy_cards: [],
  };
  const { supplement_rules: rules, interview } = data.advisor;
  const previous = history.filter((turn) => turn.role === "user").slice(-8).map((turn) => turn.content);
  const recent = [...previous].reverse();
  const memory = [context, ...previous].join("\n");
  const byId = (id: string) => data.major_plans[id] ?? data.majors_catalog.majors.find((row) => row.major_id === id);
  const major = statedMajor(message, data) ?? statedMajor(recent.join("\n"), data) ?? byId(payload.major_id) ?? statedMajor(context, data, true);
  const majorId = major?.major_id ?? payload.major_id;
  const grade = statedGrade(message, rules) || recent.map((text) => statedGrade(text, rules)).find(Boolean) || payload.grade || 1;
  const anchor = resolveReference(data, message, history);
  const plan = new RegExp(rules.plan).test(searchKey(message));
  const change = new RegExp(rules.change).test(message);
  const topic = recent.find((value) => !new RegExp(rules.change).test(value) && !new RegExp(rules.plan).test(value)) || recent[0] || context;
  const query = searchKey(anchor ? `「${anchor.name}」${message}` : (plan || change) && topic ? topic + "。" + message : message);
  const signals = understandQuery(query, data, majorId, memory ? understandQuery(memory, data).excludedTags : []);
  const known = statedSkills(rules, context, ...previous, message);
  const goals = payload.goals ?? [];
  const catalog = catalogReply(data, majorId, signals, false, goals);
  const current = supplementFeatures(message, data, 0, false, signals);
  let result = coreReply(data, { ...empty }, query, context, history, majorId, grade, signals, known);
  if (!result) {
    result =
      catalog.reply || current.weekly_hours || plan || anchor || change
        ? { ...empty, intent_mode: "targeted_recommendation" }
        : generalReply(data, { ...payload, major_id: majorId, grade }, { ...empty });
  }
  const composite =
    signals.competitions.length ||
    signals.tracks.size ||
    signals.interviewPrep ||
    signals.subjectIds.length ||
    new RegExp(rules.composite).test(message);
  if (catalog.reply) {
    if (!composite) {
      result.reply = catalog.reply;
      result.intent_mode = catalog.policy_cards.length ? "policy_guidance" : "targeted_recommendation";
      result.cited_sources = catalog.cited_sources;
      result.policy_cards = catalog.policy_cards;
      if (catalog.recommended_outlets.length) result.recommended_outlets = catalog.recommended_outlets;
      result.top_three_actions = groundedActions({ ...result, recommended_competitions: [], recommended_labs: [] });
    } else {
      result.reply = [catalog.reply, result.reply].filter(Boolean).join("\n");
      result.cited_sources = [...catalog.cited_sources, ...result.cited_sources];
      result.policy_cards = [...catalog.policy_cards, ...result.policy_cards.filter((row) => row.policy_tab !== "opc_startup")];
      if (catalog.recommended_outlets.length) result.recommended_outlets = catalog.recommended_outlets;
    }
  }
  if (!result.recommended_outlets.length && signals.excludedTags.includes("no_high_ai_risk")) {
    result.recommended_outlets = catalog.recommended_outlets;
  }
  result.understood_signals = signals.signals;
  result.excluded_notes = signals.notes;
  if (anchor) {
    const { name, kind, row } = anchor;
    if (kind === "direction") result.recommended_directions = [row, ...result.recommended_directions.filter((item) => item !== row)].slice(0, 5);
    if (kind === "outlet") {
      result.recommended_outlets = [row, ...result.recommended_outlets.filter((item) => item !== row)].slice(0, 5);
      result.reply = `「${name}」先核对${row.must_have_skills.slice(0, 3).join("、")}。${row.role_summary}`;
    }
    if (kind === "lab") {
      result.recommended_labs = [row, ...result.recommended_labs.filter((item) => item.lab_id !== row.lab_id)].slice(0, 5);
      result.reply = `「${name}」的研究方向包括${row.research_directions.slice(0, 3).join("、")}。${row.required_skills.freshman_prep_advice}`;
    }
    if (kind === "contest") {
      result.recommended_competitions = [row, ...result.recommended_competitions.filter((item) => item !== row)].slice(0, 5);
      result.reply = competitionSchedule(row) + "\n" + row.prep_strategy;
    }
    result.top_three_actions = groundedActions({
      ...empty,
      recommended_competitions: kind === "contest" ? [row] : [],
      recommended_labs: kind === "lab" ? [row] : [],
      recommended_directions: kind === "direction" ? [row] : [],
      recommended_outlets: kind === "outlet" ? [row] : [],
    });
    result.understood_signals.push("承接上轮：" + name);
  }
  result.recommended_outlets = result.recommended_outlets.filter((row) => suitableOutlet(row, signals.excludedTags));
  if (!result.top_three_actions?.length) result.top_three_actions = groundedActions(result);
  const extra = enrich(data, catalog, {
    grade,
    major: major?.major_name ?? "",
    note: message,
    context: [memory, ...known, ...goals.map((goal) => interview.goals[goal]?.[0])].join("\n"),
    hours: current.weekly_hours || weeklyBudget(memory, data),
    pace: current.academic_pace || interview.academic_paces?.find((p) => memory.includes(p)) || "",
    level: current.skill_level || interview.levels.find((l) => memory.includes(l)) || "",
    known,
    signals,
    directions: result.recommended_directions,
    outlets: result.recommended_outlets,
    competitions: result.recommended_competitions,
    policies: result.policy_cards,
    plan,
  });
  if (plan) {
    const [start] = extra.action_roadmap;
    result.reply = [result.reply, `${start.time_budget}，${start.title}。${start.detail}`].filter(Boolean).join("\n");
  }
  if (!result.reply) result.reply = "已按新的偏好重新筛选，可以继续补充具体方向或岗位。";
  const [first] = extra.supplement_responses;
  if (first && first.playbook_id !== "custom_note_synthesis") {
    if (!anchor && !composite && !result.policy_cards.length && !Object.keys(signals.careerFilters).length) {
      result.top_three_actions[0] = "本周行动：" + first.immediate_step;
    }
    result.follow_up_questions.unshift(`关于「${first.topic}」，本周怎么排？`);
  }
  if (!result.follow_up_questions.length) result.follow_up_questions = ["结合我的专业，本周应该先准备什么？"];
  return sanitizeAdvisorOutput({ ...result, ...extra }, clean);
}
