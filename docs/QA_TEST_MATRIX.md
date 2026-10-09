# QA Test Matrix

Requirements, the automated evidence for each, and the verdict. Every row maps a behaviour
the product must demonstrate to the run that proves it.

| # | Requirement / behaviour | Verification | Result |
|---|---|---|---|
| 1 | Phase 19 migrations 1..16 are applied, in order, as a valid chain | `BackupRestoreAcceptanceTest.migrationChainIsCurrentAndDeterministic` | PASS |
| 2 | V15 (fitness_profile backfill) is a backward-compatible `WHERE NOT EXISTS` insert | `migrationChainIsCurrentAndDeterministic` + review | PASS |
| 3 | V16 (exercise catalog seed) is a backward-compatible `ON CONFLICT DO NOTHING` insert | `migrationChainIsCurrentAndDeterministic` + review | PASS |
| 4 | A UTF-8 BOM cannot break a migration replay | `BackupRestoreAcceptanceTest.backupRestoreMatchesLiveSchema` | PASS |
| 5 | All 23 exercise catalog rows exist with no blank required fields | `ExerciseCatalogSeedAcceptanceTest.seedRowsExist`, `seedHasNoBlankRequiredFields` | PASS |
| 6 | A malformed UUID literal in the test data fails loudly instead of the whole chain | `ExerciseCatalogSeedAcceptanceTest.seedRowsExist` | PASS |
| 7 | UUID/JDBC binding does not coerce UUIDs to strings | `seedHasNoBlankRequiredFields` | PASS |
| 8 | Profile save persists across a fresh read | `qa-profile-e2e.ps1` checks 3-5 | PASS |
| 9 | Profile save validates out-of-range values with a message | `qa-profile-e2e.ps1` check 7 | PASS |
| 10 | Profile save rejects unknown fields | `qa-profile-e2e.ps1` check 8 | PASS |
| 11 | Token refresh rotates the pair and refuses reuse | `qa-api-smoke.ps1` | PASS |
| 12 | Unauthenticated reads are 401 | `qa-api-smoke.ps1` | PASS |
| 13 | Ownership isolation: A cannot read/modify B's rows | `qa-api-smoke.ps1` | PASS |
| 14 | Workout/session/template/CRUD round trips | `qa-api-smoke.ps1` | PASS |
| 15 | Nutrition, goals, habits, reminders, water, body metrics | `qa-api-smoke.ps1` | PASS |
| 16 | Push subscription register/list/delete, credentials withheld | `qa-api-smoke.ps1` | PASS |
| 17 | Sync failure is a categorised 502, reflected in connection state | `qa-health-notifications.ps1` | PASS (with rebuilt image) |
| 18 | Health provider unknown to the deployment is rejected | `qa-health-notifications.ps1` | PASS |
| 19 | Notification preferences persist, incomplete quiet hours are refused | `qa-health-notifications.ps1` | PASS |
| 20 | Missing singleton profile is recoverable | `qa-profile-e2e.ps1` checks 9-11 | PASS |
| 21 | Health + notification acceptance suite in the automated suite | `mvn test` | PASS |
| 22 | Profile acceptance suite in the automated suite | `mvn test` | PASS |
| 23 | Backend suite: 816 tests, 0 failed, 0 errors | `mvn test` | PASS |
| 24 | Frontend suite: 527 tests across 34 files, 0 failed | `vitest run` | PASS |
| 25 | TypeScript: 0 errors | `tsc --noEmit` | PASS |
| 26 | Live smoke: 73 checks, 0 failed | `scripts/qa-api-smoke.ps1` | PASS (73/73) |
| 27 | Harness self-test: assertions can genuinely fail | `scripts/qa-harness-selftest.ps1` | PASS (1/2 fail as intended) |
