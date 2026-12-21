Fixed all 19 SooPath Advisor v7.0 findings. Added 13 regression tests in [tests/test_v7_platform.py](E:/dongwu_xuetu/tests/test_v7_platform.py), covering every P0 and P1 finding.

Verified that all 16 simulator endings and every prerequisite-gated event are reachable in both modes across all four disciplines. All 16 persona archetypes are reachable in both quiz modes. Live and Static resource rankings matched for all 260 career outlets.

To preserve ending reachability, Deep mode applies half the attribute change per event card. The elite military-return ending now requires GPA ≥90 and campus ≥65. The simulator displays these thresholds in its unlock hint.

### Final verification

| Gate | Result |
|---|---|
| Data validation | `[PASS] 共校验 51 个 JSON 文件，0 个错误。` |
| Security scan | `SECURITY SCAN PASSED: 0 leaked secrets, 0 personal phones in data.` |
| Static snapshot sync | `Wrote E:\dongwu_xuetu\frontend\public\demo-snapshot.json (9,050,064 bytes)` |
| Full test suite with static demo unset | `Ran 90 tests in 186.210s` · `OK` |
| TypeScript check | `tsc --noEmit` · exit code 0 |
| Live build | `✓ Compiled successfully` · exit code 0 |
| Static export build | `✓ Compiled successfully` · exit code 0 |

[Complete command output](E:/dongwu_xuetu/docs/reviews/review_v7_verification.txt)