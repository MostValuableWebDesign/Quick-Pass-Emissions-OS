# Phase 7B verification

[Implementation](../SAAS_PHASE_7_IMPLEMENTATION.md) · [Lifecycle suite](../tests/subscription-design.test.ts) · [Browser journey](../tests/subscription-browser.ts) · [Migration](../prisma/migrations/202612230007_subscription/migration.sql)

The parent is [draft #31](https://github.com/MostValuableWebDesign/Quick-Pass-Emissions-OS/pull/31) at `11cc8edb51fa1c008f6dd97b88ef2fb14a2db680`. Each database run used a fresh disposable PostgreSQL 18.4 store on loopback, synthetic identities, private mail and generated keys. No production, Stripe or other remote service participated.

## Checks

| Check                                                                              | Result                                                                                                                      |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Subscriptions with database and browser enabled                                    | 17 passed, including 2 pricing checks and 15 isolated lifecycle, authorization, webhook and browser scenarios               |
| Existing identity and operation tests with Chromium                                | 27 passed                                                                                                                   |
| Existing business settings runtime                                                 | 9 passed                                                                                                                    |
| Existing onboarding with desktop and mobile Chromium                               | 14 passed                                                                                                                   |
| Original dealership payment, invoice and collections tests                         | 110 passed across 8 files                                                                                                   |
| Preservation, migration, storage, identity, settings, station and GCAF regressions | 312 passed across 28 files                                                                                                  |
| Typecheck, Prisma validation, configuration inventory, production build            | Passed. Build used an unreachable database URL.                                                                             |
| ESLint                                                                             | Zero errors and 5 warnings in unchanged performance resize, dealer VIR and invoice PDF files                                |
| Default full suite on the parent                                                   | 1,700 passed, 40 failed, 95 skipped                                                                                         |
| Default full suite on this branch                                                  | 1,700 passed, 40 failed, 98 skipped                                                                                         |
| Formatting                                                                         | The same 710 files failed the repository-wide Prettier check on both branches. New TypeScript, CSS and Markdown files pass. |

These runs overlap. The default suite excludes opt-in drills. All three newly added scenarios ran in the explicitly enabled billing suite. The 40 sorted failure names matched the parent exactly. They involve dealership detail (1), dealership save (7), invoice sending (2), GCAF contact (1), hourly automation (1), inspection history (7), marketing (2), owner email (1), payday (4), Phase 2 rules (1), Phase 4 database (9), station portal (3) and VIR history (1). Dealer payment checks do not clear the existing dealer-save and invoice-send failures.

An initial route check found that an inactive billing process still forwarded webhook POST requests to a handler that rejected them. The proxy now requires isolated billing and a signature header. The original operational boundary test passed unchanged. The browser test also exposed a lost portal confirmation caused by refreshing the initiating tab. Sibling tabs now refresh through the existing workspace channel.

## Billing and access evidence

- **Conversion.** Activated trials receive a persistent account before setup commits. A paid conversion kept the same station IDs, employees, business, settings, approved revisions and imported inspection with VIN association. The original business retained INTERNAL access, unchanged compared records and no billing account. A restricted Quick Pass manager could access the dashboard and had no invoice permission.
- **Recovery.** Declines made no charge. Simultaneous approvals and processor requests returned one result. Pricing changes on the client, foreign customer or station substitutions, stale membership revision, expired checkout and switched session failed. The trial sweep, ten-day promotion and annual Essentials renewal kept the same business and charged 69,000 cents once.
- **Locations and plans.** A second Professional location halfway through a monthly term cost 3,450 cents immediately. A pending or unpaid station was unavailable for switching. After Multi-location activation an Essentials downgrade took effect at renewal. Access to the removed site, Performance, consolidated reporting and invoices was denied. A queued manual job remained READY and dispatch returned IDLE. Archive access for the removed site remained available. An independent platform restriction survived an upgrade.
- **Reconciliation.** Tests covered invalid and out-of-window signatures, modified bytes, mode, account and event conflicts, duplicate and delayed events, missing delivery, a corrupt provider snapshot, an exception during projection and concurrent replay. The raw HTTP route accepted the same signed packet twice with one durable inbox row. Running the worker cleared the pending event without another charge. The portal changed the synthetic method. Concurrent workers recorded one failed renewal and a scoped retry recovered it.
- **Exit.** A seven-day grace deadline stayed fixed. Expiry stopped operational access. The owner could export during the 30-day fixture window. Foreign exports failed. Term cancellation, reversal, final cancellation, removal of archive access after the window and reinstatement were exercised. The browser interrupted confirmation before settlement, resumed on a phone-sized viewport, changed the portal method, canceled, reinstated and downloaded the archive. The annual two-station order settled once.
- **Limits.** Browser widths were 1,440 and 390 CSS pixels in Chromium. No physical mobile device, live API, hosted checkout, external processor webhook, bank account or real customer was used. The synthetic factor helper issues test recovery proofs and advances the fixture rate window. Independent identity tests cover actual TOTP enrollment. The archive test confirms an inspection and download. It does not establish completeness for every historical ledger, attachment or private object.

## Preservation

The rehearsal reconciled every prior transition through 82 and compared 82 to 83 with ten empty additions and all legacy content. It verified 160 tenant guards and 131 ownership checks. The existing storage drill produced matching digests for **191 tables and 88 rows** in an isolated restore. Archive mode was 0600.

A separate populated drill took a custom-format dump of the completed browser-test database and restored it to a different new local database. Count and sorted-row SHA-256 comparisons matched for the ten billing registers plus Business, Station, EnrollmentDraft, User, Employee, DealerInvoice, DealerPayment, PayrollInput, ConfigurationRevision, ConfigurationGrant and GcafVisit. The fixture had 3 subscription accounts, 18 intents, 23 processor results, 11 synthetic charges, 18 webhook receipts and 26 history rows. The pause and dealer payment tables were empty. A clean pass of the command-line worker checked 3 accounts, changed 0 and failed 0. All 21 digests still matched. The result is limited to these local fixtures. There is no production recovery claim.

## Reproduction in isolation

Use the [onboarding drill prerequisites](onboarding-verification.md#reproduction-in-isolation) with generated secrets, no live environment files and outbound access blocked except loopback. Provide a new `drill_<32 lowercase hex digits>_test` database per run, identical private database URLs, matching PostgreSQL tools, local Chromium and the existing Phase 2–6 isolated roles including `qp_provision`. Create an additional empty `qp_subscription` NOLOGIN NOINHERIT group without privileges, memberships or object ownership. Do not grant it to application logins. Apply the existing migration chain only to that empty disposable store.

The suite installs [isolated policies](subscription-trial.sql) with the correct store pin after earlier policies and creates a private mailbox. It sets `QP_SUBSCRIPTIONS=synthetic` and an independent random 32-byte hex `QP_SUBSCRIPTION_KEY`. The browser uses wall time. Only the database tests opt into a fixed per-account clock. No browser action can advance it. Run each command in its own fresh fixture from the application root.

```sh
QP_IDENTITY_MODE=isolated QP_OPERATIONS=1 RUN_SUBSCRIPTION_TRIAL=1 \
  RUN_SUBSCRIPTION_BROWSER=1 SAVE_BILLING_MOCKS=1 \
  npm test -- --no-file-parallelism --no-cache tests/subscription-design.test.ts
QP_IDENTITY_MODE=isolated QP_OPERATIONS=1 RUN_IDENTITY_RUNTIME=1 RUN_ACCESS_BROWSER=1 \
  npm test -- --no-file-parallelism --no-cache tests/identity-runtime.test.ts
QP_IDENTITY_MODE=isolated QP_OPERATIONS=1 RUN_SETTINGS_RUNTIME=1 \
  npm test -- --no-file-parallelism --no-cache tests/configuration-runtime.test.ts
QP_IDENTITY_MODE=isolated QP_OPERATIONS=1 RUN_ONBOARDING_TRIAL=1 RUN_ONBOARDING_BROWSER=1 \
  npm test -- --no-file-parallelism --no-cache tests/onboarding-design.test.ts
RUN_TENANT_REHEARSAL=1 RUN_GCAF_REHEARSAL=1 \
  npm test -- --no-file-parallelism --no-cache tests/preservation-database.test.ts tests/storage-database.test.ts
```

The [Phase 7A payment subset](subscription-verification.md#reproduce-only-on-disposable-infrastructure) remains unchanged. Run `node_modules/.bin/tsx scripts/subscription-worker.ts` only with the isolated process environment, private mailbox, role installation and matching pin. No timer is installed. Keep raw logs and dumps private. Destroy the disposable environments after verification.

## Interface captures

The images contain only synthetic data. The desktop shows a provisional annual quote. The phone shows the same business after a successful resumed checkout.

![Desktop annual plan selection](subscription-desktop.png)

![Mobile paid status and billing history](subscription-mobile.png)
