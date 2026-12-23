# Phase 8A evidence

[Architecture and Phase 8B plan](../SAAS_PHASE_8.md) · [Test suite](../tests/platform-design.test.ts) · [Disposable SQL](platform-trial.sql) · [Browser adapter](../tests/platform-design/browser.ts)

The comparison point is [draft #32](https://github.com/MostValuableWebDesign/Quick-Pass-Emissions-OS/pull/32) at `35cd97772c6867d8ef718acf1db40e8bcf2daedd`. All scenarios used synthetic data on loopback PostgreSQL 18.4. The process environment had no production secrets. Outgoing network access was restricted to local services. Each database run used a new generated database and the existing development migration chain.

## Results

| Check                                                                       | Observed result                                                                                                                        |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Phase 8                                                                     | 18 passed with all flags enabled. Three metric tests and fifteen isolated cases, including Chromium.                                   |
| Identity and workspace                                                      | 27 passed including session, MFA, isolation and browser checks                                                                         |
| SaaS subscriptions                                                          | 17 passed including checkout, recovery, portal and browser checks                                                                      |
| Focused regression run                                                      | 312 passed across 28 files, including preservation, restore, storage, GCAF, operational boundaries, station restrictions and invoicing |
| Prisma validation, configuration inventory, TypeScript and production build | Passed. Build used an unreachable loopback database URL.                                                                               |
| ESLint                                                                      | Zero errors. Five warnings remain in unchanged resize, dealer VIR and invoice PDF code.                                                |
| Default suite on #32                                                        | 1,700 passed, 40 failed, 98 skipped                                                                                                    |
| Default suite on Phase 8A                                                   | 1,703 passed, 40 failed, 113 skipped                                                                                                   |
| Formatting                                                                  | All new TypeScript, CSS and Markdown files pass. The repository-wide checks flag the same 710 files on both branches.                  |

The targeted suites overlap. The default suite skips fifteen new opt-in tests, all executed in the separate Phase 8 run. Comparing the sorted full failure names produced no differences. Failures cover dealer detail (1), dealer save (7), GCAF contact (1), hourly automation (1), inspection history (7), invoice sending (2), marketing (2), owner email (1), payday (4), Phase 2 rules (1), Phase 4 database (9), station portal (3) and VIR history (1). This draft changes no customer code or calculation rules.

## Evidence by decision

- **Preservation.** Counts and ordered row digests matched for every one of the 191 public tables before and after installing the Phase 8 review schema. The comparison ran inside the disposable database before creating the separate operator accounts. The existing synthetic restore rehearsal passed independently. No production or private-file recovery was attempted.
- **Revenue.** At capture, four activated customers held five bound stations. One additional registration awaited review. One monthly Essentials account contributed $69 × 12. One annual Professional account contributed $1,190 plus $690 for its extra site. This yields $2,708 ARR and $225.67 MRR. One active trial and one failed renewal contributed zero. Three of four trials had paid at least once, for 75% conversion. The failed renewal remained a conversion. A separate case with two identical annual Multi-location agreements demonstrated aggregate rounding. Internal, duplicate and impossible site counts were rejected. Injected operational amount fields had no effect.
- **Reconciliation.** A scheduled cancellation removed the monthly rate while the customer retained its paid period. The terminal provider transition flagged disagreement until projection caught up. The conversion count remained unchanged. A stale probe and an unobserved integration displayed unknown health.
- **Identity.** Six independent platform accounts completed Better Auth sign-in, email verification and TOTP setup. The test exercised all 54 duty and page combinations, missing proof, a different user's session, a platform witness without a dashboard grant, customer owners, a manager, foreign selection and a revoked grant. A platform session could not select a customer workspace. The reporting role had no raw public table or column privileges. Direct reads of ten sensitive sources, including payroll, dealer payments, visits, credentials, files, sessions and billing tables, failed.
- **Holds and exceptions.** Two concurrent requests for one revision committed one suspension. A reused factor failed. The customer's dashboard was denied, while the second business and synthetic Quick Pass kept working. Reinstatement restored the first dashboard. Compared business, station, employee, membership, payroll, invoice, visit and subscription rows were unchanged. A time-limited restriction removed performance alone and expired. Some operational tables in the synthetic businesses were empty.
- **Station review.** An unauthorized duty and an incorrect evidence reference failed. Independent approval succeeded once and replay failed. Approval left the applicant in setup with no change to the activated customer count.
- **Pricing.** A backdated release failed and concurrent successors produced one version. Updating the stored catalog failed. The effective-time boundary selected the original terms one millisecond before the revision. A separately activated applicant received the simulated future version, 21 trial days and four promotional days. Existing annual terms stayed unchanged. The fixture passes the selected release through process-local configuration for a sequential test only. A real implementation needs transactional version selection.
- **Support.** A customer could not grant access using another owner's selection or request arbitrary files. Only the approved agent could check the setup section names. A different Director, revoked consent and elapsed consent were rejected. The accepted check was recorded once. Attempts to modify the action history failed.
- **Browser.** Chromium visited all nine sections at 1440 × 1080 and 390 × 844 without document-width overflow, exercised a trial suspension and reinstatement with fresh factors, and rejected direct customer navigation by an operations user. Each intercepted browser context is bound to a verified principal by the test runner. Dashboard sign-in, cookies, deployment middleware, load, other browsers and end-to-end external services remain unverified. The independent Phase 4 and Phase 7 suites exercised their existing application routes.

The review role reads approved views. The test process still uses an administrative connection for fixture installation, authentication, support and command transactions. Application checks separate duties, while the reporting SQL role has the combined approved view grants. Use separate service accounts and per-duty database grants in Phase 8B. Successful activity is local and append-only for normal mutations. Failure logging, tamper-resistant retention, privileged role enrollment and dual approval need independent verification. Synthetic users use one-time recovery codes for sensitive actions after initial TOTP. The drill advances only fixture rate windows between unrelated scenarios.

## Reproduce in isolation

Use the [Phase 7B prerequisites](subscription-runtime-verification.md#reproduction-in-isolation). Supply a private, empty `drill_<32 lowercase hex digits>_test` database with identical database URLs, a generated authentication secret, local private mail, a loopback application origin, no live environment files, local Chromium and blocked external egress. Install the earlier isolated roles plus `qp_subscription` and an empty `qp_platform` role with NOLOGIN and NOINHERIT, no membership, ownership or privileges. Apply the existing migrations only to the empty fixture. Never grant the operator role to an application login.

From the application directory use a fresh database for each run. The fixture installs pinned policies and creates its own synthetic accounts. Leave off `SAVE_PLATFORM_MOCKS` for a run without screenshots.

```sh
QP_IDENTITY_MODE=isolated QP_OPERATIONS=1 RUN_PLATFORM_TRIAL=1 \
  RUN_PLATFORM_BROWSER=1 SAVE_PLATFORM_MOCKS=1 \
  npm test -- --no-file-parallelism --no-cache tests/platform-design.test.ts
```

The captures go to the private temporary directory. Keep all requests, mailbox files, logs, database contents, credentials and hashes out of the PR. Dispose of the local database and keys after verification. Review the [Phase 8B release conditions](../SAAS_PHASE_8.md#required-migrations-and-phase-8b-sequence) before extending this proof.

## Synthetic interface captures

[Desktop overview](platform-overview.png) · [Mobile overview](platform-mobile.png) · [Customers](platform-customers.png) · [Integration health](platform-health.png)

![Customers and access management](platform-customers.png)

![Monitoring signals](platform-health.png)

<img src="platform-mobile.png" width="390" alt="Mobile platform overview with trial activity and service health">
