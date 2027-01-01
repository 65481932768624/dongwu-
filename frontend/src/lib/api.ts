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
import { getApiBase } from "./adapter/apiBase";
import { streamAgentTurn } from "./adapter/agentStreamClient";
import { BackendConnectionError, getBackendFallbackState, publicRead } from "./adapter/backendFallback";
export { subscribeBackendFallback, retryBackendConnection, getBackendFallbackState } from "./adapter/backendFallback";
export { getApiBase };

const USE_STATIC = process.env.NEXT_PUBLIC_STATIC_DEMO === "1";
const loadStaticDemo = () => import("./staticDemo").then((module) => module.staticDemoApi);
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
  // Authentication and correction submission always require a real configured backend.
  if (USE_STATIC && !process.env.NEXT_PUBLIC_API_BASE_URL && (path.startsWith("/auth/") || path === "/feedback/correction"))
    throw new ApiError(503, "此操作需要在线服务。");
  const headers = new Headers(init?.headers);
  if (!(init?.body instanceof FormData) && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const res = await fetch(`${getApiBase()}${path}`, {
    ...init,
    signal: init?.signal ?? AbortSignal.timeout(15000),
    headers,
    cache: "no-store",
  }).catch((error: unknown) => {
    if (init?.signal?.aborted) throw init.signal.reason;
    if (error instanceof TypeError) throw new BackendConnectionError("暂时无法连接服务。");
    throw error;
  });
  if (!res.ok) throw new ApiError(res.status, errorDetail(await res.json().catch(() => undefined)));
  return res;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetchApi(path, init);
  return (await res.json()) as T;
}

const probeAgent = () => request<AgentStatus>("/advisor/agent-status");

interface AcademicQuery {
  major_id: string;
  current_semester: number;
  completed_course_ids: string[];
  target_transfer_major_id?: string | null;
}

export async function getRagMeta() {
  const { loadRagChunks } = await import("./static/ragChunks");
  const { docs, vector_mode } = await loadRagChunks();
  return Object.freeze({ document_count: docs.length, vector_mode });
}

export const api = {
  getRagMeta,
  agentStream: streamAgentTurn,
  // Both dispatchers resolve policy_N by position in the published advisor index.
  async listPolicyReferences() {
    const { loadAdvisorChunk } = await import("./static/chunks");
    const { advisor } = await loadAdvisorChunk();
    return advisor.policies.map(({ title, summary }, i) => ({ entity_id: "policy_" + i, title, summary }));
  },
  agentTurn: (payload: import("@/types/api").AgentTurnRequest, signal?: AbortSignal) =>
    agentClient(payload, USE_STATIC || explicitOffline() ? undefined :
      (clean, abort) => request<import("@/types/api").AgentTurnResponse>("/advisor/agent-turn", {
        method: "POST", body: JSON.stringify(clean), signal: abort,
      }), signal, probeAgent),
  agentStatus: (probeServer = false) => {
    if (USE_STATIC) return agentStatus();
    return probeServer ? serverStatus(probeAgent) : agentStatus(probeAgent);
  },
  getMajorGuide: (majorId: string, grade = 1) => publicRead("getMajorGuide",
    () => request<MajorGuideResponse>(catalogQuery("/advisor/major-guide", { major_id: majorId, grade: String(grade) })),
    () => loadStaticDemo().then(d => d.getMajorGuide(majorId, grade))),
  prefetchIdle: (majorId: string) => {
    if (USE_STATIC) void loadStaticDemo().then((d) => d.prefetchIdle(majorId));
  },
  health: () => publicRead("health",
    () => request<{ status: string; llm_mode: string; models: string[] }>("/health"),
    () => loadStaticDemo().then(d => d.health())),
  listMajors: () => publicRead("listMajors", () => request<MajorSummary[]>("/majors"),
    () => loadStaticDemo().then(d => d.listMajors())),
  getMajorsCatalog: (params: MajorCatalogFilters = {}) => publicRead("getMajorsCatalog", () => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== "") qs.set(key, String(value));
    return request<AllMajorsCatalogResponse>('/majors/catalog' + (qs.size ? '?' + qs : ''));
  }, () => loadStaticDemo().then(d => d.getMajorsCatalog(params))),
  getMajorPlan: (majorId: string) => publicRead("getMajorPlan",
    () => request<MajorPlan>('/majors/' + encodeURIComponent(majorId) + '/plan'),
    () => loadStaticDemo().then(d => d.getMajorPlan(majorId))),
  // Local preview is a pure computation on the same public plan. Never retry a failed POST as a write.
  previewAcademic(payload: AcademicQuery): Promise<AcademicEvaluateResponse> {
    return publicRead("evaluateAcademic", () => api.evaluateAcademic(payload),
      () => loadStaticDemo().then(d => d.evaluateAcademic(payload)));
  },
  evaluateAcademic: (payload: AcademicQuery) =>
    USE_STATIC
      ? loadStaticDemo().then((d) => d.evaluateAcademic(payload))
      : request<AcademicEvaluateResponse>("/academic/evaluate", {
          method: "POST",
          body: JSON.stringify(payload),
        }),

  getNluTaxonomy: () => publicRead("getNluTaxonomy", () => request<IntentTaxonomy>("/nlu/taxonomy"),
    () => loadStaticDemo().then(d => d.getNluTaxonomy())),

  listLabs: (params: LabFilters = {}) => {
    const clean = sanitizeLabFilters(params);
    return publicRead("listLabs", () => {
      if ((clean.mode && clean.mode !== "all") || clean.known_skills?.length ||
          clean.completed_skills?.length || clean.interests?.length || clean.q) {
        return request<LabItem[]>("/labs/match", { method: "POST", body: JSON.stringify(clean) });
      }
      const qs = new URLSearchParams();
      for (const [key, value] of Object.entries(clean)) {
        if (value?.length) qs.set(key, Array.isArray(value) ? value.join(",") : value);
      }
      return request<LabItem[]>("/labs" + (qs.size ? "?" + qs : ""));
    }, () => loadStaticDemo().then(d => d.listLabs(clean)));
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

  listOutlets: (params?: OutletFilters) => publicRead("listOutlets",
    () => request<OutletItem[]>(catalogQuery("/outlets", params)), () => loadStaticDemo().then(d => d.listOutlets(params))),
  listGraduatePrograms: (params?: GraduateProgramFilters) => publicRead("listGraduatePrograms",
    () => request<GraduateProgramsResponse>(catalogQuery("/graduate-programs", params)),
    () => loadStaticDemo().then(d => d.listGraduatePrograms(params))),
  listCompanies: (params?: CompanyFilters) => publicRead("listCompanies",
    () => request<YrdCompanyItem[]>(catalogQuery("/companies", params)), () => loadStaticDemo().then(d => d.listCompanies(params))),
  getCareerPlaybooks: (majorId?: string) => publicRead("getCareerPlaybooks",
    () => request<CareerPlaybooksResponse>(catalogQuery("/career-playbooks", { major_id: majorId })),
    () => loadStaticDemo().then(d => d.getCareerPlaybooks(majorId))),
  getOutletResources: (outletId: string) => publicRead("getOutletResources",
    () => request<OutletResourcesResponse>("/outlets/" + encodeURIComponent(outletId) + "/resources"),
    () => loadStaticDemo().then(d => d.getOutletResources(outletId))),
  listCompetitions: (params?: CompetitionFilters) => publicRead("listCompetitions",
    () => request<CompetitionItem[]>(catalogQuery("/competitions", {
      tier: params?.tier, hard_tech_track: params?.hard_tech_track, major_id: params?.major_id, q: params?.q,
    })), () => loadStaticDemo().then(d => d.listCompetitions(params))),
  getWhitelist84: () => publicRead("getWhitelist84", () => request<WhitelistCatalogMeta>("/competitions/whitelist-84"),
    () => loadStaticDemo().then(d => d.getWhitelist84())),
  getPolicies: () => publicRead("getPolicies", () => request<PoliciesBundle>("/policies"),
    () => loadStaticDemo().then(d => d.getPolicies())),
  listDirections: (params?: { domain_group?: string; q?: string }) => publicRead("listDirections",
    () => request<DirectionsCatalogResponse>(catalogQuery("/directions", params)),
    () => loadStaticDemo().then(d => d.listDirections(params))),
  getDirectionDetail: (id: string) => publicRead("getDirectionDetail",
    () => request<DirectionDetailResponse>("/directions/" + encodeURIComponent(id)),
    () => loadStaticDemo().then(d => d.getDirectionDetail(id))),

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
    const result = await request<{ ticket_id: string; status: string; message: string; guardrail_passed: boolean }>("/feedback/correction", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    return { ...result, guardrail_passed: inputPassed && result.guardrail_passed };
  },

  getExperiences: async (): Promise<V6Experiences> => {
    const [{ completeExperiences, experienceError }, data] = await Promise.all([
      import("./experienceValidation"),
      publicRead("getExperiences", () => request<unknown>("/experiences"), () => loadStaticDemo().then(d => d.getExperiences())),
    ]);
    if (!completeExperiences(data)) throw new Error(experienceError);
    return data;
  },
  getCounselorOverview: (college = "") => publicRead("getCounselorOverview",
    () => request<CounselorOverviewResponse>(catalogQuery("/counselor/overview", { college })),
    () => loadStaticDemo().then(d => d.getCounselorOverview(college))),

  studentAuth: {
    async login(studentId: string, password: string): Promise<StudentAccount> {
      const { token, student } = await request<{ token: string; student: StudentAccount }>("/auth/login", {
        method: "POST", body: JSON.stringify({ student_id: studentId, password }),
      });
      window.sessionStorage.setItem(studentTokenKey, token);
      window.dispatchEvent(new Event("soopath-account-change"));
      return student;
    },

    async me(): Promise<StudentAccount | null> {
      if (!window.sessionStorage.getItem(studentTokenKey)) return null;
      const { student } = await request<{ authenticated: boolean; student: StudentAccount | null }>("/auth/me", { headers: authHeaders() });
      if (!student) {
        window.sessionStorage.removeItem(studentTokenKey);
        window.dispatchEvent(new Event("soopath-account-change"));
      }
      return student;
    },

    async logout(): Promise<void> {
      const headers = authHeaders();
      window.sessionStorage.removeItem(studentTokenKey);
      window.dispatchEvent(new Event("soopath-account-change"));
      await request("/auth/logout", { method: "POST", headers });
    },

    async changePassword(current: string, next: string): Promise<StudentAccount> {
      const { student } = await request<{ authenticated: boolean; student: StudentAccount }>("/auth/change-password", {
        method: "POST", headers: authHeaders(), body: JSON.stringify({ current_password: current, new_password: next }),
      });
      return student;
    },

    async importRoster(file: File, adminToken = ""): Promise<StudentImportResult> {
      const body = new FormData();
      body.set("file", file);
      return request<StudentImportResult>("/auth/import", {
        method: "POST", body, headers: authHeaders(adminToken.trim()), signal: AbortSignal.timeout(300000),
      });
    },

    async rosterSummary(): Promise<RosterSummaryResponse> {
      return request<RosterSummaryResponse>("/auth/roster/summary");
    },

    async downloadTemplateCsv(): Promise<Blob> {
      return (await fetchApi("/auth/template")).blob();
    },
  },
};
