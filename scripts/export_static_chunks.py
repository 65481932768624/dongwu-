#!/usr/bin/env python3
"""
Splits frontend/public/demo-snapshot.json into lightweight lazy-loaded JSON chunks
under frontend/public/data-chunks/ so static deployments (GitHub Pages / Vercel)
render the initial shell from a tiny bootstrap payload instead of downloading the
entire monolithic 12 MB snapshot on first paint.

The full demo-snapshot.json file is intentionally preserved for automated Python tests.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.app.core.catalog_schemas import MajorPlan
from backend.app.data.provenance import normalized_college
from backend.app.engines.counselor_insights import BOTTLENECK_LIMIT, rank_prerequisites
from backend.app.schemas import YrdCompanyItem
from backend.app.data.rag_store import RagStore
from scripts.build_rag_index import validate_public_index

SNAPSHOT = ROOT / "frontend/public/demo-snapshot.json"
OUT_DIR = ROOT / "frontend/public/data-chunks"


def dump_compact(path: Path, payload) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    content = text.encode("utf8")
    if not path.exists() or path.read_bytes() != content:
        path.write_bytes(content)
    return path.stat().st_size


def strip_course_plans(catalog: dict, plans: dict) -> dict:
    majors = []
    for row in catalog.get("majors", []):
        if isinstance(row, dict):
            lite = {k: v for k, v in row.items() if k != "semester_course_plan"}
            lite["course_count"] = len(plans[row["major_id"]]["courses"])
            majors.append(lite)
    return {**catalog, "majors": majors}


def export_interview_opening(data: dict) -> None:
    # Bundle just the fields needed before the student submits an answer.
    interview = data["advisor"]["interview"]
    fields = ("major_id", "major_name", "college", "duration_years")
    opening = {
        "majors": [{key: row[key] for key in fields} for row in data["majors_catalog"]["majors"]],
        "major_aliases": data["intent_taxonomy"].get("major_aliases", {}),
        "questions": interview["questions"][:2],
        "profile_labels": {
            **{row["pref_id"]: row["label"] for row in data["intent_taxonomy"]["work_style_preferences"]},
            **{row["constraint_id"]: row["label"] for row in data["advisor"]["supplement_rules"]["additional_constraints"]},
        },
        "goals": {key: values[0] for key, values in interview["goals"].items()},
        "preferences": [{"value": row["constraint_id"], "label": row["label"]}
                        for row in data["intent_taxonomy"]["negative_constraints"]],
    }
    dump_compact(ROOT / "frontend/src/lib/interviewOpening.json", opening)


def export_counselor_rankings(data: dict) -> None:
    # Work exclusively from the same snapshot as the per-major plan chunks.
    plans = {key: MajorPlan.model_validate(row) for key, row in data["major_plans"].items()}
    colleges = {row["major_id"]: row["college"] for row in data["majors_catalog"]["majors"]}
    ranked = rank_prerequisites(plans, colleges)
    by_college = {normalized_college(name): [] for name in data["counselor"]["colleges"]}
    for row in ranked:
        bucket = by_college.setdefault(normalized_college(row["college"]), [])
        if len(bucket) < BOTTLENECK_LIMIT:
            bucket.append(row)
    data["counselor"].update(prerequisite_bottlenecks=ranked[:BOTTLENECK_LIMIT],
                             prerequisite_bottlenecks_by_college=by_college)
    dump_compact(SNAPSHOT, data)


def main() -> int:
    if not SNAPSHOT.exists():
        raise FileNotFoundError(f"Missing {SNAPSHOT}; run scripts/sync_static_data.py first.")
    data = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
    # Use the normalized, privacy-checked snapshot for both export formats.
    company_rows = [YrdCompanyItem.model_validate(row).model_dump(mode="json") for row in data["yrd_companies"]]
    if len({row["company_id"] for row in company_rows}) < 235:
        raise ValueError("Expected at least 235 unique internship companies.")
    source = ROOT / "data" / "rag"
    assets = {name: (source / name).read_bytes() for name in
              ("rag_meta.json", "rag_bm25_index.json", "rag_vectors_i8.bin")}
    validate_public_index(json.loads(assets["rag_meta.json"]), json.loads(assets["rag_bm25_index.json"]))
    store = RagStore(source)
    if not store.bm25 or not store.vectors:
        raise ValueError("Incomplete or inconsistent RAG index")
    export_counselor_rankings(data)
    export_interview_opening(data)
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    sizes: dict[str, int] = {}
    bootstrap = {
        "version": data["version"],
        "health": data["health"],
        "majors": data["majors"],
        "majors_catalog": strip_course_plans(data["majors_catalog"], data["major_plans"]),
    }
    sizes["bootstrap.json"] = dump_compact(OUT_DIR / "bootstrap.json", bootstrap)
    (OUT_DIR / "rag").mkdir(exist_ok=True)
    for name, content in assets.items():
        (OUT_DIR / "rag" / name).write_bytes(content)
        sizes[f"rag/{name}"] = len(content)

    plan_total = 0
    for major_id, plan in data["major_plans"].items():
        plan_total += dump_compact(OUT_DIR / "plans" / f"{major_id}.json", plan)
    sizes["plans/*.json (143)"] = plan_total

    chunks = {
        "outlets.json": data["outlets"],
        "policies.json": data["policies"],
        "competitions.json": data["competitions"],
        "labs.json": data["labs"],
        "advisor.json": {
            "advisor": data["advisor"],
            "intent_taxonomy": data["intent_taxonomy"],
        },
        "graduate_programs.json": data["graduate_programs"],
        "experiences.json": data["experiences"],
        "yrd_companies.json": company_rows,
        "directions.json": {
            "directions": data["directions"],
            "direction_matches": data["direction_matches"],
        },
        "transfer.json": data["transfer_candidates"],
        "counselor.json": data["counselor"],
        "career_playbooks.json": data["career_playbooks"],
        "whitelist.json": data["whitelist_84"],
    }
    for campus_file in ("hope_corner_library.json",):
        campus_src = ROOT / "data" / "campus" / campus_file
        if campus_src.exists():
            chunks[campus_file] = json.loads(campus_src.read_text(encoding="utf-8"))
    for name, payload in chunks.items():
        sizes[name] = dump_compact(OUT_DIR / name, payload)

    # Emit a lightweight manifest for client-side cache busting if needed.
    dump_compact(OUT_DIR / "manifest.json", {
        "version": data["version"],
        "chunks": sorted(chunks.keys()),
        "plans": len(data["major_plans"]),
    })

    print(f"Exported v{data['version']} static chunks to {OUT_DIR}:")
    for name, size in sizes.items():
        print(f"  {name:26s}: {size:>10,} bytes")
    orig = SNAPSHOT.stat().st_size
    boot = sizes["bootstrap.json"]
    print(f"Initial payload reduced: {orig:,} -> {boot:,} bytes ({(1 - boot / orig) * 100:.1f}% smaller!)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
