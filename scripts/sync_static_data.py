#!/usr/bin/env python3
"""
Exports a single Pydantic-normalized JSON snapshot from backend/app/data_loader.py
into frontend/public/demo-snapshot.json so static hosting (Vercel / GitHub Pages)
renders 100% identical, verified SUDA data without needing a separate live backend.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from tempfile import NamedTemporaryFile

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from fastapi.testclient import TestClient

from backend.app.catalog_privacy import catalog_academic_names, catalog_privacy_issues
from backend.app.config import OFFICIAL_MODELS, OFFLINE_MODEL, Settings
from backend.app.data_loader import complete_credit_rules
from backend.app.engines.academic_graph import transfer_candidates
from backend.app.engines.advisor import (
    ACADEMIC_PACES, BUCKET_EXCLUSION_PRIORITY, BUCKET_GOAL_PRIORITY, BUCKET_WORK_STYLE_PRIORITY,
    SPECIAL_CONCERNS, WEEKLY_HOURS,
    CAREER_CUE_PATTERN, DIRECTION_CUE_PATTERN, FOLLOW_UP_PATTERN, INTERVIEW_GOALS, INTERVIEW_INTERESTS,
    GOAL_REVISION_PATTERN, INTERVIEW_LEVEL_PATTERN, INTERVIEW_LEVELS, INTERVIEW_POLICY_TERMS,
    INTERVIEW_QUESTIONS, INTERVIEW_STAGE_ADVICE,
    POLICY_CUE_PATTERN, POLICY_TERMS, PROFILE_INTRO_PATTERN, UNDECIDED_PATTERN,
    WORD_STOP, interview_policy_cards, major_dynamic_skills, major_ranked_directions, policy_index, startup_policy_cards,
)
from backend.app.engines.intent_nlu import COMPETITION_EDITIONS, COMPETITION_SHORTCUTS, MODULE_PATTERNS, POLICY_PATTERNS, SUPPLEMENT_RULES, discipline_skill_bucket
from backend.app.engines.recommender import (
    COMPETITION_ALIASES, DIRECTION_ALIASES, GENERIC_SKILL_STOP, LAB_SKILL_ALIASES, SKILL_ALIASES, match_direction_resources,
)
from backend.app.main import create_app
from backend.app.routers.api import get_data
from backend.app.schemas import CareerPlaybooksResponse, GraduateProgramsResponse, YrdCompanyItem
from backend.app.experience_validation import complete_experiences
from scripts.validate_data import (
    validate_campus_calendar, validate_competitions, validate_outlet_rows, validate_policy_decoders, validate_v9_catalog,
)


def validate_release(data) -> None:
    sizes = {
        "majors_catalog": (len(data.majors_catalog.majors), 143),
        "detailed_dags": (sum(plan.has_detailed_dag for plan in data.majors.values()), 28),
        "labs": (len(data.labs), 200),
        "directions": (len(data.directions.directions), 60),
        "whitelist": (len(data.whitelist.items), 84),
        "scholarships": (len(data.policies.scholarships), 7),
        "policies.metadata": (len(data.policies.metadata), 11),
    }
    missing = [f"{name} {actual}/{minimum}" for name, (actual, minimum) in sizes.items() if actual < minimum]
    outlets = [row.model_dump() for row in data.outlets]
    validate_competitions([row.model_dump() for row in data.competitions], missing)
    validate_policy_decoders(data.policies.policy_decoders, missing)
    validate_campus_calendar(data.policies.campus_calendar, missing)
    outlet_ids = validate_outlet_rows(outlets, "outlets", missing)
    if len(outlet_ids) < 300 or len(set(outlet_ids)) != len(outlet_ids):
        missing.append(f"unique outlets {len(set(outlet_ids))}/{len(outlet_ids)} (minimum 300)")
    company_rows = [row.model_dump() for row in data.yrd_companies]
    validate_v9_catalog(data.policies.graduate_programs, "programs", GraduateProgramsResponse, "program_id", 227, missing)
    validate_v9_catalog({"version": "9.0", "companies": company_rows}, "companies", YrdCompanyItem, "company_id", 235, missing)
    validate_v9_catalog(data.career_playbooks, "playbooks", CareerPlaybooksResponse, "playbook_id", 6, missing,
                        major_ids={row.major_id for row in data.majors_catalog.majors})
    if (set(data.majors) != {row.major_id for row in data.majors_catalog.majors}
            or any(not (plan.modules and plan.courses) for plan in data.majors.values())):
        missing.append("major plans")
    if (not complete_credit_rules(data.policies.curriculum_credit_rules)
            or not data.policies.financial_aid or not data.policies.campus_calendar
            or not data.policies.military_service or not data.policies.policy_decoders.get("guides")
            or not {"financial_aid", "campus_calendar", "military_service", "policy_decoders"} <= data.policies.metadata.keys()):
        missing.append("policy bundles")
    if not complete_experiences(data.experiences):
        missing.append("experiences")
    if any(not lab.campus for lab in data.labs):
        missing.append("lab campuses")
    taxonomy = data.intent_taxonomy
    if (len(taxonomy.get("colloquial_synonyms", {})) < 500
            or set(taxonomy.get("major_aliases", {})) != set(data.majors)
            or len(taxonomy.get("supplement_situation_playbooks", [])) != 14
            or set(taxonomy.get("goal_trigger_phrases", {})) != set(INTERVIEW_GOALS)):
        missing.append("v6 intent taxonomy")
    major_names = catalog_academic_names(data.majors_catalog.model_dump())
    for section, payload, scan_names, preserve_aid in (
        ("competitions", [row.model_dump() for row in data.competitions], False, False),
        ("outlets", outlets, True, False),
        ("experiences", data.experiences, False, False),
        ("suda_graduate_programs.json", data.policies.graduate_programs, True, True),
        ("yrd_internship_companies.json", {"companies": company_rows}, True, False),
        ("discipline_career_playbooks.json", data.career_playbooks, True, False),
    ):
        missing.extend(f"{section}.{path}: {message}" for path, _, message in catalog_privacy_issues(
            payload, major_names=major_names, scan_names=scan_names,
            preserve_scholarship=preserve_aid, catalog_name=section))
    if missing:
        raise ValueError("Incomplete static snapshot: " + ", ".join(missing))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "frontend/public/demo-snapshot.json",
                        help="Write the snapshot to this path")
    args = parser.parse_args()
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
        graduate_programs = get("/graduate-programs")
        yrd_companies = get("/companies")
        career_playbooks = get("/career-playbooks")
        counselor = get("/counselor/overview")
        directions = get("/directions")

    detailed = [plan for plan in data.majors.values() if plan.has_detailed_dag]
    indexed_policies = policy_index(data.policies)
    snapshot = {
        "version": "9.0",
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
        "graduate_programs": graduate_programs,
        "yrd_companies": yrd_companies,
        "career_playbooks": career_playbooks,
        "experiences": data.experiences,
        "intent_taxonomy": data.intent_taxonomy,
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
            "skill_aliases": SKILL_ALIASES,
            "generic_skill_stop": sorted(GENERIC_SKILL_STOP),
            "competition_aliases": COMPETITION_ALIASES,
            "competition_shortcuts": COMPETITION_SHORTCUTS,
            "competition_editions": COMPETITION_EDITIONS,
            "policy_patterns": POLICY_PATTERNS,
            "module_patterns": MODULE_PATTERNS,
            "supplement_rules": SUPPLEMENT_RULES,
            "startup_cards": list(startup_policy_cards(data.policies)),
            "outlet_titles": [row.title for row in data.outlets],
            "company_short_names": [row.short_name for row in data.yrd_companies],
            "policies": indexed_policies,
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
                "policy_cards": interview_policy_cards(data.policies, indexed_policies),
                "skill_buckets_by_major": {row.major_id: discipline_skill_bucket(row) for row in data.majors_catalog.majors},
                "major_skill_bank": {
                    row.major_id: major_dynamic_skills(data, row, major_ranked_directions(data, row))
                    for row in data.majors_catalog.majors
                },
                "major_direction_order": {
                    row.major_id: [d.direction_id for d in major_ranked_directions(data, row)]
                    for row in data.majors_catalog.majors
                },
                "bucket_goal_priority": {k: list(v) for k, v in BUCKET_GOAL_PRIORITY.items()},
                "bucket_work_style_priority": {k: list(v) for k, v in BUCKET_WORK_STYLE_PRIORITY.items()},
                "bucket_exclusion_priority": {k: list(v) for k, v in BUCKET_EXCLUSION_PRIORITY.items()},
                "academic_paces": ACADEMIC_PACES,
                "weekly_hours": WEEKLY_HOURS,
                "special_concerns": SPECIAL_CONCERNS,
            },
        },
    }

    out_path = args.output.resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=out_path.parent, delete=False) as staged:
        staged_path = Path(staged.name)
    try:
        staged_path.write_text(json.dumps(snapshot, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        staged_path.replace(out_path)
    finally:
        staged_path.unlink(missing_ok=True)
    print(f"Wrote {out_path} ({out_path.stat().st_size:,} bytes)")
    from scripts.export_static_chunks import main as export_chunks
    if out_path == (ROOT / "frontend/public/demo-snapshot.json").resolve():
        export_chunks()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
