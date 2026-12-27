import { CHUNK_VERSION, prefetchIdle } from "./static/chunks";
import { staticCatalogApi } from "./static/catalogApi";
import { staticWorkflowApi } from "./static/academicAndPlannerApi";

export { CHUNK_VERSION };

export const staticDemoApi = {
  prefetchIdle,
  ...staticCatalogApi,
  ...staticWorkflowApi,
};
