import type {
  AcademicEvaluateResponse,
  AdvisorChatRequest,
  AdvisorChatResponse,
  AdvisorInterviewRequest, AdvisorInterviewResponse, AllMajorsCatalogResponse, MajorCatalogFilters, OutletFilters,
  CompetitionItem, CompetitionFilters, OutletResourcesResponse,
  CounselorOverviewResponse,
  DirectionDetailResponse,
  DirectionsCatalogResponse,
  EmailDraftResponse,
  GoalType,
  LabItem, LabFilters, IntentTaxonomy,
  MajorGuideResponse,
  MajorPlan,
  MajorSummary,
  OutletItem,
  PathwayRecommendResponse,
  PlannerResponse,
  PoliciesBundle,
  TaskItem,
  WhitelistCatalogMeta,
  V6Experiences,
  CareerPlaybooksResponse, CompanyFilters, GraduateProgramFilters, GraduateProgramsResponse, YrdCompanyItem,
  RosterSummaryResponse, StudentAccount, StudentImportResult,
} from "@/types/api";

import { agentClient, agentStatus, serverStatus, serverTurnSignal, type AgentStatus } from "./adapter/agentClient";
import { explicitOffline, configSignal } from "./llmClient";
import { sanitizeLabFilters } from "./privacy";

const USE_STATIC = process.env.NEXT_PUBLIC_STATIC_DEMO === "1";
const loadStaticDemo = () => import("./staticDemo").then((module) => module.staticDemoApi);
const loadStaticAuth = () => import("./staticAuth").then((module) => module.staticAuth);
const studentTokenKey = "soopath-student-session";

function authHeaders(token = window.sessionStorage.getItem(studentTokenKey)): HeadersInit {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function catalogQuery(path: string, params: Record<string, string | boolean | undefined> = {}) {
  const query = new URLSearchParams();
  for (const [field, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") query.set(field, String(value));
  }
  return query.size ? `${path}?${query}` : path;
}

export function getApiBase(): string {
  const configured = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
  if (configured) return configured.replace(/\/$/, "");
  if (typeof window !== "undefined") {
    const host = window.location.hostname;
    if (host === "localhost" || host === "127.0.0.1" || host === "[::1]") return `http://${host}:8000/api/v1`;
    return "/api/v1";
  }
  return "http://localhost:8000/api/v1";
}

export const API_BASE =
  (process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:8000/api/v1").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(public readonly status: number, message = "") {
    super(message);
  }
}

const fieldLabels: Record<string, string> = {
  message: "聊天问题", instruction: "调整指令", issue_description: "问题描述", target_id: "条目名称或编号",
  suggested_source_url: "建议来源链接", weekly_available_hours: "每周可用时长", current_semester: "当前学期",
  estimated_hours: "任务预估时长", current_tasks: "当前任务", target_lab_id: "目标课题组",
  target_comp_ids: "目标赛事", target_outlet_id: "目标就业方向", major_id: "专业", grade: "年级",
  custom_note: "计划备注", student_note: "学生备注", history: "聊天历史",
};

function errorDetail(body: unknown): string {
  if (!body || typeof body !== "object" || !("detail" in body)) return "";
  const detail = body.detail;
  if (typeof detail === "string") return detail.trim();
  if (!Array.isArray(detail)) return "";
  const errors = detail.flatMap((item: unknown) => {
    if (!item || typeof item !== "object" || !("msg" in item) || typeof item.msg !== "string") return [];
    const loc = "loc" in item && Array.isArray(item.loc) ? item.loc : [];
    const field = [...loc].reverse().find((part: unknown) =>
      typeof part === "string" && Object.hasOwn(fieldLabels, part));
    const message = /[\u3400-\u9fff]/.test(item.msg) ? item.msg : "请检查填写内容";
    return [field ? `「${fieldLabels[field]}」${message}` : message];
  });
  return Array.from(new Set(errors)).slice(0, 3).join("。");
}

async function fetchApi(path: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  if (!(init?.body instanceof FormData) && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const res = await fetch(`${getApiBase()}${path}`, {
    ...init,
    signal: init?.signal ?? AbortSignal.timeout(15000),
    headers,
    cache: "no-store",
  });
  if (!res.ok) throw new ApiError(res.status, errorDetail(await res.json().catch(() => undefined)));
  return res;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetchApi(path, init);
  return (await res.json()) as T;
}

const probeAgent = () => request<AgentStatus>("/advisor/agent-status");

export const api = {
  agentTurn: (payload: import("@/types/api").AgentTurnRequest, signal?: AbortSignal) =>
    agentClient(payload, USE_STATIC || explicitOffline() ? undefined :
      (clean, abort) => request<import("@/types/api").AgentTurnResponse>("/advisor/agent-turn", {
        method: "POST", body: JSON.stringify(clean), signal: abort,
      }), signal, probeAgent),
  agentStatus: (probeServer = false) => {
    if (USE_STATIC) return agentStatus();
    return probeServer ? serverStatus(probeAgent) : agentStatus(probeAgent);
  },
  getMajorGuide: (majorId: string, grade = 1) =>
    USE_STATIC
      ? loadStaticDemo().then((d) => d.getMajorGuide(majorId, grade))
      : request<MajorGuideResponse>(catalogQuery("/advisor/major-guide", { major_id: majorId, grade: String(grade) })),
  prefetchIdle: (majorId: string) => {
    if (USE_STATIC) void loadStaticDemo().then((d) => d.prefetchIdle(majorId));
  },
  health: () => (USE_STATIC ? loadStaticDemo().then((d) => d.health()) : request<{ status: string; llm_mode: string; models: string[] }>("/health")),
  listMajors: () => (USE_STATIC ? loadStaticDemo().then((d) => d.listMajors()) : request<MajorSummary[]>("/majors")),
  getMajorsCatalog: (params: MajorCatalogFilters = {}) => {
    if (USE_STATIC) return loadStaticDemo().then((d) => d.getMajorsCatalog(params));
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== "") qs.set(key, String(value));
    return request<AllMajorsCatalogResponse>(`/majors/catalog${qs.size ? `?${qs}` : ""}`);
  },
  getMajorPlan: (majorId: string) =>
    USE_STATIC ? loadStaticDemo().then((d) => d.getMajorPlan(majorId)) : request<MajorPlan>(`/majors/${majorId}/plan`),
  evaluateAcademic: (payload: {
    major_id: string;
    current_semester: number;
    completed_course_ids: string[];
    target_transfer_major_id?: string | null;
  }) =>
    USE_STATIC
      ? loadStaticDemo().then((d) => d.evaluateAcademic(payload))
      : request<AcademicEvaluateResponse>("/academic/evaluate", {
          method: "POST",
          body: JSON.stringify(payload),
        }),

  getNluTaxonomy: () => USE_STATIC ? loadStaticDemo().then((d) => d.getNluTaxonomy()) : request<IntentTaxonomy>("/nlu/taxonomy"),

  listLabs: (params: LabFilters = {}) => {
    const clean = sanitizeLabFilters(params);
    if (USE_STATIC) return loadStaticDemo().then((d) => d.listLabs(clean));
    if ((clean.mode && clean.mode !== "all") || clean.known_skills?.length ||
      clean.completed_skills?.length || clean.interests?.length || clean.q) {
      return request<LabItem[]>("/labs/match", { method: "POST", body: JSON.stringify(clean) });
    }
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(clean)) {
      if (value?.length) qs.set(key, Array.isArray(value) ? value.join(",") : value);
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<LabItem[]>(`/labs${suffix}`);
  },

  draftLabEmail: (payload: {
    lab_id: string;
    student_major: string;
    student_grade: number;
    student_skills: string[];
    completed_courses: string[];
    student_note?: string;
  }) =>
    USE_STATIC
      ? loadStaticDemo().then((d) => d.draftLabEmail(payload))
      : request<EmailDraftResponse>("/labs/email-draft", {
          method: "POST",
          body: JSON.stringify(payload),
        }),

  listOutlets: (params?: OutletFilters) => {
    if (USE_STATIC) return loadStaticDemo().then((d) => d.listOutlets(params));
    return request<OutletItem[]>(catalogQuery("/outlets", params));
  },

  listGraduatePrograms: (params?: GraduateProgramFilters) => USE_STATIC ? loadStaticDemo().then((d) => d.listGraduatePrograms(params))
    : request<GraduateProgramsResponse>(catalogQuery("/graduate-programs", params)),

  listCompanies: (params?: CompanyFilters) => USE_STATIC ? loadStaticDemo().then((d) => d.listCompanies(params))
    : request<YrdCompanyItem[]>(catalogQuery("/companies", params)),

  getCareerPlaybooks: (majorId?: string) => USE_STATIC ? loadStaticDemo().then((d) => d.getCareerPlaybooks(majorId))
    : request<CareerPlaybooksResponse>(catalogQuery("/career-playbooks", { major_id: majorId })),

  getOutletResources: (outletId: string) => USE_STATIC
    ? loadStaticDemo().then((d) => d.getOutletResources(outletId))
    : request<OutletResourcesResponse>(`/outlets/${encodeURIComponent(outletId)}/resources`),

  listCompetitions: (params?: CompetitionFilters) => {
    if (USE_STATIC) return loadStaticDemo().then((d) => d.listCompetitions(params));
    const qs = new URLSearchParams();
    if (params?.tier) qs.set("tier", params.tier);
    if (params?.hard_tech_track) qs.set("hard_tech_track", params.hard_tech_track);
    if (params?.major_id) qs.set("major_id", params.major_id);
    if (params?.q) qs.set("q", params.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<CompetitionItem[]>(`/competitions${suffix}`);
  },

  getWhitelist84: () => (USE_STATIC ? loadStaticDemo().then((d) => d.getWhitelist84()) : request<WhitelistCatalogMeta>("/competitions/whitelist-84")),

  getPolicies: () => (USE_STATIC ? loadStaticDemo().then((d) => d.getPolicies()) : request<PoliciesBundle>("/policies")),

  listDirections: (params?: { domain_group?: string; q?: string }) => {
    if (USE_STATIC) return loadStaticDemo().then((d) => d.listDirections(params));
    const qs = new URLSearchParams();
    if (params?.domain_group) qs.set("domain_group", params.domain_group);
    if (params?.q) qs.set("q", params.q);
    return request<DirectionsCatalogResponse>(`/directions${qs.size ? `?${qs}` : ""}`);
  },

  getDirectionDetail: (id: string) => USE_STATIC ? loadStaticDemo().then((d) => d.getDirectionDetail(id))
    : request<DirectionDetailResponse>(`/directions/${encodeURIComponent(id)}`),

  recommendPathways: (payload: {
    major_id: string;
    grade: number;
    goals: GoalType[];
    current_skills: string[];
    gpa_rank_pct?: number | null;
    preferred_directions?: string[];
  }) =>
    request<PathwayRecommendResponse>("/pathways/recommend", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  generatePlan: (payload: {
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
  }) =>
    USE_STATIC
      ? loadStaticDemo().then((d) => d.generatePlan(payload))
      : request<PlannerResponse>("/planner/generate", {
          method: "POST",
          body: JSON.stringify(payload),
        }),

  adjustPlan: (payload: {
    plan_id: string;
    current_tasks: TaskItem[];
    instruction: string;
    weekly_available_hours: number;
    model_name?: string;
  }) =>
    USE_STATIC
      ? loadStaticDemo().then((d) => d.adjustPlan(payload))
      : request<PlannerResponse>("/planner/adjust", {
          method: "POST",
          body: JSON.stringify(payload),
        }),

  advisorInterview: async (payload: AdvisorInterviewRequest = {}, signal?: AbortSignal) =>
    USE_STATIC || explicitOffline() ? loadStaticDemo().then((d) => d.advisorInterview(payload))
      : request<AdvisorInterviewResponse>("/advisor/interview", {
          method: "POST", body: JSON.stringify(payload),
          signal: await serverTurnSignal(AbortSignal.any([configSignal(), ...(signal ? [signal] : [])]), probeAgent),
        }),

  advisorChat: (payload: AdvisorChatRequest, signal?: AbortSignal) =>
    USE_STATIC || explicitOffline()
      ? loadStaticDemo().then((d) => d.advisorChat(payload))
      : request<AdvisorChatResponse>("/advisor/chat", {
          method: "POST", body: JSON.stringify(payload),
          signal: AbortSignal.any([configSignal(), AbortSignal.timeout(15000), ...(signal ? [signal] : [])]),
        }),

  submitCorrection: async (payload: {
    target_type: "major" | "lab" | "competition" | "outlet" | "policy" | "other";
    target_id: string;
    issue_description: string;
    suggested_source_url?: string;
  }, inputPassed = true) => {
    const result = USE_STATIC
      ? await loadStaticDemo().then((d) => d.submitCorrection(payload))
      : await request<{ ticket_id: string; status: string; message: string; guardrail_passed: boolean }>("/feedback/correction", {
          method: "POST",
          body: JSON.stringify(payload),
        });
    return { ...result, guardrail_passed: inputPassed && result.guardrail_passed };
  },

  getExperiences: async (): Promise<V6Experiences> => {
    const [{ completeExperiences, experienceError }, data] = await Promise.all([
      import("./experienceValidation"),
      USE_STATIC ? loadStaticDemo().then((d) => d.getExperiences()) : request<unknown>("/experiences"),
    ]);
    if (!completeExperiences(data)) throw new Error(experienceError);
    return data;
  },
  getCounselorOverview: (college = "") => USE_STATIC ? loadStaticDemo().then((d) => d.getCounselorOverview(college))
    : request<CounselorOverviewResponse>(`/counselor/overview${college ? "?" + new URLSearchParams({ college }) : ""}`),

  studentAuth: {
    async login(studentId: string, password: string): Promise<StudentAccount> {
      if (USE_STATIC) return (await loadStaticAuth()).login(studentId, password);
      const { token, student } = await request<{ token: string; student: StudentAccount }>("/auth/login", {
        method: "POST", body: JSON.stringify({ student_id: studentId, password }),
      });
      window.sessionStorage.setItem(studentTokenKey, token);
      return student;
    },

    async me(): Promise<StudentAccount | null> {
      if (USE_STATIC) return (await loadStaticAuth()).me();
      if (!window.sessionStorage.getItem(studentTokenKey)) return null;
      const { student } = await request<{ authenticated: boolean; student: StudentAccount | null }>("/auth/me", { headers: authHeaders() });
      if (!student) window.sessionStorage.removeItem(studentTokenKey);
      return student;
    },

    async logout(): Promise<void> {
      if (USE_STATIC) return (await loadStaticAuth()).logout();
      const headers = authHeaders();
      window.sessionStorage.removeItem(studentTokenKey);
      await request("/auth/logout", { method: "POST", headers });
    },

    async changePassword(current: string, next: string): Promise<StudentAccount> {
      if (USE_STATIC) return (await loadStaticAuth()).changePassword(current, next);
      const { student } = await request<{ authenticated: boolean; student: StudentAccount }>("/auth/change-password", {
        method: "POST", headers: authHeaders(), body: JSON.stringify({ current_password: current, new_password: next }),
      });
      return student;
    },

    async importRoster(file: File, adminToken = ""): Promise<StudentImportResult> {
      if (USE_STATIC) return (await loadStaticAuth()).importRoster(file);
      const body = new FormData();
      body.set("file", file);
      return request<StudentImportResult>("/auth/import", {
        method: "POST", body, headers: authHeaders(adminToken.trim()), signal: AbortSignal.timeout(300000),
      });
    },

    async rosterSummary(): Promise<RosterSummaryResponse> {
      if (USE_STATIC) return (await loadStaticAuth()).rosterSummary();
      return request<RosterSummaryResponse>("/auth/roster/summary");
    },

    async downloadTemplateCsv(): Promise<Blob> {
      if (USE_STATIC) return (await loadStaticAuth()).downloadTemplateCsv();
      return (await fetchApi("/auth/template")).blob();
    },
  },
};
