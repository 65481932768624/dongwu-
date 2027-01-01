"""Local-only embeddings, compact BM25 and reciprocal rank fusion."""
from collections import Counter, defaultdict
from functools import lru_cache
import logging
import math
import os
from pathlib import Path
import re
import tempfile
from threading import Lock

from ...data.rag_store import BGE, DIM, HEADER, PROJECTION, STRIDE, RagStore

_ENCODER_LOCK = Lock()

try:
    import numpy as np
except (ImportError, OSError):
    np = None

WORD = re.compile(r"\d{1,4}[a-z][a-z0-9+#]*|[a-z][a-z0-9+#]+|(?<![a-z0-9+#])[cr](?![a-z0-9+#])|\d{2,6}|[\u3400-\u9fff]+")
STOP = set(
    "课题 题组 老师 教授 团队 岗位 实习 推荐 方向 我想 苏州 大学 学院 研究 工作 适合 专业 可以 什么 哪些 怎么 有没有 相关 工程师 技术 应用 设计 系统 开发 "
    "我是 大一 大二 大三 大四 大五 想学 想做 想找 该进 进组 哪一 一个 只看 请问 帮我 想要".split()
)
# Pure domain/academic concept synonyms only (never mix college/major/action words like 计科/软工/进组).
FOCUS = {
    "agent": ["智能体", "大模型", "llm"],
    "智能体": ["agent", "大模型", "llm"],
    "深度学习": ["神经网络", "pytorch", "机器学习"],
    "大模型": ["llm", "大语言模型", "agent"],
    "llm": ["大语言模型", "大模型"],
    "机器学习": ["深度学习", "机器学习算法"],
    "保研": ["推免", "免试"],
    "考研": ["硕士", "初试"],
    "国奖": ["国家奖学金"],
    "3dgs": ["3d高斯泼溅", "高斯泼溅", "gaussian splatting"],
    "3d高斯泼溅": ["3dgs", "高斯泼溅", "gaussian splatting"],
    "高斯泼溅": ["3dgs", "3d高斯泼溅", "gaussian splatting"],
    "gaussian splatting": ["3dgs", "3d高斯泼溅", "高斯泼溅"],
    "nerf": ["神经辐射场"],
    "神经辐射场": ["nerf"],
    "vla": ["视觉语言动作"],
    "视觉语言动作": ["vla"],
    "pinn": ["物理信息神经网络", "物理信息"],
    "物理信息神经网络": ["pinn", "物理信息"],
    "单细胞": ["单细胞测序"],
    "图神经网络": ["gnn"],
    "gnn": ["图神经网络"],
    "单细胞测序": ["单细胞"],
    "三维重建": ["3dgs", "3d高斯泼溅", "立体视觉", "点云"],
    "神经渲染": ["3dgs", "3d高斯泼溅", "实时渲染", "三维重建"],
    "计算法学": ["数字法学", "人工智能法"],
    "量子计算": ["量子信息", "量子算法"],
}
# High-level academic bridges used by deterministic Hop-2 expansion (adjacent cross-college recall).
ACADEMIC_BRIDGES = {
    "3dgs": ["三维重建 实时渲染", "计算机视觉 图形学", "具身智能 空间交互", "机器视觉"],
    "3d高斯泼溅": ["三维重建 实时渲染", "计算机视觉 图形学"],
    "高斯泼溅": ["三维重建 实时渲染", "计算机视觉 图形学"],
    "gaussian splatting": ["三维重建 实时渲染", "计算机视觉 图形学"],
    "nerf": ["3d高斯泼溅 三维重建", "实时渲染 计算机视觉", "图形学 视觉"],
    "神经辐射场": ["3d高斯泼溅 三维重建", "实时渲染 计算机视觉"],
    "vla": ["具身智能 机器人", "多模态 机器人操控"],
    "视觉语言动作": ["具身智能 机器人", "多模态 机器人操控"],
    "pinn": ["科学计算 偏微分方程", "深度学习 pde"],
    "物理信息神经网络": ["科学计算 偏微分方程", "深度学习 pde"],
    "单细胞": ["生物信息学 转录组", "多组学 细胞"],
    "单细胞测序": ["生物信息学 转录组", "多组学 细胞"],
    "计算法学": ["法学 人工智能 数据合规", "知识产权 法律"],
    "量子计算": ["量子光学 量子力学", "光电 物理"],
}


def skill_matches(skill, text):
    word = skill.strip().lower()
    if not word:
        return False
    if word.isascii():
        return bool(re.search(r"(?<![a-z0-9+#])" + re.escape(word) + r"(?![a-z0-9+#])", text.lower()))
    return word in text.lower()


# Only curated equivalences can establish direct technical evidence.
EQUIVALENTS = [
    ("3dgs", "3d高斯泼溅", "高斯泼溅", "gaussian splatting"),
    ("nerf", "神经辐射场"), ("vla", "视觉语言动作"), ("pinn", "物理信息神经网络"),
    ("gnn", "图神经网络"), ("rag", "检索增强生成"), ("llm", "大语言模型"),
    ("5g", "第五代移动通信"),
]


def lab_subjects(query):
    tokens = [w for w in terms(query) if w.isascii() and not w.isdigit() and w not in ("hr", "gpa")]
    concepts = [w for w in FOCUS if not w.isascii() and w in query.lower()]
    concepts = [w for w in concepts if not any(w != v and w in v for v in concepts)]
    if tokens or concepts:
        return list(dict.fromkeys(tokens or concepts))
    text = re.sub(r"推荐|帮我|想学|想做|只看|换个?话题|查找|课题组|实验室|研究方向|科研|导师|老师|校区|跨专业|[一二两三四五\d]+个", " ", query)
    return [w for w in re.split(r"[\s，,、。！？?]+", text) if len(w) >= 2 and w not in ("未来", "有哪些", "哪些", "几个")]


def literal_hit(fields, subjects):
    for word in subjects:
        aliases = next((group for group in EQUIVALENTS if word.lower() in group), (word,))
        for field, value in fields:
            if any(skill_matches(alias, value) for alias in aliases):
                return field, value
    return None


def bridge_queries(text, synonyms=None):
    """Return high-level academic bridge queries for frontier concepts (0 LLM calls)."""
    q = text.lower()
    out = []
    for key, queries in ACADEMIC_BRIDGES.items():
        if skill_matches(key, q):
            out.extend(queries)
    if not out and synonyms:
        for key, values in synonyms.items():
            if len(key) >= 2 and skill_matches(key, q) and values:
                out.append(" ".join(v for v in values[:3] if isinstance(v, str)))
    return list(dict.fromkeys(s.strip() for s in out if s and s.strip()))[:4]


def approved_bridges(query, proposals=(), excluded=(), synonyms=None):
    bridges = bridge_queries(query, synonyms)
    allowed = {w.lower() for phrase in bridges for w in phrase.split()}
    anchors = {w.lower() for phrase in bridges[:3] for w in phrase.split()}
    validated = []
    for phrase in [*(proposals or ()), *bridges[:3]]:
        parts = phrase.strip().split()
        if not any(w.lower() in anchors for w in parts) or any(w.lower() not in allowed for w in parts):
            continue
        if any(skill_matches(w, phrase) for w in excluded):
            continue
        validated.append(" ".join(parts))
    return list(dict.fromkeys(validated))[:3]


def terms(text):
    for word in WORD.findall(text.lower()):
        if word[0] >= "\u3400":
            for i in range(len(word) - 1):
                if (term := word[i:i+2]) not in STOP:
                    yield term
        else:
            yield word


@lru_cache(maxsize=65536)
def bucket(word):
    h = 2166136261
    for c in word:
        h = ((h ^ ord(c)) * 16777619) & 0xffffffff
    return h % DIM, 1 if h & 512 else -1


def project(text):
    # Kept bit-compatible with conceptSynonyms.ts, including signed hash collisions.
    text = text.lower()
    vec = [0] * DIM
    for token in terms(text):
        i, sign = bucket(token)
        vec[i] += sign * (2 if token.isascii() else 1)
    for concept, aliases in FOCUS.items():
        if concept in text:
            for token in (concept, *aliases):
                i, sign = bucket(token)
                vec[i] += sign * 3
    scale = math.sqrt(sum(v*v for v in vec)) or 1
    return [v / scale for v in vec]


def model_directory(explicit=None):
    roots = [Path(tempfile.gettempdir()) / "fastembed_cache", Path.home() / ".cache/huggingface/hub"]
    roots += [Path(os.environ[k]) for k in ("HF_HUB_CACHE", "FASTEMBED_CACHE_PATH") if os.getenv(k)]
    if os.getenv("HF_HOME"):
        roots.append(Path(os.environ["HF_HOME"]) / "hub")
    preferred = explicit or os.getenv("SOOPATH_BGE_DIR")
    dirs = [Path(preferred)] if preferred else [
        p for root in roots for p in root.glob("models--*--bge-small-zh-v1.5/snapshots/*")]
    for directory in dirs:
        if not (directory / "tokenizer.json").is_file():
            continue
        for name in ("model_optimized.onnx", "onnx/model.onnx", "model.onnx"):
            path = directory / name
            if path.is_file() and path.stat().st_size > 20_000_000:
                return path, directory
    return None


@lru_cache(maxsize=2)
def local_encoder(explicit=None):
    found = model_directory(explicit)
    if not found or np is None:
        return None
    path, directory = found
    try:
        if path.name == "model_optimized.onnx":
            from fastembed import TextEmbedding
            model = TextEmbedding(model_name="BAAI/bge-small-zh-v1.5", local_files_only=True,
                                  specific_model_path=str(directory), providers=["CPUExecutionProvider"])
            return lambda texts: np.array(list(model.embed(texts, batch_size=32)))
        import onnxruntime as ort
        from tokenizers import Tokenizer
        tokenizer = Tokenizer.from_file(str(directory / "tokenizer.json"))
        tokenizer.enable_truncation(max_length=512)
        tokenizer.enable_padding()
        session = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])

        def encode(texts):
            batches = []
            for start in range(0, len(texts), 32):
                rows = tokenizer.encode_batch(texts[start:start+32])
                fields = {"input_ids": "ids", "attention_mask": "attention_mask", "token_type_ids": "type_ids"}
                inputs = {i.name: np.asarray([getattr(r, fields[i.name]) for r in rows], dtype=np.int64)
                          for i in session.get_inputs()}
                out = session.run(None, inputs)[0]
                batches.append(out[:, 0] if out.ndim == 3 else out)
            return np.concatenate(batches)
        return encode
    except Exception as exc:
        logging.warning("Local BGE unavailable (%s)", type(exc).__name__)
        return None


def expand(text, synonyms):
    text = text.lower()
    direct = [w for w in FOCUS if w in text]
    extra = [term.lower() for w in direct for term in FOCUS[w]]
    for key, values in synonyms.items():
        if len(key) >= 2 and key in text:
            extra.extend(v.lower() for v in values[:4])
    return direct, list(dict.fromkeys(extra))[:12]


class HybridIndex:
    def __init__(self, store: RagStore):
        self.store = store
        self.rows = defaultdict(list)
        self.matrix = self.scales = None
        for d in store.docs:
            self.rows[d["doc_type"]].append(d)
        if store.vectors and np is not None:
            self.matrix = np.ndarray((len(store.docs), DIM), np.int8, store.vectors,
                                     HEADER.size + 4, (STRIDE, 1)).astype("f")
            self.scales = np.ndarray((len(store.docs),), "<f4", store.vectors, HEADER.size, (STRIDE,))
        self.encoder = local_encoder() if store.vector_mode == BGE else None

    def sparse(self, tokens):
        index = self.store.bm25
        scores = defaultdict(float)
        if index:
            # Binary term frequencies. IDF is shared by all words with the same DF.
            lengths = index["doc_len"]
            avg = sum(lengths) / len(lengths)
            for term in tokens:
                ids = index["postings"].get(term, ())
                for i in ids:
                    scores[i] += index["idf"][len(ids)] / (1 + 1.5 * (.25 + .75 * lengths[i] / avg))
        return scores

    @staticmethod
    def live_bm25(candidates, tokens):
        """Score the current catalog when the sidecar is missing or corrupt."""
        docs = {k: set(terms(title + " " + body)) for k, (title, body) in candidates.items()}
        frequencies = Counter(w for row in docs.values() for w in row)
        avg = max(1, sum(map(len, docs.values())) / len(docs))
        result = {}
        for key, words in docs.items():
            penalty = 1 + 1.5 * (.25 + .75 * len(words) / avg)
            result[key] = sum(math.log((len(docs)+1)/(frequencies[w]+.5)) / penalty for w in tokens if w in words)
        return result

    def rank(self, query, kind, candidates, top_k=3, embedding=None, *,
             structured=False, boosts=None, advisors=None):
        if not candidates:
            return []
        query = query.strip().lower()
        if not query:
            if not structured:
                return []
            ordered = sorted(candidates, key=lambda k: (-(boosts or {}).get(k, 0.0), k))
            return [(k, round(1.0 / 61 + (boosts.get(k, 0.0) if boosts else 0.0), 6)) for k in ordered[:top_k]]
        direct, extra = expand(query, self.store.synonyms)
        tokens = list(dict.fromkeys([*terms(query), *direct]))
        expanded = " ".join([query, *extra])
        keywords = tokens * 3 + list(dict.fromkeys(terms(" ".join(extra))))
        if not keywords and advisors:
            keywords = [query]
        if not keywords:
            return []
        sparse = self.sparse(keywords) if self.store.bm25 else self.live_bm25(candidates, keywords)
        dense = None
        if self.matrix is not None:
            if self.store.vector_mode == PROJECTION:
                embedding = project(expanded)
            elif embedding is None and self.encoder:
                try:
                    with _ENCODER_LOCK:
                        embedding = self.encoder([query])[0]
                except Exception:
                    embedding = None
            if embedding is not None and len(embedding) == DIM:
                dense = np.einsum("ij,j->i", self.matrix, np.asarray(embedding, dtype="f")) * self.scales
        ranks = defaultdict(float)
        keys = {d["entity_id"]: d["doc_id"] for d in self.rows.get(kind, ())}
        structural, lexical, semantic = {}, {}, {}
        for key, (title, text) in candidates.items():
            i = keys.get(key)
            title, text = title.lower(), text.lower()
            # Explicit subject matches outrank incidental mentions in long skills lists.
            structural[key] = sum(12*(w in title) + 5*(w in text) for w in direct)
            structural[key] += sum(2*(w in title) + (w in text) for w in tokens)
            structural[key] += sum(0.4*(w in title) + 0.2*(w in text) for w in extra)
            if title and title in query:
                structural[key] += 25
            adv = (advisors.get(key) or "").lower() if advisors else ""
            if adv and len(adv) >= 2 and adv in query:
                structural[key] += 25
            lexical[key] = sparse.get(i if self.store.bm25 else key, 0)
            if dense is not None and i is not None:
                # A signed projection collision alone is not semantic evidence.
                if self.store.vector_mode == BGE or lexical[key] > 0 or structural[key] > 0:
                    semantic[key] = round(float(dense[i]), 5)
        for scores, weight in ((lexical, 1), (semantic, 1), (structural, .8)):
            for rank, key in enumerate(sorted(scores, key=lambda i: (-round(scores[i], 8), i)), 1):
                if scores[key] > 1e-6:
                    ranks[key] += weight / (60 + rank)
        if boosts:
            for key, b in boosts.items():
                if key not in candidates or b <= 0:
                    continue
                if b >= 0.05:
                    ranks[key] = max(ranks[key], 1.0 / 61) + b
                elif ranks[key] > 0:
                    ranks[key] += b
        # A strong literal concept, advisor name, or explicit competition alias is a separate relevance tier.
        def priority(key):
            title = candidates[key][0].lower()
            adv = (advisors.get(key) or "").lower() if advisors else ""
            literal = (bool(title and title in query)
                       or bool(adv and len(adv) >= 2 and adv in query)
                       or bool(boosts and boosts.get(key, 0.0) >= 0.05)
                       or any(w in title for w in direct))
            return (-literal, -round(ranks[key], 12), -round(structural[key], 8), key)
        return [(k, round(ranks[k], 6)) for k in sorted(list(ranks), key=priority)[:top_k]]
