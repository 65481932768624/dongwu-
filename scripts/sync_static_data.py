#!/usr/bin/env python3
"""
Exports a single Pydantic-normalized JSON snapshot from backend/app/data_loader.py
into frontend/public/demo-snapshot.json so static hosting (Vercel / GitHub Pages)
renders 100% identical, verified SUDA data without needing a separate live backend.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from fastapi.testclient import TestClient

from backend.app.config import OFFICIAL_MODELS, OFFLINE_MODEL, Settings
from backend.app.engines.advisor import (
    DIRECTION_CUE_PATTERN, FOLLOW_UP_PATTERN, POLICY_CUE_PATTERN, POLICY_TERMS, PROFILE_INTRO_PATTERN, UNDECIDED_PATTERN,
    WORD_STOP, policy_index,
)
from backend.app.engines.recommender import DIRECTION_ALIASES, LAB_SKILL_ALIASES, match_direction_resources
from backend.app.main import create_app


def main() -> int:
    settings = Settings()
    app = create_app(settings)
    with TestClient(app) as client:
        def get(path: str):
            response = client.get(f"/api/v1{path}")
            response.raise_for_status()
            return response.json()

        majors = get("/majors")
        major_plans = {major["major_id"]: get(f"/majors/{major['major_id']}/plan") for major in majors}
        labs = get("/labs")
        outlets = get("/outlets")
        competitions = get("/competitions")
        whitelist_84 = get("/competitions/whitelist-84")
        policies = get("/policies")
        counselor = get("/counselor/overview")
        directions = get("/directions")
        data = app.state.loader.reload(force=False)

    snapshot = {
        "health": {
            "status": "ok",
            "llm_mode": "offline",
            "models": [OFFLINE_MODEL, *OFFICIAL_MODELS],
        },
        "majors": majors,
        "major_plans": major_plans,
        "labs": labs,
        "outlets": outlets,
        "competitions": competitions,
        "whitelist_84": whitelist_84,
        "policies": policies,
        "counselor": counselor,
        "directions": directions,
        "direction_matches": {
            row.direction_id: {
                "labs": [lab.lab_id for lab in detail.matched_labs],
                "competitions": [item.comp_id for item in detail.matched_competitions],
                "outlets": [item.outlet_id for item in detail.matched_outlets],
            }
            for row in data.directions.directions if (detail := match_direction_resources(row, data))
        },
        "advisor": {
            "direction_aliases": DIRECTION_ALIASES,
            "lab_skill_aliases": LAB_SKILL_ALIASES,
            "policies": policy_index(data.policies),
            "policy_terms": POLICY_TERMS,
            "word_stop": sorted(WORD_STOP),
            "undecided_pattern": UNDECIDED_PATTERN,
            "follow_up_pattern": FOLLOW_UP_PATTERN,
            "policy_cue_pattern": POLICY_CUE_PATTERN,
            "direction_cue_pattern": DIRECTION_CUE_PATTERN,
            "profile_intro_pattern": PROFILE_INTRO_PATTERN,
        },
    }

    out_path = ROOT / "frontend" / "public" / "demo-snapshot.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(
        json.dumps(snapshot, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    print(f"Wrote {out_path} ({out_path.stat().st_size:,} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
