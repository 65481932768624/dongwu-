import type { IntentTaxonomy, PolicyTab } from "@/types/api";
import type { AdvisorCatalog } from "./staticAdvisor";
import { includesTerm, searchKey, termPattern, unique } from "./matching";

type Synonym = IntentTaxonomy["colloquial_synonyms"][string];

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
  const competitions = data.competitions.flatMap((row) => {
    const name = searchKey(row.name);
    const aliases = unique([...(row.aliases ?? []), ...(data.advisor.competition_aliases?.[row.comp_id] ?? [])].map(searchKey));
    const fragments = unique([name, searchKey(row.name.split(/[（(]/)[0].replace(/^[“”]+|[“”]+$/g, "")),
      ...Array.from(row.name.matchAll(/[（(“]([^）)”]+)[）)”]/g), (match) => searchKey(match[1])),
      ...aliases]);
    const directTerms = fragments.filter((term) => term.length >= 3 || (term.length === 2 && /[^\x00-\x7f]/.test(term) && aliases.includes(term)));
    let score = Math.max(0, ...directTerms.filter((term) => includesTerm(term, positive)).map((term) => 20 + Math.min(25, term.length)));
    for (const [trigger, entry] of hits) {
      if (entry.intent !== "competition") continue;
      if (fragments.some((term) => term.length >= 3 && includesTerm(term, searchKey(entry.canonical)))) score = Math.max(score, 36);
      else if (includesTerm(trigger, name)) score = Math.max(score, 32);
    }
    for (const [alias, terms] of Object.entries(data.advisor.competition_shortcuts ?? {})) {
      if (includesTerm(alias, positive) && terms.every((term) => includesTerm(term, name))) score = Math.max(score, 30);
    }
    return score ? [{ row, score }] : [];
  }).sort((a, b) => b.score - a.score).slice(0, 8).map(({ row }) => row);
  const excludedIds = unique(constraints.flatMap((row) => row.downweight_direction_ids));
  const alternativeIds = unique(constraints.flatMap((row) => row.recommended_direction_ids)).filter((id) => !excludedIds.includes(id));
  const alternativeNames = alternativeIds.flatMap((id) => data.directions.directions.find((row) => row.direction_id === id)?.name ?? []);
  const canonical = unique(hits.filter(([, entry]) => entry.intent !== "negative").map(([, entry]) => entry.canonical));
  const major = data.major_plans[majorId];
  return {
    positive: positive.trim(),
    tabs, competitions, excludedIds, alternativeIds, canonical,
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
