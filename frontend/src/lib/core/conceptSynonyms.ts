type Clusters = Record<string, string[]>;
export function validClusters(value: unknown): Clusters {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([k,v]) =>
    k.trim() && Array.isArray(v) && v.every(w => typeof w === "string" && w.trim())));
}

const stop = new Set("课题 题组 老师 教授 团队 岗位 实习 推荐 方向 我想 苏州 大学 学院 研究 工作 适合 专业 可以 什么 哪些 怎么 有没有 相关 工程师 技术 应用 设计 系统 开发".split(" "));
const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("zh-CN", { granularity: "word" }) : null;

export function grams(value: string) {
  const result: string[] = [];
  for (const word of value.toLowerCase().match(/[a-z][a-z0-9+#]*|\d{2,6}|[\u3400-\u9fff]+/g) ?? []) {
    if (word[0] < "\u3400") result.push(word);
    else for (let i = 1; i < word.length; i++) {
      const gram = word.slice(i-1, i+1);
      if (!stop.has(gram)) result.push(gram);
    }
  }
  return result;
}

export function tokenize(value: string) {
  const parts = segmenter ? Array.from(segmenter.segment(value.toLowerCase()))
    .filter(p => p.isWordLike && p.segment.length > 1 && !stop.has(p.segment)).map(p => p.segment) : [];
  return Array.from(new Set([...parts, ...grams(value)]));
}

export function expandQuery(input: string, focus: Clusters = {}, synonyms: Clusters = {}) {
  const query = input.toLowerCase();
  const direct = Object.keys(focus).filter(w => query.includes(w));
  const extra = [...direct.flatMap(w => focus[w]), ...Object.keys(synonyms)
    .filter(w => w.length >= 2 && query.includes(w)).flatMap(w => synonyms[w].slice(0, 4))];
  return { query, direct, extra: Array.from(new Set(extra.map(w => w.toLowerCase()))).slice(0, 12) };
}

// Same signed FNV-1a projection as hybrid_index.py. Never mix with BGE embeddings.
export function project(text: string, focus: Clusters = {}) {
  const vec = new Float32Array(512);
  function add(term: string, weight: number) {
    let h = 2166136261;
    for (let i = 0; i < term.length; i++) h = Math.imul(h ^ term.charCodeAt(i), 16777619);
    vec[h & 511] += h & 512 ? weight : -weight;
  }
  for (const w of grams(text)) add(w, w[0] < "\u3400" ? 2 : 1);
  for (const [word, aliases] of Object.entries(focus)) {
    if (text.includes(word)) for (const w of [word, ...aliases]) add(w, 3);
  }
  const norm = Math.sqrt(vec.reduce((sum, v) => sum + v*v, 0)) || 1;
  return vec.map(v => v/norm);
}
