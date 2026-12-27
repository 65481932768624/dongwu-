"""Local-only embeddings, compact BM25 and reciprocal rank fusion."""
from collections import Counter, defaultdict
from functools import lru_cache
import logging
import math
import os
from pathlib import Path
import re
import tempfile

from ...data.rag_store import BGE, DIM, HEADER, PROJECTION, STRIDE, RagStore

try:
    import numpy as np
except (ImportError, OSError):
    np = None

WORD = re.compile(r"[a-z][a-z0-9+#]*|\d{2,6}|[\u3400-\u9fff]+")
STOP = set("课题 题组 老师 教授 团队 岗位 实习 推荐 方向 我想 苏州 大学 学院 研究 工作 适合 专业 可以 什么 哪些 怎么 有没有 相关 工程师 技术 应用 设计 系统 开发".split())
FOCUS = {
    "agent": ["智能体", "大模型", "llm"], "智能体": ["agent", "大模型", "llm"],
    "深度学习": ["神经网络", "pytorch", "机器学习"], "大模型": ["llm", "大语言模型", "agent"],
    "llm": ["大语言模型", "大模型"], "机器学习": ["深度学习", "机器学习算法"],
    "保研": ["推免", "免试"], "考研": ["硕士", "初试"], "进组": ["科研"],
    "国奖": ["国家奖学金"], "软工": ["软件工程"], "计科": ["计算机科学与技术"],
}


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
        words = [list(terms(title+" "+body)) for title, body in candidates.values()]
        try:
            import bm25s
            scorer = bm25s.BM25(method="lucene", k1=1.5, b=.75)
            scorer.index(words, show_progress=False)
            return dict(zip(candidates, scorer.get_scores(tokens)))
        except (ImportError, OSError, ValueError):
            counts = [Counter(row) for row in words]
            avg = max(1, sum(map(len, words)) / len(words))
            df = Counter(w for row in counts for w in row)
            result = {}
            for key, row in zip(candidates, counts):
                penalty = 1.5 * (.25 + .75 * row.total() / avg)
                result[key] = sum(math.log((len(words)+1)/(df[w]+.5)) * row[w] / (row[w]+penalty)
                                  for w in tokens if w in row)
            return result

    def rank(self, query, kind, candidates, top_k=3, embedding=None, *, structured=False):
        if not candidates:
            return []
        query = query.strip().lower()
        if not query:
            return [(k, 1.0 / 61) for k in list(candidates)[:top_k]] if structured else []
        direct, extra = expand(query, self.store.synonyms)
        tokens = list(dict.fromkeys([*terms(query), *direct]))
        expanded = " ".join([query, *extra])
        keywords = tokens * 3 + list(dict.fromkeys(terms(" ".join(extra))))
        if not keywords:
            return []
        sparse = self.sparse(keywords) if self.store.bm25 else self.live_bm25(candidates, keywords)
        dense = None
        if self.matrix is not None:
            if self.store.vector_mode == PROJECTION:
                embedding = project(expanded)
            elif embedding is None and self.encoder:
                try:
                    embedding = self.encoder([query])[0]
                except Exception:
                    embedding = None
            if embedding is not None and len(embedding) == DIM:
                dense = np.einsum("ij,j->i", self.matrix, np.asarray(embedding, dtype="f")) * self.scales
        ranks = defaultdict(float)
        keys = {d["entity_id"]: d["doc_id"] for d in self.rows[kind]}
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
            lexical[key] = sparse.get(i if self.store.bm25 else key, 0)
            if dense is not None and i is not None:
                # A signed projection collision alone is not semantic evidence.
                if self.store.vector_mode == BGE or lexical[key] > 0 or structural[key] > 0:
                    semantic[key] = float(dense[i])
        for scores, weight in ((lexical, 1), (semantic, 1), (structural, .8)):
            for rank, key in enumerate(sorted(scores, key=scores.get, reverse=True), 1):
                if scores[key] > 1e-6:
                    ranks[key] += weight / (60 + rank)
        # A strong literal concept in the title is a separate relevance tier.
        def priority(key):
            title = candidates[key][0].lower()
            return (title in query or any(w in title for w in direct), ranks[key], structural[key])
        return [(k, round(ranks[k], 6)) for k in sorted(list(ranks), key=priority, reverse=True)[:top_k]]
