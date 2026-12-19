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
from tempfile import NamedTemporaryFile

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from fastapi.testclient import TestClient

from backend.app.config import OFFICIAL_MODELS, OFFLINE_MODEL, Settings
from backend.app.data_loader import complete_credit_rules
from backend.app.engines.academic_graph import transfer_candidates
from backend.app.engines.advisor import (
    CAREER_CUE_PATTERN, DIRECTION_CUE_PATTERN, FOLLOW_UP_PATTERN, INTERVIEW_GOALS, INTERVIEW_INTERESTS,
    GOAL_REVISION_PATTERN, INTERVIEW_LEVEL_PATTERN, INTERVIEW_LEVELS, INTERVIEW_POLICY_TERMS,
    INTERVIEW_QUESTIONS, INTERVIEW_STAGE_ADVICE,
    POLICY_CUE_PATTERN, POLICY_TERMS, PROFILE_INTRO_PATTERN, UNDECIDED_PATTERN,
    WORD_STOP, interview_policy_cards, policy_index,
)
from backend.app.engines.recommender import DIRECTION_ALIASES, LAB_SKILL_ALIASES, match_direction_resources
from backend.app.main import create_app
from backend.app.routers.api import get_data


def validate_release(data) -> None:
    sizes = {
        "majors_catalog": (len(data.majors_catalog.majors), 143),
        "detailed_dags": (sum(plan.has_detailed_dag for plan in data.majors.values()), 16),
        "outlets": (len(data.outlets), 120), "labs": (len(data.labs), 156),
        "directions": (len(data.directions.directions), 30),
        "competitions": (len(data.competitions), 65), "whitelist": (len(data.whitelist.items), 84),
        "scholarships": (len(data.policies.scholarships), 7),
    }
    missing = [f"{name} {actual}/{minimum}" for name, (actual, minimum) in sizes.items() if actual < minimum]
    if set(data.majors) != {row.major_id for row in data.majors_catalog.majors}:
        missing.append("major plans")
    if not complete_credit_rules(data.policies.curriculum_credit_rules) or len(data.policies.metadata) < 7:
        missing.append("policy bundles")
    if missing:
        raise ValueError("Incomplete static snapshot: " + ", ".join(missing))


def main() -> int:
    settings = Settings()
    app = create_app(settings)
    data = app.state.loader.reload(strict=True)
    validate_release(data)
    app.dependency_overrides[get_data] = lambda: data
    with TestClient(app) as client:
        def get(path: str):
            response = client.get(f"/api/v1{path}")
            response.raise_for_status()
            return response.json()

        majors = get("/majors")
        majors_catalog = get("/majors/catalog")
        major_plans = {key: plan.model_dump(mode="json") for key, plan in data.majors.items()}
        labs = get("/labs")
        outlets = get("/outlets")
        competitions = get("/competitions")
        whitelist_84 = get("/competitions/whitelist-84")
        policies = get("/policies")
        counselor = get("/counselor/overview")
        directions = get("/directions")

    detailed = [plan for plan in data.majors.values() if plan.has_detailed_dag]
    snapshot = {
        "version": "4.0",
        "health": {
            "status": "ok",
            "llm_mode": "offline",
            "models": [OFFLINE_MODEL, *OFFICIAL_MODELS],
        },
        "majors": majors,
        "majors_catalog": majors_catalog,
        "major_plans": major_plans,
        "transfer_candidates": {source.major_id: {
            target.major_id: list(transfer_candidates(source, target, source.courses)) for target in detailed
        } for source in detailed},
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
            "career_cue_pattern": CAREER_CUE_PATTERN,
            "interview": {
                "goals": INTERVIEW_GOALS,
                "interests": INTERVIEW_INTERESTS,
                "levels": INTERVIEW_LEVELS,
                "questions": INTERVIEW_QUESTIONS,
                "stage_advice": INTERVIEW_STAGE_ADVICE,
                "goal_revision_pattern": GOAL_REVISION_PATTERN,
                "level_pattern": INTERVIEW_LEVEL_PATTERN,
                "policy_terms": INTERVIEW_POLICY_TERMS,
                "policy_cards": interview_policy_cards(data.policies),
            },
        },
    }

    out_path = ROOT / "frontend" / "public" / "demo-snapshot.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=out_path.parent, delete=False) as staged:
        staged_path = Path(staged.name)
    try:
        staged_path.write_text(json.dumps(snapshot, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        staged_path.replace(out_path)
    finally:
        staged_path.unlink(missing_ok=True)
    print(f"Wrote {out_path} ({out_path.stat().st_size:,} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
