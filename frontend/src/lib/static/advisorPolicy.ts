import opening from "../interviewOpening.json";
import type { AdvisorChatResponse, PolicyTab, Provenance } from "@/types/api";
import type { AdvisorIndex, IndexedPolicy } from "@/types/advisorCatalog";
import { includesTerm, searchKey } from "../matching";
import { safeSourceUrl } from "../privacy";

export const advisorAliases = new Set(Object.values(opening.major_aliases).flat());
export const grades = ["大一", "大二", "大三", "大四", "大五"];

export const extraDefaults = () => ({
  extracted_updates: [] as string[],
  supplement_responses: [],
  action_roadmap: [],
  matched_companies: [],
  matched_graduate_programs: [],
  matched_playbook: null,
  reasoning_trace: [],
  module_links: [],
  understood_signals: [],
  excluded_notes: [],
  skill_gap_summary: {},
  top_three_actions: [],
});

export function wordSet(value: string, stop: string[]) {
  const words = new Set(value.match(/[a-z][a-z0-9+#.-]+/g) ?? []);
  for (const phrase of value.match(/[\u3400-\u9fff]+/g) ?? []) {
    for (let i = 0; i < phrase.length - 1; i++) words.add(phrase.slice(i, i + 2));
  }
  stop.forEach((word) => words.delete(word));
  return words;
}

export function directAidMatches(message: string, index: AdvisorIndex) {
  if (/当兵.*(?:学费|多少钱)|入伍.*学费|退役.*补偿/.test(message)) {
    return index.policies.filter(
      (row) => row.policy_tab === "military_service" && row.policy_section_id === "financial_and_tuition_benefits",
    );
  }
  if (/多少钱|多少元|金额|奖学金标准|国奖.*国励|国励.*国奖/.test(message)) {
    return index.policies.filter(
      (row) =>
        row.policy_tab === "scholarships" &&
        ["sch_national", "sch_national_励志"].includes(row.policy_section_id ?? "") &&
        row.aliases.some((alias) => includesTerm(searchKey(alias), message)),
    );
  }
  return [];
}

export function policyMatches(message: string, index: AdvisorIndex, allowedTab?: PolicyTab): IndexedPolicy[] {
  const scopes = Object.fromEntries(
    Object.entries(index.policy_terms).map(([tab, terms]) => [
      tab,
      terms.filter((term) => includesTerm(term, message)),
    ]),
  ) as Record<PolicyTab, string[]>;
  if (!Object.values(scopes).some((terms) => terms.length)) return [];
  const words = wordSet(message, index.word_stop);
  function overlap(value: string) {
    return Array.from(wordSet(value, index.word_stop)).filter((word) => words.has(word)).length;
  }
  const ranked = index.policies
    .flatMap((row) => {
      if (allowedTab && row.policy_tab !== allowedTab) return [];
      const title = searchKey(row.name);
      const search = searchKey(row.search_text);
      const aliases = row.aliases.filter((alias) => includesTerm(searchKey(alias), message));
      const topic = scopes[row.policy_tab] ?? [];
      if (row.policy_tab === "military_service" && !topic.length) return [];
      const titleHits = topic.filter((term) => includesTerm(term, title));
      const bodyHits = topic.filter((term) => includesTerm(term, search));
      if (!aliases.length && !titleHits.length && !bodyHits.length) return [];
      const priority =
        row.policy_tab === "military_service" &&
        row.policy_section_id === "financial_and_tuition_benefits" &&
        /优待|待遇|补贴|福利|好处|多少钱|补偿|代偿|减免/.test(message)
          ? 30
          : 0;
      const score =
        priority +
        (title && includesTerm(title, message) ? 25 : 0) +
        5 * Math.min(3, overlap(title)) +
        Math.min(10, overlap(search)) +
        12 * aliases.length +
        9 * titleHits.length +
        2 * bodyHits.length;
      return [{ score, row }];
    })
    .sort((a, b) => b.score - a.score);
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
    options = [
      ...ids.flatMap((id) => index.policies.find((row) => row.policy_tab === "military_service" && row.policy_section_id === id) ?? []),
      ...options.filter((row) => row.policy_tab !== "military_service"),
    ];
  }
  const compareRegions = (scopes.study_abroad?.length ?? 0) >= 3;
  if (compareRegions) {
    for (const { score, row } of ranked) {
      if (
        score >= 14 &&
        row.title.includes(" · ") &&
        !options.includes(row) &&
        row.aliases.some((alias) => includesTerm(alias, message))
      ) {
        options.push(row);
      }
    }
  }
  return [...options, ...relevant.filter((row) => !options.includes(row))].slice(0, compareRegions ? 6 : 4);
}

export function groundedActions(response: AdvisorChatResponse) {
  const [policy] = response.policy_cards;
  const [contest] = response.recommended_competitions;
  const [direction] = response.recommended_directions;
  const [lab] = response.recommended_labs;
  const [job] = response.recommended_outlets;
  const watch = policy ? `核对「${policy.title}」的适用条件与截止日。` : "每周检查核心课与通识学分进度，给课外项目留出余量。";
  const actions = (week: string, semester: string, deadline = watch) => [
    `本周行动：${week}`,
    `本学期主攻：${semester}`,
    `重点盯防：${deadline}`,
  ];
  if (response.policy_cards.some((card) => card.policy_tab === "military_service")) {
    return actions(
      "向学校人武部核对当年报名窗口和保留学籍材料。",
      "和辅导员梳理在校入伍及退役复学的学业衔接安排。",
      "记录学费补偿和退役复学的办理期限，核对当年官方通知。",
    );
  }
  if (contest) {
    return actions(
      `打开「${contest.name}」当年通知，核对报名和校内选拔。`,
      `围绕${contest.required_skills.slice(0, 2).join("、") || "作品演示与答辩"}做一个可演示的参赛作品。`,
      policy ? watch : "标记报名截止日和决赛周，提前核对组队资格。",
    );
  }
  if (direction) {
    return actions(
      `从「${direction.name}」选一个入门练习并记录结果。`,
      `集中练习${direction.recommended_skills.slice(0, 2).join("、") || direction.name}，整理一份可展示的成果。`,
    );
  }
  if (policy) {
    return actions(`打开「${policy.title}」的官方通知，列出待核对的问题。`, "按适用条件补齐证明材料，在日历上预留提交时间。");
  }
  if (lab) {
    return actions(
      `查阅「${lab.lab_name}」的公开项目与进组要求。`,
      `围绕${(lab.missing_skills?.length ? lab.missing_skills : lab.required_skills.core_tech).slice(0, 2).join("、") || "课题组的公开研究方向"}做一次可复现的小练习。`,
      "联系前确认导师的公开渠道与本科生招募安排。",
    );
  }
  if (job) {
    return actions(
      `对照「${job.title}」的要求做一份技能差距表。`,
      `练习${job.must_have_skills.slice(0, 2).join("、") || "岗位要求中的一项核心技能"}并把结果整理成作品。`,
      "提前核对实习投递与课程考试的时间冲突。",
    );
  }
  return actions("选一个感兴趣的方向，用一小时完成入门练习。", "每两周做一个小项目，用成果比较两个方向。");
}

export function citation(title: string, source: Provenance) {
  return { title, url: source.source_url, status: source.confidence_status, collected_at: source.collected_at };
}

export function cleanTree<T>(value: T, clean: (text: string) => string): T {
  if (typeof value === "string") return clean(value) as T;
  if (Array.isArray(value)) return value.map((entry) => cleanTree(entry, clean)) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, cleanTree(entry, clean)])) as T;
  }
  return value;
}

export function sanitizeAdvisorOutput<T extends AdvisorChatResponse>(
  response: T,
  clean: (value: string, preserveAid?: boolean) => string,
): T {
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
  const officialLines = new Set(
    response.policy_cards.flatMap((card) => (card.official_policy_text ? [card.title + "：" + card.official_policy_text] : [])),
  );
  response.reply = response.reply.split("\n").map((line) => redact(line, officialLines.has(line))).join("\n");
  Object.assign(
    response,
    cleanTree(
      {
        extracted_updates: response.extracted_updates,
        supplement_responses: response.supplement_responses,
        reasoning_trace: response.reasoning_trace,
        action_roadmap: response.action_roadmap,
        module_links: response.module_links,
        understood_signals: response.understood_signals,
        excluded_notes: response.excluded_notes,
        skill_gap_summary: response.skill_gap_summary,
        top_three_actions: response.top_three_actions,
      },
      redact,
    ),
  );
  response.suggested_actions = response.suggested_actions.map((value) => redact(value));
  response.follow_up_questions = response.follow_up_questions.map((value) => redact(value));
  response.policy_cards = response.policy_cards.map((row) => {
    const official = row.official_policy_text ? redact(row.official_policy_text, true) : undefined;
    return {
      ...row,
      title: redact(row.title),
      summary: official ?? redact(row.summary),
      official_policy_text: official,
      source_url: /^https?:\/\//.test(row.source_url) ? cleanUrl(row.source_url) : "",
    };
  });
  response.cited_sources = response.cited_sources
    .map((row) => ({ ...row, title: redact(row.title), url: cleanUrl(row.url) }))
    .filter((row) => row.url);
  return response;
}
