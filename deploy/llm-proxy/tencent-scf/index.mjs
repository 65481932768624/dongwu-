import { eventHandler } from "../node-adapter.mjs";

export async function main_handler(event) {
  return eventHandler(event, "scf");
}

export { main_handler as handler };
