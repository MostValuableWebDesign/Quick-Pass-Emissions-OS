# Phase 8B verification

[Implementation](../SAAS_PHASE_8_IMPLEMENTATION.md) · [Runtime tests](../tests/platform-runtime.test.ts) · [Chromium journey](../tests/operator-browser.ts) · [Review SQL](platform-runtime.sql)

The baseline was the unchanged head of [draft #33](https://github.com/MostValuableWebDesign/Quick-Pass-Emissions-OS/pull/33), `66cdcde398f1d9ba16530bba64738243304bf8ce`. Runs used local disposable PostgreSQL 18.4 databases, synthetic identities, application-generated activation and billing records, private mailboxes, local Chromium and loopback-only networking. The results below apply to those fixtures.

## Results

| Check                                                                                                                 | Observed result                                                                                      |
| --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Operator runtime with Next.js and Chromium                                                                            | 12 passed, no skips                                                                                  |
| Phase 8A design regression with the shared dashboard and browser                                                      | 18 passed                                                                                            |
| Customer authentication, membership and browser                                                                       | 27 passed                                                                                            |
| Business configuration                                                                                                | 9 passed                                                                                             |
| Onboarding, station and browser                                                                                       | 14 passed                                                                                            |
| Subscription lifecycle and browser                                                                                    | 17 passed                                                                                            |
| 28 focused suites including migration rehearsal, preservation, integrations, operational access, invoices and payroll | 312 passed                                                                                           |
| Prisma validation, typecheck, configuration inventory and production build                                            | Passed. Build used an unreachable loopback database.                                                 |
| ESLint                                                                                                                | 0 errors, 5 existing warnings                                                                        |
| Prettier                                                                                                              | Changed source files passed. Repository-wide check flagged the identical 710 paths on both branches. |

The seven targeted runs above total 409 passes. They overlap the default test suite. No skipped checks were counted. Two issues surfaced during integration. A scheduled catalog excluding payroll left an incompatible preference at activation, so the activation service now intersects preferences with the new grants. Operator URLs in the isolated customer process were denied with a different response code. They now satisfy the existing 403 contract. Migration checks now classify the new private schema explicitly.

| Default Vitest comparison | Passed | Failed | Skipped |
| ------------------------- | -----: | -----: | ------: |
| Unchanged draft #33       |  1,703 |     40 |     113 |
| Phase 8B                  |  1,703 |     40 |     125 |

Sorted fully qualified failing test names matched exactly. The 12 additional default skips are the explicitly enabled operator suite above. The inherited failures remain open across dealership detail and save (8), GCAF contact (1), hourly automation (1), inspection history (7), invoice sending (2), marketing (2), owner email (1), payday (4), Phase 2 rules (1), Phase 4 database (9), station portal (3) and VIR history (1). No customer calculation or test expectation was changed to eliminate those failures.

## Security and workflow evidence

- Seven operators across six duties enrolled with separate invitation tokens and authenticators. The suite exercised all 54 role and section pairs, replayed invitation and recovery material, wrong factors, simultaneous use of a single backup code, forged and customer session identifiers, sign-out, new MFA after recovery, revocation across sessions and the deployment guard.
- PostgreSQL checked the authentication role and each duty against public table and column grants. Explicit queries against invoices, payments, payroll, GCAF visits and credentials, private attachment metadata, customer identities and SaaS charges were denied. The console could not switch to the customer operations role. Duty roles could not read operator secrets. The audit update was rejected.
- Exactly one competing suspension succeeded. A pre-existing customer selection failed, another business continued and Quick Pass retained its internal access. Billing and a scoped owner export succeeded. The leased job could not commit during the hold or after release with its old epoch. A fresh claim completed. The selected business and internal fixture retained their station, employee, invoice, payroll, visit, membership and agreement snapshots across suspension and release.
- A temporary reporting restriction left unrelated operations available. An owner-requested extension changed the eligible trial once and preserved the original deadline. A mismatched proof and a repeated decision failed. An owner could not activate before the independent operator decision.
- The initial cohort contained four activated businesses and five locations. Two paid agreements yielded **$2,708 ARR** and **$225.67 MRR**. The monthly Essentials agreement contributed $69 × 12. The annual Professional agreement contributed $1,190 plus $690 for a second location. Three trials had converted, including one later failed payment. The fourth remained in trial. Existing internal access and dealership collections added zero.
- Concurrent approvals of a future release produced one successor. A stale onboarding preview failed. A fresh activation selected 23 trial days, six promotional days, revised feature grants, a 12-day grace setting and the new additional-location rate. The prior agreement compared equal.
- A different owner, another business’s station, a different agent and a Director outside the assignment were denied. The test covered refusal, approval, successful scoped diagnosis, early revocation, expiry and the case event sequence. Stale and missing observations remained distinct. Extra diagnostic payload fields were rejected.
- Chromium used the actual Next operator sign-in and visited all nine sections at 1440 × 1080 and 390 × 844 without document-width overflow. It exercised suspension and reinstatement with fresh factors, sign-out, restricted navigation, direct customer-section denial and origin rejection. The other owner and operator lifecycle checks run at the service and database boundaries. The browser screenshots omit the Next development badge. No credential screens were captured.

## Migration and recovery evidence

The [preservation test](../tests/preservation-database.test.ts) exercised a real synthetic restore, restored workflows, negative data-loss checks and the staged migration chain. The 83 → 84 comparison preserved the existing public schema inventory and data and added 13 empty platform registers. The census checks keyed row and ID digests, legacy relationships and totals. No data backfill is required.

A second drill used a custom-format logical dump of the populated operator test database. It restored into a separate newly created database on the local cluster with ownership and ACL replay disabled. Counts and SHA-256 digests of sorted row JSON matched for **204 tables** across the public and platform schemas, including 7 operators, 147 audit events, 3 tickets, 2 catalog releases and one amendment. This checks row preservation. It does not verify recovery of database roles or ACLs, private objects, key custody, live availability or the managed production recovery window. Keep dumps and credential material outside source control.

## Reproduce in isolation

1. Follow the [Phase 7B prerequisites](subscription-runtime-verification.md#reproduction-in-isolation). Use an empty loopback PostgreSQL cluster with outbound access blocked, matching database tools and local Chromium. Use a fresh `drill_<32 lowercase hex digits>_test` database per suite. Keep `DATABASE_URL` and `TEST_DATABASE_URL` identical at the fixture boundary. Supply no customer secrets or deployment environment. Apply the committed migrations only to that disposable database.
2. Add empty NOLOGIN NOINHERIT groups `qp_operator_auth`, `qp_operator_director`, `qp_operator_trust`, `qp_operator_revenue`, `qp_operator_ops`, `qp_operator_support`, `qp_operator_audit` and `qp_operator_monitor`. Add LOGIN NOINHERIT roles `qp_console` and `qp_sampler`. Use no superuser, role creation, database creation, replication, bypass RLS, ownership or customer data grants. Grant only the monitor group to the sampler. The fixture harness builds both URLs with the disposable `QP_FIXTURE_APP_PASSWORD`. The explicit installer grants the other groups to the console only after checking the environment, roles and store identity. The earlier design suite separately needs the [Phase 8A review role](platform-verification.md#reproduce-in-isolation).
3. Run from the application directory. The runtime suite installs the earlier policies, supplies the pinned operator environment and private mailbox, and starts a separate restricted Next process. Set `SAVE_OPERATOR_MOCKS=1` only when capturing synthetic evidence to a private temporary directory. Run browser suites sequentially.

```sh
QP_IDENTITY_MODE=isolated QP_OPERATIONS=1 RUN_OPERATOR_RUNTIME=1 RUN_OPERATOR_BROWSER=1 \
  npm test -- --no-file-parallelism --no-cache tests/platform-runtime.test.ts
QP_IDENTITY_MODE=isolated QP_OPERATIONS=1 RUN_PLATFORM_TRIAL=1 RUN_PLATFORM_BROWSER=1 \
  npm test -- --no-file-parallelism --no-cache tests/platform-design.test.ts
RUN_TENANT_REHEARSAL=1 RUN_GCAF_REHEARSAL=1 \
  npm test -- --no-file-parallelism --no-cache tests/preservation-database.test.ts tests/storage-database.test.ts
```

For a manual drill the [operator CLI](../scripts/platform.ts) accepts `install` once on the isolated migration connection after the earlier policies, then `bootstrap one@operator.test two@operator.test` on the restricted console connection. Invoke using `node_modules/.bin/tsx scripts/platform.ts`. Never put a password or token in a command argument. Use `QP_PLATFORM=isolated`, development mode and `QP_OPERATOR_PIN` from that fixture's store. The console requires identical `DATABASE_URL` and `QP_OPERATOR_URL` for the console login, an independent random 32-byte hex `QP_OPERATOR_KEY`, an owner-only temporary subdirectory in `QP_OPERATOR_MAILBOX` and `QP_OPERATOR_ORIGIN` set to the exact localhost HTTP origin. Bind Next dev to 127.0.0.1 on that port. Keep customer identity, subscription and provider credentials out of this process. Use separate browser profiles and trusted local processes only. Localhost cookies do not isolate ports.

The independent `observe` command takes one private JSON object on stdin with `observed` (UTC timestamp), `app` and `db` (availability), `cpu` (percent), `storage` (MiB), `mail` (failures) and `lag` (seconds). Use null for unavailable readings. Supply only the sampler's `QP_MONITOR_URL`, isolated mode and the same store pin. No live polling or delivery is installed. Shut down the disposable services and securely discard fixture credentials, mailboxes and dumps after checking the results.

## Release disposition

The [release gates](../SAAS_PHASE_8_IMPLEMENTATION.md#migration-recovery-and-phase-9-decision) remain open. These checks support an isolated Phase 9 design review. They do not authorize production administration, a database migration, customer enrollment, real billing or deployment.
