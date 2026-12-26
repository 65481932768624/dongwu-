import type { AdvisorIntake, IntentTaxonomy, OutletFilters, PolicyTab } from "@/types/api";
import type { AdvisorCatalog } from "./staticAdvisor";
import { includesTerm, searchKey, termPattern, unique } from "./matching";

export interface SupplementRules {
  composite: string; grade: string; identity: string; target: string; skill: string; interest: string; achievement: string;
  past: string; future: string; negative: string; skip_skill: string; split: string; separator: string;
  hour: string; job: string; grad: string; plan: string; reference: string; change: string;
  levels: [string, string][];
  labels: Record<string, string>;
  constraints: Record<string, string[]>;
  additional_constraints: Omit<IntentTaxonomy["negative_constraints"][number], "recommended_alternative_tags">[];
  extras: Record<string, string>;
  concerns: Record<string, number>;
  situations: Record<string, string>;
  exclude_directions: Record<string, string[]>;
}

type Synonym = IntentTaxonomy["colloquial_synonyms"][string];

const careerCues: Record<keyof Pick<OutletFilters, "degree_preference" | "cross_major_difficulty" | "suzhou_ecosystem_fit">, Array<[string, RegExp]>> = {
  degree_preference: [["本科直通", /本科直通/], ["本硕兼收（本科可冲）", /本硕兼收|本科可冲/], ["建议读研深造", /建议读研(?:深造)?/]],
  cross_major_difficulty: [["跨专业友好", /跨专业友好|跨专业转入友好/], ["需补核心基础", /需补核心基础/], ["强专业壁垒", /强专业壁垒/]],
  suzhou_ecosystem_fit: [["苏州优势集群", /苏州(?:工业)?园区|苏州优势集群/], ["长三角高需求", /长三角高需求/], ["全国通用岗", /全国通用岗/]],
};

export type ExcludedCareerFilters = Partial<Record<keyof typeof careerCues, string[]>>;

function careerPreferences(text: string) {
  const cues = Object.entries(careerCues).flatMap(([field, options]) => options.flatMap(([value, pattern]) =>
    Array.from(text.matchAll(new RegExp(pattern, "g")), (hit) => ({
      value, field: field as keyof typeof careerCues, start: hit.index, end: hit.index + hit[0].length,
    })))).sort((a, b) => a.start - b.start);
  const included: OutletFilters = {};
  const excluded: ExcludedCareerFilters = {};
  const positive = [];
  let previousEnd = 0;
  let previousNegative = false;
  for (const cue of cues) {
    const gap = text.slice(previousEnd, cue.start);
    const negative: boolean = /(?:不考虑|不要|不想|排除|避开|不选|不推荐)\s*(?:考虑|选择|推荐|要|找|看|推|筛选)?\s*(?:标为|属于|偏向|要求)?\s*[「“"]?\s*$/.test(gap) ||
      (previousNegative && /^\s*(?:岗位|方向|类型|职类)?\s*[」”"]?\s*(?:[、/]|和|或|以及|及)\s*[「“"]?\s*$/.test(gap));
    if (negative) excluded[cue.field] = unique([...(excluded[cue.field] ?? []), cue.value]);
    else positive.push(cue);
    previousEnd = cue.end;
    previousNegative = negative;
  }
  for (const { field, value } of positive) {
    if (!excluded[field]?.includes(value)) included[field] ??= value;
  }
  return { included, excluded };
}

export function understandQuery(message: string, data: AdvisorCatalog, majorId = "", preferences: string[] = []) {
  const taxonomy = data.intent_taxonomy;
  const text = searchKey(message);
  const selected = new Set(preferences.map(searchKey));
  let positive = text;
  const rules = data.advisor.supplement_rules;
  const constraints = [...(taxonomy?.negative_constraints ?? []), ...(rules?.additional_constraints ?? [])].filter((row) => {
    const phrases = [row.label, ...row.trigger_phrases, ...(rules?.constraints[row.constraint_id] ?? [])].map(searchKey).sort((a,b) => b.length-a.length);
    if (!selected.has(row.constraint_id) && !phrases.some((term) => selected.has(term) || includesTerm(term, text))) return false;
    for (const phrase of phrases) positive = positive.replace(termPattern(phrase, "g"), (part) => " ".repeat(part.length));
    return true;
  });
  const patterns = Object.entries(data.advisor.policy_patterns ?? {}).map(([tab, pattern]) => [tab as PolicyTab, new RegExp(pattern)] as const);
  const occupied = new Uint8Array(text.length);
  const hits: [string, Synonym][] = [];
  for (const [phrase, entry] of Object.entries(taxonomy?.colloquial_synonyms ?? {}).sort((a, b) => b[0].length - a[0].length)) {
    const trigger = searchKey(phrase);
    const useOriginal = entry.intent === "negative" || patterns.some(([tab, pattern]) => tab === "financial_aid" && pattern.test(entry.canonical));
    let matched = false;
    for (const occurrence of Array.from((useOriginal ? text : positive).matchAll(termPattern(trigger, "g")))) {
      const start = occurrence.index;
      const end = start + occurrence[0].length;
      if (occupied.subarray(start, end).some(Boolean)) continue;
      occupied.fill(1, start, end);
      matched = true;
    }
    if (matched) hits.push([trigger, entry]);
  }
  const tabs = unique<PolicyTab>([
    ...hits.flatMap<PolicyTab>(([trigger, entry]) => {
      if (!["policy", "exam"].includes(entry.intent)) return [];
      for (const evidence of [trigger, searchKey(entry.canonical), searchKey((entry.keywords ?? []).join(" "))]) {
        const inferred = patterns.filter(([, pattern]) => pattern.test(evidence)).map(([tab]) => tab);
        if (inferred.length) return inferred;
      }
      return entry.intent === "exam" ? ["exams"] : [];
    }),
    ...(constraints.some((row) => row.constraint_id === "low_budget") ? ["financial_aid"] as const : []),
    ...patterns.filter(([, pattern]) => pattern.test(positive)).map(([tab]) => tab),
  ]);
  let competitionText = positive;
  for (const direction of data.directions.directions) {
    const label = searchKey(direction.name);
    competitionText = competitionText.replaceAll("「" + label + "」", " ").replaceAll("“" + label + "”", " ");
  }
  if (!/竞赛|比赛|赛程|参赛|赛事|t0/.test(competitionText)
    && constraints.some((row) => ["no_hardware", "no_heavy_coding"].includes(row.constraint_id))) {
    competitionText = competitionText.replaceAll("嵌入式", " ").replaceAll("智能车", " ");
  }
  const topTier = /(?<![a-z0-9])t0(?![a-z0-9])|硬核(?:竞赛|比赛|赛事|国赛)|顶尖硬核/.test(competitionText);
  const fallbackTracks = new Map<string, number>();
  const tracks = new Set(data.competitions.flatMap((row) =>
    row.hard_tech_track && includesTerm(searchKey(row.hard_tech_track), competitionText) ? [row.hard_tech_track] : []));
  const ranked = data.competitions.flatMap((row) => {
    if ((topTier && row.tier !== "T0") || (tracks.size && !tracks.has(row.hard_tech_track ?? ""))) return [];
    const name = searchKey(row.name);
    const aliases = unique([...(row.aliases ?? []), ...(data.advisor.competition_aliases?.[row.comp_id] ?? [])].map(searchKey));
    const fragments = unique([name, searchKey(row.name.split(/[（(]/)[0].replace(/^[“”]+|[“”]+$/g, "")),
      ...Array.from(row.name.matchAll(/[（(“]([^）)”]+)[）)”]/g), (match) => searchKey(match[1])),
      ...aliases]);
    const directTerms = fragments.filter((term) => term.length >= 3 || (term.length === 2 && /[^\x00-\x7f]/.test(term) && aliases.includes(term)));
    const explicit = Math.max(0, ...directTerms.filter((term) => includesTerm(term, competitionText)).map((term) => 20 + Math.min(25, term.length)));
    let score = 2 * explicit;
    for (const [trigger, entry] of hits) {
      if (entry.intent !== "competition" || !includesTerm(trigger, competitionText)) continue;
      if (fragments.some((term) => term.length >= 3 && includesTerm(term, searchKey(entry.canonical)))) score = Math.max(score, 36);
      else if (includesTerm(trigger, name)) score = Math.max(score, 32);
    }
    const shortcut = Object.entries(data.advisor.competition_shortcuts ?? {}).some(([alias, terms]) =>
      includesTerm(alias, competitionText) && terms.every((term) => includesTerm(term, name)));
    if (shortcut) score = row.tier === "T0" ? Math.max(score, 44) + 14 : Math.max(score, 30);
    const track = row.hard_tech_track ?? "";
    if (includesTerm(searchKey(track), competitionText)) score = Math.max(score, 10);
    if (score) return [{ row, score, explicit, named: Boolean(explicit || shortcut) }];
    if (!topTier) return [];
    const prior = fallbackTracks.get(track) ?? 0;
    fallbackTracks.set(track, prior + 1);
    return [{ row, score: -prior, explicit, named: false }];
  }).sort((a, b) => b.score - a.score || b.explicit - a.explicit || a.row.tier.localeCompare(b.row.tier));
  const family = (id: string) => data.advisor.competition_editions?.[id] ?? id;
  const families = new Set(ranked.filter(({ named }) => named).map(({ row }) => family(row.comp_id)));
  const primary = new Map<string, AdvisorCatalog["competitions"][number]>();
  for (const { row } of ranked) {
    const id = family(row.comp_id);
    if (families.has(id) && !primary.has(id)) primary.set(id, row);
  }
  const competitions = families.size ? [
    ...Array.from(primary.values()),
    ...ranked.map(({ row }) => row).filter((row) => primary.has(family(row.comp_id)) && primary.get(family(row.comp_id)) !== row),
    ...ranked.map(({ row }) => row).filter((row) => !families.has(family(row.comp_id)))
      .slice(0, Math.max(6, families.size) - primary.size),
  ] : ranked.slice(0, 5).map(({ row }) => row);
  const { included: careerFilters, excluded: excludedCareerFilters } = careerPreferences(positive);
  const interviewPrep = /面试(?:真题|模拟题|练习题|题)|校招面试/.test(positive);
  const excludedIds = unique(constraints.flatMap((row) => row.downweight_direction_ids));
  const alternativeIds = unique(constraints.flatMap((row) => row.recommended_direction_ids)).filter((id) => !excludedIds.includes(id));
  const alternativeNames = alternativeIds.flatMap((id) => data.directions.directions.find((row) => row.direction_id === id)?.name ?? []);
  const canonical = unique(hits.filter(([, entry]) => entry.intent !== "negative").map(([, entry]) => entry.canonical));
  const major = data.major_plans[majorId] ?? data.majors_catalog.majors.find((m) => m.major_id === majorId);
  return {
    positive: positive.trim(),
    modules: Object.entries(data.advisor.module_patterns ?? {}).filter(([, pattern]) => new RegExp(pattern).test(positive)).map(([id]) => id),
    intents: unique(hits.map(([, row]) => row.intent)),
    subjectIds: unique(hits.flatMap(([, row]) => ["learning","outlet","direction"].includes(row.intent) ? row.direction_ids ?? [] : [])),
    tabs, competitions, tracks, careerFilters, excludedCareerFilters, interviewPrep, excludedIds, alternativeIds, canonical,
    excludedTags: constraints.map((row) => row.constraint_id),
    excludedKeywords: unique(constraints.flatMap((row) => row.downweight_keywords)),
    keywords: unique(hits.flatMap(([, entry]) => entry.keywords ?? [])),
    directionIds: unique(hits.flatMap(([, entry]) => entry.direction_ids ?? [])),
    notes: constraints.map((row) => row.gentle_note),
    signals: [
      ...(tabs.includes("financial_aid") ? ["识别到资助/贫困助学金需求"] : []),
      ...(major ? [`当前专业：${major.major_name}`] : []),
      ...constraints.map((row) => `识别到负向偏好：${row.label}`),
      ...(alternativeNames.length ? ["匹配替代方向：" + alternativeNames.slice(0, 3).join("、")] : []),
      ...(competitions.length ? ["识别到竞赛：" + competitions.slice(0, 3).map((row) => row.name).join("、")] : []),
      ...Object.values(careerFilters).map((value) => "岗位筛选：" + value),
      ...Object.values(excludedCareerFilters).flatMap((values) => values.map((value) => "排除岗位：" + value)),
      ...(interviewPrep ? ["识别到校招面试备考需求"] : []),
      ...canonical.slice(0, 5).map((label) => `识别到：${label}`),
    ],
  };
}

export function statedGrade(text: string, rules: SupplementRules) {
  const hit = searchKey(text).match(new RegExp(rules.grade));
  if (!hit) return;
  return hit[1] || hit[2] ? "一二三四五12345".indexOf(hit[1] || hit[2]) % 5 + 1 : /研前|毕业班/.test(hit[0]) ? 4 : 1;
}

export function statedMajor(text: string, data: AdvisorCatalog, enrollment = false, college = "") {
  const rules = data.advisor.supplement_rules;
  const aliases = data.intent_taxonomy?.major_aliases ?? {};
  const majors = data.majors_catalog.majors.filter((m) => !college || m.college === college);
  for (let part of searchKey(text).split(/[,。;、!?\n]/)) {
    if (!part || (!enrollment && !new RegExp(rules.identity).test(part) && !part.includes("_2025"))) continue;
    part = part.split(new RegExp(rules.target))[0].replace(/计算机二级|英语[四六]级|英语四六级|没规划|怎么规划|做规划|学业规划|苏州大学/g, "");
    const fragment = part.replace(new RegExp(rules.identity, "g"), "").replace(/^[ :的]+|[ :的]+$/g, "");
    const candidates = majors.flatMap((major) =>
      [[major.major_name], [major.major_id], aliases[major.major_id] ?? []].flatMap((terms, priority) =>
        terms.map(searchKey).filter((term) => includesTerm(term, part)).map((name) => ({ name, priority, major }))));
    if (candidates.length) return candidates.sort((a, b) => Number(b.name === fragment) - Number(a.name === fragment)
      || a.priority - b.priority || b.name.length - a.name.length)[0].major;
    const prefixes = majors.filter((m) => searchKey(m.major_name).startsWith(fragment));
    if (fragment.length >= 2 && prefixes.length === 1) return prefixes[0];
  }
}

function numberValue(value: string) {
  if (value === "半") return 0.5;
  if (/^\d/.test(value)) return Number(value);
  const digits = "零一二三四五六七八九";
  const [tens, units] = value.replaceAll("两", "二").split("十");
  return units === undefined ? digits.indexOf(tens[0]) : (tens ? digits.indexOf(tens) : 1) * 10 + digits.indexOf(units);
}

function triggered(mapping: Record<string, string[]> = {}, query: string) {
  return Object.entries(mapping).filter(([label, terms]) => [label, ...terms].some((term) => includesTerm(searchKey(term), query)))
    .map(([label]) => label);
}

export function weeklyBudget(input: string, data: AdvisorCatalog) {
  const mapping = data.intent_taxonomy?.pace_hour_triggers?.weekly_hours;
  const labels = mapping ? Object.keys(mapping) : ["3 小时以内", "3–6 小时", "7–12 小时", "12 小时以上"];
  const text = searchKey(input);
  if (text.includes("每天半小时")) return labels[0];
  if (/周末(?:抽|花|有)?一(?:整)?天/.test(text)) return labels[2];
  const hit = Array.from(text.matchAll(new RegExp(data.advisor.supplement_rules.hour, "g"))).at(-1);
  if (!hit) return triggered(mapping, text)[0] ?? "";
  if (!hit[1] && /志愿|学时|训练营|比赛/.test(text.slice(Math.max(0, hit.index - 8), hit.index))) return "";
  const hours = numberValue(hit[3] || hit[2]) * (["每天", "每日", "一天"].includes(hit[1]) ? 7 : 1);
  if (hours === 12 && hit[4] === "以上") return labels[3];
  return labels[hours <= 3 ? 0 : hours <= 6 ? 1 : hours <= 12 ? 2 : 3];
}

function clauseFeatures(answer: string, rules: SupplementRules, step = 0, legacy = false) {
  const skills: string[] = [], results: string[] = [], interests: [string, string][] = [];
  for (const sentence of answer.split(/[,，。;；!\n！？?]/)) {
    let mode = step === 4 || step === 3 && legacy ? "interest" : step === 3 ? "skill" : "";
    for (const raw of sentence.split(new RegExp(rules.split))) {
      const clause = raw.trim();
      if (!clause) continue;
      const desire = new RegExp(rules.interest).exec(clause);
      if (new RegExp(rules.negative).test(clause)) {
        mode = "negative";
        continue;
      }
      if (desire) {
        mode = "interest";
        const phrase = desire[1] || clause.slice(desire.index + desire[0].length) || clause.slice(0, desire.index);
        if (!/不知道|没想好|没有/.test(clause)) interests.push([clause, phrase.trim()]);
        continue;
      }
      for (const item of clause.split(new RegExp(rules.separator)).map((v) => v.trim()).filter(Boolean)) {
        const skill = item.match(new RegExp(rules.skill));
        if (skill) mode = "skill";
        if (new RegExp(rules.achievement, "i").test(item) && !new RegExp(rules.future).test(item)
            && (new RegExp(rules.past).test(item) || step === 3 && mode === "skill")) {
          results.push(item.slice(0, 100));
        } else if (mode === "skill") {
          const token = skill ? item.slice(skill[0].length).trim() : item;
          if (token && !new RegExp(rules.skip_skill, "i").test(token)) skills.push(token.slice(0, 100));
        } else if (mode === "interest" && !new RegExp(rules.skip_skill, "i").test(item)) interests.push([item, item]);
      }
    }
  }
  return { skills, results, interests };
}

export function supplementFeatures(answer: string, data: AdvisorCatalog, step = 0, legacy = false, signals = understandQuery(answer, data)) {
  const rules = data.advisor.supplement_rules;
  const taxonomy = data.intent_taxonomy;
  const text = searchKey(answer);
  const positive = signals.positive.split(/[,。;、!?\n]/).filter((part) => !new RegExp(rules.negative).test(part)).join(" ");
  const { skills, results, interests } = clauseFeatures(answer, rules, step, legacy);
  const subjects: string[] = [];
  for (const [clause, raw] of interests) {
    const query = searchKey(clause);
    const semantic = new Set(Object.entries(taxonomy?.colloquial_synonyms ?? {}).flatMap(([term, entry]) =>
      ["direction", "learning", "outlet"].includes(entry.intent) && includesTerm(searchKey(term), query) ? entry.direction_ids ?? [] : []));
    const matches = data.directions.directions.filter((row) => !signals.excludedIds.includes(row.direction_id) &&
      (semantic.has(row.direction_id) || [row.name, row.direction_id, ...(data.advisor.direction_aliases[row.direction_id] ?? [])]
        .some((term) => includesTerm(searchKey(term), query))));
    subjects.push(...matches.map((row) => row.name));
    const phrase = raw.replace(/^(?:我|对|比较|很|特别|有点|一点|一些|的|做|学)+|(?:方面|方向|发展|很|有兴趣|感兴趣)+$/g, "").trim();
    if (phrase && (!matches.length || /策划|独立/.test(phrase)) &&
      !/基础|小白|入门|^\[|^[很非特别常点一有无的更太]+$|不|没|还|喜欢|怕|奖学金|入党|入伍|创业|考研|实习|保研|竞赛|节奏|小时/.test(phrase)) subjects.push(phrase.slice(0, 100));
  }
  const goals = Object.entries(data.advisor.interview.goals).flatMap(([goal, terms]) => {
    const phrases = [...terms, ...(taxonomy?.goal_trigger_phrases?.[goal] ?? [])];
    const extra = rules.extras[goal];
    return phrases.some((term) => includesTerm(searchKey(term), positive)) ||
      extra && new RegExp(extra).test(goal === "direct_employment" ? text : positive) ? [goal] : [];
  });
  if (step === 2) {
    const outletTitles = data.outlets.length ? data.outlets.map((row) => row.title) : (data.advisor.outlet_titles ?? []);
    const companyNames = data.yrd_companies?.length ? data.yrd_companies.map((row) => row.short_name) : (data.advisor.company_short_names ?? []);
    if (new RegExp(rules.job).test(positive) || signals.intents.includes("outlet")
      || outletTitles.some((title) => includesTerm(searchKey(title), positive))
      || companyNames.some((name) => includesTerm(searchKey(name), positive))
      || (subjects.length || signals.subjectIds.length) && !goals.length) goals.push("direct_employment");
    const hasShortcutComp = Object.keys(data.advisor.competition_shortcuts ?? {}).some((alias) => includesTerm(alias, positive));
    if (signals.competitions.length || signals.intents.includes("competition") || hasShortcutComp) goals.push("research_lab");
    if (!goals.length && text) goals.push("undecided");
  }
  const pace = taxonomy?.pace_hour_triggers;
  const styles = (taxonomy?.work_style_preferences ?? []).filter((row) =>
    [row.label, ...(taxonomy?.work_style_triggers?.[row.pref_id] ?? row.trigger_phrases ?? [])].some((term) => includesTerm(searchKey(term), positive)));
  const concerns = triggered(pace?.special_concerns, text);
  for (const [tab, index] of Object.entries(rules.concerns)) {
    const label = data.advisor.interview.special_concerns?.[index];
    if (label && signals.tabs.some((t) => t === tab)) concerns.push(label);
  }
  return {
    primary_goals: goals.filter((goal) => !(goal === "postgrad_exam" && signals.excludedTags.includes("no_postgrad_exam")
      || goal === "study_abroad" && signals.excludedTags.includes("no_study_abroad"))),
    known_skills: skills, prior_achievements: results, interest_areas: subjects, work_styles: styles.map((row) => row.pref_id),
    excluded_preferences: signals.excludedTags, academic_pace: triggered(pace?.academic_pace, text)[0] ?? "",
    weekly_hours: weeklyBudget(text, data), special_concerns: concerns,
    skill_level: rules.levels.find(([pattern]) => new RegExp(pattern).test(answer))?.[1] ?? "",
  } satisfies Partial<AdvisorIntake>;
}

export function statedSkills(rules: SupplementRules, ...texts: string[]) {
  return unique(texts.flatMap((text) => {
    if (text.trimStart().startsWith("{")) {
      try {
        const profile = JSON.parse(text);
        return ["known_skills", "completed_skills"].flatMap((key) => Array.isArray(profile?.[key])
          ? profile[key].filter((value: unknown) => typeof value === "string" && value.length > 1 && value.length <= 100) as string[] : []);
      } catch { return []; }
    }
    return text.split(/\r?\n/).flatMap((line) => clauseFeatures(
      line.replace(/^(?:已修技能|已修|known_skills)\s*[:：=]?\s*/, "我会"), rules).skills);
  })).slice(0, 24);
}
