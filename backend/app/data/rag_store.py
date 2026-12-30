"""Read-only, versioned retrieval assets. No model or network access."""
from functools import lru_cache
from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import struct

DIM = 512
HEADER = struct.Struct("<8sII")
MAGIC = b"SOORAG01"
STRIDE = DIM + 4
BGE = "bge_small_zh_v1.5"
PROJECTION = "deterministic_concept_512"


BUILD_RULES = "field-quota-v3"


def content_hash(value):
    raw = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()
    return hashlib.sha256(raw).hexdigest()


def doc_identity(docs):
    return [[d["doc_id"], d["doc_type"], d["entity_id"], d["title"]] for d in docs]


def manifest_id(meta):
    # Payloads exclude their own index_id to avoid a circular digest.
    return content_hash([BUILD_RULES, meta["source_sha256"], meta["meta_sha256"], meta["identity_sha256"],
                         meta["sparse_sha256"], meta["vector_digest"]])[:24]


def valid_docs(meta, docs):
    if (not isinstance(docs, list) or not docs or meta.get("count") != len(docs)
            or not isinstance(meta.get("index_id"), str) or not meta["index_id"]):
        return False
    ids = set()
    for i, d in enumerate(docs):
        if (not isinstance(d, dict) or type(d.get("doc_id")) is not int or d["doc_id"] != i
                or not all(isinstance(d.get(k), str) and d[k].strip() for k in ("title", "doc_type", "entity_id"))):
            return False
        ids.add((d["doc_type"], d["entity_id"]))
        for key in ("advisor_name", "url", "college", "tier", "city", "policy_tab", "risk"):
            if key in d and not isinstance(d[key], str):
                del d[key]
        if "month" in d and (type(d["month"]) is not int or not 1 <= d["month"] <= 12):
            del d["month"]
        tags = d.get("major_tags", [])
        if not isinstance(tags, list) or not all(type(v) is int and v >= 0 for v in tags):
            del d["major_tags"]
    return len(ids) == len(docs) and Counter(d["doc_type"] for d in docs) == meta.get("counts")


def valid_sparse(index, meta):
    lengths, idf, postings = index["doc_len"], index["idf"], index["postings"]
    return (index["index_id"] == meta["index_id"] and isinstance(lengths, list)
            and len(lengths) == meta["count"] and all(type(n) is int and 0 < n <= 1_000_000 for n in lengths)
            and isinstance(idf, list) and all(type(n) in (float, int) and math.isfinite(n) and n >= 0 for n in idf)
            and isinstance(postings, dict) and postings and all(
                w and isinstance(ids, list) and 0 < len(ids) < len(idf)
                and all(type(i) is int and 0 <= i < len(lengths) for i in ids)
                and ids == sorted(set(ids)) for w, ids in postings.items()))


class RagStore:
    def __init__(self, directory: Path):
        self.directory = Path(directory)
        self.docs, self.synonyms, self.bm25 = [], {}, {}
        self.vectors = None
        self.vector_mode = "bm25_only"
        try:
            meta = json.loads((self.directory / "rag_meta.json").read_text("utf8"))
            docs = meta["docs"]
            if (meta["rules"] != BUILD_RULES or meta["index_id"] != manifest_id(meta)
                    or not valid_docs(meta, docs) or content_hash(doc_identity(docs)) != meta["identity_sha256"]):
                return
            self.docs = docs
            # Missing optional display fields must not discard the verified posting map.
            # Ignore unverified optional descriptors instead of using them in retrieval.
            metadata_ok = content_hash([docs, meta.get("focus"), meta.get("concept_synonyms"), meta.get("vector_mode")]) == meta["meta_sha256"]
            synonyms = meta.get("concept_synonyms") if metadata_ok else None
            if isinstance(synonyms, dict):
                self.synonyms = {k: v for k, v in synonyms.items() if k and isinstance(v, list)
                                 and all(isinstance(w, str) and w.strip() for w in v)}
        except (OSError, ValueError, KeyError, TypeError, RecursionError):
            return
        try:
            sparse = json.loads((self.directory / "rag_bm25_index.json").read_text("utf8"))
            payload = {k: v for k, v in sparse.items() if k != "index_id"}
            if valid_sparse(sparse, meta) and content_hash(payload) == meta["sparse_sha256"]:
                self.bm25 = sparse
        except (OSError, ValueError, KeyError, TypeError, OverflowError, RecursionError):
            pass
        try:
            path = self.directory / "rag_vectors_i8.bin"
            if path.stat().st_size != HEADER.size + len(docs) * STRIDE:
                return
            raw = path.read_bytes()
            scales = (struct.unpack_from("<f", raw, i)[0] for i in range(HEADER.size, len(raw), STRIDE))
            if (meta.get("dim") == DIM and HEADER.unpack_from(raw) == (MAGIC, DIM, len(docs))
                    and meta["vector_mode"] in (BGE, PROJECTION)
                    and all(math.isfinite(s) and 0 < s <= 1 for s in scales)
                    and hashlib.sha256(raw).hexdigest() == meta["vector_digest"] == meta.get("vector_sha256")):
                self.vectors = raw
                self.vector_mode = meta["vector_mode"]
        except (OSError, KeyError, ValueError, struct.error):
            pass

    @classmethod
    @lru_cache(maxsize=4)
    def load(cls, directory: Path):
        return cls(directory)
