import { getApiBase } from "./apiBase";

export const PUBLIC_SNAPSHOT_READS = [
  "getMajorPlan", "listMajors", "getMajorsCatalog", "getMajorGuide", "listLabs", "listCompetitions",
  "getWhitelist84", "getPolicies", "listOutlets", "getOutletResources", "listDirections", "getDirectionDetail",
  "listGraduatePrograms", "listCompanies", "getCareerPlaybooks", "getExperiences", "getCounselorOverview",
  "getNluTaxonomy", "health", "evaluateAcademic",
] as const;
type PublicRead = typeof PUBLIC_SNAPSHOT_READS[number];
export type BackendFallbackState = Readonly<{ status: "online" | "fallback" | "probing"; retryAt: number; recoveryCount: number }>;
type Listener = (state: BackendFallbackState) => void;
const listeners = new Set<Listener>();
const cooldown = 20_000;
let state: BackendFallbackState = { status: "online", retryAt: 0, recoveryCount: 0 };
let probe: Promise<boolean> | undefined;
let epoch = 0;

export const getBackendFallbackState = () => state;
export function subscribeBackendFallback(listener: Listener) {
  listeners.add(listener);
  listener(state);
  return () => { listeners.delete(listener); };
}

function update(status: BackendFallbackState["status"], recovered = false) {
  epoch++;
  const recoveryCount = recovered ? state.recoveryCount + 1 : state.recoveryCount;
  state = Object.freeze({ status, retryAt: status === "fallback" ? Date.now() + cooldown : 0, recoveryCount });
  listeners.forEach(listener => { try { listener(state); } catch { /* Observers do not control requests. */ } });
}

// Only a failed fetch is a connection error. Parsing and application TypeErrors must propagate.
export class BackendConnectionError extends Error {
  constructor(message: string) {
    super(message);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
function unavailable(error: unknown) {
  if (!error || typeof error !== "object") return false;
  if ("name" in error && error.name === "AbortError") return false;
  if ("status" in error) return [502, 503, 504].includes(Number(error.status));
  return error instanceof BackendConnectionError || ("name" in error && error.name === "TimeoutError");
}

export async function publicRead<T>(key: PublicRead, online: () => Promise<T>, snapshot: () => Promise<T>): Promise<T> {
  if (!PUBLIC_SNAPSHOT_READS.includes(key)) return online();
  if (process.env.NEXT_PUBLIC_STATIC_DEMO === "1") return snapshot();
  if (state.status === "probing" || Date.now() < state.retryAt) return snapshot();
  const halfOpen = state.status === "fallback";
  if (halfOpen) update("probing");
  const ticket = epoch;
  try {
    const result = await online();
    if (halfOpen && ticket === epoch) update("online", true);
    return result;
  } catch (err) {
    const failed = unavailable(err);
    if (ticket === epoch && (failed || halfOpen)) update(failed ? "fallback" : "online", !failed && halfOpen);
    if (!failed) throw err;
    return snapshot();
  }
}

export function retryBackendConnection(): Promise<boolean> {
  if (process.env.NEXT_PUBLIC_STATIC_DEMO === "1") return Promise.resolve(false);
  if (probe) return probe;
  const wasFallback = state.status === "fallback";
  update("probing");
  const ticket = epoch;
  probe = (async () => {
    try {
      const res = await fetch(getApiBase() + "/health", { signal: AbortSignal.timeout(3000), cache: "no-store" });
      if (!res.ok) {
        if (ticket === epoch) update("fallback");
        return false;
      }
      const health = await res.json().catch(() => null);
      const ok = Boolean(health && typeof health === "object" && health.status === "ok");
      if (ticket === epoch) update(ok ? "online" : "fallback", ok && wasFallback);
      return ok;
    } catch {
      if (ticket === epoch) update("fallback");
      return false;
    }
  })().finally(() => { probe = undefined; });
  return probe;
}
