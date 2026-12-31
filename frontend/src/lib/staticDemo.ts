import { CHUNK_VERSION, prefetchIdle } from "./static/chunks";
import { ACTION_PLUGIN_DESCRIPTORS } from "./core/actionProposals";

export { CHUNK_VERSION };

type CatalogApi = typeof import("./static/catalogApi").staticCatalogApi;
type WorkflowApi = typeof import("./static/academicAndPlannerApi").staticWorkflowApi;

const loadCatalog = () => import("./static/catalogApi").then((m) => m.staticCatalogApi);
const loadWorkflow = () => import("./static/academicAndPlannerApi").then((m) => m.staticWorkflowApi);

export const staticDemoApi = {
  agentTurn: (req: import("@/types/api").AgentTurnRequest) =>
    import("./static/staticAgentRuntime").then((m) => m.agentTurn(req)),
  agentStatus: async () => {
    const { toolDescriptors, toolKinds } = await import("./static/hybridRag");
    return {
      backend_mode: "offline_hybrid" as const,
      model_used: "offline_hybrid",
      tools: Object.keys(toolKinds),
      tool_descriptors: toolDescriptors(),
      action_descriptors: ACTION_PLUGIN_DESCRIPTORS,
    };
  },
  getMajorGuide: (majorId: string, grade = 1) =>
    import("./static/dynamicGuide").then((m) => m.getMajorGuide(majorId, grade)),
  prefetchIdle,
  health: (...args: Parameters<CatalogApi["health"]>) => loadCatalog().then((m) => m.health(...args)),
  getNluTaxonomy: (...args: Parameters<CatalogApi["getNluTaxonomy"]>) => loadCatalog().then((m) => m.getNluTaxonomy(...args)),
  listMajors: (...args: Parameters<CatalogApi["listMajors"]>) => loadCatalog().then((m) => m.listMajors(...args)),
  getMajorsCatalog: (...args: Parameters<CatalogApi["getMajorsCatalog"]>) => loadCatalog().then((m) => m.getMajorsCatalog(...args)),
  getMajorPlan: (...args: Parameters<CatalogApi["getMajorPlan"]>) => loadCatalog().then((m) => m.getMajorPlan(...args)),
  listLabs: (...args: Parameters<CatalogApi["listLabs"]>) => loadCatalog().then((m) => m.listLabs(...args)),
  listOutlets: (...args: Parameters<CatalogApi["listOutlets"]>) => loadCatalog().then((m) => m.listOutlets(...args)),
  listGraduatePrograms: (...args: Parameters<CatalogApi["listGraduatePrograms"]>) => loadCatalog().then((m) => m.listGraduatePrograms(...args)),
  listCompanies: (...args: Parameters<CatalogApi["listCompanies"]>) => loadCatalog().then((m) => m.listCompanies(...args)),
  getCareerPlaybooks: (...args: Parameters<CatalogApi["getCareerPlaybooks"]>) => loadCatalog().then((m) => m.getCareerPlaybooks(...args)),
  getOutletResources: (...args: Parameters<CatalogApi["getOutletResources"]>) => loadCatalog().then((m) => m.getOutletResources(...args)),
  listCompetitions: (...args: Parameters<CatalogApi["listCompetitions"]>) => loadCatalog().then((m) => m.listCompetitions(...args)),
  getWhitelist84: (...args: Parameters<CatalogApi["getWhitelist84"]>) => loadCatalog().then((m) => m.getWhitelist84(...args)),
  getPolicies: (...args: Parameters<CatalogApi["getPolicies"]>) => loadCatalog().then((m) => m.getPolicies(...args)),
  listDirections: (...args: Parameters<CatalogApi["listDirections"]>) => loadCatalog().then((m) => m.listDirections(...args)),
  getDirectionDetail: (...args: Parameters<CatalogApi["getDirectionDetail"]>) => loadCatalog().then((m) => m.getDirectionDetail(...args)),
  getExperiences: (...args: Parameters<CatalogApi["getExperiences"]>) => loadCatalog().then((m) => m.getExperiences(...args)),
  getCounselorOverview: (...args: Parameters<CatalogApi["getCounselorOverview"]>) => loadCatalog().then((m) => m.getCounselorOverview(...args)),
  evaluateAcademic: (...args: Parameters<WorkflowApi["evaluateAcademic"]>) => loadWorkflow().then((m) => m.evaluateAcademic(...args)),
  draftLabEmail: (...args: Parameters<WorkflowApi["draftLabEmail"]>) => loadWorkflow().then((m) => m.draftLabEmail(...args)),
  generatePlan: (...args: Parameters<WorkflowApi["generatePlan"]>) => loadWorkflow().then((m) => m.generatePlan(...args)),
  adjustPlan: (...args: Parameters<WorkflowApi["adjustPlan"]>) => loadWorkflow().then((m) => m.adjustPlan(...args)),
  advisorChat: (...args: Parameters<WorkflowApi["advisorChat"]>) => loadWorkflow().then((m) => m.advisorChat(...args)),
  advisorInterview: (...args: Parameters<WorkflowApi["advisorInterview"]>) => loadWorkflow().then((m) => m.advisorInterview(...args)),
  submitCorrection: (...args: Parameters<WorkflowApi["submitCorrection"]>) => loadWorkflow().then((m) => m.submitCorrection(...args)),
};
