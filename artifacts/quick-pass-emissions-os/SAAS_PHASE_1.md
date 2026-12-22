# SaaS Phase 1 • Verification and remaining risks

**Decision — hold Phase 2, production changes and independent customer onboarding.** See the [authorized source inspection and reconciliation report](PHASE_1_RECONCILIATION.md). Only the inventory reached production. The backup and recovery results below are synthetic. No schema or data migration, account provisioning, deployment or operational integration test took place in production.

- [Data ownership inventory](DATA_OWNERSHIP.md) lists every Prisma model, indirect and global ownership, evidence stores and exception handling.
- [Recovery and deployment runbook](DATA_PRESERVATION.md) defines authorization, backup, isolated restore, comparison, release and recovery requirements.
- [Read-only verification CLI](scripts/preserve.ts) produces private, authenticated snapshots. [Synthetic drill](tests/preservation-database.test.ts) exercises both recovery and failure paths.

## Observed baseline

The local Quick-Pass-SaaS-Readiness-Audit.md assessed `a16687b`. Phase 1 uses GitHub main `17f4997c98e2424e39b1a4fd3d55c4a2874c6b88`. The active app has 150 Prisma models and 75 migration directories through `202612210001_retire_recurring_work`. The existing durable storage migration is `202610100007_durable_storage`. Workspace and guard migrations are `202612060001_business_workspaces` and `202612070001_workspace_hardening`. Later migrations introduced additional tables. The hosting configuration requests a managed schema diff when publishing. No historical migration SQL has been changed. Deployment configuration and checked-in history do not identify the live schema.

The initial local checks used Node 26.8.2, the same workspace lockfile dependencies in both copies, matching macOS native tooling supplied separately, PostgreSQL 18.4 with btree_gist and PostgreSQL 18.6 client tools. Replit declares Node 24 and PostgreSQL 16. The follow-up exercised PostgreSQL 16.16. The full hosting configuration and Node 24 still require verification. All test databases were disposable and all accounts, financial records, objects, keys and station data were synthetic.

## Synthetic drill evidence

- Applied the committed migrations on a fresh source and confirmed the ownership creation gate and 139 guarded tables. Created inspection and VIN/plate evidence, an encrypted VIR body, owner and employee, approved payroll, a partially paid dealer invoice, certificate stock, purchase and portal audit, encrypted shared credentials and a private note image.
- Used pg_dump and pg_restore, signed snapshots and a separate copy of a private file. Verified the original storage ID, all 151 tables including migration metadata, ID sets, historical projections, links and totals. Reopened the restored invoice through receivable calculations, checked approved pay, physical stock and portal balance separately and read a returning-vehicle source visit. A synthetic nullable column passed reconciliation.
- Confirmed failures for an incorrect pin or archive checksum, changed report, unresolved ownership, cross-business station grant, mixed known/unknown station list, disabled guard, same-count ID swap, receipt drift, altered same-length image, unavailable keys and a newer source audit entry absent from the dump. Both read-only comparison and a repeat of normal development migration preserved null ownership. Tests also reject remote and non-empty targets and unsafe object paths.
- Independently exercised the actual capture, backup, restore, restore-check and migration-check commands across two password-protected loopback PostgreSQL clusters with separate data directories, ports and roles. All 151 tables matched. A changed historical user row returned exit 2. On a restored synthetic account after the additive change, Chromium signed in to a loopback Next production build and rendered Dashboard, Employees, Invoices, Certificates, Payroll and Performance. This was a targeted smoke check. The full Playwright suite and provider-backed object retrieval remain unverified.

## Application checks

Run the package scripts from this directory after workspace installation and Prisma generation. Only run database tests on a dedicated local cluster. Use a newly migrated, disposable database on 127.0.0.1 with a simple name ending in `_test`, matching TEST_DATABASE_URL and DATABASE_URL without query parameters, a synthetic auth secret, no storage pin, no real integrations and no .env files. The local role must be able to create the generated recovery databases. Provide matching pg_dump and pg_restore on PATH or via PG_TOOLS_BIN. Tests truncate fixture tables. Run serially because older files share state.

```sh
pnpm run typecheck
pnpm run lint
pnpm run format:check
pnpm run build
pnpm run test --no-file-parallelism --testTimeout=30000 --hookTimeout=60000 --no-cache
```

For a focused repeat on another clean fixture database, use the same serial test command with the following file arguments.

```text
tests/preservation.test.ts
tests/preservation-database.test.ts
tests/storage.test.ts
tests/storage-database.test.ts
tests/production-startup.test.ts
tests/e2e-safety.test.ts
tests/vehicle-retention.test.ts
tests/vehicle-retention-service.test.ts
tests/weekly-payroll-report-database.test.ts
tests/gcaf-shared-credentials-crypto.test.ts
tests/stripe-payments-database.test.ts
tests/collections-database.test.ts
tests/dashboard-database.test.ts
tests/job-schedules-database.test.ts
tests/phase2-database.test.ts
tests/billing-workspace-database.test.ts
tests/invoice-pdf.test.ts
```

| Check                                     | Main at 17f4997                                        | Phase 1                                                                                  |
| ----------------------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| Matched serial Vitest with cache disabled | 1,614 passed, 119 failed, 1 skipped, 1 unhandled error | 1,620 passed, 118 failed, 1 skipped, 1 unhandled error                                   |
| Typecheck and Next production build       | Both blocked by six React test-mock type errors        | Both passed after test-only type imports                                                 |
| ESLint                                    | 0 errors, 5 warnings                                   | 0 errors, same 5 warnings                                                                |
| Prettier project check                    | 727 files flagged                                      | 724 files flagged, all previously flagged. New files passed.                             |
| Focused regression set above              | New drill absent                                       | 181 passed in 17 files, zero skips                                                       |
| Opt-in workspace recovery                 | Skipped by default                                     | 1 passed separately on another disposable database with RUN_WORKSPACE_RECOVERY_DB_TEST=1 |

Every failing test name in the final uncached branch run also failed in the matching main run. Both recorded the same unhandled rejection for a station lacking verified GCAF connectivity. A prior baseline run with the normal test cache reported 1,608 passed, 125 failed and one skipped. The suite shares mutable fixture state and counts vary with order. An intermediate branch run exposed a stale payroll dispatcher fixture and an intermittent encrypted-input test. The payroll test now explicitly starts without an existing fixture schedule. The credential test modifies the decoded test bytes deterministically. Application cryptography and payroll logic are unchanged.

The remaining 31 failing files cover certificate readings, emails, station access, GCAF onboarding, portal and history imports, export leases, workspace isolation, payroll and payday, dealer forms, invoice sending, old Phase 3–5 assumptions, retired features and other UI and provider fixtures. Treat critical failures as release blockers pending independent triage. Reproducing a failure on main does not establish that the affected workflow is safe.

## Outstanding findings and Phase 2 sequence

1. **Recoverability first.** Complete the authorized protected backup and private recovery exercise. Confirm independent identity records, object generations, PITR continuity, key escrow and recovery access. Establish measured recovery objectives and recurring monitored drills. Do not open the next business until critical mismatches are resolved and owner-accepted evidence is recorded.
2. **Contain legacy writes.** The merge hook previously invoked the empty Drizzle scaffold's push command. This PR removes it and restricts the scaffold to an explicit local test target. Published maintenance scripts now reject migration, backfill and restore. Replit managed Publish can still apply its own diff. The optional startup pin does not verify data completeness or guard coverage. The legacy single-business insert fallback, development backfill and owner-confirmed recovery path need separate retirement after audited compatibility tests. Use dedicated roles and revoke DDL from runtime.
3. **Reconcile and enforce tenant boundaries.** Verify ownership again at the recovery point. Only if exceptions emerge, require an approved mapping and a resumable, independently checked shadow backfill. Preserve historical IDs and explicit shared records. Validate composite foreign keys including grants and descendants. Test enforced tenant reads for scoped clients, privileged raw SQL, files, jobs, dashboards, exports and public tokens. Rehearse on two unrelated businesses with multiple stations, a restricted manager and inactive identities. Block unknown station hashes, verify claims before reservation and audit transfers. Resolve global import, Google singleton and source-reference collisions without rekeying legacy records.
4. **Isolate integrations and identity.** Replace shared GCAF and environment-wide credentials with verified business/station-specific grants, versioned secrets, independent revocation, sender and billing accounts. Keep live portal onboarding disabled pending written provider authorization. Use manual authorized evidence imports in a pilot. Add membership and privileged-access controls. Test file isolation, connector failures and payment replay protection before separating subscription billing from dealer receipts.
5. **Pilot only after the gates pass.** Stabilize existing critical regression failures and isolate suite fixtures. Validate per-business pay, hours, certificate scope and ledger behavior. Run a release and rollback rehearsal including synthetic writes after backup. Require a separate decision on assisted onboarding, sandbox subscriptions and any live rollout. No automatic enrollment or billing is part of this PR.
