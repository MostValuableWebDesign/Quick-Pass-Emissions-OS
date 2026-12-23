# Phase 3 implementation review • Independent GCAF connections

**Ready for isolated review only. Live connections and release remain blocked.** This implementation follows [the design in #21](SAAS_PHASE_3.md), [the isolation work in #20](SAAS_PHASE_2.md) and [the preservation requirements in #19](DATA_PRESERVATION.md). The base was `b115e21`. All observations below are from disposable local databases and synthetic providers.

> This report covers the connection baseline in #22. The [retrieval follow-up](SAAS_PHASE_3_RETRIEVAL.md) covers migration 78, CSV review, worker processes and updated regression evidence.

## What an owner can do

In an enabled test workspace, an owner opens [Settings → Connect GCAF](<src/app/(app)/settings/gcaf/page.tsx>), selects one or more approved stations and verifies the account. Each account shows assignment, health, expiry and recent activity. The owner can test, rotate, revoke or disconnect and reconnect with a different approved subset. For an expired version, end inactive access before reconnecting. A withdrawn permit requires new operator approval. Unverified stations stay unavailable.

Quick Pass retains its existing managed panel, configured station, encrypted credential and fallback resolution. Its provider workflows, import windows, scheduled work, certificate station and historical evidence retain their existing paths. The independent service cannot fall back to that login. It can verify synthetic access only. It does not submit imports, trigger payments, send email or provision schedules.

## Data and authority

[Migration 77](prisma/migrations/202612230001_gcaf_connections/migration.sql) adds six tables in one transaction with a three-second lock timeout. All six require business ownership and the existing ownership trigger. The migration enables row security and grants no runtime privileges. There is no backfill, credential copy or update to historical records.

| Record                | Authority and constraints                                                                                                                                                               |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GcafProviderPermit    | Operator evidence reference, reviewer, effective dates, withdrawal and simulated upstream station/analyzer scope. Database checks permit only `TEST_PROVIDER` and exclude `quick-pass`. |
| GcafStationAuthority  | Separate dated approval for a registered station and analyzer. Composite references require both permit and station to belong to the same business.                                     |
| GcafConnection        | One lifecycle and generation counter per business and permit, with latest check time.                                                                                                   |
| GcafCredentialVersion | Authenticated envelope, key version, issue, expiry and retirement. At most one unretired version per permit.                                                                            |
| GcafStationGrant      | Versioned, time-bounded assignment tied to local approval and a credential in the same business. At most one unended assignment per station.                                            |
| GcafConnectionEvent   | Actor, time, generation and constrained outcome. Broker may append, with no update or delete privilege.                                                                                 |

The [fixture operator](review/gcaf-fixtures.ts) issues and withdraws simulated approvals outside the web application. Withdrawal of a station suspends the whole version, closes all its grants and keeps the evidence. Remaining stations require fresh verification. A synthetic permit lasts seven days and a credential lasts 24 hours. These durations are local test choices. Actual provider terms remain unverified.

## Security findings

- The [server action](src/app/independent-gcaf-actions.ts) authenticates an owner. The [service](src/modules/gcaf/independent/service.ts) validates a strict command, rechecks the active owner, verified business and registered station hashes, and uses server-derived identity. A browser cannot submit credentials, a business ID or a provider response.
- The operator specifies provider scope separately from local approval. Every selected station needs one exact upstream match, including analyzer. Each check creates a fresh synthetic transport and session. No browser secret field, reusable cookie, provider error body or credential appears in the view or event.
- The [custody interface](src/modules/gcaf/independent/custody.ts) generates random test credentials and uses [Node authenticated encryption](https://nodejs.org/api/crypto.html) with AES-256-GCM, a dedicated temporary key and associated data for provider, key version, business, permit and generation. Wrong bindings failed authentication. The Phase 1 key check can authenticate a stored fixture version. Losing the temporary key makes that version unreadable.
- Verification runs outside locks. A second transaction rechecks authorization, generation and assignments. Competing rotations produced one winner. Withdrawal during verification blocked the late result. A failed candidate created no partial grants and preserved the previous credential with a warning. Expiry prevents use immediately and persists retirement on the next command. There is no background expiry process in this slice.
- [Phase 2 policies](review/tenant-boundaries.ts) deny the application role credential, authorization, connection and audit access. Its only grant view is an owner's current active station and unended assignments. That view alone never authorizes use. The [broker role](review/gcaf-role.ts) has scoped reads and limited column writes. Foreign reads and a foreign audit insert were denied. The restricted application login could not assume the broker role. The scoped Prisma client also blocks direct and nested access.
- [PostgreSQL row security](https://www.postgresql.org/docs/16/ddl-rowsecurity.html) depends on role separation. The drill uses a privileged fixture identity to lock owner and authority records before switching roles, and trusts transaction-local scope. A privileged owner or arbitrary SQL with control of that scope remains outside this guarantee. Replace this bootstrap with independently authenticated, least-privilege services and review grants before release.

## Migration and recovery evidence

The [restore drill](tests/preservation-database.test.ts) captured an authenticated Phase 1 snapshot and matching dump from a synthetic 75-migration database. It verified the archive, restored to separate disposable targets, reconciled the prior Phase 2 key change at 76, and compared 76 to 77 separately. The last step added exactly six tables and a single migration ledger entry. There were **zero unexpected comparison differences**, including after isolated policy installation. The drill verified 145 ownership guards and 131 legacy ownership checks.

Comparisons covered identity, IDs, relationships, historical inspection and VIN evidence, encrypted configuration, a private fixture file, stock and purchases, payroll, invoices and payments. Restored checks included a 675-cent receivable, a 12,345-cent payroll line, 42 certificates and one source visit. The design rehearsal also retained matching counts and digests across 15 selected fixture tables. The older-schema exception in [preservation checks](scripts/preservation/integrity.ts) requires the explicit test drill, a loopback drill database, a predecessor ledger and all six tables absent. Missing tables elsewhere remain findings.

A write committed after the census was detected when comparing the source. Preserve and reconcile later writes before any recovery decision. For a failed rehearsal, discard only the disposable copy. For an eventual incident, stop affected writes, preserve evidence and later transactions, recover into a separate target and follow the [operator runbook](DATA_PRESERVATION.md). Recheck withdrawals against independent authority before re-enabling a restored credential. Never restore a test copy over production.

## Verification

The tests ran on Node 26.8.2 and PostgreSQL 16.16 with 16.15 client utilities. No live provider, real credential or production copy was used.

| Check                                                                                                  | Result                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Focused database, service, design and recovery suite                                                   | 95 passed across 12 files, zero skips. Includes all ten [new connection tests](tests/gcaf-independent-database.test.ts), managed setup, exports, credential encryption, onboarding, history and station access. |
| [Chromium](tests/e2e/gcaf-connections.spec.ts) and [tenant checks](tests/e2e/tenant-isolation.spec.ts) | Four passed with no skips. Two-station activation, reload, check, rotation, narrow-screen disconnect and reconnect, managed panel, restricted manager, station switching, invoice and export denial.            |
| Prisma validation, typecheck and production-mode build                                                 | Passed. Build used an unreachable fixture URL and blocked external traffic.                                                                                                                                     |
| Lint and formatting                                                                                    | No lint errors, five existing warnings. New source files pass Prettier. App-wide formatting still flags 710 files, matching #21's recorded count.                                                               |

| Uncached serial suite, fresh database for each | Passed | Failed | Skipped | Unhandled errors |
| ---------------------------------------------- | -----: | -----: | ------: | ---------------: |
| Unchanged #21                                  |  1,629 |     90 |       1 |                1 |
| This implementation                            |  1,668 |     51 |      11 |                0 |

**The full suite remains red.** Every failing test name also failed on #21. The default run skips ten opt-in broker tests, which passed in the focused run, and one pre-existing optional recovery test. Full-suite and focused results overlap.

### Regression investigation

- Several existing fixtures supplied a station label without a registered station or managed login. The [shared test helper](tests/managed-station-fixture.ts) supplies a synthetic station and login while keeping the actual application checks. The portal service mock now matches the current login API. Export coordination recovered ten cases, certificate alerts 21, inspection history five, VIR history two and the portal service one. The unhandled connection error did not recur.
- Onboarding passes with a verified owner on a fresh fixture. In the broad run, the business-creation guard rejects the state left by prior tests. Keep the guard. Give this suite an independently reconciled database. The contact card assertion expects older wording. One certificate email test expects an outside-hours decision where the scheduler returns `not-due`.
- Seven inspection history checks and one VIR history check remain red. Review the [returning vehicle rules](src/modules/station/vehicle-retention.ts) against payment, retest, 30-day repeat and plate-fallback expectations. The selected-station case expects one return across two stations and sees zero. Three portal export assertions also disagree with [preserving performance rows](src/modules/station/report.ts) that have incomplete VINs. Resolve these definitions with approved example reports before changing business calculations or historical records.
- Other failures include certificate, payroll, dealer, marketing, messaging and finance workflows. The focused checks do not establish complete Quick Pass regression coverage.

### Reproduce without live access

Use fresh private loopback PostgreSQL 16 with outbound traffic blocked, the pinned workspace dependencies and [Phase 2 test prerequisites](SAAS_PHASE_2.md#reproducing-the-synthetic-drill). Use only a disposable cluster administrator for migration, restore and fixture setup. Provide the restricted `qp_app` login and its `qp_tenant` membership as described there. Additionally provision `CREATE ROLE qp_gcaf NOLOGIN NOINHERIT NOBYPASSRLS` on that cluster with no memberships, ownership or administrative rights. Role installation and operator approval are separate from application startup.

Set identical `DATABASE_URL` and `TEST_DATABASE_URL` for a clean `127.0.0.1` database with explicit port, name ending in `_test` and no query options. Use a random `BETTER_AUTH_SECRET`, local `BETTER_AUTH_URL` and a private temporary `QP_FIXTURE_APP_PASSWORD`. Leave deployment flags, production pins, tenant URLs and external secrets unset. The runners supply `GCAF_SYNTHETIC_ONLY=1` and a separate random 32-byte hex `GCAF_FIXTURE_KEY` for their connection tests. The [environment check](src/modules/gcaf/independent/boundary.ts) excludes production builds.

From the app directory, run the following against fresh fixtures. The tests deliberately damage disposable data. Use a different clean database for the full suite.

```sh
npm run db:generate
npm run db:migrate
RUN_GCAF_REHEARSAL=1 RUN_TENANT_REHEARSAL=1 npm test -- --no-file-parallelism --no-cache \
  tests/preservation-database.test.ts tests/gcaf-design tests/gcaf-setup-database.test.ts \
  tests/gcaf-shared-credentials-crypto.test.ts tests/gcaf-connection-setup-ui.test.ts \
  tests/inspection-history.test.ts tests/workspace-isolation-database.test.ts \
  tests/certificate-station-access-database.test.ts tests/gcaf-independent-database.test.ts \
  tests/test-export-gate-database.test.ts tests/station-portal-service.test.ts tests/gcaf-onboarding-finish.test.ts
E2E_DIRECT=1 E2E_GCAF_CONNECTIONS_ONLY=1 npm run test:e2e
```

Confirm the reconciliation and grant checks ran without skips. The browser runner owns a separate database. Destroy temporary databases, dumps, keys, logs and browser state after the drill.

## Requirements before live use

1. Obtain documented provider permission for each environment, account, delegated station, analyzer, operation, rate limit and evidence retention policy. Independently verify representative authority and station ownership. Require fresh authentication for sensitive actions and an audited withdrawal process.
2. Replace fixture custody with a dedicated key service, access audit, independent rotation, compromise response and tested recovery. Separate the operator, broker and application identities. Verify that expired or withdrawn grants cannot resume after recovery. Complete an independent security review.
3. Implement and validate the scoped worker and manual evidence workflows described in [#21](SAAS_PHASE_3.md). Enforce revocation on every use, bounded retries, tenant fairness and provider quotas. Keep additional live adapters disabled throughout isolated testing.
4. Resolve critical regressions. Retain the [Phase 1 findings](PHASE_1_RECONCILIATION.md), including 37 unresolved inspection records, 41 partially reconciled windows and missing plate coverage. Review the unfinished ledger entry and five legacy dealer guards without automatic changes.
5. Verify Replit recovery, both private files and encrypted configuration independently. Validate the migration on an authorized isolated copy, compare new writes and review rollback evidence. Require explicit release approval for production and separate approval for live credentials and onboarding.
