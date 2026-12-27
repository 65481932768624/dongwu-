import type {
  AllMajorsCatalogResponse,
  CompetitionItem,
  DirectionDetailResponse,
  DirectionItem,
  DirectionsCatalogResponse,
  LabItem,
  OutletFilters,
  OutletItem,
} from "@/types/api";
import type { AdvisorCatalog } from "@/types/advisorCatalog";
import {
  broadResourceTerms,
  exclusionPenalty,
  freshGradReference,
  includesTerm,
  majorFit,
  outletMatchesFilters,
  outletSkills,
  rankDirectionsForMajor,
  searchKey,
  skillTokens,
  unique,
} from "../matching";
import { understandQuery, type ExcludedCareerFilters } from "../staticIntent";
import { suitableOutlet } from "../staticReport";
import { citation, wordSet } from "./advisorPolicy";

export const FRESH_GRAD_CUE =
  /应届生(?:招聘|校招|要求|条件|门槛|怎么准备|要会什么|需要什么技能)|应届(?:毕业)?生.{0,12}(?:要求|门槛|笔试|考什么)|(?:校招|校园招聘|秋招|春招).{0,12}(?:笔试|测评|考试|考什么|要求)|机考/;
export const freshGradPrompt = "如果你有目标岗位，可以告诉我岗位名称，我会按该岗位细化备考建议。";
const roleLanguages = new Set(["python", "java", "golang", "cpp", "csharp", "javascript", "typescript", "rust", "kotlin", "swift"]);
const roleTerms = /后端|前端|笔译|口译|本地化|公务员|选调|律师|法务|医师|护理|会计|审计|测试|产品经理/g;

export function filterDirections(data: AdvisorCatalog, group = "", q = ""): DirectionsCatalogResponse {
  const query = searchKey(q);
  const directions = data.directions.directions.filter(
    (row) =>
      (!group || searchKey(group) === searchKey(row.domain_group)) &&
      [
        row.name,
        row.direction_id,
        row.domain_group,
        row.tagline,
        row.summary,
        ...row.languages_and_tools,
        ...row.recommended_skills,
        ...(data.advisor.direction_aliases[row.direction_id] ?? []),
        ...Object.values(row.what_to_learn).flat(),
      ].some((field) => searchKey(field).includes(query)),
  );
  return { ...data.directions, directions, total: directions.length };
}

export function directionDetail(data: AdvisorCatalog, id: string): DirectionDetailResponse {
  const direction = data.directions.directions.find((row) => row.direction_id === id);
  if (!direction) throw new Error("未找到对应学习方向。");
  const matches = data.direction_matches[id];
  function resolve<T>(ids: string[], rows: T[], getId: (row: T) => string) {
    const byId = new Map(rows.map((row) => [getId(row), row]));
    return ids.flatMap((entryId) => {
      const row = byId.get(entryId);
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

export function viableDirections(data: AdvisorCatalog, rows: DirectionItem[], signals: ReturnType<typeof understandQuery>) {
  const blocked = new Set([
    ...signals.excludedIds,
    ...signals.excludedTags.flatMap((tag) => data.advisor.supplement_rules.exclude_directions[tag] ?? []),
  ]);
  return rows.filter((row) => !blocked.has(row.direction_id));
}

export function directionMatches(
  message: string,
  data: AdvisorCatalog,
  signals = understandQuery(message, data),
  rows = data.directions.directions,
  styleIds: string[] = [],
) {
  const query =
    rows === data.directions.directions && !styleIds.length
      ? signals.positive.replace(new RegExp(data.advisor.profile_intro_pattern, "g"), "")
      : signals.positive;
  const broad = new Set([
    "人工智能", "软件", "网络", "数据", "视觉", "电子", "控制", "设计", "工程", "创新", "应用", "交叉",
    "科研", "前沿", "挑战杯", "国创赛", "互联网+", "统计", "技术", "python", "c++", "linux", "git",
  ]);
  const ranked = viableDirections(data, rows, signals)
    .flatMap((row) => {
      const name = searchKey(row.name);
      const aliases = data.advisor.direction_aliases[row.direction_id] ?? [];
      const terms = unique(
        [
          ...row.recommended_skills,
          ...row.languages_and_tools,
          ...(row.suitable_majors ?? []),
          ...row.related_comp_keywords,
          ...row.related_lab_keywords,
          ...(row.related_outlet_keywords ?? []),
        ].map(searchKey),
      );
      const exact = includesTerm(name, query) || includesTerm(row.direction_id, query);
      const selected = query.includes("「" + name + "」") || query.includes("“" + name + "”");
      const score =
        (selected ? 100 : exact ? 35 : 0) +
        aliases.filter((term) => includesTerm(term, query)).reduce((sum, term) => sum + 5 + Math.min(term.length, 9), 0) +
        Math.min(12, terms.filter((term) => !broad.has(term) && !aliases.includes(term) && includesTerm(term, query)).length * 3) +
        7 * Number(signals.directionIds.includes(row.direction_id) || styleIds.includes(row.direction_id)) +
        12 * Number(signals.alternativeIds.includes(row.direction_id)) -
        (selected ? 0 : 36 * Number(signals.excludedIds.includes(row.direction_id)) + exclusionPenalty(signals.excludedKeywords, row.name, ...terms));
      return score >= 3 ? [{ row, score }] : [];
    })
    .sort((a, b) => b.score - a.score);
  return ranked.filter(({ score }) => score >= Math.max(3, ranked[0].score * 0.28)).slice(0, 3).map(({ row }) => row);
}

export function diverseLabs(labs: LabItem[], limit: number, maxPerCollege = 1) {
  const counts = new Map<string, number>();
  const picked: LabItem[] = [];
  const pickedIds = new Set<string>();
  for (const row of labs) {
    const count = counts.get(row.college) ?? 0;
    if (count < maxPerCollege) {
      counts.set(row.college, count + 1);
      picked.push(row);
      pickedIds.add(row.lab_id);
      if (picked.length >= limit) return picked;
    }
  }
  for (const row of labs) {
    if (!pickedIds.has(row.lab_id)) {
      picked.push(row);
      pickedIds.add(row.lab_id);
      if (picked.length >= limit) break;
    }
  }
  return picked;
}

export function prioritizeByKeys<T>(rows: T[], priorityKeys: string[] | undefined, keyFn: (row: T) => string): T[] {
  if (!priorityKeys?.length) return rows;
  const order = new Map(priorityKeys.map((k, i) => [k, i]));
  return [...rows].sort((a, b) => (order.get(keyFn(a)) ?? order.size) - (order.get(keyFn(b)) ?? order.size));
}

export function orderedDirectionsForMajor(
  data: AdvisorCatalog,
  major?: AllMajorsCatalogResponse["majors"][number],
): DirectionItem[] {
  if (!major) return data.directions.directions;
  const order = data.advisor.interview.major_direction_order?.[major.major_id];
  if (order?.length) {
    const byId = new Map(data.directions.directions.map((row) => [row.direction_id, row]));
    const ranked = order.flatMap((id) => {
      const row = byId.get(id);
      return row ? [row] : [];
    });
    const seen = new Set(ranked.map((row) => row.direction_id));
    return [...ranked, ...data.directions.directions.filter((row) => !seen.has(row.direction_id))];
  }
  return rankDirectionsForMajor(data.directions.directions, major, data.major_plans[major.major_id]);
}

export function majorTailoredScenarios(
  major: AllMajorsCatalogResponse["majors"][number] | undefined,
  bucket: string,
  directionsByMajor: DirectionItem[],
) {
  if (!major) return [];
  const d1 = directionsByMajor[0]?.name ?? major.major_name;
  const d2 = directionsByMajor[1]?.name ?? d1;
  const name = major.major_name;
  if (bucket === "工学-计算机软件") {
    return [
      {
        scenario_id: `major_${major.major_id}_ai`,
        label: `${name} · ${d1.slice(0, 12)}与进组`,
        value: `我是${name}学生，想主攻「${d1}」或「${d2}」，怎么选苏大课题组、T0硬核竞赛并准备项目？`,
      },
      {
        scenario_id: `major_${major.major_id}_job408`,
        label: `${name} · 考408还是进大厂`,
        value: `${name}专业纠结考苏大 408 还是直接校招去苏州工业园区/上海科技公司实习，每周如何分配时间？`,
      },
    ];
  }
  if (bucket === "医学") {
    return [
      {
        scenario_id: `major_${major.major_id}_clinic`,
        label: `${name} · 考研保研与科研进组`,
        value: `我是${name}学生，想平衡专业课绩点、附属医院见习与课题组科研，怎么规划保研/考研路径？`,
      },
      {
        scenario_id: `major_${major.major_id}_bio`,
        label: `${name} · 医工交叉与深造`,
        value: `${name}想结合「${d1}」提升竞争力，有哪些苏大医学院/创新药课题组和竞赛适合本科生？`,
      },
    ];
  }
  if (bucket === "法学") {
    return [
      {
        scenario_id: `major_${major.major_id}_bar`,
        label: `${name} · 法考/选调/律所平衡`,
        value: `我是${name}学生，如何同时推进法考、江苏选调/入党，以及苏州上海律所或企业法务实习？`,
      },
    ];
  }
  return [
    {
      scenario_id: `major_${major.major_id}_core`,
      label: `${name} · 核心方向与实习`,
      value: `我是${name}学生，对「${d1}」和「${d2}」感兴趣，大二大三怎么选苏大课题组、高含金量竞赛和江浙沪实习企业？`,
    },
    {
      scenario_id: `major_${major.major_id}_path`,
      label: `${name} · 升学与就业权衡`,
      value: `${name}专业在保研、考研、考公和直接就业之间怎么选？需要提前补齐哪些课外硬技能和证书？`,
    },
  ];
}

export function skillGap(known: string[], achievements: string[], labs: LabItem[], grade: number, data: AdvisorCatalog) {
  const matched = unique(labs.flatMap((row) => row.matched_skills ?? []));
  const tokens = (value: string) => skillTokens(value);
  const owned = new Set(known.flatMap(tokens));
  return {
    known_skills: known,
    prior_achievements: achievements,
    top_matched_skills: matched.slice(0, 6),
    priority_gap_skills: unique(labs.flatMap((row) => row.missing_skills ?? []))
      .filter((value) => !matched.includes(value) && !tokens(value).some((token) => owned.has(token)))
      .slice(0, 6),
    starting_stage_advice: data.advisor.interview.stage_advice[grade - 1],
  };
}

export function interleave<T>(groups: T[][], getId: (row: T) => string): T[] {
  const result = new Map<string, T>();
  for (let index = 0; index < Math.max(...groups.map((group) => group.length)); index++) {
    for (const group of groups) {
      const row = group[index];
      if (row && !result.has(getId(row))) result.set(getId(row), row);
    }
  }
  return Array.from(result.values()).slice(0, 5);
}

export function competitionCitations(rows: CompetitionItem[]) {
  return rows
    .map((row) => citation(row.name, { ...row, source_url: row.official_url || row.source_url }))
    .filter((source) => /^https?:\/\//.test(source.url));
}

export function competitionSchedule(row: CompetitionItem) {
  return (
    "「" +
    row.name +
    "」" +
    row.tier +
    " " +
    (row.hard_tech_track ?? "") +
    "｜报名：" +
    (row.registration_window || "查当年通知") +
    "；决赛：" +
    (row.final_window || "查当年通知") +
    "。"
  );
}

export function freshGradQuery(query: string) {
  return {
    languages: skillTokens(query).filter((token) => roleLanguages.has(token)),
    roles: unique(query.match(roleTerms) ?? []),
  };
}

export function freshGradRoleScore(row: OutletItem, { languages, roles }: ReturnType<typeof freshGradQuery>) {
  const title = new Set(skillTokens(row.title));
  const languageCount = languages.filter((language) => title.has(language)).length;
  const roleCount = roles.filter((role) => (row.title + row.category).includes(role)).length;
  return (languages.length && !languageCount) || (roles.length && !roleCount) ? -1 : languageCount * 10 + roleCount;
}

export function freshGradCitations(row: OutletItem) {
  return (row.fresh_grad_requirements?.recruitment_source_links ?? []).map(({ name, url }) => ({
    title: name,
    url,
    status: "官方招聘入口",
    collected_at: "2026-12-21",
  }));
}

export function outletGuidance(row: OutletItem, filters: OutletFilters, interviewPrep: boolean, freshGrad = false) {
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

export function rankOutlets(
  data: AdvisorCatalog,
  majorId: string,
  query: string,
  directions: DirectionItem[] = [],
  fallback = false,
  excluded: string[] = [],
  categories: string[] = [],
  filters: OutletFilters = {},
  interviewPrep = false,
  excludedFilters: ExcludedCareerFilters = {},
  avoid: string[] = [],
) {
  const words = wordSet(query, data.advisor.word_stop);
  const queryTokens = new Set(skillTokens(query).filter((token) => !broadResourceTerms.has(token)));
  const major = data.major_plans[majorId] ?? data.majors_catalog.majors.find((m) => m.major_id === majorId);
  const directionScores = new Map<string, number>();
  for (const direction of directions) {
    data.direction_matches[direction.direction_id].outlets.forEach((id, rank) =>
      directionScores.set(id, Math.max(directionScores.get(id) ?? 0, 44 - rank * 3)),
    );
  }
  const overlap = (value: string) => Array.from(wordSet(searchKey(value), data.advisor.word_stop)).filter((word) => words.has(word)).length;
  const filtered = Boolean(Object.keys(filters).length || Object.keys(excludedFilters).length);
  const fit = (row: OutletItem) => (major ? majorFit(row.related_majors, majorId, major.major_name) : 0);
  const ranked = data.outlets
    .filter(
      (row) =>
        suitableOutlet(row, avoid) &&
        outletMatchesFilters(row, filters) &&
        !Object.entries(excludedFilters).some(([field, values]) => values.includes(row[field as keyof ExcludedCareerFilters] ?? "")),
    )
    .map((row) => {
      const exact = row.title.split(/[/（(]/).map(searchKey).some((part) => part.length > 2 && includesTerm(part, query));
      const titleTokenHits = queryTokens.size ? new Set(skillTokens(row.title).filter((token) => queryTokens.has(token))).size : 0;
      const score =
        60 * Number(exact) +
        5 * fit(row) +
        (directionScores.get(row.outlet_id) ?? 0) +
        Math.min(24, 10 * titleTokenHits) +
        Math.min(20, 4 * overlap(row.title)) +
        Math.min(10, overlap(outletSkills(row).join(" "))) +
        8 * Number(categories.includes(row.category)) +
        8 * Number(interviewPrep && Boolean(row.interview_rounds?.length)) -
        exclusionPenalty(excluded, row.title, row.role_summary, ...outletSkills(row), ...row.jd_core_requirements);
      return { row, score };
    });
  if (FRESH_GRAD_CUE.test(query)) {
    const role = freshGradQuery(query);
    const candidates = ranked
      .filter(({ row }) => row.fresh_grad_requirements)
      .map((entry) => ({ ...entry, exact: query.includes(searchKey(entry.row.title)), role: freshGradRoleScore(entry.row, role) }));
    const selected =
      role.languages.length || role.roles.length || candidates.some((entry) => entry.exact)
        ? candidates
            .filter((entry) => entry.exact || entry.role >= 0)
            .sort((a, b) => Number(b.exact) - Number(a.exact) || b.role - a.role || b.score - a.score)
        : candidates.filter(({ row }) => fit(row) >= 2).sort((a, b) => fit(b.row) - fit(a.row) || b.score - a.score);
    return selected.slice(0, 5).map(({ row }) => row);
  }
  return ranked
    .sort((a, b) => b.score - a.score)
    .filter(
      ({ row, score }) =>
        fallback ||
        filtered ||
        interviewPrep ||
        FRESH_GRAD_CUE.test(query) ||
        new RegExp(data.advisor.career_cue_pattern).test(query) ||
        directionScores.has(row.outlet_id) ||
        score >= 60,
    )
    .slice(0, 5)
    .map(({ row }) => row);
}
