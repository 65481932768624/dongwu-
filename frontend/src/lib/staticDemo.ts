import { CHUNK_VERSION, prefetchIdle } from "./static/chunks";
import { staticCatalogApi } from "./static/catalogApi";
import { staticWorkflowApi } from "./static/academicAndPlannerApi";

export { CHUNK_VERSION };

export const staticDemoApi = {
  agentTurn: (req: import("@/types/api").AgentTurnRequest) =>
    import("./static/staticAgentRuntime").then(m => m.agentTurn(req)),
  agentStatus: async () => ({ backend_mode: "offline_hybrid" as const, model_used: "offline_hybrid" }),
  prefetchIdle,
  ...staticCatalogApi,
  ...staticWorkflowApi,
};
