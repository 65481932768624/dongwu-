Implemented all seven SooPath Advisor v9.0 frontend tasks in Live Backend and Static Demo modes. Signing in sets the initial major and keeps all 143 majors browsable. The 306 jobs, 227 graduate directions, and 100 internship companies are visible by default, with relevant entries prioritized and strict filters available on demand.

### Files created

- **Student accounts and roster import** — `StudentAuthModal.tsx`, `staticAuth.ts`, `staticRoster.ts`, `staticPassword.ts`, `staticPasswordFallback.ts`, `studentDemoAccounts.ts`
- **Catalogs and career playbooks** — `GraduateProgramsView.tsx`, `YrdCompaniesView.tsx`, `DisciplinePlaybooksView.tsx`, `V9CatalogUI.tsx`

### Files updated

- **Contracts, ranking, and privacy** — `types/api.ts`, `lib/api.ts`, `staticDemo.ts`, `matching.ts`, `privacy.ts`, `workspace.ts`
- **Policy and career views** — `PolicyDecoder.tsx`, `PoliciesHubView.tsx`, `policyNavigation.ts`, `CareerAndSkillsHubView.tsx`, `CareerRoadmapsView.tsx`
- **Header, search, advisor, and responsive styling** — `WorkspaceShell.tsx`, `CommandSearchModal.tsx`, `ConversationalHubView.tsx`, `globals.css`

### Verification

| Check | Result |
|---|---|
| `npm run typecheck` | Passed with 0 errors |
| Live `npm run build` | Passed |
| Static Demo `npm run build` | Passed with both export flags set. Flags cleared afterward. Output in [frontend/out](E:/dongwu_xuetu/frontend/out). |
| Python regression suite | **128/128 passed** with `NEXT_PUBLIC_STATIC_DEMO` unset |
| `scripts/validate_data.py` | **54 JSON files**, 0 errors |
| `scripts/security_scan.py` | 0 leaked secrets and 0 personal phone numbers in data |
| Policy label audit | **516 English field keys mapped** across 12 policy JSON files, 0 unmapped |
| Live and Static parity | Verified catalog filtering and ordering, identical internship-company matches for all **306 jobs**, and five advisor destinations |
| Chromium at 390×844 and 1440×900 | Both modes passed with **zero page-level horizontal overflow** and zero uncaught page errors. Verified all four roster formats, corrupt-file handling, password changes, and the fallback sign-in using credentials created by Web Crypto. |