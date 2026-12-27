"""Build the shared retrieval sidecar, without contacting a model registry."""
import argparse
from collections import Counter, defaultdict
import gzip
import hashlib
import json
import logging
import math
from pathlib import Path
import re
import struct
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend.app.core.guardrail import Guardrail
from backend.app.catalog_privacy import catalog_privacy_issues
from backend.app.data_loader import DataLoader as IndexSource
from backend.app.data.rag_store import BGE, DIM, HEADER, MAGIC, PROJECTION
from backend.app.engines.advisor import policy_index
from backend.app.engines.rag.hybrid_index import FOCUS, STOP, local_encoder, project, terms

DATA = ROOT / "data"
OUT = DATA / "rag"


def validate_public_index(meta, sparse):
    """Check values and dictionary keys (the latter include BM25 tokens)."""
    def public_terms(tree):
        if isinstance(tree, dict):
            for key, value in tree.items():
                yield key
                yield from public_terms(value)
        elif isinstance(tree, list):
            for item in tree:
                yield from public_terms(item)
        elif isinstance(tree, str):
            yield tree

    for label, tree in (("metadata", meta), ("BM25", sparse)):
        issues = catalog_privacy_issues([tree, list(set(public_terms(tree)))], preserve_scholarship=True)
        if issues:
            raise ValueError(f"Unsafe RAG {label} ({issues[0][1]})")


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()


def documents(data):
    privacy = Guardrail()
    groups = (
        ("lab", data.labs, "lab_id", "lab_name", "advisor_name research_directions"),
        ("outlet", data.outlets, "outlet_id", "title", "category must_have_skills"),
        ("company", data.yrd_companies, "company_id", "company_name", "short_name city industry_sector typical_intern_roles"),
        ("grad", data.policies.graduate_programs["programs"], "program_id", "program_name", "college math_level preliminary_subjects"),
        ("competition", data.competitions, "comp_id", "name", "aliases hard_tech_track required_skills"),
        ("major", data.majors.values(), "major_id", "major_name", "college major_core_skills"),
        ("policy", policy_index(data.policies), "", "title", "aliases summary"),
        ("calendar", data.policies.campus_calendar["events"], "event_id", "title", "category period_label"),
        ("direction", data.directions.directions, "direction_id", "name", "recommended_skills tagline"),
        ("playbook", data.career_playbooks["playbooks"], "playbook_id", "title", "subtitle covered_major_examples"),
    )
    major_ids = {r.major_name: i for i, r in enumerate(data.majors_catalog.majors)}
    for kind, rows, id_key, name, fields in groups:
        for n, item in enumerate(rows):
            r = item if isinstance(item, dict) else item.model_dump()
            title = r[name]
            aid = kind == "policy" and r.get("policy_tab") in ("financial_aid", "scholarships")
            # Preserve the statutory context when detached table cells become standalone titles.
            if aid and "元/年" in title and not privacy.filter_text(title, free_text=False, preserve_scholarship=True)[1]:
                title = ("助学贷款 · " if "贴息" in title else "奖助学金 · ") + title
            detail = " ".join(" ".join(v) if isinstance(v, list) else str(v)
                              for v in (r.get(k, "") for k in fields.split()))[:110]
            if kind == "lab":
                detail += " " + " ".join(r["required_skills"]["core_tech"][:4])
            if not privacy.filter_text(detail, free_text=False, preserve_scholarship=kind == "policy",
                                       statutory_cell=aid, audit=False)[1]:
                raise ValueError(f"Unsafe RAG detail ({kind}, row {n})")
            if aid:
                # Index the rate with an unambiguous period even after splitting the table into clauses.
                detail = detail.replace("元/年", "元（按年）")
            doc = dict(doc_type=kind, entity_id=r[id_key] if id_key else f"policy_{n}",
                       title=title, url=r.get("source_url", ""))
            for key in ("college", "tier", "city", "advisor_name", "policy_tab", "month"):
                if r.get(key):
                    doc[key] = r[key]
            if kind == "outlet":
                doc["risk"] = (r.get("ai_impact_warning") or {}).get("risk_level", "")
            tags = [major_ids[m] for m in r.get("related_majors", r.get("suited_majors", [])) if m in major_ids]
            if tags:
                doc["major_tags"] = tags
            yield doc, f"{title} {detail}".lower()


def inverted(texts, docs, index_id):
    try:
        import jieba
        jieba.setLogLevel(logging.ERROR)
        segment = lambda text: jieba.cut(text, HMM=False)
    except (ImportError, OSError):
        segment = terms
    corpus, counts = [], Counter()
    for text, doc in zip(texts, docs):
        words = [w for w in segment(text) if 2 <= len(w) <= 18 and w.isalnum() and w not in STOP]
        tokens = list(dict.fromkeys([*words[:12], *list(terms(doc["title"]))[:9],
                                     *(w for w in FOCUS if w in text)]))
        corpus.append(tokens)
        counts.update(tokens)
    corpus = [[w for w in row if counts[w] <= len(docs)*.35 and
               (counts[w] > 1 or w.isascii() or w in d["title"])] for row, d in zip(corpus, docs)]
    try:
        import bm25s
        bm = bm25s.BM25(method="lucene", k1=1.5, b=.75)
        bm.index(corpus, show_progress=False)
        ind, ptr = bm.scores["indices"], bm.scores["indptr"]
        postings = {w: sorted(ind[ptr[i]:ptr[i+1]].tolist()) for w, i in bm.vocab_dict.items() if w}
    except (ImportError, OSError):
        postings = defaultdict(list)
        for i, row in enumerate(corpus):
            for word in row:
                postings[word].append(i)
    # One IDF per document frequency, shared across the entire vocabulary.
    return compact(dict(index_id=index_id, doc_len=[max(1, len(row)) for row in corpus],
                        idf=[round(math.log((len(docs)+1)/(df+.5)), 5)
                             for df in range(1+max(map(len, postings.values())))],
                        postings=dict(sorted(postings.items()))))


def vectors(texts, model_dir):
    encoder = local_encoder(model_dir)
    mode, rows = PROJECTION, map(project, texts)
    if encoder:
        try:
            import numpy as np
            matrix = encoder(texts)
            norms = np.linalg.norm(matrix, axis=1, keepdims=True)
            if matrix.shape == (len(texts), DIM) and np.isfinite(norms).all() and norms.min() > 0:
                mode, rows = BGE, (matrix / norms).tolist()
        except Exception as exc:
            logging.warning("BGE encoding failed (%s), using deterministic projection", type(exc).__name__)
    blob = bytearray(HEADER.pack(MAGIC, DIM, len(texts)))
    pack = struct.Struct(f"<f{DIM}b").pack
    for row in rows:
        scale = (max(map(abs, row)) or 1) / 127
        blob.extend(pack(scale, *(round(v / scale) for v in row)))
    return mode, blob


def main():
    started = time.perf_counter()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-dir", type=Path, help="Local BGE directory with tokenizer.json and ONNX weights")
    options = parser.parse_args()
    inputs = sorted(p for p in DATA.rglob("*.json") if OUT not in p.parents)
    digest = hashlib.sha256()
    for p in inputs:
        digest.update(p.read_bytes())
    index_id = digest.hexdigest()[:16]
    data = IndexSource(DATA).reload(strict=True)
    docs, texts = zip(*documents(data))
    for i, d in enumerate(docs):
        d["doc_id"] = i
    counts = Counter(d["doc_type"] for d in docs)
    if len({(d["doc_type"], d["entity_id"]) for d in docs}) != len(docs):
        raise ValueError("Duplicate retrieval id")
    synonyms = {k.lower(): v["keywords"] for k, v in data.intent_taxonomy["colloquial_synonyms"].items()}
    issues = catalog_privacy_issues(list(texts), preserve_scholarship=True)
    if issues:
        raise ValueError("Private data in RAG corpus")
    mode, blob = vectors(texts, options.model_dir)
    sparse = inverted(texts, docs, index_id)
    metadata = dict(index_id=index_id, vector_mode=mode, dim=DIM, count=len(docs), counts=counts,
                    docs=docs, concept_synonyms=synonyms, focus=FOCUS,
                    vector_sha256=hashlib.sha256(index_id.encode() + blob).hexdigest())
    validate_public_index(metadata, json.loads(sparse))
    meta = compact(metadata)
    OUT.mkdir(exist_ok=True)
    for name, value in (("rag_vectors_i8.bin", blob), ("rag_bm25_index.json", sparse), ("rag_meta.json", meta)):
        path = OUT / name
        tmp = path.with_suffix(".tmp")
        tmp.write_bytes(value)
        tmp.replace(path)
    print(f"{len(inputs)} sources, {len(docs)} docs {dict(counts)}")
    print(f"{mode} {len(blob)} B, BM25 gzip {len(gzip.compress(sparse))} B, meta gzip {len(gzip.compress(meta))} B")
    print(f"Built in {time.perf_counter() - started:.2f}s")


if __name__ == "__main__":
    main()
