import { CHUNK_VERSION, prefetchIdle } from "./static/chunks";
import { staticCatalogApi } from "./static/catalogApi";
import { staticWorkflowApi } from "./static/academicAndPlannerApi";
import { ACTION_PLUGIN_DESCRIPTORS } from "./core/actionProposals";
import { toolDescriptors, toolKinds } from "./static/hybridRag";

export { CHUNK_VERSION };

export const staticDemoApi = {
  agentTurn: (req: import("@/types/api").AgentTurnRequest) =>
    import("./static/staticAgentRuntime").then(m => m.agentTurn(req)),
  agentStatus: async () => ({
    backend_mode: "offline_hybrid" as const,
    model_used: "offline_hybrid",
    tools: Object.keys(toolKinds),
    tool_descriptors: toolDescriptors(),
    action_descriptors: ACTION_PLUGIN_DESCRIPTORS,
  }),
  getMajorGuide: (majorId: string, grade = 1) =>
    import("./static/dynamicGuide").then(m => m.getMajorGuide(majorId, grade)),
  prefetchIdle,
  ...staticCatalogApi,
  ...staticWorkflowApi,
};
