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
from backend.app.main import create_app


def main() -> int:
    settings = Settings()
    app = create_app(settings)
    client = TestClient(app)

    majors = client.get("/api/v1/majors").json()
    major_plans = {
        m["major_id"]: client.get(f"/api/v1/majors/{m['major_id']}/plan").json()
        for m in majors
    }
    labs = client.get("/api/v1/labs").json()
    outlets = client.get("/api/v1/outlets").json()
    competitions = client.get("/api/v1/competitions").json()
    whitelist_84 = client.get("/api/v1/competitions/whitelist-84").json()
    policies = client.get("/api/v1/policies").json()
    counselor = client.get("/api/v1/counselor/overview").json()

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
