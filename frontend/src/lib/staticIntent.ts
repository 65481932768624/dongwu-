import type { IntentTaxonomy, OutletFilters, PolicyTab } from "@/types/api";
import type { AdvisorCatalog } from "./staticAdvisor";
import { includesTerm, searchKey, termPattern, unique } from "./matching";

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
  const constraints = (taxonomy?.negative_constraints ?? []).filter((row) => {
    const phrases = [row.label, ...row.trigger_phrases].map(searchKey);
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
    ...(/二等功/.test(positive) ? ["military_service"] as const : []),
    ...patterns.filter(([, pattern]) => pattern.test(positive)).map(([tab]) => tab),
  ]);
  let competitionText = positive;
  for (const direction of data.directions.directions) {
    const label = searchKey(direction.name);
    competitionText = competitionText.replaceAll("「" + label + "」", " ").replaceAll("“" + label + "”", " ");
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
  const major = data.major_plans[majorId];
  return {
    positive: positive.trim(),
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

export function statedSkills(...texts: string[]) {
  return unique(texts.flatMap((text) => {
    let fields: string[] = [];
    if (text.trimStart().startsWith("{")) {
      try {
        const profile = JSON.parse(text);
        fields = ["known_skills", "completed_skills"].flatMap((key) => Array.isArray(profile?.[key])
          ? profile[key].filter((value: unknown) => typeof value === "string" && value.length > 1 && value.length <= 100) : []);
      } catch { /* A text profile can contain JSON-like punctuation. */ }
    }
    for (const match of Array.from(text.matchAll(/(?:已掌握|已会技能|已会|已修技能|已修|学过|只会|我会|会用|known_skills)\s*[:：=]?\s*([^。！!？?；;\r\n]+)/gi))) {
      for (const item of match[1].split(/[,，、]|\s+和\s+|\s+与\s+/)) {
        const value = item.split(/想|希望|应该|怎么|如何|能不能/)[0].trim().replace(/^[\s\[\]"']+|[\s\[\]"']+$/g, "");
        if (!value) break;
        if (value.length > 1 && value.length <= 50) fields.push(value);
      }
    }
    return fields;
  })).slice(0, 24);
}
