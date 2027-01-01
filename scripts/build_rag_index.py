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
from backend.app.data.rag_store import BUILD_RULES, content_hash, doc_identity, manifest_id, BGE, DIM, HEADER, MAGIC, PROJECTION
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


def contextual_text(kind, r, title):
    """Build a Contextual Header + full-field searchable text without 110-char truncation."""
    if kind == "lab":
        skills = r.get("required_skills") or {}
        skill_parts = [
            *skills.get("core_tech", []),
            *skills.get("programming_and_tools", []),
            *skills.get("nice_to_have", []),
        ]
        achievements = [a[:80] for a in (r.get("achievements") or [])[:2] if isinstance(a, str)]
        header = " ".join(p for p in (r.get("college", ""), r.get("campus", ""), r.get("advisor_name", "")) if p)
        parts = [header, *r.get("research_directions", []), *skill_parts, *achievements]
        return " ".join(p for p in parts if p)
    if kind == "outlet":
        parts = [
            r.get("category", ""), r.get("industry_sector", ""), r.get("degree_preference", ""),
            *r.get("must_have_skills", []), *r.get("bonus_skills", [])[:4],
        ]
        return " ".join(p for p in parts if p)
    if kind == "company":
        parts = [
            r.get("short_name", ""), r.get("city", ""), r.get("industry_sector", ""),
            *r.get("typical_intern_roles", []),
        ]
        return " ".join(p for p in parts if p)
    if kind == "grad":
        parts = [
            r.get("college", ""), r.get("degree_type", ""), r.get("math_level", ""),
            *r.get("preliminary_subjects", []), *r.get("research_directions", [])[:4],
        ]
        return " ".join(p for p in parts if p)
    if kind == "competition":
        parts = [
            r.get("tier", ""), r.get("hard_tech_track", ""),
            *r.get("aliases", []), *r.get("required_skills", []),
        ]
        return " ".join(p for p in parts if p)
    if kind == "major":
        parts = [
            r.get("college", ""), *r.get("major_core_skills", []),
            *r.get("recommended_career_keywords", [])[:6],
        ]
        return " ".join(p for p in parts if p)
    if kind == "policy":
        parts = [*r.get("aliases", []), str(r.get("summary", ""))[:260]]
        return " ".join(p for p in parts if p)
    if kind == "calendar":
        parts = [
            r.get("category", ""), r.get("period_label", ""), r.get("urgency", ""),
            str(r.get("action_summary", ""))[:120],
        ]
        return " ".join(p for p in parts if p)
    if kind == "direction":
        parts = [
            r.get("domain_group", ""), r.get("tagline", ""),
            *r.get("recommended_skills", []), *r.get("languages_and_tools", [])[:6],
        ]
        return " ".join(p for p in parts if p)
    parts = [r.get("subtitle", ""), *r.get("covered_major_examples", [])[:8]]
    return " ".join(p for p in parts if p)


def documents(data):
    privacy = Guardrail()
    groups = (
        ("lab", data.labs, "lab_id", "lab_name"),
        ("outlet", data.outlets, "outlet_id", "title"),
        ("company", data.yrd_companies, "company_id", "company_name"),
        ("grad", data.policies.graduate_programs["programs"], "program_id", "program_name"),
        ("competition", data.competitions, "comp_id", "name"),
        ("major", data.majors.values(), "major_id", "major_name"),
        ("policy", policy_index(data.policies), "", "title"),
        ("calendar", data.policies.campus_calendar["events"], "event_id", "title"),
        ("direction", data.directions.directions, "direction_id", "name"),
        ("playbook", data.career_playbooks["playbooks"], "playbook_id", "title"),
    )
    major_ids = {r.major_name: i for i, r in enumerate(data.majors_catalog.majors)}
    for kind, rows, id_key, name in groups:
        for n, item in enumerate(rows):
            r = item if isinstance(item, dict) else item.model_dump()
            title = r[name]
            aid = kind == "policy" and r.get("policy_tab") in ("financial_aid", "scholarships")
            # Preserve the statutory context when detached table cells become standalone titles.
            if aid and "元/年" in title and not privacy.filter_text(title, free_text=False, preserve_scholarship=True)[1]:
                title = ("助学贷款 · " if "贴息" in title else "奖助学金 · ") + title
            detail = contextual_text(kind, r, title)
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
            groups = []
            if kind == "lab":
                skills = r["required_skills"]
                groups = [r["research_directions"], skills.get("core_tech", []),
                          skills.get("programming_and_tools", []), r.get("achievements", [])[:2]]
            yield doc, f"{title} {detail}".lower(), [" ".join(g).lower() for g in groups]


MAX_LAB_TOKENS = 46
MAX_DOC_TOKENS = 30


def inverted(texts, docs, fields):
    try:
        import jieba
        jieba.setLogLevel(logging.ERROR)
        segment = lambda text: jieba.cut(text, HMM=False)
    except (ImportError, OSError):
        segment = terms

    def words(text):
        return [w for w in segment(text) if 2 <= len(w) <= 18 and w.isalnum() and w not in STOP]

    # Count document frequency before any cap. Never charge the quota for discarded terms.
    rows, counts = [], Counter()
    for text, doc, groups in zip(texts, docs, fields):
        advisor = (doc.get("advisor_name") or "").strip().lower()
        anchors = ([advisor] if len(advisor) >= 2 else []) + [w for w in FOCUS if w in text]
        tech = [w for w in terms(text) if w.isascii() and len(w) <= 24]
        buckets = [anchors, tech, words(doc["title"].lower()), *map(words, groups), words(text)]
        counts.update(set(w for group in buckets for w in group))
        rows.append(buckets)

    corpus = []
    for buckets in rows:
        lab = len(buckets) > 4
        quotas = [6, 10, 5, 12, 6, 5, 2] if lab else [4, 8, 8]
        limit = MAX_LAB_TOKENS if lab else MAX_DOC_TOKENS
        selected = {}
        for group, quota in zip(buckets, [*quotas, limit]):
            for term in group:
                if not quota or len(selected) == limit:
                    break
                if term in selected or counts[term] > len(docs) * .35 or (term.isdigit() and 8 <= len(term) <= 12):
                    continue
                if counts[term] < 2 and not (term.isascii() or term in buckets[0] or term in buckets[2]):
                    continue
                selected[term] = None
                quota -= 1
        corpus.append(list(selected))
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
    return dict(doc_len=[max(1, len(row)) for row in corpus],
                        idf=[round(math.log((len(docs)+1)/(df+.5)), 5)
                             for df in range(1+max(map(len, postings.values())))],
                        postings=dict(sorted(postings.items(), key=lambda pair: (int(pair[0]) if re.fullmatch(r"[1-9][0-9]{0,8}", pair[0]) else 10**9, pair[0]))))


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
    data = IndexSource(DATA).reload(strict=True)
    docs, texts, fields = zip(*documents(data))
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
    payload = inverted(texts, docs, fields)
    metadata = dict(rules=BUILD_RULES, source_sha256=digest.hexdigest(), identity_sha256=content_hash(doc_identity(docs)),
                    meta_sha256=content_hash([docs,FOCUS,synonyms,mode]),
                    sparse_sha256=content_hash(payload), vector_sha256=hashlib.sha256(blob).hexdigest(),
                    vector_mode=mode, dim=DIM, count=len(docs), counts=counts,
                    docs=docs, concept_synonyms=synonyms, focus=FOCUS)
    metadata["vector_digest"] = metadata["vector_sha256"]
    metadata["index_id"] = manifest_id(metadata)
    sparse = compact(dict(index_id=metadata["index_id"], **payload))
    if len(gzip.compress(sparse)) >= 200_000:
        raise ValueError(f"BM25 gzip over budget: {len(gzip.compress(sparse))}")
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
