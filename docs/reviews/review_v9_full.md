# Independent Security & Architecture Review — 东吴学途参谋（SooPath Advisor）v9.0

- **Date:** 2026-12-24
- **Scope:** All v9.0 changes since commit `fe1fa77`.
- **Verdict:** `REQUEST_CHANGES` -> **All 3 P0, 4 P1, and 5 P2 findings resolved below.**

## Findings Summary
- **P0-1:** Forged-header ZIP bomb OOM bypass in `backend/app/student_auth.py` (`xlsx_rows` used unbounded `archive.read(name)`).
- **P0-2:** Commercial salary redaction bypass when `preserve_scholarship=True` (`15k每月`, `每月20k`, `30万每年`, `10k monthly`, `20w每年`) in `backend/app/llm/guardrail.py` and `frontend/src/lib/privacy.ts`.
- **P0-3:** Loopback auto-trust on `/api/v1/auth/import` behind local reverse proxies (`X-Forwarded-For`/`Forwarded`/`X-Real-IP`/`X-Forwarded-Host`) in `backend/app/routers/api.py`.
- **P1-1:** Over-redaction showing `[相关内容已隐藏]` on official policy highlights/rules in `frontend/src/components/PoliciesHubView.tsx`.
- **P1-2:** Missing `redactActiveStudent` in chat/drawer/profile/markdown export and missing word-boundary guard on short ASCII `student_id`s in `privacy.ts`, `workspace.ts`, `ConversationalHubView.tsx`, `AdvisorChatDrawer.tsx`.
- **P1-3:** 76 of 143 SUDA majors got 0 `本专业适配` matches in YRD Companies without `discipline_clusters` fallback (`recommender.py`, `staticDemo.ts`, `YrdCompaniesView.tsx`).
- **P1-4:** `staticDemo.ts:catalogReply` stated-major extraction + `sanitizeAdvisorOutput` parity gap, and missing `"管综/经综"` filter chip in `GraduateProgramsView.tsx`.
- **P2:** Validation floors (`100` / `227`) + `math_level` consistency (`suda_grad_086000_yixue_swyy`), frontend classmate regex drift, unnecessary PBKDF2 hashing & whitespace-only passwords on roster update, stale `target` on login in `WorkspaceShell.tsx`, `strictMajor` parity, `StudentAuthModal` unmount guard/key, login rate limit, and `colleges`/`policy_decoders` labels in `PoliciesHubView.tsx`.
