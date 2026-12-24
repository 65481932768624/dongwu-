Implemented the SooPath Advisor v9.0 backend and regenerated the [static snapshot](E:/dongwu_xuetu/frontend/public/demo-snapshot.json).

Verified 227 master’s programs across 29 colleges, 35 doctoral points, 14 policy tabs including OPC, 306 outlets with AI-risk warnings and 2025–2028 cohort coverage, 100 YRD companies, and six career playbooks covering all 143 majors. Every outlet returns six company matches.

Student auth supports CSV, TSV, JSON, and XLSX roster imports, password changes, and aggregate roster reporting. Catalog browsing remains open across majors after login. Direct loopback imports work by default. Setting `STUDENT_IMPORT_TOKEN` enables remote imports with a bearer token.

**Verification**

- **128/128 tests passed**, including 11 new v9.0 tests, with `NEXT_PUBLIC_STATIC_DEMO` unset.
- **54 JSON files validated with 0 errors.**
- Security scan reported **0 leaked secrets and 0 personal phone numbers in data**.
- Static snapshot export and frontend typechecking passed.

**Files changed**

- **Backend** `.gitignore`, `backend/app/{catalog_privacy,config,data_loader,main,schemas,student_auth}.py`, `backend/app/routers/api.py`, `backend/app/engines/{advisor,intent_nlu,recommender}.py`, `backend/app/llm/guardrail.py`
- **Data** `data/policies/{advancement_policies,all_advancement_policies_suda,entrepreneurship_suda,financial_aid_suda,party_youth_league_suda,policy_decoder_guides}.json`, `data/pathways/discipline_career_playbooks.json`
- **Frontend** `frontend/public/demo-snapshot.json`, `frontend/src/components/{ConversationalHubView,PoliciesHubView,PolicyDecoder}.tsx`, `frontend/src/lib/{policyNavigation,privacy,staticAdvisor,staticDemo}.ts`, `frontend/src/types/api.ts`
- **Validation and tests** `scripts/{validate_data,sync_static_data}.py`, `tests/{test_v3_conversational,test_v4_full_platform,test_v5_platform,test_v6_platform,test_v7_platform,test_v8_platform,test_v9_platform}.py`