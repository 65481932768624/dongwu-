Implemented the SooPath Advisor v5.0 backend. All 143 majors now have working credit tables, including 28 detailed DAGs, and each major matches at least three of the 260 outlets. The advisor now supports colloquial and multi-intent queries, negative preferences, direct competition matching, a six-step adaptive interview, and five-dimension lab matching across 29 colleges.

Official financial aid and scholarship amounts are preserved. Guardrail tests cover commercial salary and student PII redaction. The supplied lab data includes `department` for 69 of 210 labs. The other records use the empty default.

**Modified files**

- Data and academic evaluation — `schemas.py`, `data_loader.py`, `academic_graph.py`
- Advisor and API — `intent_nlu.py`, `recommender.py`, `advisor.py`, `api.py`
- Guardrails — `guardrail.py`, `provider.py`
- Release and tests — `sync_static_data.py`, `validate_data.py`, `test_v3_conversational.py`, `test_v4_full_platform.py`, `test_v5_platform.py`

**Verification**

- Full test suite — **46 passed, 0 failures**, including legacy API and interview regressions.
- Data validator — **48 JSON files passed** with zero salary or personal phone violations.
- Security scan — **passed**.
- Static export — **passed**. Used `--output` to write the [v5.0 snapshot](<D:/C-Redirect/TempUser/soopath-v5-demo-snapshot.json>) to a temporary directory. No files under `frontend/` or `data/` were edited in this pass.