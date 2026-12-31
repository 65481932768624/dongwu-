import { handleRequest } from "./agent_proxy_core.mjs";
import { webcrypto } from "node:crypto";
import { once } from "node:events";

// Node 18 does not expose Web Crypto globally by default.
globalThis.crypto ??= webcrypto;
const MAX_BODY = 128 * 1024;
const MAX_BASE64 = 4 * Math.ceil(MAX_BODY / 3);
const MAX_EVENT = MAX_BASE64 + 16 * 1024; // gateway headers and request context
class TooLarge extends Error {}

function bounded(value, limit) {
  if (value.length > limit || Buffer.byteLength(value) > limit) throw new TooLarge();
}

// Count the encoded size of plain JSON events without constructing a second,
// potentially much larger string (including escapes and container overhead).
function objectBody(body) {
  let left = MAX_BODY;
  function charge(n) {
    left -= n;
    if (left < 0) throw new TooLarge();
  }
  function string(s) {
    charge(2 + s.length);
    for (const ch of s) {
      const n = ch.codePointAt(0);
      if (n < 32) charge("\b\t\n\f\r".includes(ch) ? 1 : 5);
      else if (n >= 0xd800 && n <= 0xdfff) charge(5);
      else if (ch === '"' || ch === "\\") charge(1);
      else if (n > 127) charge(n < 2048 ? 1 : 2);
    }
  }
  function visit(value, depth) {
    if (depth > 32) throw new Error("depth");
    if (typeof value === "string") return string(value);
    if (value === null || typeof value !== "object") return charge(String(value).length);
    if (Array.isArray(value) && value.length > left) throw new TooLarge();
    charge(2);
    let first = true;
    for (const k in value) {
      if (!Object.hasOwn(value, k)) continue;
      if (!first) charge(1);
      first = false;
      if (!Array.isArray(value)) {
        string(k);
        charge(1);
      }
      visit(value[k], depth + 1);
    }
  }
  visit(body, 0);
  return JSON.stringify(body);
}

function webRequest(method, path, headers, body) {
  const init = { method, headers };
  if (body != null && method === "POST") {
    if (typeof body === "string" || Buffer.isBuffer(body)) bounded(body, MAX_BODY);
    init.body = typeof body === "string" || Buffer.isBuffer(body) || body instanceof ReadableStream
      ? body : objectBody(body);
    init.duplex = "half";
  }
  return new Request("http://proxy.local" + path, init);
}

function badRequest(error) {
  if (error instanceof TooLarge) return Response.json({ error: "请求体过大" }, { status: 413 });
  return Response.json({ error: "无效 HTTP 请求" }, { status: 400 });
}

// A lazy bridge keeps rejected requests out of the Web stream's queue.
// Cancelling a large body must not destroy the underlying keep-alive socket.
function incomingBody(req) {
  const iterator = req[Symbol.asyncIterator]();
  return new ReadableStream({
    async pull(controller) {
      const { done, value } = await iterator.next();
      if (done) controller.close();
      else controller.enqueue(value);
    },
  }, { highWaterMark: 0 });
}

export async function nodeHandler(req, res) {
  let response;
  try {
    const body = req.body ?? (req.method === "POST" ? incomingBody(req) : null);
    const request = webRequest(req.method, req.url || req.path || "/", req.headers, body);
    response = await handleRequest(request, process.env, req.socket?.remoteAddress || req.clientIP);
  } catch (error) {
    response = badRequest(error);
  }
  if (!req.readableEnded) req.resume?.();
  res.statusCode = response.status;
  response.headers.forEach((value, key) => res.setHeader(key, value));
  if (response.headers.get("content-type")?.includes("text/event-stream") && response.body) {
    res.flushHeaders?.();
    const stream = response.body[Symbol.asyncIterator]();
    const abort = new AbortController();
    const disconnect = () => {
      abort.abort();
      stream.return?.().catch(() => {});
    };
    res.once?.("close", disconnect);
    try {
      for await (const chunk of stream) {
        if (res.destroyed) break;
        if (res.write(chunk) === false) await once(res, "drain", { signal: abort.signal });
      }
    } catch {
      res.destroy?.();
    } finally {
      res.off?.("close", disconnect);
      if (!res.destroyed) res.end();
    }
    return;
  }
  res.end(await response.text());
}

// FC 3.0 HTTP triggers deliver a JSON Buffer. SCF Function URL and API Gateway
// deliver objects and expect the same statusCode / headers / body envelope.
export async function eventHandler(raw, platform) {
  let response;
  try {
    const serialized = Buffer.isBuffer(raw) || typeof raw === "string";
    if (serialized) bounded(raw, MAX_EVENT);
    const event = serialized ? JSON.parse(raw.toString()) : raw;
    const context = event.requestContext || {};
    const http = context.http || {};
    const method = http.method || event.httpMethod || context.httpMethod;
    if (!method) throw new Error("method");
    const path = event.rawPath || http.path || event.path || "/";
    let body = event.body;
    if (event.isBase64Encoded) {
      body ??= "";
      if (typeof body !== "string") throw new Error("base64");
      if (body.length > MAX_BASE64 || Buffer.byteLength(body, "base64") > MAX_BODY) throw new TooLarge();
      body = Buffer.from(body, "base64");
    }
    const request = webRequest(method, path, event.headers, body);
    const ip = http.sourceIp || context.identity?.sourceIp || context.sourceIp ||
      (platform === "scf" && request.headers.get("x-scf-remote-addr"));
    response = await handleRequest(request, process.env, ip);
  } catch (error) {
    response = badRequest(error);
  }
  return {
    statusCode: response.status, headers: Object.fromEntries(response.headers),
    body: await response.text(), isBase64Encoded: false,
  };
}
