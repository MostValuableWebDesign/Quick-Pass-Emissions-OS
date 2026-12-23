# Phase 3 • Station reports and independent workers

**Ready for review in isolation. Hold live activation and customer onboarding.** This change builds on [PR #22](SAAS_PHASE_3_IMPLEMENTATION.md) at `6293e99`, [the provider design](SAAS_PHASE_3.md), [the tenant policies](SAAS_PHASE_2.md) and [the recovery runbook](DATA_PRESERVATION.md). All records, users, private files and provider responses used in this verification were synthetic.

## Operator and owner workflow

1. In a disposable workspace, register an active station and verify ownership. The [fixture operator](review/gcaf-fixtures.ts) can issue a simulated provider permit and station approvals, separate permission to process manual evidence, or both. The test-only helper `allowManualFixture` binds manual permission to the workspace, station ID, registered number hash, reviewer, evidence reference and expiry. There is no browser action for issuing approval.
2. For automatic retrieval, the owner activates eligible stations at `/settings/gcaf`. Choose a reporting station on Performance or Inspection history. Refresh today, including via the existing panel refresh event, or queue a historical VIR range through today. Each historical step covers at most one calendar month. The certificate screen accepts balance and order refreshes only for the designated certificate station.
3. Without a connection, an authorized owner can use **Inspection history → Import a CSV**. Upload the original UTF-8 file, confirm permission, select inclusive Eastern dates and supply the independent source count when known. The pilot accepts up to 500 rows and 500,000 bytes. Include Station ID, Inspection ID, Test Date, VIN and Result. Every station value must match the registered number. The parser validates quoting, headers, column aliases, row width, dates and status values. A file digest provides integrity evidence. The operator still needs to verify where the report came from.
4. Review counts, held rows, original evidence and prior conflicting sources. Decline the file or approve eligible rows. The submitting owner must approve. No accepted record is overwritten. Incomplete identities and conflicting IDs remain held. A corrected source creates a separate preview. Missing or inconsistent totals result in partial coverage. Repeating the same submission returns the existing job. Repeated verified inspection IDs are reconciled across manual and provider reports within a single business and station.
5. **Automated Schedules** offers daily performance and optional certificate checks. The daily worker checks due schedules every 30 seconds. At 8 AM Eastern the occurrence covers yesterday's performance or the current certificate reading. Missed occurrences coalesce into one catch-up. A changed grant requires confirmation again. **Automation activity** shows recent station jobs on the All and Jobs filters, with saved checkpoints, recent events, outcomes and retry times. An authorized owner can retry a job after automatic attempts are exhausted. A revoked connection requires new authorization and a new job. Accepted rows survive.
6. The browser refreshes status while work is outstanding. Closing it leaves the work queued. A stopped worker makes no further progress until another worker runs. Queueing and enabling a schedule do not start processes.

## Security and data boundaries

[Migration 78](prisma/migrations/202612230002_gcaf_retrieval/migration.sql) adds six tables with mandatory ownership, composite station or parent references, restricted deletion, row security, the existing business guard and an explicit exclusion for `quick-pass`. No changes to existing data, credentials, station assignments, schedules or legacy record IDs are required.

| Table              | Purpose                                                                                                                                                                |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GcafManualApproval | Independent operator decision for manual imports.                                                                                                                      |
| GcafSchedule       | Owner, operation, grant generation, next due time, enabled and suspension state.                                                                                       |
| GcafWork           | Unique request, bound grant or manual permission, date range, actor, approval, lease, cursor, retry state, totals and held-row decisions.                              |
| GcafReport         | Append-only encrypted original CSV or VIR, or minimized certificate evidence. Associated data binds business, station, job, page and source digest.                    |
| GcafVisit          | Append-only accepted analysis records. Station-scoped inspection identity, normalized signature, VIN and available plate hashes, date, classifications and source row. |
| GcafWorkEvent      | Append-only state, actor, time, reason and cursor history.                                                                                                             |

The [connection broker](src/modules/gcaf/independent/service.ts) rechecks an active owner, verified business, station and database identity. [Access checks](src/modules/gcaf/retrieval/access.ts) verify permit, station hash, analyzer, independent provider entitlements, generation, expiry and withdrawal before fetch and again at commit. The [adapter](src/modules/gcaf/retrieval/provider.ts) uses the existing portal and certificate parsers with explicitly supplied synthetic sessions. No live adapter or managed fallback is available. Credentials and cookie jars stay server-side. Source access requires an owner and a fresh same-business active station check. The route serves inert, uncached text. Never submit real files here.

The scoped Prisma client denies direct and nested access. The isolated role installer gives the broker limited column writes and insert-only evidence and events. The app login cannot assume the broker role or select the new tables. The fixture administrator still discovers and leases work across businesses, updates failure metadata and bootstraps trusted role settings. Restrict this to a private test database. Require separate, reviewed production identities and independent key recovery before deployment.

The independent report is an analysis register. It never writes Quick Pass's StationRecord, StationRevision, inspection evidence, import windows, financial ledgers, payroll, stock movements or purchase records. It never combines the pilot data with the managed station's records. The calculator uses [the existing vehicle retention model](src/modules/station/vehicle-retention.ts) over accepted station evidence and earlier visits through the selected end date. The panel labels partial coverage and suppresses ratios above 20,000 loaded rows. Historical matching to other pre-existing datasets requires separate reconciliation before any rollout.

## Processing and recovery

- [The worker](src/modules/gcaf/retrieval/worker.ts) reserves separate daily and history processes. Quick Pass retains its independent dispatcher, locks, requests and credentials. The synthetic queues cannot accept Quick Pass jobs. Shared hardware capacity and provider latency still require load testing.
- Each business can have 16 pending history/manual jobs and eight operational jobs. A short PostgreSQL lock serializes admission. Select the least recently served eligible business and then station. Each lane permits three simultaneous leases, one per business. Each turn processes one monthly report, one daily lookup, one certificate snapshot or 20 CSV rows, then yields.
- Synthetic limits are one provider operation per business per second, six starts per second across businesses, at most 18 transport requests per operation, a 15-second fetch deadline and a 30-second lease. These are fixture settings. No external quota is assumed. Manual batches consume no provider budget.
- Connection checks, source evidence, visits, counts, cursor and activity commit together after a successful read. A late completion must match the lease epoch, unexpired deadline and expected cursor. Recovery reclaims abandoned leases. Four attempts per checkpoint, exponential backoff with jitter and provider retry delays bound retries. Account cooldowns cover sibling stations. A simulated provider-wide cooldown blocks all independent provider requests. The dispatcher stores the scope separately from the visible status so an owner retry or a schedule edit cannot shorten the pause. The managed scheduler never consults these synthetic budgets.
- For an incident, stop the independent workers, retain the source and queue, verify authorization and inspect the last committed checkpoint. Resume with the same fixture keys. Reverify grants and out-of-band revocations before resuming a restored copy. Never copy the test database over a live database. Preserve subsequent writes under the [Phase 1 process](DATA_PRESERVATION.md).

## Verification evidence

Used Node 26.8.2, a disposable PostgreSQL 18.4 cluster and 18.6 client tools. External traffic was blocked during verification. Every run used local synthetic credentials. Database tests and browser checks used separate databases.

| Check                                                                  | Observed result                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Restore and migration rehearsal](tests/preservation-database.test.ts) | Passed. Verified synthetic dump, restore, key and private fixture checks. Rehearsed 75 → 76 → 77 → 78. Reconciled each upgrade separately. The final comparison added precisely six tables and one migration entry, with zero unexpected differences before or after policy installation.                                                                               |
| [Role rehearsal](tests/tenant-rehearsal.ts)                            | Passed with 151 ownership guards and 131 legacy owner checks. The restricted application login was denied direct retrieval-table reads and broker escalation. The existing design rehearsal retained Quick Pass evidence across its 15-table digest comparison.                                                                                                         |
| [Connection and worker tests](tests/gcaf-independent-database.test.ts) | All 23 passed inside the 146-test focused suite. Covered concurrent companies, two stations, HTTP 429 and 503, provider-wide cooldown through owner retry, exhausted attempts, stale commits, grant withdrawal, inactive manual authority, conflict retention, source privacy, reserved capacity, a replacement permit at generation one and matching CSV/VIR identity. |
| Manual recovery                                                        | A 23-row source committed 20 rows. After an interrupted lease, the late result was rejected and a replacement completed the final three. A changed file held one conflict and found 22 duplicates. Another case withdrew approval between batches and retained the 20 prior accepted rows.                                                                              |
| Returning vehicles                                                     | A manual-only fixture used the same VIN on January 1, January 31 and March 3, 2025. The existing calculator excluded the 30-day repeat. The later 31-day interval yielded one returning vehicle out of one in March. No VIN or VIN hash appeared in the aggregate panel response.                                                                                       |
| [Chromium](tests/e2e/gcaf-connections.spec.ts)                         | Four checks passed without skips across two specs. They covered managed and restricted access, two-station connection management, panel refresh, worker execution in separate processes, narrow-screen CSV approval, certificate history, station activity and tenant boundaries.                                                                                       |
| Other checks                                                           | The focused run passed 146 tests across 17 files with no skips. A separate certificate email run passed 25 tests. Prisma validation, typecheck and local production-mode build passed. Lint had five pre-existing warnings. The build used an unreachable fixture URL.                                                                                                  |

### Regression findings

| Uncached serial run on a new database | Passed | Failed | Skipped |
| ------------------------------------- | -----: | -----: | ------: |
| Unchanged #22                         |  1,668 |     51 |      11 |
| Retrieval branch                      |  1,671 |     48 |      24 |

All 48 failing test names also failed on #22. The default run skips 23 opt-in broker and worker cases, which all passed in the focused run, plus the pre-existing optional recovery test. Focused and full counts overlap.

The broad regression suite remains a release blocker. Prettier flags 710 files across the application, the same count as the #22 report. New retrieval files pass formatting. The existing onboarding case passes in the focused run and still reaches the verified-ownership gate in the full run. Additional failures cover dealer workflows, payroll, finance, messaging, job scheduling and UI expectations. Keep the ownership gate intact and isolate the preceding fixtures.

The managed certificate unit fixtures omitted the current scope and login interfaces. The schedule fixture moved backward from Sunday to the previous Monday after saving the next due time. Supplying the synthetic dependencies and testing the following Monday restored the three failing cases without changing certificate calculations, scheduling decisions or assertions.

- Seven inspection-history assertions still need review. Some earlier observations are within 30 days of the next visit. Other examples expect unpaid records excluded or an unambiguous plate merged with a VIN. The current model uses completion and explicit free-retest status plus the rolling VIN interval. It keeps plate fallback separate. A station-scope assertion expects a return where the model yields zero.
- One VIR test expects two exclusions and one unknown status. The current output has three exclusions and zero unknown statuses. A missing payment classification and an unknown completion status are separate fields.
- Three portal tests expect two performance rows where the existing parser retains all three, including incomplete VINs. The pilot separately labels accepted evidence and holds invalid identifiers for review. Do not treat these pilot counts as official station totals.
- The current retention tests and the older import expectations disagree. No approved source examples resolving these differences were available. Keep the current business rules. Obtain reviewed examples spanning dates, station boundaries, plate collisions, payment status, retest status and incomplete identifiers before reconciling the assertions.

### Reproduce in isolation

Use the [PR #22 prerequisites](SAAS_PHASE_3_IMPLEMENTATION.md#reproduce-without-live-access), a private loopback cluster and matching client major version. The fresh cluster needs a disposable administrator and the separate `qp_tenant`, `qp_app` and `qp_gcaf` roles. Use identical explicit loopback `DATABASE_URL` and `TEST_DATABASE_URL` values with a fresh database name ending in `_test`, a local auth URL, synthetic auth key and temporary role password. Disable external traffic. Leave production pins and external credentials unset. Tests can intentionally invalidate data. Never run these commands against an existing business database.

```sh
npm run db:generate
npm run db:migrate
RUN_GCAF_REHEARSAL=1 RUN_TENANT_REHEARSAL=1 npm test -- --no-file-parallelism --no-cache \
  tests/preservation-database.test.ts tests/gcaf-design tests/gcaf-setup-database.test.ts \
  tests/gcaf-shared-credentials-crypto.test.ts tests/gcaf-connection-setup-ui.test.ts \
  tests/inspection-history.test.ts tests/workspace-isolation-database.test.ts \
  tests/certificate-station-access-database.test.ts tests/gcaf-independent-database.test.ts \
  tests/test-export-gate-database.test.ts tests/station-portal-service.test.ts \
  tests/gcaf-onboarding-finish.test.ts tests/certificate-daily-opening.test.ts \
  tests/certificate-refresh-source.test.ts tests/vehicle-retention.test.ts \
  tests/vehicle-retention-ui.test.ts tests/vehicle-retention-service.test.ts
E2E_DIRECT=1 E2E_GCAF_CONNECTIONS_ONLY=1 npm run test:e2e
```

The Chromium runner creates its own approved stations, generates separate fixture keys, installs the isolated policies and calls [the CLI](scripts/gcaf-worker.ts) with `--once`. For continuous local operation in an equivalent operator-owned fixture, run `node --import tsx scripts/gcaf-worker.ts daily` and `node --import tsx scripts/gcaf-worker.ts history` as separate processes. Use `NODE_ENV=development`, `GCAF_SYNTHETIC_ONLY=1`, the same private 64-hex-character `GCAF_FIXTURE_KEY` and the same synthetic auth secret as the fixture app. Neither worker is part of startup. Stop workers before destroying all temporary data and credentials.

## Phase 4 readiness

The [Phase 4A identity assessment](SAAS_PHASE_4.md) and [synthetic results](review/identity-verification.md) continue this work in isolation. All production recovery and authorization gates below still apply.

**Proceed only to isolated planning and review.** Before extending scope, resolve the disputed definitions, verify a representative load and outage against agreed Quick Pass latency targets, review worker privileges, schedule ownership, secret custody and retention, and exercise full recovery with revocation replay. Simulated scheduling and the synthetic report layout establish no live provider rights or capacity. A real integration requires written permission and independently verified provider identifiers, time windows, limits and station evidence.

The [Phase 1 findings](PHASE_1_RECONCILIATION.md) remain open. Preserve the 37 unresolved records, 41 partial windows, existing VIN relationships and missing plate coverage limitation. No production census or correction ran here. Require evidence of Replit recovery, separate recovery of both private objects, review of the five dealer guards and unfinished migration ledger, a reconciled production-copy rehearsal including later writes, and explicit authorization before any release. Keep live credentials and onboarding blocked.
