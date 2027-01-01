import type {
  AllMajorsCatalogResponse,
  CareerPlaybooksResponse,
  CompetitionItem,
  CounselorOverviewResponse,
  DirectionsCatalogResponse,
  GraduateProgramsResponse,
  IntentTaxonomy,
  LabItem,
  MajorPlan,
  MajorSummary,
  OutletItem,
  PoliciesBundle,
  V6Experiences,
  WhitelistCatalogMeta,
  YrdCompanyItem,
} from "@/types/api";
import type { AdvisorCatalog } from "@/types/advisorCatalog";
import { completeExperiences } from "../experienceValidation";
import { sanitizeCorrection } from "../privacy";
import type { TransferCandidate } from "../staticTransfer";

export interface DemoSnapshot extends AdvisorCatalog {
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

export interface BootstrapChunk {
  version: string;
  health: { status: string; llm_mode: string; models: string[] };
  majors: MajorSummary[];
  majors_catalog: AllMajorsCatalogResponse;
}

type BootstrapPayload = Omit<BootstrapChunk, "majors"> & { majors?: MajorSummary[] };

export interface AdvisorChunk {
  advisor: AdvisorCatalog["advisor"];
  intent_taxonomy?: IntentTaxonomy;
}

export interface DirectionsChunk {
  directions: DirectionsCatalogResponse;
  direction_matches: AdvisorCatalog["direction_matches"];
}

export const CHUNK_VERSION = "17.0";
export const correctionKey = "soopath_static_corrections";

const chunkCache = new Map<string, Promise<unknown>>();
let monolithSnapshot: DemoSnapshot | null = null;
let bootstrapPromise: Promise<BootstrapChunk> | null = null;
let reportPrefetched = false;

const creditSections = [
  "general_education_required",
  "general_education_electives",
  "freshman_seminar",
  "innovation_and_practice",
  "graduation_and_credit_system",
];

function summarizeMajor(row: AllMajorsCatalogResponse["majors"][number] & { course_count?: number }): MajorSummary {
  const {
    major_id, major_name, college, college_url, degree, has_detailed_dag,
    source_url, collected_at, confidence_status, stale_warning,
  } = row;
  return {
    major_id, major_name, college, college_url, degree, has_detailed_dag,
    source_url, collected_at, confidence_status, stale_warning,
    total_credits_required: row.total_credits_reference,
    course_count: row.course_count ?? row.semester_course_plan?.length ?? 0,
  };
}

function basePrefix() {
  return (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/$/, "");
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

export function getMonolithSnapshot() {
  return monolithSnapshot;
}

export function getBootstrapPromise() {
  return bootstrapPromise;
}

export function isCompleteAdvisorChunk(value: unknown): value is AdvisorChunk {
  if (!isRecord(value)) return false;
  const advisor = value.advisor;
  const taxonomy = value.intent_taxonomy;
  if (!isRecord(advisor) || !isRecord(advisor.supplement_rules) || !isRecord(advisor.interview)) return false;
  const rules = advisor.supplement_rules;
  if (
    ![
      rules.identity,
      rules.grade,
      rules.reference,
      rules.split,
      rules.separator,
      rules.hour,
      rules.job,
      rules.grad,
      rules.plan,
      rules.change,
    ].every((field) => typeof field === "string" && field.length > 0)
  ) {
    return false;
  }
  if (!isRecord(rules.situations) || !isRecord(rules.exclude_directions) || !Array.isArray(rules.additional_constraints)) {
    return false;
  }
  if (!isRecord(taxonomy) || !isRecord(taxonomy.major_aliases) || !Array.isArray(taxonomy.supplement_situation_playbooks)) {
    return false;
  }
  return true;
}

function completeSnapshot(value: unknown): value is DemoSnapshot {
  const data = value as DemoSnapshot;
  const hasRows = (rows: unknown, minimum: number) => Array.isArray(rows) && rows.length >= minimum && rows.every(isRecord);
  const textList = (val: unknown, minimum = 0) =>
    Array.isArray(val) && val.length >= minimum && val.every((item) => typeof item === "string" && item.trim().length > 0);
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
            [card.label, card.value, card.note].every((val) => typeof val === "string" && val.trim()) &&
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
    interview.stage_advice.length < 5 ||
    !isCompleteAdvisorChunk({ advisor: data.advisor, intent_taxonomy: data.intent_taxonomy })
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

export function correctionHistory(storage: Storage, majorNames?: ReadonlySet<string>) {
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

async function fetchJson<T>(relativePath: string, cache: RequestCache = "default", cacheBust = false): Promise<T> {
  const bust = cacheBust ? `&r=${Date.now()}` : "";
  const url = `${basePrefix()}/data-chunks/${relativePath}?v=${CHUNK_VERSION}${bust}`;
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(attempt === 0 ? url : `${url}${cacheBust ? "" : `&retry=${attempt}`}`, {
        cache: attempt === 0 ? cache : "reload",
      });
      if (!res.ok) {
        if (res.status >= 500 && attempt === 0) continue;
        throw new Error(`无法加载静态数据分片：${relativePath}`);
      }
      return (await res.json()) as T;
    } catch (error) {
      lastError = error;
      if (attempt === 0 && !(error instanceof Error && error.message.startsWith("无法加载静态数据分片："))) {
        continue;
      }
      throw error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`无法加载静态数据分片：${relativePath}`);
}

function acceptSnapshot(data: unknown): DemoSnapshot {
  if (!completeSnapshot(data)) {
    throw new Error("静态演示快照版本不完整，请刷新重试");
  }
  monolithSnapshot = data;
  sanitizeStoredCorrections(data.majors_catalog);
  return data;
}

export async function loadBootstrap(): Promise<BootstrapChunk> {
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
      const parse = (chunk: T) => (isRecord(chunk) && "major_plans" in chunk ? monolithPicker(acceptSnapshot(chunk)) : chunk);
      let chunk = await fetchJson<T>(path);
      if (monolithSnapshot) return monolithPicker(monolithSnapshot);
      let data = parse(chunk);
      if (validator && !validator(data)) {
        chunk = await fetchJson<T>(path, "reload", true);
        if (monolithSnapshot) return monolithPicker(monolithSnapshot);
        data = parse(chunk);
        if (!validator(data)) {
          throw new Error("静态演示快照版本不完整，请刷新重试");
        }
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

export const loadOutlets = () => loadChunk<OutletItem[]>("outlets", "outlets.json", (s) => s.outlets);
export const loadLabs = () => loadChunk<LabItem[]>("labs", "labs.json", (s) => s.labs);
export const loadCompetitions = () => loadChunk<CompetitionItem[]>("competitions", "competitions.json", (s) => s.competitions);
export const loadPolicies = () => loadChunk<PoliciesBundle>("policies", "policies.json", (s) => s.policies);
export const loadGraduatePrograms = () => loadChunk<GraduateProgramsResponse>("graduate_programs", "graduate_programs.json", (s) => s.graduate_programs);
export const loadCompanies = () => loadChunk<YrdCompanyItem[]>("yrd_companies", "yrd_companies.json", (s) => s.yrd_companies);
export const loadPlaybooks = () => loadChunk<CareerPlaybooksResponse>("career_playbooks", "career_playbooks.json", (s) => s.career_playbooks);
export const loadWhitelist = () => loadChunk<WhitelistCatalogMeta>("whitelist", "whitelist.json", (s) => s.whitelist_84);
export const loadCounselor = () => loadChunk<CounselorOverviewResponse>("counselor", "counselor.json", (s) => s.counselor);
export const loadTransfer = () =>
  loadChunk<Record<string, Record<string, TransferCandidate[]>>>("transfer", "transfer.json", (s) => s.transfer_candidates);
export const loadAdvisorChunk = () =>
  loadChunk<AdvisorChunk>(
    "advisor",
    "advisor.json",
    (s) => ({ advisor: s.advisor, intent_taxonomy: s.intent_taxonomy }),
    (value) => isCompleteAdvisorChunk(value),
  ).then(chunk => {
    // Pre-v24 cached advisor chunks used bundle names as nonexistent section anchors.
    const bundles = new Set(["transfer_minor_honors", "academic_rules_and_portals",
      "certs_and_academic_integrity", "baoyan_rules_and_campus_support"]);
    if (!chunk.advisor.policies.some(p => bundles.has(p.policy_section_id ?? ""))) return chunk;
    const policies = chunk.advisor.policies.map(p => bundles.has(p.policy_section_id ?? "")
      ? { ...p, policy_section_id: "" } : p);
    return { ...chunk, advisor: { ...chunk.advisor, policies } };
  });
export const loadDirectionsChunk = () =>
  loadChunk<DirectionsChunk>("directions", "directions.json", (s) => ({
    directions: s.directions,
    direction_matches: s.direction_matches,
  }));
export const loadExperiences = () =>
  loadChunk<V6Experiences>("experiences", "experiences.json", (s) => s.experiences, (value) => completeExperiences(value));

export async function loadMajorPlan(majorId: string): Promise<MajorPlan> {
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

export async function buildInterviewStepCatalog(): Promise<AdvisorCatalog> {
  const [boot, advisorChunk, directionsChunk] = await Promise.all([
    loadBootstrap(),
    loadAdvisorChunk(),
    loadDirectionsChunk(),
  ]);
  return {
    advisor: advisorChunk.advisor,
    intent_taxonomy: advisorChunk.intent_taxonomy,
    directions: directionsChunk.directions,
    direction_matches: directionsChunk.direction_matches,
    labs: [],
    competitions: [],
    outlets: [],
    major_plans: {},
    majors_catalog: boot.majors_catalog,
  };
}

export function prefetchReportChunks() {
  if (typeof window === "undefined" || reportPrefetched || monolithSnapshot) return;
  reportPrefetched = true;
  const warm = () => {
    void Promise.allSettled([
      loadLabs(),
      loadCompetitions(),
      loadOutlets(),
      loadGraduatePrograms(),
      loadCompanies(),
      loadPlaybooks(),
    ]);
  };
  const idle = (window as Window & { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback;
  if (typeof idle === "function") idle(warm);
  else window.setTimeout(warm, 600);
}

export function prefetchIdle(majorId: string) {
  if (typeof window === "undefined") return;
  const warm = () => {
    void loadMajorPlan(majorId).catch(() => {});
    void loadAdvisorChunk().catch(() => {});
    void loadDirectionsChunk().catch(() => {});
  };
  const idle = (window as Window & { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback;
  if (typeof idle === "function") idle(warm);
  else window.setTimeout(warm, 900);
}

export async function buildAdvisorCatalog(majorId?: string): Promise<AdvisorCatalog & {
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
