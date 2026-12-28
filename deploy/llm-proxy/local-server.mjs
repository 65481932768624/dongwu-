import { createServer } from "node:http";
import { nodeHandler } from "./node-adapter.mjs";

const args = process.argv.slice(2);
const port = Number(args.includes("--port") ? args[args.indexOf("--port") + 1]
  : args.find(arg => arg.startsWith("--port="))?.slice(7) ?? process.env.PORT ?? 8787);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid port");
const server = createServer({ requestTimeout: 15000, headersTimeout: 10000 }, nodeHandler);
server.listen(port, "127.0.0.1", () => {
  console.log("http://127.0.0.1:" + server.address().port);
});
