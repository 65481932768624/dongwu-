type Clusters = Record<string, string[]>;
export function validClusters(value: unknown): Clusters {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([k,v]) =>
    k.trim() && Array.isArray(v) && v.every(w => typeof w === "string" && w.trim())));
}

const stop = new Set(
  ("课题 题组 老师 教授 团队 岗位 实习 推荐 方向 我想 苏州 大学 学院 研究 工作 适合 专业 可以 什么 哪些 怎么 有没有 相关 工程师 技术 应用 设计 系统 开发 " +
   "我是 大一 大二 大三 大四 大五 想学 想做 想找 该进 进组 哪一 一个 只看 请问 帮我 想要").split(" ")
);
const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("zh-CN", { granularity: "word" }) : null;

// Synced 1:1 with backend/app/engines/rag/hybrid_index.py FOCUS & ACADEMIC_BRIDGES.
export const DEFAULT_FOCUS: Clusters = {
  agent: ["智能体", "大模型", "llm"],
  "智能体": ["agent", "大模型", "llm"],
  "深度学习": ["神经网络", "pytorch", "机器学习"],
  "大模型": ["llm", "大语言模型", "agent"],
  llm: ["大语言模型", "大模型"],
  "机器学习": ["深度学习", "机器学习算法"],
  "保研": ["推免", "免试"],
  "考研": ["硕士", "初试"],
  "国奖": ["国家奖学金"],
  "3dgs": ["3d高斯泼溅", "高斯泼溅", "gaussian splatting"],
  "3d高斯泼溅": ["3dgs", "高斯泼溅", "gaussian splatting"],
  "高斯泼溅": ["3dgs", "3d高斯泼溅", "gaussian splatting"],
  "gaussian splatting": ["3dgs", "3d高斯泼溅", "高斯泼溅"],
  nerf: ["神经辐射场"],
  "神经辐射场": ["nerf"],
  vla: ["视觉语言动作"],
  "视觉语言动作": ["vla"],
  pinn: ["物理信息神经网络", "物理信息"],
  "物理信息神经网络": ["pinn", "物理信息"],
  "单细胞": ["单细胞测序"],
  "图神经网络": ["gnn"],
  gnn: ["图神经网络"],
  "单细胞测序": ["单细胞"],
  "三维重建": ["3dgs", "3d高斯泼溅", "立体视觉", "点云"],
  "神经渲染": ["3dgs", "3d高斯泼溅", "实时渲染", "三维重建"],
  "计算法学": ["数字法学", "人工智能法"],
  "量子计算": ["量子信息", "量子算法"],
};

export const ACADEMIC_BRIDGES: Clusters = {
  "3dgs": ["三维重建 实时渲染", "计算机视觉 图形学", "具身智能 空间交互", "机器视觉"],
  "3d高斯泼溅": ["三维重建 实时渲染", "计算机视觉 图形学"],
  "高斯泼溅": ["三维重建 实时渲染", "计算机视觉 图形学"],
  "gaussian splatting": ["三维重建 实时渲染", "计算机视觉 图形学"],
  nerf: ["3d高斯泼溅 三维重建", "实时渲染 计算机视觉", "图形学 视觉"],
  "神经辐射场": ["3d高斯泼溅 三维重建", "实时渲染 计算机视觉"],
  vla: ["具身智能 机器人", "多模态 机器人操控"],
  "视觉语言动作": ["具身智能 机器人", "多模态 机器人操控"],
  pinn: ["科学计算 偏微分方程", "深度学习 pde"],
  "物理信息神经网络": ["科学计算 偏微分方程", "深度学习 pde"],
  "单细胞": ["生物信息学 转录组", "多组学 细胞"],
  "单细胞测序": ["生物信息学 转录组", "多组学 细胞"],
  "计算法学": ["法学 人工智能 数据合规", "知识产权 法律"],
  "量子计算": ["量子光学 量子力学", "光电 物理"],
};

export function skillMatches(skill: string, text: string) {
  const word = skill.trim().toLowerCase();
  if (!word) return false;
  if (/[^\x00-\x7f]/.test(word)) return text.toLowerCase().includes(word);
  const escaped = word.replace(/[.*+?^$()|[\]\\]/g,"\\$&");
  return new RegExp("(?<![a-z0-9+#])"+escaped+"(?![a-z0-9+#])","i").test(text);
}

const equivalents = [
  ["3dgs","3d高斯泼溅","高斯泼溅","gaussian splatting"], ["nerf","神经辐射场"],
  ["vla","视觉语言动作"], ["pinn","物理信息神经网络"], ["gnn","图神经网络"],
  ["rag","检索增强生成"], ["llm","大语言模型"], ["5g","第五代移动通信"],
];
export function labSubjects(query: string) {
  const tokens = grams(query).filter(w => /^[a-z0-9+#]+$/.test(w) && !/^\d+$/.test(w) && !["hr","gpa"].includes(w));
  const concepts = Object.keys(DEFAULT_FOCUS).filter(w => /[^\x00-\x7f]/.test(w) && query.toLowerCase().includes(w));
  if (tokens.length || concepts.length)
    return Array.from(new Set(tokens.length ? tokens : concepts.filter(w=>!concepts.some(v=>v!==w && v.includes(w)))));
  return query.replace(/推荐|帮我|想学|想做|只看|换个?话题|查找|课题组|实验室|研究方向|科研|导师|老师|校区|跨专业|[一二两三四五\d]+个/g," ")
    .split(/[\s，,、。！？?]+/).filter(w=>w.length>=2 && !["未来","有哪些","哪些","几个"].includes(w));
}

export function literalHit(fields: [string,string][], subjects: string[]) {
  for (const word of subjects) {
    const aliases = equivalents.find(g => g.includes(word.toLowerCase())) ?? [word];
    const hit = fields.find(([,value])=>aliases.some(w=>skillMatches(w,value)));
    if (hit) return hit;
  }
}

export function bridgeQueries(input: string, synonyms: Clusters = {}) {
  const q = input.toLowerCase();
  const out: string[] = [];
  for (const [key, queries] of Object.entries(ACADEMIC_BRIDGES)) {
    if (skillMatches(key,q)) out.push(...queries);
  }
  if (!out.length) {
    for (const [key, values] of Object.entries(synonyms)) {
      if (key.length >= 2 && skillMatches(key,q) && values.length) out.push(values.slice(0, 3).join(" "));
    }
  }
  return Array.from(new Set(out.map(s => s.trim()).filter(Boolean))).slice(0, 4);
}

export function approvedBridges(query: string, proposals: string[] = [], excluded: string[] = [], synonyms: Clusters = {}) {
  const bridges = bridgeQueries(query,synonyms);
  const allowed = new Set(bridges.flatMap(q=>q.toLowerCase().split(/\s+/)));
  const anchors = new Set(bridges.slice(0,3).flatMap(q=>q.toLowerCase().split(/\s+/)));
  const valid = [...proposals,...bridges.slice(0,3)].map(q=>q.trim().replace(/\s+/g," ")).filter(q=>
    q && q.toLowerCase().split(" ").some(w=>anchors.has(w)) && q.toLowerCase().split(" ").every(w=>allowed.has(w)) && !excluded.some(w=>skillMatches(w,q)));
  return Array.from(new Set(valid)).slice(0,3);
}

export function grams(value: string) {
  const result: string[] = [];
  for (const word of value.toLowerCase().match(/\d{1,4}[a-z][a-z0-9+#]*|[a-z][a-z0-9+#]+|(?<![a-z0-9+#])[cr](?![a-z0-9+#])|\d{2,6}|[\u3400-\u9fff]+/g) ?? []) {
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
