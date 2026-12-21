Implemented the SooPath Advisor v7.0 backend upgrade. Competition search and advisor chat cover all 26 T0 competitions, including exact variants such as `智能车室外赛` and `电赛偶数年`. The outlet API now supports degree, cross-major, and Suzhou ecosystem filters. `GET /api/v1/outlets/{outlet_id}/resources` returns up to 6 competitions, 6 labs, and 4 extracurricular directions.

Strict loading preserved all 12 career fields across all 260 outlets with zero false-positive redactions. Regression tests cover the full v7.0 experiences contract, interview guidance, and salary and privacy protections. The regenerated [demo snapshot](E:/dongwu_xuetu/frontend/public/demo-snapshot.json) was the sole frontend change. Legacy test edits were limited to three version assertions.

| Command | Result |
|---|---|
| `python -X utf8 scripts/validate_data.py` | 51 JSON files validated, 0 errors |
| `python -X utf8 scripts/security_scan.py` | Passed, 0 leaked secrets and 0 personal phone numbers in data |
| `python -X utf8 scripts/sync_static_data.py` | Wrote the v7.0 snapshot, 9,048,292 bytes |
| `python -m unittest discover -s tests -p "test_*.py" -v` | 77 tests passed |
| `npm run typecheck` in `frontend/` | Passed |