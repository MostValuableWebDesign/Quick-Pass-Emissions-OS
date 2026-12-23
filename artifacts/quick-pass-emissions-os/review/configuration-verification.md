# Phase 5A verification record

**Isolated proof passed. Release remains blocked.** The worktree was based on the exact [#26](https://github.com/MostValuableWebDesign/Quick-Pass-Emissions-OS/pull/26) head `0b302a3`. The [architecture and rollout gates](../SAAS_PHASE_5.md) describe future changes. There is no startup hook, live configuration UI, subscription integration or deployable SQL migration in this review.

## Evidence

| Check                                                                    | Result                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Configuration tests](../tests/configuration-design.test.ts)             | 14 passed on PostgreSQL 16.16 and again on 18.4. Four contract tests and ten opt-in cases per run.                                                                                                                                                                                                        |
| Focused existing checks                                                  | 306 passed in 27 files on PostgreSQL 18. Includes the synthetic restore, storage, Phase 2 isolation, independent GCAF worker, setup, branding, invoice, certificate, performance, staffing, payroll, login and access boundaries.                                                                         |
| [Existing identity and browser suite](../tests/identity-runtime.test.ts) | 26 passed with browser mode enabled. Existing workspace login, verification, TOTP, switching and operations ran with 390 × 850 and 1366 × 900 viewports. No new settings UI was tested.                                                                                                                   |
| Parent default suite                                                     | 1,685 passed, 40 failed, 53 skipped, 200 files. Clean archive of #26 on PostgreSQL 18.                                                                                                                                                                                                                    |
| Branch default suite                                                     | 1,689 passed, 40 failed, 63 skipped, 201 files. Sorted failure names matched the parent exactly. Ten additional opt-in skips were exercised in the dedicated trial. Default and focused totals overlap.                                                                                                   |
| Static and build checks                                                  | Prisma validation, typecheck and production build passed. Build used an unreachable local database URL. Lint passed with five warnings in unchanged code. Changed TypeScript, JavaScript and Markdown pass Prettier. Repository-wide formatting flagged the same 711 files on the parent and this branch. |
| Inventory                                                                | Deterministic index check passed. 895 tracked paths inspected, 405 candidates, including all 618 application source paths in scope. See [inventory](configuration-inventory.md) for exclusions.                                                                                                           |

The first full run on the unchanged parent used a PostgreSQL 16 server with version 18 tools. Both restore tests failed because the restore client sent the unsupported `transaction_timeout` setting. A separate PostgreSQL 18 server with version 18 tools passed both. Final comparisons use that same major version for both branches. No compatibility workaround or restore code change was applied.

The [Phase 1 test](../tests/preservation-database.test.ts) exercises an actual synthetic backup and separate restore, migration comparisons, changed data detection, restored payments, payroll and certificate workflows. The test schema for configuration is installed separately after all 80 parent migrations. Its rows are outside the parent recovery manifest. Extend the manifest and rehearse a real 5B schema upgrade before release. A disposable database result cannot establish Replit production recovery, private file recovery or key availability.

## Synthetic cases

All three businesses, five stations, user identities, assets and monetary values are invented. The home fixture exercises the managed ID and code paths. Its new sample policy is a hypothetical comparison. It never replaces the existing managed configuration.

| Case            | Stations | Theme  | Price in cents | Weekday hours | Illustrative pay and billing             | Outcome                                                                                                             |
| --------------- | -------- | ------ | -------------: | ------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Managed fixture | q1, q2   | Harbor |          2,000 | 07:00–17:30   | 12,000 daily, 75 above 10, QP, 15 days   | A later policy changes only new samples. Restricted manager remains at q2.                                          |
| East            | e1, e2   | Forest |          2,250 | 08:00–17:30   | 12,500 daily, 100 above 11, INV, 20 days | e2 sets 2,400, Monday 11:00–16:00, no optional holidays and an explicit zero reorder point. e1 retains base policy. |
| West            | w1       | Plum   |          1,875 | 09:00–17:30   | 13,000 daily, 125 above 12, INV, 25 days | Concurrent edits produce one success and one stale revision. A grant excludes marketing despite owner selection.    |

- **Isolation.** Real signed fixture sessions, local email verification and TOTP establish three owners, a business manager and a station-restricted manager. Owner changes require fresh one-time proof. The drill rejects forged selectors, stale choices, unauthorized writes, cross-tenant logo references and raw foreign inserts even with a valid owner write permit. The config role without a permit sees no editions. Managers receive only name, theme, price and calendar for an authorized selection. The owner cannot update platform eligibility.
- **History.** The first managed sample retains a 40,000-cent price estimate, 12,375-cent compensation example and 4,500-cent invoice due January 20. The January 6 edition produces 52,000, 15,000 and 5,700 cents respectively, with a January 27 due date. The prior issuer, terms, number, inputs, policy and totals compare equal after publication. SQL update rights and an immutability trigger independently block edits. Business changes cannot be backdated across a later close at another location.
- **Consolidation.** The East owner sees 40 paid tests, a 93,000-cent estimate and 9,648 cents billed across two locations. Both East and West issue synthetic INV-2026-0001. East's second station receives INV-2026-0002. The restricted manager and business manager cannot request the owner summary.
- **Compatibility.** Existing scoped Quick Pass readers preserved the original issuer profile, name/logo behavior, 2,000-cent estimate, QP prefix, 1,500-cent fallback dealership rate and 30-day terms. The saved synthetic weekday, explicit marketing false, payroll choice and feature revision remained identical. No new defaults were written to the legacy settings.
- **Reconciliation.** Before and after comparisons cover all original rows in the 13 [legacy digest tables](../tests/identity-design/fixture.ts), including sessions, credential accounts, employee and station assignments, approved invoice and payroll input. The first comparison correctly detected additions to the security log. The final assertion compares every original audit ID and contents and separately requires exactly eleven new recovery-code audit entries for six successful publications and five sample freezes. It also checks the two corresponding AccessEvent counts. Other callers keep their full-table comparison.
- **Limits.** The trial uses approved synthetic counts, a single illustrative employee-day, inert notification intent, placeholder logo references and a static eligibility list. Truth-table tests cover choice, eligibility, readiness and permission. Real contract approval, eligibility sync, private object custody, work attribution, equipment movement, inventory conversion, channel verification and dispatch remain implementation tasks. No fixture connects to a live provider.

## Inherited failures that affect decisions

All 40 failure names also occurred on #26. This triage leaves the existing calculations and guards unchanged.

| Group                                                         | Failures | Follow-up                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------- | -------: | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dealership save and detail                                    |        8 | Save mocks lack the current feature reader, including a missing BusinessSetting delegate. Review contact presentation assertions against approved requirements.                                                                                                                                                                  |
| Finance and invoice send                                      |       11 | Several finance cases hit the QP issue-year number validator before reaching the intended assertions. One send fixture creates an existing 30-day due date and expects a change to 15. The other fails at the database invoice review-pair constraint. Preserve existing evidence and correct the setup before evaluating rules. |
| Inspection history, station portal and VIR                    |       11 | Review source coverage, page sizing, counts and return-window expectations against approved inspection evidence before introducing station rollups.                                                                                                                                                                              |
| Payday, exact calculations, hourly automation and owner email |        7 | Review current-day acknowledgement, undefined payroll input, the missing historical retirement constraint in a migration fixture and certificate warning evidence.                                                                                                                                                               |
| Marketing and GCAF contact card                               |        3 | Verify feature setup and current support copy. Never infer a live credential requirement from a presentation test.                                                                                                                                                                                                               |

## Reproduction

Use the [Phase 4B isolated prerequisites](../SAAS_PHASE_4_IMPLEMENTATION.md#reproduce-in-isolation) and [operations roles](../SAAS_PHASE_4_OPERATIONS.md). Use a locked workspace install with generated Prisma client and matching PostgreSQL clients. Run from this application's root in a clean process with loopback-only egress, no real environment files, provider secrets, production pins, deployment flags or tenant URLs. Use private temporary storage, random test role credentials and a synthetic Better Auth secret. The Better Auth origin and PostgreSQL host must be literal 127.0.0.1 with explicit ports.

For each database run use a separate fresh database named `drill_<32 lowercase hex digits>_test` on a disposable cluster. Set DATABASE_URL and TEST_DATABASE_URL privately to the same fixture admin URL, without query or fragment. The isolated administrator must be able to create temporary databases for recovery tests. Provision qp_app with only qp_tenant membership and the fixture password in QP_FIXTURE_APP_PASSWORD. The Phase 4 groups qp_tenant, qp_gcaf, qp_identity, qp_operations and qp_dispatch are NOLOGIN NOINHERIT. Add a completely unprivileged NOLOGIN NOINHERIT group qp_config with no memberships or object ownership. Do not grant it to qp_app. Apply the parent migrations only to the verified empty fixture via `npm run db:migrate`. Confirm the storage pin. The installer checks the empty fixture, pin, existing policies and role boundary. Never run the trial SQL directly.

```sh
node review/configuration-inventory.mjs --check
QP_IDENTITY_MODE=isolated QP_OPERATIONS=1 RUN_CONFIG_TRIAL=1 \
  npm test -- --no-file-parallelism --no-cache tests/configuration-design.test.ts
```

For the existing browser suite, use another fresh migrated fixture with a local Chromium installation. For the focused suite, use another fresh migrated fixture. Keep the opt-in flags local to the command. Run the default suite with all opt-in flags absent on separate migrated databases for the exact parent and proposed head.

```sh
QP_IDENTITY_MODE=isolated QP_OPERATIONS=1 RUN_IDENTITY_RUNTIME=1 RUN_ACCESS_BROWSER=1 \
  npm test -- --no-file-parallelism --no-cache tests/identity-runtime.test.ts
```

```sh
RUN_TENANT_REHEARSAL=1 RUN_GCAF_REHEARSAL=1 npm test -- --no-file-parallelism --no-cache \
  tests/preservation-database.test.ts \
  tests/gcaf-design \
  tests/gcaf-independent-database.test.ts \
  tests/gcaf-onboarding-finish.test.ts \
  tests/account-management.test.ts \
  tests/account-ui.test.ts \
  tests/auth-origins.test.ts \
  tests/employee-directory-removal.test.ts \
  tests/payroll-presence-service.test.ts \
  tests/manager-workspace-database.test.ts \
  tests/manager-workspace.test.ts \
  tests/provisioning-access.test.ts \
  tests/workspace-isolation-database.test.ts \
  tests/workspace-hardening.test.ts \
  tests/workspace-recovery-policy.test.ts \
  tests/actions.test.ts \
  tests/certificate-station-access-database.test.ts \
  tests/storage-database.test.ts \
  tests/record-link.test.ts \
  tests/invoice-lifecycle.test.ts \
  tests/operational-boundary.test.ts \
  tests/business-setup.test.ts \
  tests/dealership-invoice-branding.test.ts \
  tests/station-dashboard.test.ts \
  tests/certificate-portal.test.ts \
  tests/low-volume-rules.test.ts \
  tests/invoice-email.test.ts
```

Keep SQL ownership under the isolated administrator. The trial deliberately changes transaction-local roles and uses a privileged fixture installer. It does not prove a production broker or defend against a privileged database owner. The service validates JSON and date ordering while SQL enforces tenant and station access, key relationships and append-only grants. Production requires reviewed role separation, typed write constraints, independent recovery testing and the [5B gates](../SAAS_PHASE_5.md). Dispose of the entire test cluster and temporary credentials after review. Never publish raw logs, audit details, private files or identifiers.
