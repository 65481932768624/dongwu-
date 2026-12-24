import type {
  AcademicEvaluateResponse,
  AdvisorChatRequest,
  AdvisorChatResponse,
  AIRiskLevel,
  AdvisorInterviewRequest,
  MajorCatalogFilters,
  OutletFilters,
  LabFilters,
  CompetitionFilters,
  CounselorOverviewResponse,
  CourseTreeNode,
  EmailDraftResponse,
  GoalType,
  MajorSummary,
  MajorPlan,
  PlannerResponse,
  PoliciesBundle,
  TaskItem,
  TransferDiffResult,
  WhitelistCatalogMeta,
  V6Experiences,
  CareerPlaybooksResponse,
  CompanyFilters,
  GraduateProgramFilters,
  GraduateProgramsResponse,
  YrdCompanyItem,
  AllMajorsCatalogResponse,
  CompetitionItem,
  LabItem,
  OutletItem,
  IntentTaxonomy,
  DirectionsCatalogResponse,
} from "@/types/api";

import { completeExperiences } from "./experienceValidation";
import { safeStudentText, sanitizeCorrection, sanitizeLabFilters, type CorrectionPayload } from "./privacy";
import { chatFromSnapshot, openingInterview, interviewFromSnapshot, directionDetail, filterDirections, type AdvisorCatalog } from "./staticAdvisor";
import {
  catalogMajorRank,
  contains,
  freshGradSearchFields,
  majorFit,
  matchLabs,
  matchOutletResources,
  matchesMajor,
  outletMatchesFilters,
  outletSkills,
  searchKey,
  skillMatches,
} from "./matching";
import { moduleCredits, orderCourses } from "./academicCredits";
import { staticTransferDiff, type TransferCandidate } from "./staticTransfer";
import { understandQuery } from "./staticIntent";

interface DemoSnapshot extends AdvisorCatalog {
  version: string;
  health: { status: string; llm_mode: string; models: string[] };
  majors: MajorSummary[];
  whitelist_84: WhitelistCatalogMeta;
  policies: PoliciesBundle;
  graduate_programs: GraduateProgramsResponse;
  yrd_companies: YrdCompanyItem[];
  career_playbooks: CareerPlaybooksResponse;
  counselor: CounselorOverviewResponse;
  experiences: V6Experiences;
  transfer_candidates: Record<string, Record<string, TransferCandidate[]>>;
}

interface BootstrapChunk {
  version: string;
  health: { status: string; llm_mode: string; models: string[] };
  majors: MajorSummary[];
  majors_catalog: AllMajorsCatalogResponse;
}

type BootstrapPayload = Omit<BootstrapChunk, "majors"> & { majors?: MajorSummary[] };

function summarizeMajor(row: AllMajorsCatalogResponse["majors"][number] & { course_count?: number }): MajorSummary {
  const { major_id, major_name, college, college_url, degree, has_detailed_dag,
    source_url, collected_at, confidence_status, stale_warning } = row;
  return {
    major_id, major_name, college, college_url, degree, has_detailed_dag,
    source_url, collected_at, confidence_status, stale_warning,
    total_credits_required: row.total_credits_reference,
    course_count: row.course_count ?? row.semester_course_plan?.length ?? 0,
  };
}

interface AdvisorChunk {
  advisor: AdvisorCatalog["advisor"];
  intent_taxonomy?: IntentTaxonomy;
}

interface DirectionsChunk {
  directions: DirectionsCatalogResponse;
  direction_matches: AdvisorCatalog["direction_matches"];
}

const CHUNK_VERSION = "11.0";
const chunkCache = new Map<string, Promise<unknown>>();
let monolithSnapshot: DemoSnapshot | null = null;
let bootstrapPromise: Promise<BootstrapChunk> | null = null;
const correctionKey = "soopath_static_corrections";
const creditSections = [
  "general_education_required",
  "general_education_electives",
  "freshman_seminar",
  "innovation_and_practice",
  "graduation_and_credit_system",
];

function basePrefix() {
  return (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/$/, "");
}

function sameFilter(filter: string | undefined, value: string) {
  return !filter || searchKey(filter) === searchKey(value);
}

function rankByMajor<T>(
  majorsCatalog: AllMajorsCatalogResponse,
  majors: MajorSummary[],
  rows: T[],
  majorId: string,
  strict: boolean,
  majorsOf: (row: T) => string[],
) {
  const rank = catalogMajorRank(
    majorId,
    majorsCatalog.majors,
    majors.find((row) => row.major_id === majorId)?.major_name,
  );
  return rows
    .map((row) => ({ row, score: rank(majorsOf(row)) }))
    .filter(({ score }) => !strict || !majorId || score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ row }) => row);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function completeSnapshot(value: unknown): value is DemoSnapshot {
  const data = value as DemoSnapshot;
  const hasRows = (rows: unknown, minimum: number) => Array.isArray(rows) && rows.length >= minimum && rows.every(isRecord);
  const textList = (value: unknown, minimum = 0) =>
    Array.isArray(value) && value.length >= minimum && value.every((item) => typeof item === "string" && item.trim().length > 0);
  if (
    !hasRows(data?.majors_catalog?.majors, 143) ||
    data.majors_catalog.total !== data.majors_catalog.majors.length ||
    !hasRows(data.majors, 143) ||
    !hasRows(data.outlets, 306) ||
    !hasRows(data.directions?.directions, 60) ||
    !hasRows(data.labs, 200) ||
    !hasRows(data.competitions, 175) ||
    !hasRows(data.whitelist_84?.items, 84) ||
    !completeExperiences(data.experiences) ||
    !hasRows(data.graduate_programs?.programs, 227) ||
    !textList(data.graduate_programs?.colleges, 29) ||
    !hasRows(data.yrd_companies, 235) ||
    !hasRows(data.career_playbooks?.playbooks, 6) ||
    !isRecord(data.career_playbooks?.major_to_playbook_map) ||
    Object.keys(data.career_playbooks.major_to_playbook_map).length !== 143
  ) {
    return false;
  }
  const decoders = data.policies?.policy_decoders?.guides;
  const calendar = data.policies?.campus_calendar;
  if (
    !isRecord(decoders) ||
    Object.keys(decoders).length !== 14 ||
    !Object.values(decoders).every((guide) => {
      const table = guide.comparison_table;
      return (
        hasRows(guide.by_persona, 1) &&
        hasRows(guide.journey_steps, 1) &&
        hasRows(guide.top_five_pitfalls, 1) &&
        hasRows(guide.jargon_buster, 7) &&
        textList(guide.required_materials_checklist, 5) &&
        hasRows(guide.deep_faq, 5) &&
        hasRows(guide.eligibility_conditions_matrix, 6) &&
        hasRows(guide.sub_policies_encyclopedia, 4) &&
        hasRows(guide.plain_language_scenarios, 3) &&
        hasRows(guide.kpi_cards, 3) &&
        guide.kpi_cards!.every(
          (card) =>
            [card.label, card.value, card.note].every((value) => typeof value === "string" && value.trim()) &&
            ["dongwu", "lake", "pine", "ginkgo"].includes(card.tone),
        ) &&
        table &&
        typeof table.title === "string" &&
        textList(table.columns, 2) &&
        Array.isArray(table.rows) &&
        table.rows.length > 0 &&
        table.rows.every((row) => textList(row, table.columns.length) && row.length === table.columns.length)
      );
    }) ||
    !hasRows(calendar?.events, 96) ||
    !textList(calendar?.categories, 9) ||
    new Set(calendar.events!.map((event) => event.category)).size !== 9 ||
    new Set(calendar.events!.map((event) => event.event_id)).size !== calendar.events!.length ||
    new Set(calendar.categories).size !== 9 ||
    !calendar.events!.every(
      (event) =>
        calendar.categories!.includes(event.category) &&
        typeof event.event_id === "string" &&
        event.event_id &&
        Number.isInteger(event.month) &&
        event.month >= 1 &&
        event.month <= 12,
    ) ||
    !data.outlets.every(
      ({ fresh_grad_requirements: row, ai_impact_warning: warning }) =>
        row &&
        row.cohort_scope &&
        warning &&
        Number.isInteger(warning.risk_score) &&
        warning.risk_score >= 1 &&
        warning.risk_score <= 5 &&
        typeof row.target_grad_profile === "string" &&
        row.target_grad_profile.trim() &&
        typeof row.campus_exam_format === "string" &&
        row.campus_exam_format.trim() &&
        [row.must_pass_core, row.resume_plus_points, row.not_required_for_fresh_grad, row.recruitment_sources].every((field) =>
          textList(field),
        ) &&
        Array.isArray(row.recruitment_source_links) &&
        row.recruitment_source_links.length > 0 &&
        row.recruitment_source_links.every((link) => typeof link?.name === "string" && Boolean(link.name.trim()) && /^https:\/\//.test(link.url)),
    )
  ) {
    return false;
  }
  const advisor = data.advisor;
  const interview = advisor?.interview;
  if (
    !hasRows(advisor?.policies, 1) ||
    !Array.isArray(advisor.word_stop) ||
    !isRecord(advisor.policy_terms) ||
    !isRecord(advisor.direction_aliases) ||
    !isRecord(advisor.lab_skill_aliases) ||
    ![
      advisor.undecided_pattern,
      advisor.follow_up_pattern,
      advisor.policy_cue_pattern,
      advisor.direction_cue_pattern,
      advisor.profile_intro_pattern,
      advisor.career_cue_pattern,
      interview?.goal_revision_pattern,
      interview?.level_pattern,
    ].every((field) => typeof field === "string" && field.length > 0) ||
    !isRecord(interview?.goals) ||
    !isRecord(interview.policy_terms) ||
    !hasRows(interview.policy_cards, 1) ||
    !Array.isArray(interview.questions) ||
    interview.questions.length !== 6 ||
    !Array.isArray(interview.levels) ||
    !Array.isArray(interview.interests) ||
    !Array.isArray(interview.stage_advice) ||
    interview.stage_advice.length < 5
  ) {
    return false;
  }
  const policies = data.policies;
  if (
    !hasRows(policies?.scholarships, 7) ||
    !isRecord(policies.metadata) ||
    ![
      policies.advancement,
      policies.all_advancement?.sections,
      policies.entrepreneurship,
      policies.party_youth_league,
      policies.study_abroad,
      policies.curriculum_credit_rules,
      policies.financial_aid,
      policies.campus_calendar,
      data.intent_taxonomy?.colloquial_synonyms,
    ].every((group) => isRecord(group) && Object.keys(group).length > 0) ||
    !creditSections.every((key) => isRecord(policies.curriculum_credit_rules[key]))
  ) {
    return false;
  }
  if (!data.majors_catalog.majors.every(({ major_id }) => data.major_plans[major_id]?.courses?.length && data.major_plans[major_id]?.modules?.length)) {
    return false;
  }
  const detailed = data.majors_catalog.majors.filter((row) => row.has_detailed_dag);
  return detailed.length >= 28 && detailed.every(({ major_id: source }) => detailed.every(({ major_id: target }) => Array.isArray(data.transfer_candidates?.[source]?.[target])));
}

function correctionHistory(storage: Storage, majorNames?: ReadonlySet<string>) {
  const raw = storage.getItem(correctionKey);
  let records: unknown;
  try {
    records = raw ? JSON.parse(raw) : [];
  } catch {
    records = [];
  }
  return Array.isArray(records)
    ? records.slice(-20).flatMap((row: unknown) => {
        if (!isRecord(row) || typeof row.target_type !== "string" || typeof row.target_id !== "string" || typeof row.issue_description !== "string") {
          return [];
        }
        const { fields } = sanitizeCorrection(
          {
            target_type: row.target_type,
            target_id: row.target_id,
            issue_description: row.issue_description,
            suggested_source_url: typeof row.suggested_source_url === "string" ? row.suggested_source_url : "",
          },
          majorNames,
        );
        return [
          {
            ...fields,
            ticket_id: typeof row.ticket_id === "string" && /^demo_corr_[a-z0-9]{1,8}$/.test(row.ticket_id) ? row.ticket_id : "",
            saved_at: typeof row.saved_at === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(row.saved_at) ? row.saved_at : "",
          },
        ];
      })
    : [];
}

function sanitizeStoredCorrections(catalog: AllMajorsCatalogResponse) {
  if (typeof window === "undefined") return;
  try {
    const storage = window.localStorage;
    if (storage.getItem(correctionKey) !== null) {
      storage.setItem(correctionKey, JSON.stringify(correctionHistory(storage, new Set(catalog.majors.map((row) => row.major_name)))));
    }
  } catch {
    // The correction form reports unavailable storage when submitted.
  }
}

async function fetchJson<T>(relativePath: string): Promise<T> {
  const url = `${basePrefix()}/data-chunks/${relativePath}?v=${CHUNK_VERSION}`;
  const res = await fetch(url, { cache: "force-cache" });
  if (!res.ok) throw new Error(`无法加载静态数据分片：${relativePath}`);
  return (await res.json()) as T;
}

function acceptSnapshot(data: unknown): DemoSnapshot {
  if (!completeSnapshot(data)) {
    throw new Error("静态演示快照版本不完整，请刷新重试");
  }
  monolithSnapshot = data;
  sanitizeStoredCorrections(data.majors_catalog);
  return data;
}

async function loadBootstrap(): Promise<BootstrapChunk> {
  if (monolithSnapshot) return monolithSnapshot;
  if (!bootstrapPromise) {
    bootstrapPromise = fetchJson<BootstrapPayload | DemoSnapshot>("bootstrap.json")
      .then((parsed) => {
        if (parsed && "major_plans" in parsed) return acceptSnapshot(parsed);
        if (
          !parsed ||
          (parsed.majors !== undefined && (!Array.isArray(parsed.majors) || parsed.majors.length < 143)) ||
          !parsed.majors_catalog ||
          !Array.isArray(parsed.majors_catalog.majors) ||
          parsed.majors_catalog.majors.length < 143
        ) {
          throw new Error("静态演示快照版本不完整，请刷新重试");
        }
        sanitizeStoredCorrections(parsed.majors_catalog);
        return { ...parsed, majors: parsed.majors ?? parsed.majors_catalog.majors.map(summarizeMajor) };
      })
      .catch((error: unknown) => {
        bootstrapPromise = null;
        throw error;
      });
  }
  return bootstrapPromise;
}

function loadChunk<T>(key: string, path: string, monolithPicker: (s: DemoSnapshot) => T, validator?: (value: T) => boolean): Promise<T> {
  if (monolithSnapshot) return Promise.resolve(monolithPicker(monolithSnapshot));
  const cached = chunkCache.get(key) as Promise<T> | undefined;
  if (cached) return cached;
  const pending = (async () => {
    try {
      const chunk = await fetchJson<T>(path);
      if (monolithSnapshot) return monolithPicker(monolithSnapshot);
      const data = isRecord(chunk) && "major_plans" in chunk ? monolithPicker(acceptSnapshot(chunk)) : chunk;
      if (validator && !validator(data)) {
        throw new Error("静态演示快照版本不完整，请刷新重试");
      }
      return data;
    } catch (error) {
      if (bootstrapPromise) {
        await bootstrapPromise.catch(() => undefined);
        if (monolithSnapshot) return monolithPicker(monolithSnapshot);
      }
      throw error;
    }
  })().catch((error: unknown) => {
    chunkCache.delete(key);
    throw error;
  });
  chunkCache.set(key, pending);
  return pending;
}

const loadOutlets = () => loadChunk<OutletItem[]>("outlets", "outlets.json", (s) => s.outlets);
const loadLabs = () => loadChunk<LabItem[]>("labs", "labs.json", (s) => s.labs);
const loadCompetitions = () => loadChunk<CompetitionItem[]>("competitions", "competitions.json", (s) => s.competitions);
const loadPolicies = () => loadChunk<PoliciesBundle>("policies", "policies.json", (s) => s.policies);
const loadGraduatePrograms = () => loadChunk<GraduateProgramsResponse>("graduate_programs", "graduate_programs.json", (s) => s.graduate_programs);
const loadCompanies = () => loadChunk<YrdCompanyItem[]>("yrd_companies", "yrd_companies.json", (s) => s.yrd_companies);
const loadPlaybooks = () => loadChunk<CareerPlaybooksResponse>("career_playbooks", "career_playbooks.json", (s) => s.career_playbooks);
const loadWhitelist = () => loadChunk<WhitelistCatalogMeta>("whitelist", "whitelist.json", (s) => s.whitelist_84);
const loadCounselor = () => loadChunk<CounselorOverviewResponse>("counselor", "counselor.json", (s) => s.counselor);
const loadTransfer = () =>
  loadChunk<Record<string, Record<string, TransferCandidate[]>>>("transfer", "transfer.json", (s) => s.transfer_candidates);
const loadAdvisorChunk = () =>
  loadChunk<AdvisorChunk>("advisor", "advisor.json", (s) => ({ advisor: s.advisor, intent_taxonomy: s.intent_taxonomy }));
const loadDirectionsChunk = () =>
  loadChunk<DirectionsChunk>("directions", "directions.json", (s) => ({
    directions: s.directions,
    direction_matches: s.direction_matches,
  }));
const loadExperiences = () =>
  loadChunk<V6Experiences>("experiences", "experiences.json", (s) => s.experiences, (value) => completeExperiences(value));

async function loadMajorPlan(majorId: string): Promise<MajorPlan> {
  if (!majorId) throw new Error("未找到该专业培养方案");
  if (monolithSnapshot) {
    const plan = monolithSnapshot.major_plans[majorId];
    if (!plan) throw new Error("未找到该专业培养方案");
    return plan;
  }
  const safeId = majorId.replace(/[^a-zA-Z0-9_-]/g, "");
  const plan = await loadChunk<MajorPlan>(`plan:${safeId}`, `plans/${encodeURIComponent(safeId)}.json`, (s) => s.major_plans[majorId]);
  if (!plan) throw new Error("未找到该专业培养方案");
  return plan;
}

async function buildAdvisorCatalog(majorId?: string): Promise<AdvisorCatalog & {
  yrd_companies: YrdCompanyItem[];
  graduate_programs: GraduateProgramsResponse;
  career_playbooks: CareerPlaybooksResponse;
  majors: MajorSummary[];
}> {
  const [boot, advisorChunk, directionsChunk, labs, competitions, outlets, graduate_programs, yrd_companies, career_playbooks] =
    await Promise.all([
      loadBootstrap(),
      loadAdvisorChunk(),
      loadDirectionsChunk(),
      loadLabs(),
      loadCompetitions(),
      loadOutlets(),
      loadGraduatePrograms(),
      loadCompanies(),
      loadPlaybooks(),
    ]);
  const major_plans: Record<string, MajorPlan> = {};
  if (monolithSnapshot) {
    Object.assign(major_plans, monolithSnapshot.major_plans);
  } else if (majorId && boot.majors_catalog.majors.some((row) => row.major_id === majorId)) {
    major_plans[majorId] = await loadMajorPlan(majorId).catch(() => undefined as unknown as MajorPlan);
    if (!major_plans[majorId]) delete major_plans[majorId];
  }
  return {
    advisor: advisorChunk.advisor,
    intent_taxonomy: advisorChunk.intent_taxonomy,
    directions: directionsChunk.directions,
    direction_matches: directionsChunk.direction_matches,
    labs,
    competitions,
    outlets,
    major_plans,
    majors_catalog: boot.majors_catalog,
    majors: boot.majors,
    graduate_programs,
    yrd_companies,
    career_playbooks,
  };
}

function sanitizeText(raw: string): { text: string; clean: boolean } {
  const text = safeStudentText(raw);
  return { text, clean: text === raw };
}

const GOAL_LABELS: Record<GoalType, string> = {
  direct_employment: "直接就业",
  postgrad_exam: "考研深造",
  postgrad_recommend: "保研推免",
  study_abroad: "海外留学",
  civil_service: "考公选调",
  research_lab: "科研进组",
  major_transfer: "转专业准备",
  scholarship: "冲刺奖学金",
  entrepreneurship: "大创与双创",
};

const GRADE_LABELS = ["大一", "大二", "大三", "大四", "大五"];

const GOAL_TEMPLATES: Record<GoalType, [TaskItem["category"], string, string, string, number]> = {
  direct_employment: ["就业实战", "锁定目标细分岗位与大纲", "完成核心项目里程碑与代码沉淀", "刷高频基础题并推进实战模块", 3],
  postgrad_exam: ["课程与绩点", "确认考研初试科目与参考书", "完成一轮专业课章节精读与笔记", "保持数学/英语每日定点训练", 3.5],
  postgrad_recommend: ["课程与绩点", "稳住专业前 15% 绩点并核对推免细则", "整理综测竞赛/科研加分项与四六级", "核心课程每周错题复盘与平时分维护", 3],
  study_abroad: ["课程与绩点", "核对境外升学与交换申请节点", "整理成绩单、语言要求与推荐材料", "完成一组语言练习并跟进申请清单", 3],
  civil_service: ["志愿与双创", "对照选调条件规划入党与学生工作", "梳理行测/申论基础模块与时政积累", "保持每周时政阅读与结构化表达练习", 2.5],
  research_lab: ["科研进组", "筛选 2–3 个苏大目标课题组并补齐前置技能", "精读目标导师 2 篇代表论文并写笔记", "复现一个小型实验或准备礼貌进组自荐信", 3],
  major_transfer: ["课程与绩点", "核对转入学院绩点与笔面试考核大纲", "对照转专业置换表补学核心前置课", "完成目标专业入门编程/学科基础练习", 3],
  scholarship: ["奖学金与综测", "对照国奖/综合奖学金条件拆解绩点与德育目标", "核对志愿汇时长与学院社会实践加分节点", "整理阶段成果与荣誉佐证材料", 2],
  entrepreneurship: ["志愿与双创", "组建跨专业大创团队并联系指导教师", "打磨大创/国创赛项目计划书与最小原型", "推进用户调研或技术原型验证", 2.5],
};

function makeId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function calcWeeklyHours(tasks: TaskItem[]): number {
  return (
    Math.round(
      tasks
        .filter((t) => t.horizon === "week" && !t.completed)
        .reduce((acc, t) => acc + t.estimated_hours, 0) * 10,
    ) / 10
  );
}

function buildOverloadWarning(hours: number, available: number): string | null {
  const cap = Math.min(available, 18);
  if (hours <= cap) return null;
  return `本周安排 ${hours} 小时，已超过建议上限 ${cap} 小时。请优先保留专业核心课与近期截止项，其余竞赛或拓展任务可延后至下周，留出充足休息时间防内卷。`;
}

export const staticDemoApi = {
  /** Opportunistically warms active major plan when browser is idle. */
  prefetchIdle(majorId: string) {
    if (typeof window === "undefined") return;
    const warm = () => {
      void loadMajorPlan(majorId).catch(() => {});
    };
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback;
    if (typeof idle === "function") idle(warm);
    else window.setTimeout(warm, 900);
  },

  async health() {
    return (await loadBootstrap()).health;
  },

  async getNluTaxonomy() {
    return (await loadAdvisorChunk()).intent_taxonomy;
  },

  async listMajors() {
    return (await loadBootstrap()).majors;
  },

  async getMajorsCatalog(params: MajorCatalogFilters = {}) {
    const catalog = (await loadBootstrap()).majors_catalog;
    const q = searchKey(params.q ?? "");
    const majors = catalog.majors.filter(
      (row) =>
        (!params.college || searchKey(params.college) === searchKey(row.college)) &&
        (!params.discipline_category || searchKey(params.discipline_category) === searchKey(row.discipline_category)) &&
        (params.has_detailed_dag === undefined || params.has_detailed_dag === row.has_detailed_dag) &&
        [row.major_id, row.major_name, row.major_code, row.college, row.discipline_category].some((field) => searchKey(field).includes(q)),
    );
    return { ...catalog, majors, total: majors.length };
  },

  async getMajorPlan(majorId: string) {
    return loadMajorPlan(majorId);
  },

  async evaluateAcademic(payload: {
    major_id: string;
    current_semester: number;
    completed_course_ids: string[];
    target_transfer_major_id?: string | null;
  }): Promise<AcademicEvaluateResponse> {
    const plan = await loadMajorPlan(payload.major_id);
    const doneSet = new Set(plan.courses.filter((course) => payload.completed_course_ids.includes(course.course_id)).map((course) => course.course_id));

    const courseNodes: CourseTreeNode[] = orderCourses(plan.courses).map((c) => {
      const missing = c.prerequisites.filter((p) => !doneSet.has(p));
      const status = doneSet.has(c.course_id) ? "completed" : missing.length === 0 ? "unlocked" : "locked_by_prereq";
      return {
        course_id: c.course_id,
        name: c.name,
        credits: c.credits,
        recommended_semester: c.recommended_semester,
        module: c.module,
        course_type: c.course_type ?? "",
        prerequisites: c.prerequisites,
        is_core: c.is_core,
        skills_gained: c.skills_gained,
        status,
        missing_prereqs: status === "completed" ? [] : missing,
      };
    });

    const completedCourses = plan.courses.filter((c) => doneSet.has(c.course_id));
    const completedCredits = Math.round(completedCourses.reduce((s, c) => s + c.credits, 0) * 100) / 100;
    const totalReq = plan.total_credits_required;
    const completionPct = totalReq > 0 ? Math.min(100, Math.round((completedCredits / totalReq) * 1000) / 10) : 0;

    const moduleGaps = moduleCredits(plan, completedCourses);
    const unlockedNext = courseNodes.filter((c) => c.status === "unlocked" && c.recommended_semester <= payload.current_semester + 1);
    const acquiredSkills = Array.from(new Set(completedCourses.flatMap((c) => c.skills_gained)));

    let transferDiff: TransferDiffResult | null = null;
    if (payload.target_transfer_major_id) {
      const [target, candidates] = await Promise.all([loadMajorPlan(payload.target_transfer_major_id), loadTransfer()]);
      transferDiff = staticTransferDiff(plan, target, doneSet, candidates[plan.major_id]?.[target.major_id] ?? []);
    }

    return {
      major_id: plan.major_id,
      has_detailed_dag: plan.has_detailed_dag,
      has_credit_table: Boolean(plan.modules.length && plan.courses.length),
      major_core_skills: plan.major_core_skills ?? [],
      curriculum_highlights: plan.curriculum_highlights ?? [],
      major_name: plan.major_name,
      college: plan.college,
      current_semester: payload.current_semester,
      total_credits_required: totalReq,
      completed_credits: completedCredits,
      completion_pct: completionPct,
      course_nodes: courseNodes,
      module_gaps: moduleGaps,
      unlocked_next_courses: unlockedNext,
      acquired_skills: acquiredSkills,
      transfer_diff: transferDiff,
      provenance: {
        source_url: plan.source_url,
        collected_at: plan.collected_at,
        confidence_status: plan.confidence_status,
        stale_warning: plan.stale_warning,
      },
    };
  },

  async listLabs(params: LabFilters = {}) {
    const clean = sanitizeLabFilters(params);
    const [boot, labs, advisorChunk] = await Promise.all([loadBootstrap(), loadLabs(), loadAdvisorChunk()]);
    const major_plans: Record<string, MajorPlan> = {};
    if (clean.major_id && boot.majors_catalog.majors.some((row) => row.major_id === clean.major_id)) {
      const plan = await loadMajorPlan(clean.major_id).catch(() => undefined);
      if (plan) major_plans[clean.major_id] = plan;
    }
    return matchLabs(
      {
        labs,
        advisor: advisorChunk.advisor,
        majors_catalog: boot.majors_catalog,
        major_plans,
        directions: { total: 0, domain_groups: [], directions: [], version: "9.0" } as unknown as DirectionsCatalogResponse,
        direction_matches: {},
        competitions: [],
        outlets: [],
      },
      clean,
    );
  },

  async draftLabEmail(payload: {
    lab_id: string;
    student_major: string;
    student_grade: number;
    student_skills: string[];
    completed_courses: string[];
    student_note?: string;
  }): Promise<EmailDraftResponse> {
    const lab = (await loadLabs()).find((l) => l.lab_id === payload.lab_id);
    if (!lab) throw new Error("未找到指定课题组");
    const clean = (value: string) => safeStudentText(value);
    const grade = GRADE_LABELS[payload.student_grade - 1] ?? "本科";
    const preparation = [
      payload.completed_courses.length ? "已修课程包括" + payload.completed_courses.slice(0, 6).map(clean).join("、") : "",
      payload.student_skills.length ? "目前接触过" + payload.student_skills.slice(0, 6).map(clean).join("、") : "",
    ].filter(Boolean);
    const studentMajor = clean(payload.student_major);
    const directions = lab.research_directions.slice(0, 3).join("、");
    const greeting = lab.advisor_name === "未检索到公开信息" ? "课题组老师，您好！" : lab.advisor_name + "老师，您好！";
    const interest = directions
      ? `我对课题组在${directions}方向的研究很感兴趣，想了解本科生可以从哪些基础任务开始。`
      : "我想了解课题组目前的研究方向，以及本科生可以参与的基础训练。";
    const background = preparation.length ? preparation.join("；") + "。" : "我愿意先按建议补齐相关基础。";
    const subject = `${grade}${studentMajor}本科生科研学习自荐`;
    const body =
      `${greeting}\n\n我是${studentMajor}专业${grade}学生。${interest}\n\n${background}` +
      "如果课题组有适合本科生的训练机会，我愿意从文献阅读、基础复现或老师建议的入门任务做起。" +
      "若您方便，想请教近期可以优先准备哪些内容。\n\n感谢您抽空阅读，祝工作顺利！\n\n学生：[姓名]";
    const checklist = ["核对课程、技能与项目描述，保留可以说明或展示的内容。", "署上真实姓名和方便接收回复的校内联系邮箱，按需附一页简历。"];
    if (payload.student_note) checklist.push("从自己的备注中挑选一项与研究方向相关的经历，补充可核验的细节。");
    if (lab.public_email === "未检索到公开信息") checklist.push("请通过学院官网的师资或课题组页面查询公开联系渠道。");
    return {
      lab_id: lab.lab_id,
      advisor_name: lab.advisor_name,
      public_email: lab.public_email,
      subject: clean(subject),
      body: clean(body),
      checklist: checklist.map(clean),
      guardrail_passed: [payload.student_major, payload.student_note ?? "", ...payload.completed_courses, ...payload.student_skills, subject, body, ...checklist].every(
        (value) => clean(value) === value,
      ),
    };
  },

  async listOutlets(params: OutletFilters = {}) {
    const [boot, outlets] = await Promise.all([loadBootstrap(), loadOutlets()]);
    const id =
      (params.strict_major
        ? params.major_id || params.prioritize_major_id
        : params.strict_major === undefined
          ? params.major_id
          : "") ?? "";
    const priorityId = params.prioritize_major_id || (params.strict_major === false ? params.major_id : "") || "";
    const priorityName = boot.majors.find((row) => row.major_id === priorityId)?.major_name ?? priorityId;
    const major = boot.majors_catalog.majors.find((row) => [row.major_id, row.major_name].some((field) => searchKey(field) === searchKey(id)));
    const q = searchKey(params.q ?? "");
    const has = (query: string | undefined, fields: string[]) => !query?.trim() || fields.some((field) => searchKey(field).includes(searchKey(query)));
    return outlets
      .filter(
        (row) =>
          matchesMajor(row.related_majors, major?.major_id ?? id, major?.major_name) &&
          has(params.category, [row.category]) &&
          has(params.industry_sector, [row.industry_sector]) &&
          (!params.skill?.trim() || skillMatches(params.skill, outletSkills(row))) &&
          outletMatchesFilters(row, params) &&
          (!params.ai_risk || row.ai_impact_warning?.risk_level === params.ai_risk) &&
          has(q, [
            row.title,
            row.outlet_id,
            row.role_summary,
            row.category,
            row.industry_sector,
            row.degree_note ?? "",
            row.suzhou_cluster_note ?? "",
            ...(row.daily_workflow ?? []),
            ...(row.career_ladder ?? []),
            ...outletSkills(row),
            ...row.related_majors,
            ...row.jd_core_requirements,
            ...row.recommended_projects,
            ...row.typical_employers,
            ...freshGradSearchFields(row),
          ]),
      )
      .sort(
        (a, b) =>
          (priorityId ? majorFit(b.related_majors, priorityId, priorityName) - majorFit(a.related_majors, priorityId, priorityName) : 0) ||
          Number(searchKey(b.title).includes(q)) - Number(searchKey(a.title).includes(q)),
      );
  },

  async listGraduatePrograms(params: GraduateProgramFilters = {}): Promise<GraduateProgramsResponse> {
    const [boot, catalog] = await Promise.all([loadBootstrap(), loadGraduatePrograms()]);
    const rows = catalog.programs.filter(
      (row) =>
        sameFilter(params.college, row.college) &&
        sameFilter(params.degree_type, row.degree_type) &&
        sameFilter(params.discipline_category, row.discipline_category) &&
        sameFilter(params.math_level, row.math_level) &&
        (sameFilter(params.study_mode, row.study_mode) || row.study_mode.split("与").some((mode) => sameFilter(params.study_mode, mode))) &&
        (params.uses_408 === undefined || params.uses_408 === row.uses_national_408) &&
        contains(params.q, row.program_name, row.program_code, row.program_id, row.college, ...row.preliminary_subjects, ...row.research_directions, ...row.related_undergrad_majors),
    );
    const programs = rankByMajor(boot.majors_catalog, boot.majors, rows, params.major_id ?? "", Boolean(params.strict_major), (row) => row.related_undergrad_majors);
    return { ...catalog, programs, total: programs.length };
  },

  async listCompanies(params: CompanyFilters = {}) {
    const [boot, companies, career_playbooks] = await Promise.all([loadBootstrap(), loadCompanies(), loadPlaybooks()]);
    const majorId = params.major_id ?? "";
    const playbookId = majorId ? career_playbooks.major_to_playbook_map[majorId] ?? "" : "";
    const rank = catalogMajorRank(majorId, boot.majors_catalog.majors, boot.majors.find((row) => row.major_id === majorId)?.major_name);
    const rows = companies.filter(
      (row) =>
        sameFilter(params.city, row.city) &&
        sameFilter(params.industry_sector, row.industry_sector) &&
        sameFilter(params.company_type, row.company_type) &&
        (!params.discipline_cluster || row.discipline_clusters.some((cluster) => sameFilter(params.discipline_cluster, cluster))) &&
        contains(
          params.q,
          row.company_name,
          row.short_name,
          row.company_id,
          row.city,
          row.district_or_park,
          row.industry_sector,
          row.company_type,
          row.company_profile,
          ...row.suited_majors,
          ...row.typical_intern_roles,
          ...row.public_highlights,
        ),
    );
    return rows
      .map((row) => {
        const direct = rank(row.suited_majors);
        const score = direct || (playbookId && row.discipline_clusters.some((cluster) => sameFilter(playbookId, cluster)) ? 1 : 0);
        return { row, score };
      })
      .filter(({ score }) => !params.strict_major || !majorId || score > 0)
      .sort((a, b) => b.score - a.score)
      .map(({ row }) => row);
  },

  async getCareerPlaybooks(majorId = ""): Promise<CareerPlaybooksResponse> {
    const catalog = await loadPlaybooks();
    const matched_playbook = catalog.playbooks.find((row) => row.playbook_id === catalog.major_to_playbook_map[majorId]) ?? null;
    return { ...catalog, matched_playbook };
  },

  async getOutletResources(outletId: string) {
    const [boot, outlets, labs, competitions, directionsChunk, yrd_companies, career_playbooks] = await Promise.all([
      loadBootstrap(),
      loadOutlets(),
      loadLabs(),
      loadCompetitions(),
      loadDirectionsChunk(),
      loadCompanies(),
      loadPlaybooks(),
    ]);
    const outlet = outlets.find((row) => row.outlet_id === outletId);
    if (!outlet) throw new Error("未找到该岗位");
    return matchOutletResources(outlet, {
      labs,
      competitions,
      directions: directionsChunk.directions,
      direction_matches: directionsChunk.direction_matches,
      outlets,
      majors_catalog: boot.majors_catalog,
      major_plans: {},
      advisor: (await loadAdvisorChunk()).advisor,
      yrd_companies,
      career_playbooks,
    });
  },

  async listCompetitions(params?: CompetitionFilters) {
    const [boot, competitions, advisorChunk] = await Promise.all([
      loadBootstrap(),
      loadCompetitions(),
      params?.q?.trim() ? loadAdvisorChunk() : Promise.resolve(undefined),
    ]);
    const majorId = params?.major_id ?? "";
    const majorName = boot.majors.find((row) => row.major_id === majorId)?.major_name;
    const q = searchKey(params?.q ?? "");
    return competitions.filter(
      (item) =>
        (!params?.tier || searchKey(item.tier) === searchKey(params.tier)) &&
        (!searchKey(params?.hard_tech_track ?? "") || searchKey(item.hard_tech_track ?? "") === searchKey(params?.hard_tech_track ?? "")) &&
        matchesMajor([...item.related_majors, ...(item.suitable_majors ?? [])], majorId, majorName) &&
        contains(
          q,
          item.name,
          item.organizer,
          ...item.required_skills,
          ...(item.suitable_majors ?? []),
          item.tier_label,
          item.suda_prep_tips,
          item.hard_tech_track ?? "",
          item.tier_reason ?? "",
          item.registration_window ?? "",
          item.school_selection_window ?? "",
          item.preliminary_window ?? "",
          item.final_window ?? "",
          item.frequency ?? "",
          ...(item.aliases ?? []),
          ...(advisorChunk?.advisor.competition_aliases?.[item.comp_id] ?? []),
        ),
    );
  },

  async getWhitelist84() {
    return loadWhitelist();
  },

  async getPolicies() {
    return loadPolicies();
  },

  async generatePlan(payload: {
    major_id: string;
    grade: number;
    goals: GoalType[];
    current_skills: string[];
    weekly_available_hours: number;
    target_lab_id?: string | null;
    target_comp_ids?: string[];
    target_outlet_id?: string | null;
    custom_note?: string;
    model_name?: string;
  }): Promise<PlannerResponse> {
    const [major, competitions] = await Promise.all([loadMajorPlan(payload.major_id), loadCompetitions()]);
    const gradeLabel = GRADE_LABELS[(payload.grade || 1) - 1] || "大一";
    const goals: GoalType[] = payload.goals.length ? payload.goals : ["postgrad_recommend", "research_lab"];
    const tasks: TaskItem[] = [
      {
        task_id: makeId("t"),
        horizon: "semester",
        title: `核对${major.major_name}培养方案与本学期核心学分目标`,
        category: "课程与绩点",
        estimated_hours: 3,
        deadline_hint: "本学期第 2 周前",
        detail: "确认先修依赖链，避免选课断层影响后续高阶课与推免绩点。",
        completed: false,
      },
      {
        task_id: makeId("t"),
        horizon: "week",
        title: "每周核心课复盘与平时作业保底",
        category: "课程与绩点",
        estimated_hours: 3,
        deadline_hint: "每周日晚",
        detail: "优先稳住专业核心课与数学/英语基础课绩点。",
        completed: false,
      },
    ];

    for (const g of goals.slice(0, 4)) {
      const [cat, semTitle, monTitle, wkTitle, hrs] = GOAL_TEMPLATES[g];
      tasks.push(
        { task_id: makeId("t"), horizon: "semester", title: semTitle, category: cat, estimated_hours: hrs, deadline_hint: "本学期内", detail: `围绕「${GOAL_LABELS[g]}」推进阶段性成果。`, completed: false },
        { task_id: makeId("t"), horizon: "month", title: monTitle, category: cat, estimated_hours: hrs, deadline_hint: "本月内", detail: `围绕「${GOAL_LABELS[g]}」完成月度检查点。`, completed: false },
        { task_id: makeId("t"), horizon: "week", title: wkTitle, category: cat, estimated_hours: hrs, deadline_hint: "本周内", detail: `围绕「${GOAL_LABELS[g]}」落实本周行动。`, completed: false },
      );
    }

    if (payload.target_comp_ids?.length) {
      const compNames = payload.target_comp_ids
        .map((id) => competitions.find((c) => c.comp_id === id)?.name)
        .filter(Boolean)
        .join("、");
      tasks.push({
        task_id: makeId("t"),
        horizon: "week",
        title: `推进竞赛准备：${compNames || "白名单核心赛"}`,
        category: "竞赛冲刺",
        estimated_hours: 3,
        deadline_hint: "本周内",
        detail: "核对报名时间节点、组队分工并完成首个模拟题/原型小里程碑。",
        completed: false,
      });
    }

    const noteInfo = sanitizeText(payload.custom_note || "");
    const wkHours = calcWeeklyHours(tasks);
    return {
      plan_id: makeId("plan"),
      summary: `${major.major_name} · ${gradeLabel} · ${goals.map((g) => GOAL_LABELS[g]).join(" / ")}`,
      weekly_planned_hours: wkHours,
      overload_warning: buildOverloadWarning(wkHours, payload.weekly_available_hours),
      tasks,
      advisor_reply: `已为你生成「${major.major_name} ${gradeLabel}」学期/月/周三层行动计划（离线演示引擎）。你可以直接点击下方快捷指令或输入自然语言动态调整节奏。`,
      model_used: payload.model_name || "offline-deterministic-v2",
      guardrail_passed: noteInfo.clean,
    };
  },

  async adjustPlan(payload: {
    plan_id: string;
    current_tasks: TaskItem[];
    instruction: string;
    weekly_available_hours: number;
    model_name?: string;
  }): Promise<PlannerResponse> {
    const cleaned = sanitizeText(payload.instruction);
    const instr = cleaned.text;
    const tasks = payload.current_tasks.map((t) => ({ ...t }));
    const notes: string[] = [];

    if (/往后|推迟|延后|挪/.test(instr) && /竞赛|比赛/.test(instr)) {
      let moved = 0;
      for (const t of tasks) {
        if (t.category === "竞赛冲刺" && t.horizon === "week") {
          t.horizon = "month";
          t.deadline_hint = "延后至期中/考试后重新确认";
          moved++;
        }
      }
      notes.push(moved ? `已将 ${moved} 项本周竞赛任务顺延至月度计划` : "已为当前竞赛安排预留顺延缓冲窗口");
    }
    if (/入党/.test(instr)) {
      tasks.push({
        task_id: makeId("t"),
        horizon: "week",
        title: "撰写并提交入党申请书（大一关键节点）",
        category: "志愿与双创",
        estimated_hours: 1.5,
        deadline_hint: "本周内提交学院团支部/党支部",
        detail: "对照江苏选调与校内推优要求，尽早递交入党申请书并跟进团推优。",
        completed: false,
      });
      notes.push("已新增「入党申请准备」本周任务");
    }
    if (/志愿/.test(instr)) {
      tasks.push({
        task_id: makeId("t"),
        horizon: "week",
        title: "核对志愿汇时长并报名校内志愿活动",
        category: "志愿与双创",
        estimated_hours: 1.5,
        deadline_hint: "本周末前",
        detail: "结合苏大综测德育分与星级志愿者参考线，合理规划志愿时长（避免盲目堆砌）。",
        completed: false,
      });
      notes.push("已新增「志愿服务与时长记录」本周任务");
    }
    if (/减负|防内卷|不超过\s*(\d+)/.test(instr)) {
      const m = instr.match(/不超过\s*(\d+)/);
      const targetCap = m ? Number(m[1]) : Math.min(payload.weekly_available_hours, 10);
      for (const t of tasks) {
        if (t.horizon === "week" && calcWeeklyHours(tasks) > targetCap && t.category !== "课程与绩点") {
          t.horizon = "month";
          t.deadline_hint = "减负移至本月弹性完成";
        }
      }
      notes.push(`已按防内卷目标将本周课外负荷压缩至 ${targetCap} 小时以内`);
    }
    if (/英语|四级|六级|论文/.test(instr)) {
      tasks.push({
        task_id: makeId("t"),
        horizon: "week",
        title: /论文/.test(instr) ? "精读 1 篇目标导师近两年代表论文" : "英语四六级模拟题词汇与听力训练",
        category: /论文/.test(instr) ? "科研进组" : "课程与绩点",
        estimated_hours: 2,
        deadline_hint: "本周内",
        detail: "结合保研外语门槛或进组科研起步要求稳步积累。",
        completed: false,
      });
      notes.push("已按你的指令补充专项周任务");
    }

    if (!notes.length) {
      notes.push(`已记录你的调整意图「${instr}」，并重新核算本周负荷。`);
    }

    const wkHours = calcWeeklyHours(tasks);
    return {
      plan_id: payload.plan_id,
      summary: "已按自然语言指令动态更新三层行动计划",
      weekly_planned_hours: wkHours,
      overload_warning: buildOverloadWarning(wkHours, payload.weekly_available_hours),
      tasks,
      advisor_reply: notes.join("；") + "。",
      model_used: payload.model_name || "offline-deterministic-v2",
      guardrail_passed: cleaned.clean,
    };
  },

  async listDirections(params?: { domain_group?: string; q?: string }) {
    const [boot, dirChunk, advisorChunk] = await Promise.all([loadBootstrap(), loadDirectionsChunk(), loadAdvisorChunk()]);
    return filterDirections(
      {
        advisor: advisorChunk.advisor,
        directions: dirChunk.directions,
        direction_matches: dirChunk.direction_matches,
        labs: [],
        competitions: [],
        outlets: [],
        major_plans: {},
        majors_catalog: boot.majors_catalog,
      },
      params?.domain_group,
      params?.q,
    );
  },

  async getDirectionDetail(id: string) {
    const [boot, dirChunk, advisorChunk, labs, competitions, outlets] = await Promise.all([
      loadBootstrap(),
      loadDirectionsChunk(),
      loadAdvisorChunk(),
      loadLabs(),
      loadCompetitions(),
      loadOutlets(),
    ]);
    return directionDetail(
      {
        advisor: advisorChunk.advisor,
        directions: dirChunk.directions,
        direction_matches: dirChunk.direction_matches,
        labs,
        competitions,
        outlets,
        major_plans: {},
        majors_catalog: boot.majors_catalog,
      },
      id,
    );
  },

  async advisorChat(payload: AdvisorChatRequest) {
    const data = await buildAdvisorCatalog(payload.major_id);
    return (await catalogReply(data, payload)) ?? chatFromSnapshot(data, payload);
  },

  async advisorInterview(payload: AdvisorInterviewRequest = {}) {
    const majorId = payload.intake?.major_id ?? undefined;
    const hasInput = Boolean(payload.user_input?.trim());
    if (!monolithSnapshot && !hasInput && !payload.generate_now && (!payload.intake || payload.intake.step === 1)) {
      return openingInterview(payload);
    }
    const data = await buildAdvisorCatalog(majorId);
    return interviewFromSnapshot(data, payload);
  },

  async submitCorrection(payload: CorrectionPayload) {
    const boot = await bootstrapPromise?.catch(() => undefined);
    const majorNames = new Set(boot?.majors_catalog.majors.map((row) => row.major_name));
    const { fields, passed, invalidUrl } = sanitizeCorrection(payload, majorNames);
    if (invalidUrl || !fields.target_id || !fields.issue_description) {
      return { ticket_id: "", status: "invalid", message: "请检查条目、描述与 HTTP 或 HTTPS 来源链接。", guardrail_passed: false };
    }
    const ticket = makeId("demo_corr");
    try {
      const storage = window.localStorage;
      const next = correctionHistory(storage, majorNames).slice(-19);
      next.push({ ticket_id: ticket, ...fields, saved_at: new Date().toISOString() });
      storage.setItem(correctionKey, JSON.stringify(next));
    } catch {
      return { ticket_id: "", status: "storage_failed", message: "浏览器未能保存反馈。请保留输入，启用本地存储后重试。", guardrail_passed: passed };
    }
    return {
      ticket_id: ticket,
      status: "recorded",
      message: "静态演示版已将反馈保存到本机浏览器。",
      guardrail_passed: passed,
    };
  },

  async getExperiences() {
    return loadExperiences();
  },

  async getCounselorOverview(college = "") {
    const [counselor, experiences] = await Promise.all([loadCounselor(), loadExperiences()]);
    const normalize = (value: string) => searchKey(value).replace(/\s+|\([^)]*\)/g, "");
    const colleges = counselor.colleges ?? experiences.college_directory_and_campuses.map((row) => row.college);
    const selected = normalize(college);
    const major_distribution = selected
      ? counselor.major_distribution.filter((row) => normalize(row.college ?? "") === selected)
      : counselor.major_distribution;
    const total_simulated_students = major_distribution.reduce((sum, row) => sum + row.count, 0);
    return {
      ...counselor,
      colleges,
      selected_college: colleges.find((name) => normalize(name) === selected) ?? "",
      stale_review_items: counselor.stale_review_items ?? [],
      major_distribution,
      total_simulated_students,
      top_student_concerns: total_simulated_students ? counselor.top_student_concerns : [],
      workload_alert_stats: total_simulated_students ? counselor.workload_alert_stats : { healthy_pct: 0, watch_pct: 0, overload_pct: 0 },
    };
  },
};

type CatalogData = Awaited<ReturnType<typeof buildAdvisorCatalog>>;

async function catalogReply(data: CatalogData, payload: AdvisorChatRequest): Promise<AdvisorChatResponse | undefined> {
  const majorNames = new Set(data.majors.map((row) => row.major_name));
  const cleanIn = (text: string) => safeStudentText(text, majorNames);
  const message = cleanIn(payload.message);
  const profileContext = cleanIn(payload.profile_context ?? "");
  const historyClean = (payload.history ?? []).every((turn) => cleanIn(turn.content) === turn.content);
  const statedText = searchKey(`${message} ${profileContext}`);
  const statedMajor =
    [...data.majors_catalog.majors]
      .sort((a, b) => b.major_name.length - a.major_name.length)
      .find((row) => statedText.includes(searchKey(row.major_name)))?.major_id ?? "";
  const majorId = data.majors.some((row) => row.major_id === payload.major_id) ? payload.major_id : statedMajor;
  const signals = understandQuery(searchKey(message), data, majorId);
  const query = signals.positive;
  const moduleLinks: NonNullable<AdvisorChatResponse["module_links"]> = [];
  const lines: string[] = [];
  const citations: AdvisorChatResponse["cited_sources"] = [];
  const cards: AdvisorChatResponse["policy_cards"] = [];
  let outlets: AdvisorChatResponse["recommended_outlets"] = [];
  const link = (module: string, label: string, path: string, filters: Record<string, string> = {}) => {
    const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
    moduleLinks.push({ module, label, url: "/api/v1/" + path + (params.size ? "?" + params : "") });
  };
  const cite = (title: string, row: { source_url: string; confidence_status: string; collected_at?: string }) => {
    if (/^https?:\/\//.test(row.source_url)) citations.push({ title, url: row.source_url, status: row.confidence_status, collected_at: row.collected_at ?? "" });
  };
  if (signals.tabs.includes("opc_startup")) {
    const section = query.includes("休学创业") ? "campus_startup_support" : "suzhou_opc_and_city_policies";
    const card = data.advisor.policies.find((row) => row.policy_tab === "opc_startup" && row.policy_section_id === section);
    if (card) {
      lines.push(card.summary);
      cards.push({
        title: card.title,
        summary: card.summary,
        policy_tab: card.policy_tab,
        policy_view: card.policy_view,
        policy_target_tab: card.policy_target_tab,
        policy_section_id: card.policy_section_id,
        source_url: card.source_url,
        confidence_status: card.confidence_status,
        collected_at: card.collected_at,
      });
      cite(card.title, card);
      link("opc_startup", "校内创业与苏州 OPC 一人公司", "policies");
    }
  }
  if (/研究生招生目录|研究生招生专业|研究生专业全库|研招(?:目录|专业)|硕士(?:招生目录|专业目录)/.test(query)) {
    const uses408 = query.includes("408");
    const catalog = await staticDemoApi.listGraduatePrograms({ major_id: majorId, uses_408: uses408 || undefined });
    const names = catalog.programs
      .slice(0, 3)
      .map((row) => row.college + " · " + row.program_name)
      .join("、");
    lines.push(
      "苏大研究生招生目录收录 " +
        catalog.total +
        " 个" +
        (uses408 ? "考 408 的" : "") +
        "硕士专业方向。" +
        (names ? "可先对照这些方向的初试科目和跨考条件：" + names + "。" : "可查看其他考试科目。"),
    );
    catalog.programs.slice(0, 2).forEach((row) => cite(row.program_name, row));
    link("graduate_programs", "苏大研究生招生专业全库", "graduate-programs", { major_id: majorId, uses_408: uses408 ? "true" : "" });
  }
  if (/(?:江浙沪|长三角).{0,8}实习|实习(?:企业|公司|单位)(?:库)?/.test(query)) {
    const city = data.yrd_companies.find((row) => query.includes(row.city))?.city ?? "";
    const rows = await staticDemoApi.listCompanies({ city, major_id: majorId });
    const examples = rows
      .slice(0, 3)
      .map((row) => row.company_name + "（" + row.city + "）")
      .join("、");
    lines.push((city || "江浙沪") + "实习企业库有 " + rows.length + " 家企业。可从 " + examples + " 的官方招聘入口核对实习岗位和投递时间。");
    rows.slice(0, 2).forEach((row) => cite(row.company_name, row));
    link("yrd_companies", "江浙沪优质实习企业库", "companies", { major_id: majorId, city });
  }
  if (/冷门专业.{0,10}(?:求职|就业|找工作|出路)|冷门(?:求职|就业)|分学科.{0,8}(?:求职|攻略)|求职攻略/.test(query)) {
    const catalog = await staticDemoApi.getCareerPlaybooks(majorId);
    const row = catalog.matched_playbook;
    lines.push(
      row
        ? "你的专业对应「" + row.title + "」。可以先按这条路线准备：" + row.subtitle + "。"
        : "分学科求职攻略提供 " + catalog.playbooks.length + " 条路线，可按行业门槛、实习节奏和作品要求对照。",
    );
    cite(row?.title ?? "分学科求职攻略", row ?? catalog);
    link("career_playbooks", "分学科求职攻略", "career-playbooks", { major_id: majorId });
  }
  if (/ai\s*(?:冲击|风险|替代|取代)|高冲击预警|中度重构|低冲击高壁垒/.test(query)) {
    const levels: AIRiskLevel[] = ["高冲击预警", "中度重构", "低冲击高壁垒"];
    const risk = levels.find((level) => query.includes(level));
    outlets = (await staticDemoApi.listOutlets({ ai_risk: risk, prioritize_major_id: majorId }))
      .filter((row) => row.ai_impact_warning)
      .sort((a, b) => Number(query.includes(searchKey(b.title))) - Number(query.includes(searchKey(a.title))))
      .slice(0, 3);
    for (const row of outlets) {
      const warning = row.ai_impact_warning!;
      lines.push("「" + row.title + "」为" + warning.risk_level + "（" + warning.risk_score + "/5）。" + warning.fresh_grad_action);
      cite(row.title, row);
    }
    link("ai_risk", "岗位 AI 冲击预警", "outlets", { ai_risk: risk ?? "", prioritize_major_id: majorId });
  }
  if (!moduleLinks.length) return;
  const rawReply = lines.join("\n");
  const safeReply = safeStudentText(rawReply, majorNames, true);
  const safeCitations = citations.map((row) => ({ ...row, title: safeStudentText(row.title, majorNames, true) }));
  return {
    reply: safeReply,
    cited_sources: safeCitations,
    suggested_actions: [],
    follow_up_questions: [],
    show_all_directions_picker: false,
    model_used: "offline-deterministic-v2",
    guardrail_passed: message === payload.message && profileContext === (payload.profile_context ?? "") && historyClean && safeReply === rawReply,
    intent_mode: cards.length ? "policy_guidance" : "targeted_recommendation",
    recommended_directions: [],
    recommended_outlets: outlets,
    recommended_labs: [],
    recommended_competitions: [],
    policy_cards: cards,
    module_links: moduleLinks,
    understood_signals: signals.signals,
  };
}
