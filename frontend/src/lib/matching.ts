import type { CatalogMajorItem, DirectionItem, LabFilters, LabItem } from "@/types/api";
import type { AdvisorCatalog } from "./staticAdvisor";

export function unique<T>(items: Iterable<T>): T[] {
  return Array.from(new Set(items));
}
export const searchKey = (value: string) => value.normalize("NFKC").trim().toLowerCase();

export function termPattern(term: string, flags = "") {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(/^[\x00-\x7f]+$/.test(term) ? "(?<![a-z0-9+#])" + escaped + "(?![a-z0-9+#])" : escaped, flags);
}

export function includesTerm(term: string, value: string) {
  return Boolean(term) && termPattern(term).test(value);
}

export function matchesMajor(related: string[], id: string, name = id) {
  const allowed = new Set([searchKey(id), searchKey(name), "全学科", "全专业", "不限"]);
  return !id || related.some((field) => field.trim() && allowed.has(searchKey(field)));
}

export function contains(query = "", ...values: string[]) {
  return !searchKey(query) || values.some((value) => searchKey(value).includes(searchKey(query)));
}

export const labSkillFields = [
  ["core_tech", "核心专业技术"],
  ["programming_and_tools", "编程与软件/仪器工具"],
  ["math_and_theory", "数理与理论先修"],
  ["research_and_soft_skills", "科研规范与软实力"],
  ["nice_to_have", "进阶加分项"],
] as const;

function allLabSkills(lab: LabItem) {
  return unique(labSkillFields.flatMap(([field]) => lab.required_skills[field] ?? []));
}

const tokenStop = new Set([
  "基础", "入门", "工具", "技能", "核心", "实验", "项目", "能力", "研究",
  "案例分析", "案例分", "例分析", "理论素养", "人文素养", "伦理", "法规",
  "沟通", "协作", "方法", "思维", "应用", "原理", "概论", "导论",
]);
function baseCollege(value = "") {
  return searchKey(value.replace(/[（(][^）)]*[）)]/g, ""));
}
function isGeneralCourse(module = "") {
  return /通识|新生研讨|general/i.test(module);
}
export function skillTokens(value: string, aliases: Record<string, string[]> = {}) {
  const text = searchKey(value);
  const tokens = new Set(text.match(/[a-z][a-z0-9+#.]*|[\u3400-\u9fff]{2,}/g) ?? []);
  for (const token of Array.from(tokens)) {
    if (/^[a-z]/.test(token)) continue;
    for (let i = 0; i < token.length - 2; i++) tokens.add(token.slice(i, i + 3));
  }
  for (const [group, terms] of Object.entries(aliases)) {
    if (terms.some((term) => includesTerm(term, text))) tokens.add(group);
  }
  return Array.from(tokens).filter((token) => !tokenStop.has(token));
}

export function exclusionPenalty(keywords: string[], ...fields: string[]) {
  const text = searchKey(fields.join(" "));
  return Math.min(45, 15 * keywords.filter((word) => includesTerm(searchKey(word), text)).length);
}

export function rankDirectionsForMajor(directions: DirectionItem[], major?: CatalogMajorItem, aliases?: Record<string, string[]>) {
  if (!major) return directions;
  const tokens = new Set([major.major_name, ...(major.major_core_skills ?? []), ...major.recommended_career_keywords]
    .flatMap((value) => skillTokens(value, aliases)));
  const score = (row: DirectionItem) =>
    20 * Number(matchesMajor(row.suitable_majors ?? [], major.major_id, major.major_name)) +
    4 * Number(row.suitable_disciplines?.includes(major.discipline_category) ?? false) +
    Math.min(10, row.recommended_skills.filter((value) => skillTokens(value, aliases).some((token) => tokens.has(token))).length);
  return directions.map((row) => ({ row, score: score(row) })).sort((a, b) => b.score - a.score).map(({ row }) => row);
}

function queryList(values: string[] = []) {
  return values.flatMap((value) => value.split(/[,，]/)).map((value) => value.trim()).filter(Boolean);
}

export function matchLabs(data: AdvisorCatalog, filters: LabFilters = {}, excluded: string[] = []) {
  const { mode = "all", major_id = "", college, campus, q, skill } = filters;
  const major = data.major_plans[major_id];
  const aliases = data.advisor.lab_skill_aliases;
  const current = [...queryList(filters.known_skills), ...queryList(filters.completed_skills)];
  const interests = queryList(filters.interests);
  const inferred = Boolean(major && (mode === "undecided_major_infer" || mode === "all" && !current.length));
  if (inferred) current.push(
    ...(major.major_core_skills ?? []),
    ...major.courses.filter((course) => course.is_core && !isGeneralCourse(course.module)).flatMap((course) => course.skills_gained),
  );
  const cache = new Map<string, string[]>();
  const tokens = (value: string) => {
    const saved = cache.get(value);
    if (saved) return saved;
    const result = skillTokens(value, aliases);
    cache.set(value, result);
    return result;
  };
  const owned = new Set(current.flatMap(tokens));
  const interesting = new Set(interests.flatMap(tokens));
  const results = data.labs.flatMap((lab) => {
    const skills = allLabSkills(lab);
    const fields = [lab.lab_id, lab.lab_name, lab.advisor_name, lab.college, lab.campus ?? "", ...(lab.secondary_campuses ?? []), lab.department ?? "", lab.advisor_title,
      ...lab.research_directions, ...lab.related_majors, ...lab.achievements, ...skills];
    if (!contains(campus, lab.campus ?? "", ...(lab.secondary_campuses ?? []))) return [];
    if (!contains(college, lab.college) || !contains(q, ...fields) ||
      (skill && !(aliases[searchKey(skill)] ?? [skill]).some((term) => contains(term, ...skills, ...lab.research_directions)))) return [];
    const sameCollege = Boolean(major && baseCollege(major.college) === baseCollege(lab.college));
    const aligned = Boolean(major_id && matchesMajor(lab.related_majors, major_id, major?.major_name));
    if (mode === "all" && major_id && !aligned && !(sameCollege && !lab.related_majors.length)) return [];
    if (mode === "all" && !current.length && !interests.length && !major_id) return [lab];
    const matched = skills.filter((value) => tokens(value).some((token) => owned.has(token)));
    const gaps = unique([...lab.required_skills.core_tech, ...(lab.required_skills.programming_and_tools ?? [])])
      .filter((value) => !matched.includes(value));
    const interestHits = skills.filter((value) => !matched.includes(value) && tokens(value).some((token) => interesting.has(token))).length;
    const crossMajor = lab.open_to_cross_majors !== false;
    const rawScore = 75 * (matched.length + 0.45 * interestHits) / Math.max(1, skills.length);
    const rounded = rawScore % 1 === 0.5 ? 2 * Math.round(rawScore / 2 - 0.25) : Math.round(rawScore);
    const score = rounded + (inferred ? 22 : 12) * Number(aligned) + 8 * Number(sameCollege)
      - (major && !sameCollege && !crossMajor ? 15 : 0) - exclusionPenalty(excluded, ...fields);
    const evidence = matched.slice(0, 4).join("、");
    let reason = evidence ? `已有或已修技能与课题组的${evidence}重合。` : interestHits
      ? "你感兴趣的主题与课题组要求有交集，可从待补技能入手。" : "可先对照课题组的核心技术和工具要求。";
    if (inferred) {
      reason = evidence ? `${major.major_name}培养方案中的${evidence}对应该组技能。`
        : `${major.major_name}培养方案与该组暂无明确的技能重合，可对照入门要求。`;
      if (!sameCollege) reason += crossMajor ? "属于跨学院匹配，可向团队确认进组要求。" : "属于跨学院匹配，团队标注暂不开放跨专业。";
    }
    return [{ ...lab, match_score: Math.max(0, Math.min(100, score)), matched_skills: matched.slice(0, 6),
      missing_skills: gaps.slice(0, 6), match_reason: reason, match_mode: mode }];
  });
  return mode === "all" ? results : results.sort((a, b) => (b.match_score ?? 0) - (a.match_score ?? 0));
}
