import type { CatalogMajorItem, DirectionItem, LabFilters, LabItem, OutletItem, OutletFilters, OutletResourcesResponse } from "@/types/api";
import type { AdvisorCatalog } from "@/types/advisorCatalog";

export function unique<T>(items: Iterable<T>): T[] {
  return Array.from(new Set(items));
}
// Unicode case folds whose mapping differs from lowercasing.
const caseFoldGroups = [
  ["µ", "μ"],
  ["ßẞ", "ss"],
  ["ŉ", "ʼn"],
  ["ſ", "s"],
  ["ǰ", "ǰ"],
  ["ͅι", "ι"],
  ["ΐΐ", "ΐ"],
  ["ΰΰ", "ΰ"],
  ["ς", "σ"],
  ["ϐ", "β"],
  ["ϑ", "θ"],
  ["ϕ", "φ"],
  ["ϖ", "π"],
  ["ϰ", "κ"],
  ["ϱ", "ρ"],
  ["ϵ", "ε"],
  ["և", "եւ"],
  ["ᲀ", "в"],
  ["ᲁ", "д"],
  ["ᲂ", "о"],
  ["ᲃ", "с"],
  ["ᲄᲅ", "т"],
  ["ᲆ", "ъ"],
  ["ᲇ", "ѣ"],
  ["ᲈ", "ꙋ"],
  ["ẖ", "ẖ"],
  ["ẗ", "ẗ"],
  ["ẘ", "ẘ"],
  ["ẙ", "ẙ"],
  ["ẚ", "aʾ"],
  ["ẛ", "ṡ"],
  ["ὐ", "ὐ"],
  ["ὒ", "ὒ"],
  ["ὔ", "ὔ"],
  ["ὖ", "ὖ"],
  ["ᾀᾈ", "ἀι"],
  ["ᾁᾉ", "ἁι"],
  ["ᾂᾊ", "ἂι"],
  ["ᾃᾋ", "ἃι"],
  ["ᾄᾌ", "ἄι"],
  ["ᾅᾍ", "ἅι"],
  ["ᾆᾎ", "ἆι"],
  ["ᾇᾏ", "ἇι"],
  ["ᾐᾘ", "ἠι"],
  ["ᾑᾙ", "ἡι"],
  ["ᾒᾚ", "ἢι"],
  ["ᾓᾛ", "ἣι"],
  ["ᾔᾜ", "ἤι"],
  ["ᾕᾝ", "ἥι"],
  ["ᾖᾞ", "ἦι"],
  ["ᾗᾟ", "ἧι"],
  ["ᾠᾨ", "ὠι"],
  ["ᾡᾩ", "ὡι"],
  ["ᾢᾪ", "ὢι"],
  ["ᾣᾫ", "ὣι"],
  ["ᾤᾬ", "ὤι"],
  ["ᾥᾭ", "ὥι"],
  ["ᾦᾮ", "ὦι"],
  ["ᾧᾯ", "ὧι"],
  ["ᾲ", "ὰι"],
  ["ᾳᾼ", "αι"],
  ["ᾴ", "άι"],
  ["ᾶ", "ᾶ"],
  ["ᾷ", "ᾶι"],
  ["ῂ", "ὴι"],
  ["ῃῌ", "ηι"],
  ["ῄ", "ήι"],
  ["ῆ", "ῆ"],
  ["ῇ", "ῆι"],
  ["ῒ", "ῒ"],
  ["ῖ", "ῖ"],
  ["ῗ", "ῗ"],
  ["ῢ", "ῢ"],
  ["ῤ", "ῤ"],
  ["ῦ", "ῦ"],
  ["ῧ", "ῧ"],
  ["ῲ", "ὼι"],
  ["ῳῼ", "ωι"],
  ["ῴ", "ώι"],
  ["ῶ", "ῶ"],
  ["ῷ", "ῶι"],
  ["ﬀ", "ff"],
  ["ﬁ", "fi"],
  ["ﬂ", "fl"],
  ["ﬃ", "ffi"],
  ["ﬄ", "ffl"],
  ["ﬅﬆ", "st"],
  ["ﬓ", "մն"],
  ["ﬔ", "մե"],
  ["ﬕ", "մի"],
  ["ﬖ", "վն"],
  ["ﬗ", "մխ"]
];
const caseFolds = new Map(caseFoldGroups.flatMap(([characters, folded]) =>
  Array.from(characters, (character) => [character, folded] as const)));
const pythonSpace = /^[\u0009-\u000d\u001c-\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+|[\u0009-\u000d\u001c-\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/g;

export const searchKey = (value: string) => Array.from(value.normalize("NFKC").replace(pythonSpace, ""), (character) =>
  caseFolds.get(character) ?? (/[\u13a0-\u13fd\uab70-\uabbf]/.test(character) ? character.toUpperCase() : character.toLowerCase())).join("");

export function termPattern(term: string, flags = "") {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(/^[\x00-\x7f]+$/.test(term) ? "(?<![a-z0-9+#])" + escaped + "(?![a-z0-9+#])" : escaped, flags);
}

export function includesTerm(term: string, value: string) {
  return Boolean(term) && termPattern(term).test(value);
}

export const majorKey = (value: string) => searchKey(value).replace(/(?:\([^()]*\)\s*)+$/, "").trim();

export function majorFit(related: string[], id: string, name = id) {
  const identity = new Set([majorKey(id), majorKey(name)].filter(Boolean));
  const names = related.map(majorKey);
  if (identity.has(names[0])) return 3;
  if (names.some((value) => identity.has(value))) return 2;
  return names.some((value) => /^(?:全学科|全专业|不限)/.test(value)) ? 1 : 0;
}

export function matchesMajor(related: string[], id: string, name = id) {
  return !id || majorFit(related, id, name) > 0;
}

export function catalogMajorRank(id: string, majors: readonly { major_id: string; major_name: string }[], officialName = id) {
  const name = officialName;
  const otherNames = new Set(majors.filter((row) => row.major_id !== id).map((row) => searchKey(row.major_name)));
  const identity = new Set([searchKey(id), searchKey(name)].filter(Boolean));
  return (related: string[]) => {
    if (!identity.size) return 0;
    if (related.length && identity.has(searchKey(related[0]))) return 5;
    if (related.some((label) => identity.has(searchKey(label)))) return 4;
    return majorFit(related.filter((label) => !otherNames.has(searchKey(label))), id, name);
  };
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

const GENERIC_SKILL_STOP = new Set([
    "基础", "入门", "工具", "技能", "核心", "实验", "项目", "能力", "研究",
    "案例分析", "理论素养", "人文素养", "政治素养", "职业伦理", "伦理", "法规",
    "沟通", "协作", "方法", "思维", "应用", "原理", "概论", "导论", "编程", "模拟",
    "分析", "管理", "系统", "设计", "理论", "素养", "写作", "开发", "处理", "运营",
    "测试", "评估", "规范", "安全", "工作", "常识", "实务", "实战", "精通", "扎实",
    "掌握", "了解", "熟悉", "技术", "工程", "数据", "模型", "控制", "视觉", "网络", "软件", "硬件",
    "数据处理", "编程基础", "研究方法", "基础知识",
    "go", "ps", "id", "ae", "md", "and", "or", "with",
]);

const SKILL_ALIASES: Record<string, string[]> = {
    "typescript": ["ts"], "javascript": ["js", "ecmascript", "es6"], "python": ["py", "python3"],
    "html": ["html5"], "css": ["css3"],
    "c_lang": ["c语言", "c/c++"], "cpp": ["c++", "c/c++", "c++11", "c++14", "c++17", "c++20"], "csharp": ["c#"],
    "r_lang": ["r语言"], "golang": ["go语言"],
    "ai": ["人工智能", "artificial intelligence"], "机器学习": ["ml", "machine learning"],
    "深度学习": ["dl", "deep learning"], "llm": ["大语言模型", "大模型", "large language model"],
    "agent": ["ai agent", "智能体", "ai智能体", "多智能体", "multi-agent", "langchain", "langgraph", "rag", "agentic"],
    "多模态": ["multimodal", "vlm", "图文多模态", "视觉语言模型"],
    "强化学习": ["rl", "reinforcement learning", "drl"],
    "知识图谱": ["kg", "knowledge graph"],
    "具身智能": ["embodied ai", "vla", "人形机器人"],
    "微调": ["lora", "qlora", "sft", "rlhf", "模型微调"],
    "nlp": ["自然语言处理", "natural language processing"],
    "cv": ["计算机视觉", "机器视觉", "computer vision"],
    "sql": ["mysql", "postgresql", "postgres", "sqlite", "结构化查询语言"],
    "react": ["react.js", "reactjs"], "vue": ["vue.js", "vuejs", "vue2", "vue3"],
    "node.js": ["nodejs"], "spring boot": ["springboot"], "docker": ["dockerfile"],
    "kubernetes": ["k8s"], "单片机": ["mcu", "stm32", "esp32"], "嵌入式": ["embedded systems"],
    "fpga": ["现场可编程门阵列"], "verilog": ["systemverilog"], "pcb": ["电路板", "印制电路板"],
    "ros": ["ros2", "ros 2"], "plc": ["可编程逻辑控制器", "工业控制"],
    "matlab": ["mat lab"], "simulink": ["simu link"], "cad": ["计算机辅助设计", "autocad", "solidworks"],
    "unity": ["unity3d"], "图形学": ["计算机图形学", "computer graphics"],
    "figma": [], "ui设计": ["ui 设计", "用户界面设计", "ui"], "交互设计": ["interaction design", "ux design", "ux"],
    "photoshop": ["adobe photoshop"], "illustrator": ["adobe illustrator"],
    "premiere": ["adobe premiere pro", "adobe premiere", "premiere pro"],
    "after effects": ["adobe after effects", "ae动效", "ae 动效"],
    "indesign": ["adobe indesign"], "blender": [], "c4d": ["cinema 4d", "cinema4d"],
    "字体排版": ["网格排版", "版式设计"], "spss": ["ibm spss"], "stata": [],
    "计量经济学": ["econometrics"], "cpa": ["注册会计师"], "财务分析": ["financial analysis"],
    "法考": ["法律职业资格考试", "法律职业资格证"],
    "法律检索": ["法条检索", "juristic research", "legal research"],
    "catti": ["翻译专业资格"], "trados": ["sdl trados"],
    "笔译": ["笔口译", "口笔译", "书面翻译"], "口译": ["笔口译", "口笔译", "同声传译", "交替传译"],
    "本地化": ["l10n", "localization"], "临床": ["临床医学", "clinical medicine"],
    "医学影像": ["radiology", "medical imaging"], "护理": ["nursing"],
    "教学设计": ["instructional design"], "教师资格证": ["教资"], "行测": ["行政职业能力测验"],
    "申论": [], "公文写作": ["公文撰写"], "公共管理": ["public administration"],
    "公共政策": ["政策研究", "政策分析", "public policy"],
    "public_relations": ["公关", "公共关系", "public relations"], "pull_request": ["pull request"],
    "生物信息学": ["bioinformatics"], "概率统计": ["概率论与数理统计", "概率与统计"],
};

function baseCollege(value = "") {
  return searchKey(value.replace(/[（(][^）)]*[）)]/g, ""));
}
export function isGeneralCourse(module = "") {
  return /通识|新生研讨|general/i.test(module);
}

const ASCII_SKILL = /(?<![a-z0-9_+#])[a-z0-9]+(?:[._-][a-z0-9]+)*(?:\+\+|#)?/g;
const CJK_SKILL = /[\u3400-\u9fff]{2,}/g;
const ADOBE_CONTEXT = /illustrator|photoshop|indesign|版式|插画|(?<!计算机)(?<!机器)视觉|平面/;
const PR_CONTEXT = [
  [/公关|公共关系|public relations|媒体关系|舆情/, "public_relations"],
  [/pull request|代码审查|开源|(?<![a-z0-9])github(?![a-z0-9])/, "pull_request"],
  [/premiere|after effects|剪辑|视频制作|动效|(?<![a-z0-9])ae(?![a-z0-9])/, "premiere"],
] as const;
const EXPLICIT_LANGUAGE_TOKENS = new Set(["c_lang", "csharp", "r_lang"]);
const ALIAS_TOKENS = new Map<string, string[]>();
for (const [canonical, aliases] of Object.entries(SKILL_ALIASES)) {
  for (const alias of EXPLICIT_LANGUAGE_TOKENS.has(canonical) ? aliases : [canonical, ...aliases]) {
    ALIAS_TOKENS.set(alias, [...(ALIAS_TOKENS.get(alias) ?? []), canonical]);
  }
}
const ALIAS_PATTERNS: Record<string, string> = {
  法考: "(?<!算)法考",
  行测: "(?<!并)行测(?!试)",
};
const isAscii = (value: string) => /^[\x00-\x7f]$/.test(value);
const SKILL_PHRASES = new RegExp(Array.from(ALIAS_TOKENS.keys())
  .sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0))
  .map((alias) => ALIAS_PATTERNS[alias] ?? (
    (isAscii(alias[0]) ? "(?<![a-z0-9_+#])" : "") +
    alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
    (isAscii(alias[alias.length - 1]) ? "(?![a-z0-9_+#])" : "")
  )).join("|"), "g");

const skillTokenCache = new Map<string, string[]>();
export function skillTokens(value: string): string[] {
  const cached = skillTokenCache.get(value);
  if (cached) return [...cached];
  const text = searchKey(value);
  const tokens = new Set<string>();
  const remaining = text.replace(SKILL_PHRASES, (match) => {
    ALIAS_TOKENS.get(match)!.forEach((token) => tokens.add(token));
    return " ".repeat(match.length);
  });
  for (const [token] of Array.from(remaining.matchAll(ASCII_SKILL))) {
    if (token.length > 1 && !EXPLICIT_LANGUAGE_TOKENS.has(token) && token !== "pr" && /[a-z]/.test(token)) tokens.add(token);
  }
  for (const { 0: token, index } of Array.from(text.matchAll(CJK_SKILL))) {
    if (!remaining.slice(index, index! + token.length).includes(" ")) tokens.add(token);
  }
  if (includesTerm("go", text) && (text === "go" ||
      /后端|云原生|语言|编程|开发|技术栈|grpc|gin|java|python|golang|\bgo\s*\/|\/\s*go\b/.test(text))) tokens.add("golang");
  if (ADOBE_CONTEXT.test(text)) {
    if (includesTerm("ai", text) || text.includes("平面设计")) tokens.add("illustrator");
    if (!/人工智能|artificial intelligence/.test(text)) tokens.delete("ai");
  }
  if (includesTerm("pr", text)) {
    const meanings = PR_CONTEXT.filter(([cue]) => cue.test(text));
    if (meanings.length === 1) tokens.add(meanings[0][1]);
  }
  const result = Array.from(tokens).filter((token) => !GENERIC_SKILL_STOP.has(token));
  if (skillTokenCache.size >= 8192) skillTokenCache.delete(skillTokenCache.keys().next().value!);
  skillTokenCache.set(value, result);
  return [...result];
}

export function exclusionPenalty(keywords: string[], ...fields: string[]) {
  const text = searchKey(fields.join(" "));
  return Math.min(45, 15 * keywords.filter((word) => includesTerm(searchKey(word), text)).length);
}

export function rankDirectionsForMajor(directions: DirectionItem[], major?: CatalogMajorItem, plan?: import("@/types/api").MajorPlan) {
  if (!major) return directions;
  const courseSkills = (plan?.courses ?? [])
    .filter((course) => course.is_core && !isGeneralCourse(course.module))
    .flatMap((course) => course.skills_gained);
  const tokens = new Set([major.major_name, ...(major.major_core_skills ?? []), ...major.recommended_career_keywords, ...courseSkills]
    .flatMap((value) => skillTokens(value)));
  const score = (row: DirectionItem) => {
    const fit = majorFit(row.suitable_majors ?? [], major.major_id, major.major_name);
    const fitScore = fit === 3 ? 48 : fit === 2 ? 36 : fit === 1 ? 6 : 0;
    const discScore = row.suitable_disciplines?.includes(major.discipline_category) ? 12 : 0;
    const overlap = [...row.recommended_skills, ...row.languages_and_tools]
      .filter((value) => skillTokens(value).some((token) => tokens.has(token))).length;
    return fitScore + discScore + Math.min(18, overlap * 3);
  };
  return directions.map((row) => ({ row, score: score(row) })).sort((a, b) => b.score - a.score).map(({ row }) => row);
}

function queryList(values: string[] = []) {
  return values.flatMap((value) => value.split(/[,，]/)).map((value) => value.trim()).filter(Boolean);
}

export function matchLabs(data: AdvisorCatalog, filters: LabFilters = {}, excluded: string[] = [], preferredLabIds: string[] = []) {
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
    const result = skillTokens(value);
    cache.set(value, result);
    return result;
  };
  const owned = new Set(current.flatMap(tokens));
  const interesting = new Set(interests.flatMap(tokens));
  const specificList = Array.from(interesting).filter((token) => !broadResourceTerms.has(token));
  const specificInterests = new Set(specificList.length ? specificList : Array.from(interesting));
  const preferredRank = new Map(preferredLabIds.map((id, rank) => [id, rank]));
  const targetedTopic = !inferred && (specificInterests.size > 0 || preferredRank.size > 0);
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
    const topicTokens = new Set(tokens([lab.lab_name, ...lab.research_directions].join(" ")));
    const topicHits = Array.from(specificInterests).filter((token) => topicTokens.has(token)).length;
    const dirBonus = preferredRank.has(lab.lab_id) ? Math.max(12, 28 - 2 * preferredRank.get(lab.lab_id)!) : 0;
    const interestHits = skills.filter((value) => !matched.includes(value) && tokens(value).some((token) => specificInterests.has(token))).length;
    const crossMajor = lab.open_to_cross_majors !== false;
    let score: number;
    if (targetedTopic) {
      const matchedSpecific = matched.filter((value) => tokens(value).some((token) => owned.has(token) && !broadResourceTerms.has(token))).length;
      const matchedGeneric = matched.length - matchedSpecific;
      score = Math.min(44, topicHits * 18) + dirBonus + Math.min(22, matchedSpecific * 7 + matchedGeneric * 3)
        + Math.min(14, interestHits * 5) + 8 * Number(aligned) + 4 * Number(sameCollege);
    } else {
      const rawScore = 75 * (matched.length + 0.45 * interestHits) / Math.max(1, skills.length);
      const rounded = rawScore % 1 === 0.5 ? 2 * Math.round(rawScore / 2 - 0.25) : Math.round(rawScore);
      score = rounded + (inferred ? 22 : 12) * Number(aligned) + 8 * Number(sameCollege);
    }
    score -= (major && !sameCollege && !crossMajor ? 15 : 0) + exclusionPenalty(excluded, ...fields);
    const evidence = matched.slice(0, 4).join("、");
    let reason = evidence ? `已有或已修技能与课题组的${evidence}重合。` : interestHits
      ? "你感兴趣的主题与课题组要求有交集，可从待补技能入手。" : "可先对照课题组的核心技术和工具要求。";
    if (inferred) {
      reason = evidence ? `${major.major_name}培养方案中的${evidence}对应该组技能。`
        : `${major.major_name}培养方案与该组暂无明确的技能重合，可对照入门要求。`;
      if (!sameCollege) reason += crossMajor ? "属于跨学院匹配，可向团队确认进组要求。" : "属于跨学院匹配，团队标注暂不开放跨专业。";
    } else if (topicHits || dirBonus) {
      const matchedDirs = lab.research_directions.filter((d) => tokens(d).some((token) => specificInterests.has(token))).slice(0, 2);
      const dirLabel = (matchedDirs.length ? matchedDirs : lab.research_directions.slice(0, 2)).join("、");
      reason = `研究方向（${dirLabel}）高度契合你的目标方向` + (evidence ? `，并与已有技能${evidence}重合。` : "，可按待补技能起步。");
    }
    return [{ ...lab, match_score: Math.max(0, Math.min(100, score)), matched_skills: matched.slice(0, 6),
      missing_skills: gaps.slice(0, 6), match_reason: reason, match_mode: mode }];
  });
  return mode === "all" ? results : results.sort((a, b) => (b.match_score ?? 0) - (a.match_score ?? 0));
}

export function outletMatchesFilters(outlet: OutletItem, filters: OutletFilters) {
  return (["degree_preference", "cross_major_difficulty", "suzhou_ecosystem_fit"] as const)
    .every((field) => !searchKey(filters[field] ?? "") || searchKey(filters[field] ?? "") === searchKey(outlet[field] ?? ""));
}

export const broadResourceTerms = new Set([
  "人工智能", "软件", "网络", "数据", "视觉", "电子", "控制", "设计", "工程", "创新", "应用", "交叉",
  "科研", "前沿", "挑战杯", "国创赛", "互联网+", "统计", "技术", "python", "c++", "linux", "git",
]);


export function outletRequiredSkills(row: OutletItem) {
  const canonical = row.must_have_skills.filter((skill) => skill.trim());
  const requirements = new Map<string, string>();
  for (const skill of canonical.length ? canonical : row.hard_skills_matrix?.must_have ?? []) {
    const label = searchKey(skill);
    if (!label) continue;
    const tokens = skillTokens(skill).sort();
    const key = JSON.stringify(tokens.length ? tokens : label);
    if (!requirements.has(key)) requirements.set(key, skill.trim());
  }
  return Array.from(requirements.values());
}

export function skillMatches(skill: string, available: string[]) {
  const required = new Set(skillTokens(skill));
  return available.some((value) => skillTokens(value).some((token) => required.has(token)));
}

export function explainOutletSkillMatches(row: OutletItem, sourceSkills: string[]) {
  const required = outletRequiredSkills(row);
  const sources = new Map<string, string[]>();
  for (const source of unique(sourceSkills)) {
    for (const token of skillTokens(source)) sources.set(token, [...(sources.get(token) ?? []), source]);
  }
  const matched = required.flatMap((skill) => {
    const matchedBy = unique(skillTokens(skill).flatMap((token) => sources.get(token) ?? []));
    return matchedBy.length ? [{ skill, matchedBy }] : [];
  });
  const missing = required.filter((skill) => !matched.some((item) => item.skill === skill));
  return { required, matched, missing, percent: required.length ? Math.round(100 * matched.length / required.length) : 0 };
}

export function outletSkills(row: OutletItem) {
  return [...outletRequiredSkills(row), ...row.bonus_skills,
    ...Object.entries(row.hard_skills_matrix).flatMap(([group, skills]) => group === "must_have" ? [] : skills)];
}

export const freshGradReference = "应届生校招核心备考参考（对照主流企业公开校招口径整理，具体届别与笔面试形式请以目标单位当届官网公告为准）";

export function freshGradSearchFields(row: OutletItem) {
  const requirements = row.fresh_grad_requirements;
  return requirements ? [requirements.target_grad_profile, requirements.campus_exam_format,
    ...requirements.must_pass_core, ...requirements.resume_plus_points, ...requirements.not_required_for_fresh_grad, ...requirements.recruitment_sources] : [];
}

const OUTLET_RESOURCE_SUBJECTS: Record<string, RegExp> = {
  "公共管理与体制内": /公务员|选调|公共管理|公共政策|社会治理|基层治理|城市治理|地方政府|数字政府|政府改革|政务/,
  "外语与国际业务": /翻译|口译|笔译|本地化|外语|英语|跨文化|跨境|国际传播|catti|trados/,
  "语言服务与本地化": /翻译|口译|笔译|本地化|外语|英语|跨文化|catti|trados/,
  "视觉与体验设计": /视觉(?:传达|设计|创意)|品牌|字体|包装|动效|动画|艺术设计|交互设计|ui\/ux|工业设计|数字媒体艺术|美术|广告艺术|产品设计|设计学|服装设计|剪辑/,
  "AI与算法": /人工智能|机器学习|深度学习|推荐算法|数据科学|大数据|多模态|自然语言|数据智能|算法|计算机视觉|(?<![a-z0-9])(?:ai(?!\s*办公)|pytorch|tensorflow|kaggle)(?![a-z0-9])/,
};
const BIOMEDICAL_SUBJECT = /生物信息|生物医学|医学|医药|生命科学|肿瘤|测序|bioinformatics/;

export function matchOutletResources(outlet: OutletItem, data: AdvisorCatalog & {
  yrd_companies: OutletResourcesResponse["matched_companies"];
  career_playbooks: { major_to_playbook_map: Record<string, string> };
}): OutletResourcesResponse {
  const tokens = (fields: string[]) => new Set(fields.flatMap(skillTokens).filter((token) => !broadResourceTerms.has(token)));
  const topic = tokens([outlet.title, outlet.category]);
  const core = new Set(Array.from(tokens(outletRequiredSkills(outlet))).filter((term) => !topic.has(term)));
  const supporting = new Set(Array.from(tokens(outletSkills(outlet))).filter((term) => !topic.has(term) && !core.has(term)));
  const majors = new Set(outlet.related_majors.map(searchKey).filter((term) => term && !["全专业", "全学科", "不限"].includes(term)));
  const discipline = OUTLET_RESOURCE_SUBJECTS[topic.has("本地化") ? "语言服务与本地化" : outlet.category];
  const overlap = (a: Set<string>, b: Set<string>) => Array.from(a).filter((term) => b.has(term)).length;
  const catalog = data.majors_catalog.majors;
  if (outlet.category === "公共管理与体制内" && !catalog.some((row) => majors.has(searchKey(row.major_name)))) {
    for (const name of ["公共事业管理", "行政管理", "法学", "知识产权", "社会学", "社会工作"]) majors.add(name);
  }
  const playbooks = data.career_playbooks.major_to_playbook_map;
  const clusters = new Set(catalog.filter((row) => majors.has(searchKey(row.major_id)) || majors.has(searchKey(row.major_name)))
    .map((row) => playbooks[row.major_id]));
  const sectorTokens = tokens([outlet.industry_sector.replace(/[\/·]/g, " ")]);
  const companies = data.yrd_companies.map((row) => {
    const related = overlap(majors, new Set(row.suited_majors.map(searchKey)));
    const clusterFit = row.discipline_clusters.some((cluster) => clusters.has(cluster));
    const sectorFit = Boolean(searchKey(outlet.industry_sector) && contains(outlet.industry_sector, row.industry_sector));
    const fields = [row.industry_sector, ...row.typical_intern_roles];
    const subjectFit = Boolean(discipline?.test(searchKey(fields.join(" "))));
    const roles = tokens(fields);
    return { row, score: 5 * Math.min(3, related) + 5 * Number(sectorFit) + 4 * Number(subjectFit)
      + 3 * overlap(topic, roles) + 2 * overlap(sectorTokens, roles) + 2 * Number(clusterFit) };
  });

  function rank<T>(rows: T[], fields: (row: T) => [string[], string[], string[]], limit: number, tie = (_row: T) => 0) {
    return rows.flatMap((row) => {
      const [names, skills, related] = fields(row);
      const identity = searchKey(names.join(" "));
      if (outlet.category === "AI与算法" && BIOMEDICAL_SUBJECT.test(identity)) return [];
      const disciplineFit = Boolean(discipline?.test(identity));
      if (discipline && !disciplineFit) return [];
      const subject = tokens(names);
      const evidence = new Set(Array.from(subject).concat(Array.from(tokens(skills))));
      const major = overlap(majors, new Set(related.map(searchKey)));
      const topicSubject = overlap(topic, subject);
      const topicEvidence = overlap(topic, evidence);
      const coreEvidence = overlap(core, evidence);
      const supportingEvidence = overlap(supporting, evidence);
      const coherent = disciplineFit || topicSubject || overlap(core, subject) ||
        (major && (topicEvidence || coreEvidence || supportingEvidence)) || (coreEvidence && supportingEvidence);
      if (!coherent) return [];
      const score = 4 * Number(disciplineFit) + 5 * topicSubject + 2 * topicEvidence + 3 * coreEvidence
        + supportingEvidence + 2 * Math.min(3, major);
      return score ? [{ row, score }] : [];
    }).sort((a, b) => b.score - a.score || tie(a.row) - tie(b.row)).slice(0, limit).map(({ row }) => row);
  }

  return {
    outlet,
    matched_companies: companies.filter(({ score }) => score > 0).sort((a, b) => b.score - a.score).slice(0, 6).map(({ row }) => row),
    matched_competitions: rank(data.competitions, (row) => [
      [row.name, row.hard_tech_track ?? "", ...(row.aliases ?? [])], row.required_skills,
      [...row.related_majors, ...(row.suitable_majors ?? [])],
    ], 6, (row) => row.tier === "T0" ? 0 : row.tier === "T1" ? 1 : 2),
    matched_labs: rank(data.labs, (row) => [[row.lab_name, ...row.research_directions], allLabSkills(row), row.related_majors], 6),
    matched_directions: rank(data.directions.directions, (row) => [
      [row.name], [...row.recommended_skills, ...row.languages_and_tools, ...(row.related_outlet_keywords ?? []),
        ...(data.advisor.direction_aliases[row.direction_id] ?? [])], row.suitable_majors ?? [],
    ], 4),
  };
}
