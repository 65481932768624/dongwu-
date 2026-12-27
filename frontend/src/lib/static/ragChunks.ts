import { validClusters } from "../core/conceptSynonyms";
import { catalogEntityIndex } from "../core/groundingCritic";

export interface RagDocument {
  doc_id: number;
  doc_type: string;
  entity_id: string;
  title: string;
  advisor_name?: string;
}
interface Meta {
  docs: RagDocument[];
  index_id: string;
  vector_mode: "deterministic_concept_512" | "bge_small_zh_v1.5" | "bm25_only";
  concept_synonyms: Record<string, string[]>;
  focus: Record<string, string[]>;
}
type Manifest = Meta & { dim: number; count: number; counts: Record<string, number>; vector_sha256: string };
type Sparse = { index_id: string; doc_len: number[]; idf: number[]; postings: Record<string, number[]> };
export interface RagAssets extends Meta {
  vectors?: Int8Array;
  scales?: DataView;
  words: string[][];
}
const empty: Meta = { docs: [], index_id: "", vector_mode: "bm25_only", concept_synonyms: {}, focus: {} };
const prefix = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/$/, "") + "/data-chunks/rag/";
let pending: Promise<RagAssets> | undefined;

async function read(name: string) {
  const response = await fetch(prefix + name + "?v=20.1");
  if (!response.ok) throw new Error("索引分片不可用");
  return response;
}

function validDocuments(meta: Manifest) {
  if (!Array.isArray(meta?.docs) || !meta.docs.length || meta.count !== meta.docs.length ||
      typeof meta.index_id !== "string" || !meta.index_id || !meta.counts) return false;
  const keys = new Set<string>(), counts = new Map<string,number>();
  for (let i = 0; i < meta.docs.length; i++) {
    const doc = meta.docs[i];
    if (doc?.doc_id !== i || ![doc.title, doc.entity_id, doc.doc_type].every(v => typeof v === "string" && v.trim()))
      return false;
    keys.add(doc.doc_type + ":" + doc.entity_id);
    counts.set(doc.doc_type, (counts.get(doc.doc_type) || 0) + 1);
    if (typeof doc.advisor_name !== "string") delete doc.advisor_name;
  }
  return keys.size === meta.count && Object.keys(meta.counts).length === counts.size &&
    Array.from(counts).every(([key,n]) => meta.counts[key] === n);
}

function sparseWords(meta: Manifest, sparse?: Sparse): string[][] {
  if (!sparse || sparse.index_id !== meta.index_id || !Array.isArray(sparse.doc_len) ||
      sparse.doc_len.length !== meta.count || !sparse.doc_len.every(n => Number.isInteger(n) && n > 0 && n <= 1e6) ||
      !Array.isArray(sparse.idf) || !sparse.idf.every(n => Number.isFinite(n) && n >= 0) ||
      !sparse.postings || typeof sparse.postings !== "object" || Array.isArray(sparse.postings) ||
      !Object.keys(sparse.postings).length) return [];
  const words = meta.docs.map(() => [] as string[]);
  for (const [word, ids] of Object.entries(sparse.postings)) {
    if (!word || !Array.isArray(ids) || !ids.length || ids.length >= sparse.idf.length ||
        !ids.every((i,j) => Number.isInteger(i) && i >= 0 && i < meta.count && (!j || ids[j-1] < i))) return [];
    for (const i of ids) words[i].push(word);
  }
  return words;
}

async function vectors(meta: Manifest, buffer?: ArrayBuffer) {
  if (!buffer || meta.dim !== 512 || buffer.byteLength !== 16 + meta.count * 516 ||
      !["bge_small_zh_v1.5", "deterministic_concept_512"].includes(meta.vector_mode)) return;
  const scales = new DataView(buffer);
  if (new TextDecoder().decode(buffer.slice(0,8)) !== "SOORAG01" || scales.getUint32(8,true) !== meta.dim ||
      scales.getUint32(12,true) !== meta.count) return;
  for (let i = 16; i < buffer.byteLength; i += 516) {
    const scale = scales.getFloat32(i, true);
    if (!Number.isFinite(scale) || scale <= 0 || scale > 1) return;
  }
  const id = new TextEncoder().encode(meta.index_id);
  const bytes = new Uint8Array(buffer.byteLength + id.length);
  bytes.set(id);
  bytes.set(new Uint8Array(buffer), id.length);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hash = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2,"0")).join("");
  if (hash === meta.vector_sha256) return { vectors: new Int8Array(buffer), scales, vector_mode: meta.vector_mode };
}

async function load(): Promise<RagAssets> {
  const [meta, sparse, buffer] = await Promise.all([
    read("rag_meta.json").then(r => r.json() as Promise<Manifest>).catch(() => undefined),
    read("rag_bm25_index.json").then(r => r.json() as Promise<Sparse>).catch(() => undefined),
    read("rag_vectors_i8.bin").then(r => r.arrayBuffer()).catch(() => undefined),
  ]);
  if (!meta || !validDocuments(meta)) return { ...empty, words: [] };
  catalogEntityIndex(meta.docs);
  const dense = await vectors(meta, buffer).catch(() => undefined);
  return { index_id:meta.index_id, docs:meta.docs, words:sparseWords(meta, sparse), vector_mode:"bm25_only",
    focus:validClusters(meta.focus), concept_synonyms:validClusters(meta.concept_synonyms), ...dense };
}

export function loadRagChunks() {
  return pending ??= load().catch(() => { pending = undefined; return { ...empty, words: [] }; });
}
