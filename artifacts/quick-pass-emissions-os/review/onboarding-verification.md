# Phase 6A verification record

[Architecture and Phase 6B gates](../SAAS_PHASE_6.md) · [Test cases](../tests/onboarding-design.test.ts) · [Desktop station claim](onboarding-station.png) · [Mobile review](onboarding-review.png)

> This record covers the test-only proof at #29. Use the [Phase 6B verification instructions](../SAAS_PHASE_6_IMPLEMENTATION.md#reproduction) for the current branch.

## Scope

All results used synthetic accounts, private fixture mail, disposable PostgreSQL 18.4 databases and loopback-only networking. The comparison point was the exact head of draft #28, `4130c8a45cc855c767c79ccd931311cd75368d2b`. The trial installer lives under review and runs inside the opted-in test. The application migration chain and runtime are unchanged.

| Check                                                                            | Result                                                                              |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Onboarding including real account challenges, PostgreSQL and Chromium            | 11 passed, including 2 default tests, 8 database cases and 1 desktop-to-mobile case |
| Preservation, isolation, provider, account and operating rules                   | 312 passed across 28 files                                                          |
| Existing identity, operational access and browser suite                          | 27 passed                                                                           |
| Existing business settings runtime                                               | 9 passed                                                                            |
| Prisma validation, configuration inventory check, typecheck and production build | Passed. The build used an unreachable database address.                             |
| Lint                                                                             | 0 errors, 5 warnings in unchanged files                                             |
| Full default suite on #28                                                        | 1,695 passed, 40 failed, 72 skipped                                                 |
| Full default suite on this branch                                                | 1,697 passed, 40 failed, 81 skipped                                                 |

Prettier passed on every new supported file. Repository-wide `npm run format:check` flagged the same 710 files on both revisions.

The sorted list of failed test names matched exactly. The [inherited failures](configuration-verification.md#inherited-failures-that-affect-decisions) include dealer billing, finance, inspection history, VIR, payroll, email and marketing expectations. They remain unresolved. All nine extra skipped tests ran successfully in the opt-in onboarding suite. The suites overlap and their counts should not be added.

## What the proof demonstrated

- **Admission and recovery.** Independent platform approval, private invitations, data validation, normalized account uniqueness and an expiring code. Expired invitations, unauthorized issuers, swapped codes and duplicate accounts were refused. Failed-attempt limits survived transaction failures. Simultaneous redemption produced one account. Verification required mailbox access and TOTP. Password recovery invalidated the prior session.
- **Claim isolation.** A customer could resume from a stored checkpoint. Another account could neither read nor update that draft. Stale submissions, existing station numbers, an incorrect reviewer-supplied identifier and activation before approval failed. An independent fixture operator approved a fresh claim. The activation check also rejected a provider alias introduced after review in a transaction that rolled back. The test used synthetic evidence references.
- **Atomic activation.** A forced exception after provisioning writes rolled back the transaction. No station or grant was added. Two concurrent retries returned one business ID. The full fixture had one station, one owner membership, four grants, seven initial settings revisions and one inspector without credentials. Counts for station records, visits, certificate stock and movements, invoices, payments, payroll inputs, GCAF connections and provider permits were zero.
- **Operations.** A new dashboard showed its own approved price and invoices were empty. A verified manager accepted a station invitation and could use that dashboard. Payroll, settings and the owner's draft were denied. Manual CSV preview required separate approval for the source. Owner approval and the history worker produced one visit. Replaying the file returned the same job. The live retrieval request failed closed.
- **Multiple businesses.** The original owner retained the selected station when adding a business. An unset price stayed unset until approved later by that owner. Switching invalidated an old request. The trial expiry sweep processed the business once, then returned zero. The original dashboard remained usable.
- **Browser.** Chromium registered and verified a synthetic owner on desktop, resumed a demo in a mobile viewport, deferred optional setup, refreshed the independent decision, activated the business and returned to complete hours. A foreign origin was rejected. The screenshots show only synthetic setup data. The test exercised a local HTTP server and a resized browser viewport. Verification on a deployed Next.js page and a physical phone remains pending.

## Reconciliation and limits

The Phase 1 rehearsal restored a synthetic archive with matching digests across 176 tables and 86 rows. The archive was private (0600). Migration checks through migration 81 covered 160 tenant guards and 131 ownership checks. The additional-business case compared digests for selected original business, station, operating, billing, payroll, user, credential and employee fixtures before and after setup. They matched. This comparison covers the selected rows only.

No production records, files or secrets were accessed. The results establish no production recovery window, private upload recovery or real-world station authority. The in-transaction failure simulation does not cover process death or external delivery failure. Production requires an approved evidence process, least-privilege provisioning, a pre-membership identity model, immediate expiry checks, recovery verification and release approval. Demo and trial durations are illustrative.

## Reproduction in isolation

1. Follow the [Phase 4B isolation prerequisites](../SAAS_PHASE_4_IMPLEMENTATION.md#reproduce-in-isolation) and [Phase 5 fixture preparation](configuration-verification.md#reproduction). Use a private temporary directory, locked dependencies, generated Prisma client, matching PostgreSQL tools and local Chromium. Deny outbound networking except loopback. Exclude real environment files, deployment variables, provider credentials and customer data.
2. Use a fresh empty `drill_<32 lowercase hex digits>_test` database per run. Set `DATABASE_URL` and `TEST_DATABASE_URL` privately to the same fixture administrator URL on 127.0.0.1 with an explicit port and no query or fragment. Set a random `BETTER_AUTH_SECRET` longer than 32 characters and `BETTER_AUTH_URL` to an unused local origin such as `http://127.0.0.1:3991`.
3. Provision the isolated groups `qp_tenant`, `qp_gcaf`, `qp_identity`, `qp_operations`, `qp_dispatch`, `qp_config` and `qp_enroll` as NOLOGIN NOINHERIT. The new enrollment group starts without memberships, privileges or object ownership. The NOINHERIT login `qp_app` has only `qp_tenant` membership and a random private password matching `QP_FIXTURE_APP_PASSWORD`. Apply `npm run db:migrate` only to the verified disposable database. The trial obtains its pin and bootstraps synthetic identities, keys and a private mailbox. Never install the trial SQL directly.
4. From the application root run the following against the fresh fixture.

```sh
QP_IDENTITY_MODE=isolated QP_OPERATIONS=1 RUN_ONBOARDING_TRIAL=1 RUN_ONBOARDING_BROWSER=1 \
  npm test -- --no-file-parallelism --no-cache tests/onboarding-design.test.ts
```

For regression runs, follow the linked Phase 5 focused command with `tests/configuration-policy.test.ts` added. Run the identity browser command there and the following settings command on separate fixtures. Run the default comparison without opt-in flags on independent migrated databases at each revision.

```sh
QP_IDENTITY_MODE=isolated QP_OPERATIONS=1 RUN_SETTINGS_RUNTIME=1 \
  npm test -- --no-file-parallelism --no-cache tests/configuration-runtime.test.ts
```

Dispose of the test cluster, temporary secrets, mail and logs after review. Keep admission codes, authentication material, raw evidence and database dumps out of version control.
