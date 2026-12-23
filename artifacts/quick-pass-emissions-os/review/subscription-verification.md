# Phase 7A verification record

[Design and Phase 7B plan](../SAAS_PHASE_7.md) · [Test cases](../tests/subscription-design.test.ts) · [Disposable SQL](subscription-trial.sql)

**Assessment.** The synthetic lifecycle is suitable for isolated adapter development. There is no live billing or launch approval. This branch adds tests, test-only SQL and documentation. No application code, existing database migration, Stripe endpoint or dealership payment code changed.

## Results

The parent is [draft #30](https://github.com/MostValuableWebDesign/Quick-Pass-Emissions-OS/pull/30) at `98d0d5844e1d23a212e221c0c83492b84030e95f`. Checks used separate local drill databases, private credentials, local mail, synthetic identities and payments, and loopback-only networking. No Stripe or production data was used. Counts below are separate runs with overlapping coverage.

| Check                                                                                    | Observed result                                                                                                          |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Subscription proof with database enabled                                                 | 14 passed, comprising 2 pricing cases and 12 database scenarios                                                          |
| Existing Phase 6 onboarding                                                              | 13 passed, 1 browser case skipped. No UI was introduced or browser verification claimed.                                 |
| Existing Phase 5 configuration                                                           | 14 passed                                                                                                                |
| Preservation, tenant isolation, identity, station operations, GCAF, storage and settings | 312 passed across 28 files                                                                                               |
| Existing dealer invoice payments and collections                                         | 110 passed across 8 files, both before and after the proof                                                               |
| Prisma validation, TypeScript, configuration inventory and production build              | Passed. The build used an unreachable database URL and no deployment.                                                    |
| ESLint                                                                                   | Zero errors. Five warnings in unchanged performance resize, dealer VIR and invoice PDF files.                            |
| Default full suite on #30                                                                | 1,698 passed, 40 failed, 83 skipped                                                                                      |
| Default full suite here                                                                  | 1,700 passed, 40 failed, 95 skipped. The additional 12 opt-in database scenarios passed in the isolated run.             |
| Formatting                                                                               | All new TypeScript and Markdown files pass Prettier. The workspace-wide check flags the same 710 files on both branches. |

The 40 sorted failing test names match exactly across 13 files. The failures include dealership detail (1), dealership save (7), confirmed invoice sending (2), GCAF contact (1), hourly automation (1), inspection history (7), marketing (2), owner email (1), payday (4), Phase 2 rules (1), Phase 4 database (9), station portal (3) and VIR history (1). The invoice-send failures concern confirmed Gmail send reconciliation and manual-send due dates. Passing settlement tests establish only the covered payment paths. The broader dealer workflows still have outstanding regressions. No calculation or due-date rule was changed.

## What the proof demonstrated

- Two invited businesses completed independent verification and MFA. One has two independently approved stations. The original Quick Pass fixture remains INTERNAL with no payer row. The restricted manager retained dashboard access and no invoice permission. Business, station, configuration, employee, visit, invoice, station-record, payroll, business setting, certificate movement and dealer payment query results were compared on selected fixtures. Some tables are empty in these fixtures.
- The first business imported an authorized synthetic inspection through the Phase 3 worker. Its visit including VIN association and the employee and settings records matched after conversion. A decline made zero charges. Concurrent order creation and processor settlement each converged on one ID and one charge. A corrupt processor snapshot failed verification. An interrupted projector rolled back grants and history, then a retry applied the same event once.
- The second business reached its real Phase 6 retirement sweep. A ten-day promotion reopened the same trial without a charge. Concurrent annual renewals produced a single 69,000-cent settlement. A late promo notification could not reverse the paid state.
- Halfway through a monthly Professional term a second station cost 3,450 cents immediately with an 18,800-cent next term. Dashboard access stayed blocked until reconciliation. Multi-location enabled the consolidation decision. A scheduled Essentials downgrade retained service through term and removed the selected branch from operational access at renewal. Its approved manual job remained READY and the dispatcher returned IDLE. The owner could still export the historical branch.
- Failed renewal, duplicate failure, grace expiry, recovery, terminal nonpayment, cancellation reversal, cancellation, reactivation and archive expiration were exercised. A late paid notification on the old subscription did not change the new subscription. Recovery after terminal failure did not reopen the promotion.
- Altered bytes, stale and future signatures, wrong merchant, wrong mode, dealer events, conflicting event IDs, foreign customer mappings, cross-business station selections, swapped portal tokens, repeat token use, stale quotes, expired intents, changed membership revision and switched sessions failed. A manual platform denial survived an upgrade. The tenant, operations, GCAF, dispatch, identity and subscription reader roles could not read the charge table.

## Preservation evidence and residual risk

The existing rehearsal reconciled migration 81 to 82, the earlier migration transitions, 160 tenant guards and 131 ownership checks. The separate storage drill verified a private mode-0600 synthetic archive with matching source and restored digests for **181 tables and 87 rows**. There is no new deployable schema version. The subscription fixture is created after migration 82 in its own drill. It was not part of the archive. This establishes no recovery guarantee for production or for future billing evidence.

The simulator models a committed processor independently of the order transaction but shares the same database administrator and machine. A simulated exception is not process death. The synthetic HMAC envelope, virtual clocks, invoice receipts and one-use portal are local test contracts. No Stripe test-mode API, redirect, real payment method, tax calculation, live webhook, dispute, refund, hosted portal or multi-process worker was exercised. The test harness advances the synthetic MFA rate window and creates test recovery proofs for repeated consents. It does not establish production abuse resistance.

The proof covers representative real application operations, an authorized archive sample, PostgreSQL restrictions and a worker. Existing pages do not use these test helpers. Full server-side coverage, a complete historical archive, service-role separation, paid access outside the trial bridge, interruption recovery across independent systems, provider authorization, reconciliation alerts, retention policy, approval of prices and [production recovery gates](../DATA_PRESERVATION.md) remain prerequisites.

## Reproduce only on disposable infrastructure

1. Follow [the Phase 6 database prerequisites](onboarding-verification.md#reproduction-in-isolation) with local PostgreSQL tools, no customer data, an empty fixture-only mailbox and blocked outbound access. Give each command its own new `drill_<32 lowercase hex digits>_test` store on 127.0.0.1. Keep the two database URLs identical and private. Do not run these fixture suites on a retained database. Earlier fixture setup can truncate test rows.
2. In that cluster create an additional empty group `qp_subscription` with NOLOGIN, NOINHERIT, no privileged attributes, memberships, object ownership or table access. Never grant it to the ordinary application login. Apply the existing migrations to the empty local drill only. Let the test install the fixture under the store pin. Do not manually run the trial SQL.
3. Run the proof from the application directory. It requires all identity, onboarding and synthetic-provider checks as well as explicit opt-in.

```sh
QP_IDENTITY_MODE=isolated QP_OPERATIONS=1 RUN_SUBSCRIPTION_TRIAL=1 \
  npm test -- --no-file-parallelism --no-cache tests/subscription-design.test.ts
```

4. Repeat on fresh drills for the prior onboarding and configuration suites with their respective flags. The dealer and preservation checks include the following commands. The broader 28-file run also includes account, configuration, payroll, operations and storage regression cases.

```sh
QP_IDENTITY_MODE=isolated QP_OPERATIONS=1 RUN_ONBOARDING_TRIAL=1 \
  npm test -- --no-file-parallelism --no-cache tests/onboarding-design.test.ts
QP_IDENTITY_MODE=isolated QP_OPERATIONS=1 RUN_CONFIG_TRIAL=1 \
  npm test -- --no-file-parallelism --no-cache tests/configuration-design.test.ts
npm test -- --no-file-parallelism --no-cache \
  tests/stripe-api.test.ts tests/stripe-payment-routes.test.ts \
  tests/stripe-payments-database.test.ts tests/invoice-lifecycle.test.ts \
  tests/invoice-payment-status-action.test.ts tests/invoice-payments-view.test.ts \
  tests/collection-payment-link-policy.test.ts tests/collections-database.test.ts
RUN_TENANT_REHEARSAL=1 RUN_GCAF_REHEARSAL=1 \
  npm test -- --no-file-parallelism --no-cache \
  tests/preservation-database.test.ts tests/storage-database.test.ts
```

5. Use one fresh store per checkout for the full-suite comparison. Compare sorted failure names with ANSI escapes removed. Run typecheck, lint, formatting, inventory check and a build with no reachable database. Stop and remove the disposable cluster and private logs. Publish only aggregate results.
