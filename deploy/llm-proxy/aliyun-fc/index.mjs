import { handleRequest } from "../agent_proxy_core.mjs";
import { eventHandler, nodeHandler } from "../node-adapter.mjs";

export async function handler(req, res) {
  if (req instanceof Request) return handleRequest(req, process.env);
  if (typeof res?.end === "function") return nodeHandler(req, res);
  return eventHandler(req, "fc");
}
