# Quick Pass collection email sender — December 15, 2026 (preview only)

## Behavior and safety

- Quick Pass approval notices and dealership collection emails now use the connected
  `qpemissions@gmail.com` mailbox. Other business workspaces retain their existing Resend sender.
- Automatic dealership emails still require an exact first-line `YES` or `NO` email reply from
  the Quick Pass mailbox before any dealership send. The sender identity change does not bypass
  that approval gate.
- Gmail sends use a stable message identity and search Gmail Sent before sending. An uncertain
  delivery moves to review rather than being resent automatically; an authorized user must
  confirm a Sent check before retrying the same frozen message.
- No schema migration was required. No live email, production data, or publish action was used.

## Focused verification

- Gmail delivery, approval-reply and collections database tests passed **17/17** in a disposable
  test database. The Gmail transport tests mocked all provider calls and sent no email.
- TypeScript typecheck and optimized application build passed. ESLint reported zero errors and
  five existing warnings in unrelated files. Changed-file Prettier checks and `git diff --check`
  passed.
- The managed web workflow restarted and reached Next.js readiness. The preview showed the
  sign-in page; protected signed-in collections pages were not visually verified.

# Quick Pass collection email approvals — December 16, 2026 (preview only)

## Behavior and safety

- Quick Pass automatic collection messages now send their exact recipient, subject, body and
  attachment names to the designated shared approval mailbox before any dealership send.
  Only a sent reply from the connected Quick Pass Gmail account, in the matching message subject,
  with the exact first non-empty line `YES` or `NO` is accepted. Replies are checked by the hourly
  runner.
- `YES` authorizes only the saved preview fingerprint; a changed invoice balance, recipient,
  reminder stage or wording prevents sending. `NO` cancels. The Quick Pass in-app queue can cancel
  but cannot bypass email approval. Other business workspaces retain their own in-app approval
  process.
- If the Gmail mailbox cannot be verified, no approval request is sent and no dealership email is
  sent. The queue records the connection problem. The environment running the hourly job must have
  Google Mail connected as the approved mailbox.
- The additive migration resets Quick Pass approval notices for pending messages, routes approved
  but unattempted messages back to email approval, and moves potentially delivered old retries to
  review rather than sending them again. No production migration, live email, or publish was run.

## Focused verification

- Disposable database tests passed **12/12** across the Gmail reply parser and collections
  database lifecycle, including stale-balance rejection.
- App TypeScript typecheck and optimized build passed. Prisma schema validation, changed-file
  ESLint, Prettier and `git diff --check` passed.
- Browser coverage did not run: the first attempt found the managed preview still active; after
  pausing it, a second isolated attempt stopped during process startup with `ESRCH: No such
process`. No browser checks are counted as passing. The protected preview route redirects to
  sign-in in the unauthenticated screenshot, so its signed-in UI was not visually verified.
- The managed web workflow restarted successfully and reached Next.js compilation with no
  reported application error. The development database is separate from production.

# Owner-confirmed Georgia program and renewal regression — December 7, 2026 (preview only)

## Behavior and evidence

- Georgia filing rules now apply to the active station when either its GCAF connection is verified
  or an owner explicitly confirms Georgia in Business settings. The app does not infer a program
  from station name, address or number. A new nullable station field leaves existing choices
  unconfirmed. The preview development database contains no Cedar Lane business row, so no Cedar
  Lane record could be inspected; no Cedar Lane or production data was changed.
- The tracker links owners to that setting and explains why **File by** stays blank while program
  status is unconfirmed. A confirmed Georgia station shows the filing deadline 30 calendar days
  before expiration. The fixed date check confirms Jan 25, 2027 → Dec 26, 2026 and classifies the
  record as approaching 49 days before expiration using the 60-day default.
- Dashboard reads the active station’s authorization even without a GCAF provider connection. The
  isolated browser flow verified one “Needs attention” entry with the filing warning and the
  `/certification-renewals#station-authorization` link. Recording a complete application clears
  the warning but leaves the current expiration visible; confirming the renewed date preserves the
  previous cycle and calculates the next File by date.
- The Inspector certification regression is covered by a saved-Off policy read before and after a
  simulated settings reload while a station authorization date exists; it remains Off.
- No production data, live provider, email, payment or publish action was accessed. Preview-only
  schema migration is additive and does not set a program value.

## Focused verification

- Isolated browser run: `E2E_DIRECT=1 E2E_RENEWALS_ONLY=1 pnpm --filter @workspace/quick-pass-emissions-os test:e2e`
  passed **3/3** checks, including owner selection/persistence, 49-day Dashboard warning, filing
  submission, renewed-date history, permissions and responsive tracker layouts.
- Isolated unit tests: `business-features.test.ts` and `certification-renewals.test.ts` passed
  **13/13**.
- Isolated database lifecycle test: `georgia-renewal-database.test.ts` passed **1/1**.
- Isolated Dashboard database tests passed **10/10**.
- Typecheck, Prisma schema validation and targeted Prettier checks passed. Lint passed with zero
  errors and five existing warnings.
- The full app formatting check still flags seven unmodified files: `docs/SERVICE_SUPPORT.md`,
  `docs/staffing-alert.md`, `PHASE2.md`, `public/images/invoice-dealerships/SOURCES.md`,
  `ROLLOUT_REHEARSAL.md`, `src/app/(app)/security/doors/page.tsx` and `tsconfig.json`.
- A first non-isolated test command was malformed and ran the broad Vitest suite before the preview
  migration; it reported unrelated failures and is not counted as verification. A clean full-suite
  rerun remains open; this pass used the focused isolated suites above. Cedar Lane-specific
  verification remains open until that business is available in this preview environment.

# Georgia renewal filing deadlines — December 7, 2026 (preview only)

The work was tested with runner-owned synthetic station and inspector records in disposable
databases. No Cedar Lane business rows were read or changed. Production data, live emails, payments
and publishing were untouched.

## Changes verified

- Only the station verified as GCAF-connected receives Georgia rules. Its station authorization
  and inspector records show “File by” 30 calendar days before “Expires on.” Georgia warnings
  default to 60 days before expiration; earlier preferences remain possible, and later preferences
  cannot move the filing warning past the 30-day deadline. Other station workspaces retain their
  existing date behavior.
- The tracker distinguishes filing approaching, filing passed, application submitted and expired.
  An OWNER can record the complete application submission date. That clears the filing reminder
  without changing expiration; confirmation of a new expiration records the prior cycle and
  computes the next filing date.
- Missing dates remain in the tracker and do not create a separate Dashboard alert. Dashboard
  links directly to the applicable record and does not duplicate a reminder. Official GCAF station
  and inspector instructions are linked from the tracker.
- Compact rows and inline Edit remain intact, including desktop, phone, light and dark layouts.

## Focused verification

- `pnpm --filter @workspace/quick-pass-emissions-os run typecheck` passed.
- `pnpm --filter @workspace/quick-pass-emissions-os run lint` passed with zero errors and five
  existing warnings in the performance resize handle, dealer VIR service and invoice PDF files.
- Changed-file Prettier checks and `pnpm exec prisma validate --schema prisma/schema.prisma` passed.
- `pnpm --filter @workspace/quick-pass-emissions-os run test:isolated --tests=georgia-renewal-database.test.ts,certification-renewals.test.ts`
  passed **2 files / 5 tests**. The isolated database check verified owner-only submission,
  unchanged expiration, immediate filing-alert resolution, previous-cycle history and the next
  filing date.
- `pnpm --filter @workspace/quick-pass-emissions-os run test:isolated --tests=dashboard-database.test.ts`
  passed **10/10**.
- `E2E_DIRECT=1 E2E_RENEWALS_ONLY=1 pnpm --filter @workspace/quick-pass-emissions-os test:e2e`
  passed **3/3 browser workflows**. Samples covered an upcoming station deadline, upcoming and
  missed inspector deadlines, submitted-but-not-renewed, expired, renewed and missing dates. The
  run checked direct Dashboard links, no duplicate/missing-date reminders, the owner submission
  form, renewal history, manager restrictions, official links and desktop/phone light/dark layouts.
- `pnpm --filter @workspace/quick-pass-emissions-os run test:isolated --tests=phase5-database.test.ts`
  completed **22 tests: 14 passed, 8 unrelated failures**. Failures remain in retired Car Wash
  forecasting, two maintenance reminder checks, invoice numbering, a rental reminder-policy enum
  and a downtime boundary assertion. Renewal alert, history and permission checks passed; these
  unrelated failures were not changed.
- The managed Quick Pass web workflow restarted, verified persistent storage, applied its committed
  migrations, and reached Next.js “Ready.” The `/login` preview rendered without browser errors;
  authenticated tracker behavior was verified in the isolated browser suite above. A separate
  API Server scaffold emitted health-check 500s during workspace startup; it is outside this web
  app and was not changed.

# Preview business-feature boundaries — December 6, 2026

No production database, publish, invitation, email or payment was used. Cedar Lane behavior was
checked with isolated business fixtures; no saved Cedar Lane preview data was read or changed.

## Changes verified

- Daily Owner Email omits commission-eligibility and review metrics when Commissions is off while
  retaining general test counts.
- Operations Manager creation, task editing, filters and schedule proposals no longer offer Payroll
  when Payroll tracking is off. Server-side creation rejects new Payroll work. Existing Payroll
  tasks/templates are retained, recurring generation pauses, and re-enabling does not backfill the
  disabled interval.
- Certification & Renewals stays available with Inspector certification off. Station authorization
  records, reminders and dashboard alerts remain; only inspector records and reminders follow the
  Inspector certification toggle.
- Quick Pass's configured Payroll behavior remains enabled with its Monday schedule.

## Focused verification

- Focused UI/service Vitest checks passed **90/90** across six files, including Cedar Lane's
  disabled-feature defaults, commission-free branded reporting, Payroll area availability and
  the Certification & Renewals navigation rule.
- Isolated PostgreSQL checks covered retained Payroll history, blocked new Payroll tasks,
  disabled Payroll filters, no recurrence during the off period, no retroactive task backfill after
  re-enabling, and station authorization visibility/reminders with Inspector certification off.
  The relevant new checks passed. The two test files also reported **9 unrelated failures**
  among 57 tests: one supplied-vendor-count assertion and eight unrelated Phase 5 forecast,
  reminder, invoice, inventory, downtime and rental checks. They were left unchanged.
- A final manager-only isolated rerun passed **35/36**; the sole failure was that same unrelated
  vendor-count assertion. Both new Payroll history and no-backfill database checks passed.
- App typecheck passed. App ESLint passed with **zero errors and five existing warnings** in
  performance, dealership-VIR and invoice-PDF files. Changed-file Prettier and `git diff --check`
  passed.
- The managed `artifacts/quick-pass-emissions-os: web` workflow restarted successfully, verified
  storage ownership and reached Next.js “Ready.” The unauthenticated `/login` preview rendered
  without browser errors; signed-in Cedar Lane pages were not visually inspected.
- No production data, live invitations, email, payments or publishing were touched.

# Isolated business defaults — December 6, 2026 (preview only)

No production database, publish, provider credentials, live invitation, email or payment was
used. The checks ran against runner-owned disposable databases; the self-signup flow created
its new business inside one of those isolated databases. No persisted Cedar Lane preview
workspace was read or changed.

## Changes verified

- GCAF details now require the selected active station to match the registered station for the
  connected Quick Pass workspace. An unconnected business sees no station/analyzer identifiers,
  balance, order history, sender details or certificate email history. Manual refresh, scheduled
  refresh, alert activation and threshold configuration stop before a provider call when the
  business is unconnected.
- Staffing policies and employee selections are stored per business. An unconfigured business
  sees “Staffing alert not configured” and can select an active employee for its policy. The
  existing Quick Pass rule remains limited to Quick Pass. New workspaces do not inherit its
  Clinton reminder, payroll guide or owner-supplied vendor contacts; shared schedule text no
  longer names Quick Pass’s website or retired wash duties.
- Sign-in and signup use neutral Emissions OS branding and metadata. Camera and door pages use
  neutral disconnected copy; provider names and guidance are shown only when the business has
  the relevant connection. Certificate inventory, Emissions, Operations Manager and Reminder
  Policies have workspace-neutral titles and headings; the browser check also verifies the
  main-navigation label and that every rendered image has an `alt` attribute.
- This preview has no self-service provider-connection flow for a new business. Authorized
  owners are directed to business settings, where GCAF is explicitly shown as not connected;
  no provider credential or integration setup was attempted.

## Focused verification

- `pnpm --filter @workspace/quick-pass-emissions-os run test:isolated --tests=certificate-station-access-database.test.ts,certificate-portal.test.ts,certificate-actionable-alert.test.ts,certificate-refresh-source.test.ts,certificate-order-history.test.ts,dashboard.test.ts,low-volume-rules.test.ts,staffing-job.test.ts,reminder-policies-ui.test.ts`
  passed **9 files / 88 tests**. The database fixture covered a synthetic Cedar Lane workspace,
  a new unconnected workspace, a synthetic connected station and active-station mismatch,
  tenant-local staffing policy saves, hidden identifiers and blocked provider operations. No
  Cedar Lane persistent preview records were used.
- `pnpm --filter @workspace/quick-pass-emissions-os exec tsx scripts/onboarding-browser-check.ts --direct --public-signup-only`
  passed **35/35** checks, including actual public signup in a disposable database and the
  Certificate inventory, Emissions, Operations Manager, Reminder Policies, Camera Viewing and
  Door Access pages for both the new business and the synthetic Quick Pass owner. It verifies
  page titles/headings, navigation labels, image alt attributes, Quick Pass's internal brand and
  its station/analyzer view. GCAF credentials were blank; no live provider call was possible.
- `pnpm --filter @workspace/quick-pass-emissions-os exec tsx scripts/onboarding-browser-check.ts --direct --smoke`
  passed **33/33** invitation-to-branded-draft and manager-access checks. The synthetic invoice
  remained a draft; the runner confirmed nothing was sent and removed its disposable database,
  cache and sample VIR.
- `pnpm --filter @workspace/quick-pass-emissions-os run typecheck`: passed.
- `pnpm --filter @workspace/quick-pass-emissions-os run lint`: **0 errors, 5 existing warnings**
  in the performance resize handle, VIR service and invoice PDF. ESLint now ignores generated
  isolated Next caches.
- Changed-file Prettier checks passed. Workspace-wide `format:check` still reports nine
  unchanged baseline files: `docs/SERVICE_SUPPORT.md`, `docs/staffing-alert.md`, `PHASE2.md`,
  `public/images/invoice-dealerships/SOURCES.md`, `ROLLOUT_REHEARSAL.md`,
  `src/app/(app)/security/doors/page.tsx`, `src/components/shell.tsx`, and
  `src/modules/automation/overview.ts`, and `tsconfig.json`.
- No persistent Cedar Lane preview data was used. “Cedar Lane” checks used synthetic fixtures
  only, so the existing persistent test workspace remains unverified. The new-workspace signup
  and Quick Pass page checks were isolated; no live GCAF, Gmail, camera, door or payment call
  was made.
- The managed `artifacts/quick-pass-emissions-os: web` workflow restarted successfully, verified
  storage ownership, and reached Next.js “Ready.” Fresh proxied `/login` and `/signup` screenshots
  rendered with no browser errors (only React DevTools/HMR informational logs).

# Focused storage investigation — December 6, 2026 (preview only)

Started from `ce4aa62`. Only the two reproduced storage failures were investigated.
No application storage behavior, schema, production configuration, publishing or unrelated
failing suites were changed. The fixes are confined to the storage regression checks.

## Repeat-migration digest

- The original failing run reported four station records without a registered station and
  “Record ownership NOT verified.” The ownership backfill intentionally clears stale
  verification in that condition; it must continue to block creation of another business.
- A clean, focused run of the original storage scenarios passed **9/9** (storage database
  and configuration files), so this was not an unconditional migration mutation.
- A controlled regression then introduced one synthetic, unregistered `StationAuthorization`
  and a previously recorded verification timestamp. Field-level snapshots before/after
  `migrateDatabase` reported exactly:
  `[{"table":"Business","fields":["ownershipVerifiedAt"]}]`.
  The recorded timestamp became `NULL`. No other table or field changed, including business
  records, their timestamps, storage identity and migration history.
- Two digests of the same pre-migration database were equal. The post-migration digest
  differed because persisted **ownership-verification metadata really changed**, not because
  JSON aggregation or hashing was inconsistent. Replacing only that metadata field in the
  in-memory comparison reproduced the complete original snapshot.
- The no-op preservation test now reconciles fixture ownership **before** taking its baseline.
  A further migration through a fresh connection produced `Repeat migration changed fields: []`
  and an identical complete-table digest. No tables or fields were excluded from the digest.
  The additional regression explicitly checks the intentional invalidation rather than
  suppressing it or weakening the business-creation gate.

## Backup timeout and restore

The historical failed log reached both successful upgrade/backfill summaries; it did not
show a failed or unfinished `pg_dump`. Its only timeout evidence was Vitest's aggregate
30-second test limit, which covered baseline deployment of the entire migration history,
failed-backup rehearsal, successful backup/upgrade, and a second no-op migration.
That timeout did **not** reproduce in either focused run. The old log cannot identify a
more precise last awaited operation, so no historical PostgreSQL lock/stall is claimed.

The integration scenario now records stage durations, bounds its baseline Prisma subprocess
at 60 seconds, and has a scenario-specific 120-second budget. Other storage tests retain
their ordinary 30-second timeout. No timeout was removed, no storage assertion was relaxed,
and no backup implementation change was needed.

Final measured stages:

| Stage                       | Duration  |
| --------------------------- | --------- |
| Baseline schema preparation | 4,687 ms  |
| Reject missing backup tools | 7 ms      |
| Backup plus actual upgrade  | 2,907 ms  |
| No-op upgrade               | 2,887 ms  |
| Complete upgrade scenario   | 12,470 ms |
| Standalone `pg_dump`        | 197 ms    |
| Standalone `pg_restore`     | 2,421 ms  |

The complete scenario includes fixture creation, assertions and cleanup, not just the
listed deployment stages. There was no stalled backup/restore in this run.

The backup/restore check verified **143 tables and 71 rows**, including migration metadata
and retained sentinel records. Source and restored complete-table digests matched; the
source remained unchanged. Storage identity, the synthetic employee's retained profile
note and its attributable audit record were checked explicitly. The archive had mode
`0600`; same-database and nonempty-target restores were rejected. Missing tools blocked
the upgrade before creating `DataStore`, preserved the existing owner/profile, and left
no partial archive. A successful upgrade retained its records and a no-op rerun created
no duplicate backup.

## Commands and final result

Run from `artifacts/quick-pass-emissions-os`:

```sh
pnpm run test:isolated --tests=storage-database.test.ts,storage.test.ts
pnpm exec eslint tests/storage-database.test.ts
pnpm exec prettier --check tests/storage-database.test.ts VERIFICATION.md
pnpm run typecheck
git diff --check
```

Final focused result: **2 files / 10 tests passed, zero failed or skipped**, in 26.97 seconds.
Lint, formatting, TypeScript and diff checks passed. All three test databases (source,
upgrade rehearsal and restore destination) and private archives were removed by the
existing fixture/runner cleanup. Production and the normal preview business records were
not used as test data. No broader suite or browser matrix was rerun; the unrelated failures
reported in the prior section remain outside this pass.

# Invite-only business onboarding — December 6, 2026 (preview only)

Scope: finish the existing Phase 2 onboarding work without adding features or refactoring.
Production, publishing, live workspace invitations, email delivery and payments were not
authorized. All synthetic owner/manager invitations and invoice drafts used runner-owned,
disposable `quick_pass_verify_*_test` databases; the smoke runner disables live providers and
removes its database, isolated Next cache and sample VIR afterward.

## Functional coverage

- The earlier complete onboarding browser run passed **57/57 checks**: existing Quick Pass
  owner dashboard landing, solo owner setup, owner with staff/dealership billing, multi-location
  owner, saved answers/resume, station permissions, and desktop/phone in light/dark themes.
  The invitation-to-draft flow parsed a synthetic VIR through the real upload UI and produced
  a branded invoice PDF with the saved rate, prefix and check payee. Nothing was sent or paid.
- The final targeted smoke command is
  `pnpm exec tsx scripts/onboarding-browser-check.ts --direct --smoke`. It repeats only the
  billing-owner invitation → wizard → sample VIR → branded draft/PDF journey and the invited
  Manager's business heading/access check, rather than rerunning the unchanged broad matrix.
- The final heading uses the signed-in business name. Businesses without a connection see
  “Invoice email is not set up for this business yet” and can download their PDF; they do not
  see Quick Pass's sending controls or sender details. The unavailable panel's PDF link uses
  theme-aware contrast.

## Final checks and open failures

- Final targeted smoke: **27/27 passed**, including the business heading and email-unavailable
  display changed after the earlier complete run. Signed-in screenshot evidence was captured
  by the disposable runner under ignored `generated-artifacts/onboarding/`. No broader browser
  matrix was rerun during finalization.
- `pnpm run typecheck`: passed.
- `pnpm exec eslint . --ignore-pattern '.next*/**'`: passed with **zero errors, five existing
  warnings** (resize-handle ARIA, unused VIR destructuring, unused invoice-PDF index).
  Disposable/generated Next caches were excluded, not application source.
- Changed-file Prettier checks and `git diff --check`: passed.
  `pnpm exec prettier --check . '!**/.next*/**'` still reports six unchanged baseline files:
  `docs/SERVICE_SUPPORT.md`, `docs/staffing-alert.md`, `PHASE2.md`,
  `public/images/invoice-dealerships/SOURCES.md`, `ROLLOUT_REHEARSAL.md`, and `tsconfig.json`.
  They were not reformatted as unrelated cleanup.
- The already-running `pnpm run test:isolated` finished in **649.32 seconds**:
  **148 files passed, 20 files failed; 1,504 tests passed, 73 failed, 20 skipped**.
  Its disposable database was removed by the runner. This is **not a green full suite**.
- **Both intermittent storage tests reproduced** in that clean isolated run:
  `retains identity and all rows through repeat migrations and a new connection` failed
  its complete-table digest comparison; `backs up an existing release before upgrading
and stops the upgrade if its backup fails` exceeded the 30-second timeout.
  The other four storage tests passed. No business database was used for these tests;
  no storage/recovery implementation was changed to hide the failures.
- One directly related unit fixture lacked the new `business.findFirst` defaults lookup.
  Only that mock was corrected (no application behavior change).
  `pnpm exec vitest run tests/dealership-save.test.ts` then passed **8/8**.
  Its lint/format checks passed. The full 649-second suite was not rerun for a mock-only fix;
  the original totals above remain the result of that collected run.
- Other open failing files: certificate-station-access/workspace-isolation (fixture ownership
  gate and consequent skipped checks), chemical-monitoring, inspection-history, invoice
  send/resend, manager-workspace, marketing, page-read, payroll-presence, phase2-rules,
  phase3/4/5, record-link, station-portal, support and VIR-history. They were not repaired in
  this no-refactor finalization. Existing records/approval rules were not relaxed to make
  legacy scenarios pass, and the skipped tenancy tests are not counted as successful.
- The managed `artifacts/quick-pass-emissions-os: web` workflow restarted successfully,
  regenerated Prisma, verified the existing development storage identity and reported
  zero unowned/cross-business/unverified-station records with all 134 table guards.
  The proxied `/healthz` returned `{"status":"ok"}`. A fresh preview screenshot rendered the
  expected management sign-in page without browser errors. No production operation,
  publish, live invitation, email or payment was performed.

## Working answers and remaining setup

Business name/contact and branding configure the workspace and invoice issuer; stations
configure switching and Manager assignments; hours configure business days; test price
configures revenue estimates. Dealership rate, terms, tax and prefix configure billing,
including the optional first dealership and VIR-to-draft flow. Staff setup creates private
Manager invitations (business-wide records off by default) and inspector certification
records. License dates and reminder choices configure renewals/in-app policies. The check
payee is printed on the PDF; other counter payment choices are reference information.

GCAF, Georgia station data, Stripe, email, Google and doors still require separate approved
connections. GCAF supports one connected station per business; additional stations cannot
use certificate monitoring until independent connections are supported. Hours remain
business-level, not independently configurable by station. These are explicit setup limits,
not connected services. Production onboarding and publishing remain separately gated.

# Certification & Renewals — December 5, 2026

The new management-only Emissions view reuses employee certification dates and the existing
Certification policy. Additive station-authorization and renewal-history records retain prior dates,
owner/progress changes, the actor and time. Dashboard attention links directly to one matching
tracker row; starting renewal does not hide expiration, and confirming a new date reconciles the
in-app lifecycle immediately. Station authorization uses the current server-side station hash.
Existing email settings and employee certification reporting remain unchanged; no renewal email
sender or schedule was enabled.

Verification:

- Schema validation, app TypeScript, changed-file formatting, targeted lint and the webpack
  production build passed. Full lint has five unchanged warnings outside this feature.
  The workspace-wide typecheck remains blocked by existing Canvas component/Vite errors.
  Repository-wide formatting also reports unrelated baseline files; these were not reformatted.
- The 45 renewal-date/navigation unit checks passed.
- The final isolated Dashboard/automation selection applied the additive migrations, preserved
  existing payroll/invoice migration sentinels and passed 24 database tests without skips, including
  all new renewal lifecycle, permission, history, station-scope and Dashboard checks. Eight older
  automation scenarios still fail on retired wash/rental features or old invoice-number fixtures.
- The full non-database suite reported 1,063 passed, eight failed and 477 skipped (database suites
  require the isolated runner). Its failures are in unchanged payroll-presence, payroll-number,
  retired-role link and partial station-report tests; full-suite success is not claimed.
- The managed preview restarted with the existing storage identity and a clean startup. An
  unauthenticated preview capture reached the expected management sign-in boundary.
- All three targeted signed-in browser checks passed without skips on a runner-owned disposable
  database: current/due-soon/expired/missing-date rows, sort order, saved owner/progress after
  reload, expiration remaining visible during renewal, past-date entry for missing records,
  confirmed-date history and actor/time, Dashboard anchor links and resolved/duplicate alerts,
  station scope, and manager restrictions on privileged staff. Light/dark desktop (1440px) and
  phone (390px) layouts had no horizontal overflow; synthetic captures were visually inspected.
  Run `E2E_DIRECT=1 E2E_RENEWALS_ONLY=1 pnpm --filter @workspace/quick-pass-emissions-os test:e2e`.

No business fixtures were seeded, live email was not sent, and no deployment was initiated for
this change.

# Certificate alert emails and shared GCAF stock — December 5, 2026

## Reminder Policies load correction

The generic connection/permissions boundary masked React's “Element type is invalid” rendering
error. Database reads and the active owner checks succeeded. Reminder field wrappers now own
their native inputs/selects rather than cloning potentially deferred Server Component children.
Labels, input constraints, saved defaults, validation and server actions are preserved.

TypeScript, targeted ESLint, 21 focused UI checks and the production build passed. The two
isolated signed-in browser workflows passed without skips, covering existing validation/saves,
mobile/tablet pull refresh and 12 consecutive Reminder Policies loads with hydrated controls
and no invalid-element errors. Deferred option rendering has a streamed React regression test.
The earlier intermittent return-navigation failures were not assumed to be harmless transients.
No policy or alert opt-in in business data was changed, and no live email was sent.

## Mobile and tablet pull-to-refresh

The signed-in browser journey simulated a short pull (no reload), a pull away from the top
(no reload), and a release-length pull at the top on both 390px phone and 820px tablet widths.
The full page reloaded on release and returned to Reminder Policies. The gesture does not start
from form controls or while the navigation drawer is open. Build, TypeScript, ESLint and focused
UI tests passed; no data or email actions are tied to refreshing.

## Reminder Policies redesign verification

The owner/manager signed-in browser journey passed on disposable data, including desktop and
390px phone screenshots, owner-only access, saved frequency/email/policy values after reload,
inline validation, collapsed rows, setup links and no horizontal phone overflow. A before/after
snapshot confirmed that opening sections, changing drafts and rejected validation did not write
settings or create deliveries. The local email sink confirmed no sending from page visits or
draft edits; existing incident delivery and opt-out tests also passed.

Forty-two isolated certificate/Dashboard/owner-email database checks passed, including read-only,
owner-protected history pagination and last-check metadata. Presentation tests cover disabled,
setup-required and schedule-unverified states, accepted/failed delivery rendering and field
validation. Initial browser attempts found hidden streamed markup, browser-restored drafts,
action feedback and exact label matching issues; the final pass completed without skips.
One intermediate return navigation hit the page error boundary; the final full journey passed.
No real email was sent, no business opt-in was changed and no deployment was configured.

## Certificate email verification

The Gmail sender switch passed 34 focused MIME/UI/owner-email unit checks, 36 isolated
certificate/owner-email database checks, app TypeScript, ESLint (five pre-existing warnings),
changed-file formatting and the production build. A read-only profile request confirmed the
connected Quick Pass Gmail sender without sending email. The public HTTPS email app URL was
not configured in the preview environment, so enabling remains blocked until that value is set.
The signed-in UI was checked through static markup tests, not a new signed-in browser run;
the preview screenshot reached the existing login boundary. No live policy or recipient was
changed. The retained browser fixture now captures Gmail API sends locally as well as the
existing Resend owner-email sink; its full browser journey was not rerun for this switch.

The background schedule change passed the production build, TypeScript, ESLint and 41
isolated certificate/Dashboard/owner-email database checks. The signed-in owner/manager
browser journey passed using a local test email sink, restarted worker processes and a
mobile-width check; no real email was sent and nothing was published. The earlier forty focused
unit checks and separate twenty-five/fourteen database test groups below predate schedule
configuration.

The business-hours restriction passed 26 focused unit/UI checks and 24 isolated certificate
database checks, plus the app lint, TypeScript and production build. Tests cover weekday and
Saturday opening/closing boundaries, Sunday, recorded closures, and skipped refresh/email work
outside the allowed window. No live certificate count was refreshed for verification.

Use disposable storage and a synthetic provider only:

```sh
pnpm --filter @workspace/quick-pass-emissions-os test:isolated --tests=certificate-emails-database.test.ts,dashboard-database.test.ts,owner-email-database.test.ts
E2E_DIRECT=1 E2E_CERTIFICATE_EMAIL_ONLY=1 pnpm --filter @workspace/quick-pass-emissions-os test:e2e
```

The certificate database tests cover 124/86/two-day forecast in the daily email only,
86 and zero triggering one reorder delivery per recipient, concurrent evaluation/repeated
runs, a failed refresh inside the freshness window, after-hours deferral and next opening,
successful-refresh recovery between polls, recurrence, frozen-key retry after ambiguous
provider acceptance, opt-out, unauthorized recipients/roles, expired safe retry windows,
closures, DST and a never-verified stock grace window. A delayed-source test checks the
post-refresh clock rather than classifying a new reading against job-start time.

The one owned browser journey uses actual owner/manager sessions, the real server actions
and separate restarted jobs CLI processes, and a durable local Resend-compatible test sink that blocks
external networking. It checks policy persistence, the daily report preview, repeated and
recurring reorder/stale messages, no stale message for still-current failed refresh, zero
within an existing incident, opt-out, recipient identity, configurable schedule persistence,
the shared reorder threshold and mobile layout.
No business recipient or application opt-in is changed. Synthetic snapshots are not business
evidence and do not prove real provider configuration or inbox delivery. The scheduler and
live sending remain disabled/unprovisioned; no publication is part of these checks.

## Previous Dashboard attention checks

- Application production build and TypeScript compilation passed.
- 116 focused unit/rendering checks passed across certificate rules/history/refresh,
  navigation, Dashboard, owner-email rendering and payday dates.
- 10 disposable PostgreSQL checks passed across Dashboard and daily opening balances.
  Coverage includes shared GCAF balance/threshold, failure retention, unavailable stock,
  zero/recovery, overdue versus within-terms receivables, consolidated owner exceptions,
  duplicate source-task suppression and unchanged management authorization.
- Two signed-in browser journeys completed on a separately bound disposable-data server:
  all eight certificate states across Dashboard, Certificates and Operations; and invoice
  attention, the old owner URL, desktop/mobile navigation and existing role restrictions.
  The initial stock journey passed. Its companion invoice journey first stopped on an
  invalid synthetic invoice fixture; a focused continuation passed after using the existing
  invoice numbering and independent-approval requirements. No full-suite green result is
  claimed. Desktop and phone screenshots were saved under ignored generated artifacts.
- Changed feature files passed ESLint. A broader changed-file selection reported only two
  existing accessibility warnings on the unrelated Performance resize control.
- The normal managed preview restarted against its original storage and displayed sign-in
  without a browser error. Signed-in state checks used only the disposable instance.
- Temporary browser/database resources were removed. No deployment, real provider request,
  invoice delivery, payment or business-record mutation was performed.

## Broader legacy-test limitation

A broader Phase 5 selection remains non-green: eight older fixtures still assume retired
wash/rental behavior or obsolete invoice setup. The focused checks above pass; this change
does not re-enable those retired features to make the old fixtures pass.

## Cause and scope

Dashboard/Certificates read the scoped GCAF cache, while Owner Exceptions/Operations read
the independent local physical-stock ledger. That explained 130 versus unknown stock.
Current displays and certificate decisions now share the GCAF cache; physical/history rows,
archived summaries, official-portal ordering and existing permissions are preserved.
The existing five-minute cache lifetime defines freshness. No separate runout-warning
setting existed, so the warning window defaults to two days. Its order-history basis is
shown as a planning estimate, not measured consumption.

# Emissions-only operations — December 5, 2026

This supersedes the older multi-workspace behavior recorded below. Car Wash is retired
for every user, with no schema migration or removal of historical business records.

## Checks completed

- Production application build and TypeScript compilation passed.
- 103 focused checks passed across navigation, Dashboard, retirement boundaries, owner-email
  rendering, Stripe API/payment routes, invoice Payments view, payroll overview and certificate
  ordering.
- 45 isolated PostgreSQL checks passed: 5 emissions-retirement/preservation safeguards,
  33 existing Stripe payment checks and 7 Dashboard checks. Temporary databases were removed.
  The new cases cover retained wash rows, blocked wash writes, surviving analyzer/property
  maintenance, skipped wash recurrences/plans, suppressed old notifications, and queued
  pre-retirement owner email held for review without an outbound request or body rewrite.
- Changed application/scripts/test files passed lint and formatting checks.
- A signed-in disposable-data browser journey passed at desktop 1440×1000 and phone 390×844.
  Manager Dashboard remained the landing page; the full emissions navigation had no workspace
  selector or wash destinations. Emissions, Performance, Certificates, Invoices, Payments and
  Payroll opened through their existing entries. Operations Manager, Owner Exceptions,
  Equipment, Maintenance and Notifications excluded wash equipment and alerts while retaining
  analyzer service. A synthetic analyzer report saved and persisted after reload.
- Old wash/chemical/rental URLs and an old wash maintenance record displayed an explanatory
  retirement page linking to Manager Dashboard. Sensor management/ingestion POSTs returned 410.
  ADMIN could open Emissions and Payroll but was redirected away from owner-only Performance
  and Owner Exceptions. Legacy staff/bookkeeper sign-in attempts did not establish sessions.
- The disposable preview server, cache, database and private credentials were removed, shared
  TypeScript files restored, and the normal managed preview restarted against business storage.

## Boundaries and retained dependencies

No actual invoice emails, customer messages, payroll payments, Stripe charges or official
provider refreshes were sent. The synthetic invoice payment entry received a GET only.
Certificate/provider fixtures correctly displayed unconfigured/unavailable states; this does
not verify real provider availability. Production data was not modified or inspected.

Historical wash tables, immutable snapshots and internal historical readers remain. Exact old
mixed-purpose schedule defaults are projected into emissions wording without changing saved
history, custom notes or times. Independent tag renewal, shared property equipment and analyzer
vendor follow-ups remain supported.

Any owner email queued from a pre-retirement snapshot is held in REVIEW instead of sending
obsolete wash alerts or changing a frozen message/idempotency key. New emissions-scoped owner
reports use the existing delivery workflow. External sensor producers, if any remain configured,
now receive 410; they cannot create new events or alerts.

The test browser injected custom wrappers around native selects and reported the previously
documented recoverable hydration mismatch; the maintenance form still saved. Root/Canvas checks
and the entire legacy phase suite were not run as part of this app-focused verification.

## Historical verification: superseded workspace behavior

# Emissions and Car Wash workspaces — December 5, 2026

One login and the existing `/dashboard` landing remain in place. The route-derived
desktop/mobile switcher opens Manager Dashboard, Emissions and Car Wash. Original
record, billing, payment, payroll, email and bookmark URLs are retained. Shared
tools resolve to the manager workspace; nested Performance/payroll routes retain
Emissions ownership. Permissions remain server-enforced and owner Performance
does not become available to managers.

Car Wash and the manager home join existing open maintenance records, including
work awaiting review, with direct source links. Simple problem reporting records
explicit customer impact in the retained description and delegates to existing
audited ticket creation/resolution. It does not change bay availability or downtime
implicitly. Missing layout, unknown condition and legacy reports without customer
impact are labeled; no physical bays, wages or business balances are seeded.
Retired rental screens stay retired, and reminders/history are unchanged.

Verification:

- Application TypeScript, changed-file ESLint/Prettier, production build and
  whitespace checks passed. The ordinary managed preview was restored afterward.
- 96 focused unit/presentation checks passed across navigation, the manager home,
  simple problem reporting, certificate ordering, payroll overview, invoice Payments
  and Stripe API/payment routes. The final nested-route ownership additions also
  passed all 44 navigation checks.
- Isolated PostgreSQL run: 31 passed, one failed across the new Car Wash tests and
  existing Phase 3/dashboard suites. All four new checks passed: ticket persistence,
  no bay/downtime changes, existing resolution/history retention, equipment scope
  and rejection of legacy/deactivated identities. The unchanged preventative-job
  regression runs a future clock into scheduled payroll and fails its “Choose today
  or an earlier date” validation. No full-suite success is claimed.
- Browser verification used separate disposable databases and generated credentials,
  never business data. Owner sign-in/default landing, workspace switching, direct
  links, back/forward, a synthetic report/save/source record, owner versus manager
  visibility, owner-only direct-route rejection, anonymous rejection and both legacy
  role sign-in rejections were verified. Phone layouts at 390px and 320px had no
  document-level horizontal overflow. Existing tables scroll within their containers.
- Initial browser invoice/payroll failures were fixture gaps (an empty invoice
  snapshot and missing station identifier). A narrow follow-up with valid synthetic
  data verified the normal invoice list-to-detail entry, its existing secure-payment
  link and GET-only landing page, payroll via Review payroll, and the reused
  Performance/certificate missing-data states. No Stripe POST, provider refresh,
  invoice send or actual payment was tested or performed.
- Browser diagnostics include the development “script tag while rendering React”
  warning. The testing browser also wraps native selects before hydration, producing
  an instrumented-browser mismatch; submitted and saved values were still verified.
  No clean-console claim is made.
- A read-only development coverage check found no configured bays or open maintenance
  records. Production data was not inspected or modified, so that result is not a
  claim about published business coverage.

No schema migration is required. Publication remains separate from
committing/pushing the verified source.

# Removed monthly billing setup panel — December 1, 2026

- Removed the Monthly invoice drafts panel and its settings actions from Invoices and
  Dealerships. Removed panel-only styles and rendering tests.
- Automatic month separation in manual invoice creation and VIR imports is unchanged and
  requires no enablement. No invoice records, dates, statuses or payments were changed.

# Monthly billing scope correction — December 1, 2026

- Removed enable/pause behavior. Monthly preparation is the standing policy, initialized only by
  the independent worker, never by a page read. Settings still do not provision a scheduler.
- Manual service selections and VIR-created invoices split into distinct calendar-month drafts.
  Multiple-draft results expose each invoice or open the filtered draft list.
- Added an explicit owner-only unsent-draft correction with fresh version, delivery-history,
  Stripe-link, payment and audit guards. It preserves frozen contacts, rates, VINs and dates.
- Corrected only the reviewed Apex preview draft into September ($15), October ($15) and November
  ($30). Retained its original number on September and assigned new numbers to the other months.
  Verified every other pre-existing preview invoice and its lines remained byte-for-byte unchanged.
- Top Deals Automotive does not exist in the connected preview database. No dealer or invoice
  was guessed, created or changed for it. No existing invoice was returned to draft.
- Focused verification passed 90 distinct checks across 8 files (88-check suite followed by
  40 passing database checks after two more regressions were added). Typecheck and changed-file
  lint passed with no errors; two pre-existing unused-variable warnings remain in VIR service.
  Corrected a stale VIR PDF assertion: customer descriptions already intentionally omit internal
  test identifiers and retain VINs.
- Managed preview restarted cleanly. Anonymous screenshot of Dealerships correctly displayed
  the login page; protected controls were verified through static rendering and service tests,
  not a signed-in browser.
- No customer email, Stripe mutation, scheduler provisioning or production deployment performed.

# Monthly dealership invoice drafts — December 1, 2026

- Added owner-enabled previous-calendar-month draft preparation on the first weekday excluding
  observed U.S. federal holidays, due at 9 AM Eastern. Drafts require review and confirmed sending.
- Calendar-month labels appear in invoice lists/details, PDF service period and invoice accounting
  CSV. Existing invoices, due dates, payment links, emails and source records were not rewritten.
- Atomic monthly preparation identities and existing finance locks prevent repeat/concurrent
  allocations. Empty months create no invoice; per-dealership failures remain retryable. VINs,
  historical service rates and normal invoice snapshots are retained. Monthly drafts support
  up to 5,000 services; ordinary manual selection retains its 100-service limit.
- 77 focused tests passed across ten files, including eight real disposable-PostgreSQL monthly
  preparation tests, calendar/holiday/DST boundaries, rendering, scheduler authentication, PDF
  text, invoice lifecycle and exact-money regressions. The additive migration preserved existing
  sentinel payroll/invoice/payment history and left historical billing months null.
- App TypeScript passed. Changed-file ESLint passed with one pre-existing unused-index warning
  in invoice PDF rendering. Whitespace checks passed.
- Managed preview restarted and verified persistent storage. Screenshot reached the working
  sign-in page; the protected monthly controls were verified through rendering tests, not a
  signed-in browser session. Sign-in emitted a RememberLoginEmail hydration warning unrelated
  to these changes.
- The setting starts disabled. No real dealership drafts were generated, no emails or Stripe
  requests were sent, and no production configuration was changed. The independent job/CLI and
  dedicated authenticated draft-only endpoint are available; persistent scheduler provisioning
  and production activation have **not** been performed. See MONTHLY_INVOICES.md.

# Payroll calendar width — December 1, 2026

- Expanded the date calendar to fill the available width in Employee pay overview, removing the
  large unused area beside it.
- Isolated signed-in browser test verified the calendar fills the desktop and mobile filter area
  and the selected-date PDF still downloads. TypeScript, changed-file ESLint and whitespace checks
  passed.

# Removed payroll exclusion controls — December 1, 2026

- Removed the exclude/include panel and its explanatory copy from the payroll adjustments screen.
  Existing payroll-exclusion records and calculations remain unchanged.
- Payroll pay/commission adjustment browser workflow passed, along with payroll summary rendering,
  TypeScript, changed-file ESLint and whitespace checks.

# Payroll overview pagination summary — December 1, 2026

- Removed the employee count, page count and page-size sentence from the overview. Employee
  previous/next navigation remains available when multiple pages exist.
- Seven payroll summary tests, TypeScript, changed-file ESLint and whitespace checks passed.

# Payroll PDF button placement — December 1, 2026

- Removed the PDF card beside the date calendar. The owner-only Download PDF button now shares
  the Employee pay overview heading row and submits the selected dates through the same filter form.
- Six summary rendering tests and one isolated signed-in browser test passed. The browser check
  verified button alignment on desktop and mobile and confirmed the download still works.
- App TypeScript, changed-file ESLint and whitespace checks passed. Existing calendar spacing,
  saved report data and payroll calculations were unchanged.

# Payroll PDF alignment — December 1, 2026

- Aligned the pay-week highlight to the report margins, with separate space for the generated date.
- Used shared row boundaries and padded text baselines for the daily table so employee separators
  fall between rows, not through names or values. Added spacing before the closing note.
- Six focused PDF/timing tests passed, including a three-page geometry regression for row borders
  and highlight placement. Visually inspected all three rendered pages using synthetic employees.
- App TypeScript and changed-file ESLint passed. No payroll values or saved business data changed.

# Test-activity payroll attendance — December 1, 2026

The owner authorized missing or zero employee tests to mean absent, unpaid and not worked
across payroll calculations, and requested recalculating saved weekly PDFs. Any physical
inspection, including a free retest, still establishes a full paid day. Sundays without
testing remain closed rather than absent. Manual presence cannot create pay without tests.

New payroll drafts derive paid days from approved employee testing activity, using configured
daily pay equivalents rather than entered worked minutes or paid days. Fixed-period amounts
cannot be silently prorated. Old unapproved calculation versions must be returned and
regenerated before approval; approved history and exports are unchanged.

Saved PDF downloads recalculate using saved daily evidence without modifying approved payroll,
rewriting the original source snapshot or resending earlier emails. Legacy email attempts
cannot reuse an existing provider retry key with changed PDF content.

Verification:

- 81 focused tests passed across ten files: payroll presence/overview/summary/calculations,
  report timing/PDF conversion, physical test evidence, payroll/source approvals, report
  authorization/persistence, station integration and business dashboard calculations.
- Database tests used disposable `_test` databases; no business records were modified.
- App TypeScript and ESLint passed. Full app lint retained five unrelated warnings.
- Webpack production build passed using an unreachable build-only database.
- Managed preview restarted cleanly; the sign-in page rendered without browser errors.
- No production data write, outbound email, wage payment or deployment was performed.

# Weekly report layout and wording — December 1, 2026

Highlighted the pay-week range in the report page and PDF. Removed the estimate-only attendance
banner and the partial-gross footnote, including its dangling marker. Reworded absent-day labels
to use “no test activity.”

- 11 focused PDF and payroll presence tests passed, including extracted PDF text checks.
- App TypeScript, changed-file ESLint and whitespace checks passed.
- A broader Vitest invocation unintentionally ran the full suite; eight tests failed across four
  files. Those failures were outside the focused report and PDF checks and are not represented as
  passing.

# Daily payroll report table — December 1, 2026

Replaced the PDF's run-on daily detail lines with a paginated table showing employee, date,
presence and source, employee tests, shop cars, base, commission and total. Added full cell
borders and stronger dividers between employees.

- Four weekly payroll report tests passed, including PDF text extraction of table headers and
  employee rows.
- App TypeScript, changed-file ESLint and whitespace checks passed.

# Date-selected payroll PDFs — December 1, 2026

Moved PDF downloads onto Payroll & commissions. The selected calendar dates now feed an owner-only
download route that builds a PDF without saving a weekly report; non-Monday–Sunday ranges are
labeled with their full dates. Selected dates and apply controls sit below the calendar, with the
download action in the adjacent desktop space and below the controls on smaller screens. Removed
the two requested explanatory payroll messages. The old reports page redirects to Payroll.

- 11 focused calendar/summary and PDF tests passed.
- Five isolated report database tests passed, including selected-range PDF generation with no
  saved-report row and denial for a manager account.
- One isolated signed-in browser test passed: owner download, desktop and mobile layout placement,
  old-page redirect, and no download button for managers.
- App TypeScript, changed-file ESLint and whitespace checks passed.
- Generated PDF range downloads are read-only; saved report data and scheduled generation remain
  unchanged.

# Presence-based employee pay and Monday payout — November 30, 2026

Employee pay overview now defaults to the previous completed Monday–Sunday, with the
following Monday labeled as payout day. Physical testing establishes a full paid day,
including free-only retests. Zero or missing testing evidence remains unconfirmed rather
than becoming an absence. Daily base uses the employee's effective-dated daily equivalent.
Commission uses Performance's counted shop cars above 50 at $1 each, only on present days.
The page shows selected-date attendance/base/commission and a separate gross weekly payout
subtotal, explicitly labeled partial when source or attendance data is missing.

Owners/managers can expand daily attendance and save present/absent/evidence-based
corrections with reasons. Corrections use append-only PostgreSQL audit records and reject
stale edits. Managers receive server-side cached evidence for payroll, not station setup
or provider-refresh access. Existing approved payroll, compensation arrangements and
financial payment records are unchanged. No schema migration or wage payment was added.

- **58 tests passed across seven payroll/Performance files**, covering daily presence,
  free-only inspections, scheduled-shift exclusion, shop commission, missing coverage,
  Sunday closure, Monday/year-boundary dates, correction persistence contracts, current
  role restrictions, stale edits and save response behavior.
- Production build/TypeScript, changed-file ESLint and whitespace checks passed.
- Signed-in browser verification used an owned synthetic employee: present, absent and
  restore-to-evidence changes persisted after reload and changed the daily/weekly totals.
  The first pass found a save button held pending by layout-wide revalidation; the fix
  returns the committed correction first and refreshes totals separately. A focused
  follow-up confirmed visible save feedback, immediate row updates and refreshed totals.
- Direct verification confirmed all five synthetic correction reasons and their linked
  history; owned fixture records/accounts were removed afterward. No real employee was edited.
- Browser tooling injected custom select markup into the existing hidden Pay setup form,
  producing a hydration warning; this did not block the verified attendance journey.
- This is gross pay preparation, not an assertion that wages were sent or a payroll/tax calculation.

# Personal Summary shows the narrative only — December 1, 2026

Simplified the Personal Summary display to show its date range and saved performance-review
narrative without the task-by-task or spending breakdown. Copy and Print / PDF now contain only
the current saved narrative and are unavailable until one is saved. Task, reopening and expense
records remain stored and continue to support drafting; the separate Expenses workspace is
unchanged.

- **49 personal-workspace tests passed across 10 files**, including rendering checks that confirm
  task titles, completion notes, reopened items and spending details do not appear in Personal
  Summary.
- TypeScript, changed-file ESLint, Prettier and whitespace checks passed. No schema or API changes.
- The signed-in summary screen remains behind authentication; the preview check showed the
  existing sign-in page without attempting to sign in.

# Editable biweekly performance narratives — December 1, 2026

Added an optional first-person narrative to saved Notes & Tasks summaries. Drafting is
on demand only, uses the existing Replit OpenAI integration, and reads completed tasks,
in-progress tasks and current reviewed completion wording. Not-started tasks are excluded.
The narrative is editable and is saved only after the user approves it. Existing task,
reopening and spending details remain stored for evidence and in their respective workspace
records. Refreshing source tasks marks older prose stale rather than presenting it as current;
automatic summary generation remains AI-free.
No schema migration or new dependency was added.

- **47 personal-workspace tests passed across 9 files**. Coverage includes evidence date/status
  boundaries, unstarted-task exclusion, private summary ownership, output validation, revision
  conflicts, stale narrative handling and origin/authentication checks.
- TypeScript, changed-file ESLint and Prettier checks, whitespace validation and the
  **production build passed**. The build includes `/api/personal/summary-narrative`.
- The app restarted successfully. A preview of `/notes` showed the existing sign-in page, as
  expected; the signed-in narrative editor was not browser-visually verified.
- No AI request was made during verification. AI drafting remains an explicit user action and
  uses credits; scheduled task summaries do not call the model.

# Chemical Level Monitoring — October 21, 2026

Pulled shared main first from `c24cde0` to `e3fc80f`. Added the Chemical Level Monitoring
panel inside the existing Chemicals area, a strict app-owned normalized ingestion contract,
revocable per-sensor hashed credentials, persistent events/incidents, existing refill tasks
and in-app notifications, owner-reported refill provenance and isolated synthetic tests.
The requested four illustrated 5-gallon demo containers are presentation-only; actual readings
never convert a binary sensing point into a percentage or gallons remaining. Existing stock,
payroll, financial and unrelated automation systems remain separate. See
[CHEMICAL_LEVEL_MONITORING.md](CHEMICAL_LEVEL_MONITORING.md) for setup, security, ordering,
retention and exact external acceptance steps.

- **19 focused chemical-monitoring unit/database checks passed** in the final full run;
  the initial focused run passed 18 before adding the archived-chemical deactivation case.
  Tests cover current role/station permissions, strict JSON/byte limits, invalid/revoked/
  rotated credentials, inactive/mismatched sensors, concurrent Low reports, event identity
  conflicts, duplicate/out-of-order/untimed/future messages, Low/restored/fault behavior,
  manual-refill fences/provenance, independent task completion, warning/task deduplication,
  synthetic isolation, persistence/pagination, heartbeat/freshness and measured-ledger separation.
- **Both isolated chemical-monitoring browser workflows passed, no skips.** They exercised
  registration/reload, one-time credential creation/rotation, rejected old credentials,
  protected synthetic tests, normalized fixture delivery through the public HTTP receiver,
  duplicate Low events, manual refill/newer Low/recovery, owner/manager/anonymous/origin
  boundaries and desktop/phone fit in both Actual and Demo modes. The SVG previews were
  inspected. API events in this run were owned fixtures, not physical device evidence.
  The strict default browser manifest retains prior workflows and adds the two new tests
  (45 total); the full browser suite was not run. A stale hard-coded manifest count was
  corrected from 43 to 45; missing/failed/skipped workflows still fail its completion guard.
- **Full isolated unit/database suite: 986 passed, 11 failed across 98 files (997 tests),
  no skips.** All 11 failures reproduce unchanged on an archive of pulled commit `e3fc80f`
  before this implementation (50 passed/11 failed across the three affected files).
  Seven failures are old inspection-history expectations for unique paid vehicle matching,
  payment/retest exclusion/enrichment and period/station boundaries; three are old portal
  tests expecting incomplete VIN rows to be dropped; one is the old VIR paid-classification
  expectation. Those production modules/tests were not changed by this task. The broader
  suite is therefore **not green**; these baseline failures are explicitly unresolved.
- **TypeScript, ESLint and the production webpack build passed.** The build used an unreachable
  build-only database and synthetic auth settings, without business migrations or deployment.
  All 82 build-trace manifests were checked: zero references to private verification directories.
  Generated Next paths were restored. Changed-file formatting and whitespace checks pass;
  repository format:check still reports **39 untouched baseline files**. No dependencies were
  added; no dependency audit was rerun for this source-only change.
- Additive migration `202610210001_chemical_level_monitoring` passed isolated upgrade checks,
  preserving approved payroll/invoice and signed reversal sentinels. Sensor events do not
  post chemical movements, financial entries, commissions or payroll. No real business
  records were reset, seeded or modified. Existing owner emails and automation jobs were
  not changed; no external email/text delivery or new worker was configured.
- **Proteus transport compatibility: unresolved. Real device event: unverified. Deployment:
  not performed.** Official product, Home Assistant and webhook guides were reviewed through
  official indexed documentation; direct article fetches returned 403. They do not verify
  this exact non-contact unit's authenticated HTTPS/header/body capabilities. No native
  payload adapter was invented. The panel shows an explicit endpoint placeholder and a
  bridge requirement if direct delivery cannot satisfy the contract; no bridge, subscription
  or extra hardware was silently introduced. Registration and tests do not claim Connected.

# VIR-derived history — October 18, 2026

Pulled shared main first, fast-forwarding `6aad6ff` to `dd2808c`. Reused the existing station
VIR Reprint/export reader. Added the **Retrieve historical VIRs** shortcut in Performance's
refresh toolbar, 24-month defaults, authorized portal-only station selection, encrypted original
source retention/downloads, incremental collection during ordinary refreshes and bounded
foreground extraction. The history API no longer accepts uploads. Legacy source data remains
stored, with a separate provenance flag; it cannot supply VIR identities or plate associations.
Both paid and free known retests are excluded from the returning rate. Unknown payment/retest
classification is not inferred from a VIR. See [INSPECTION_HISTORY.md](INSPECTION_HISTORY.md).

- **Full isolated suite: 884 tests across 88 files passed, no skips.** A final focused rerun
  passed **84 tests across five files** after source-review/status refinements. Coverage includes
  all-page export reconciliation/truncation, immutable source retention, source ID/fingerprint
  duplication, interrupted/resumed extraction, concurrent tabs, fresh actor/station permissions,
  oversized-window splitting, OCR uncertainty, conflicting VINs, plate changes/state fallback,
  known retests, unknown classifications, missing months, legacy-source exclusion, incremental
  refresh and retained history beyond two years. Existing payroll, financial, certificate and
  unrelated automation regressions passed in the full suite. The initial full run found a new
  test's incorrect assumption of empty finance tables; it now compares before/after counts.
- **Two isolated history browser workflows passed, no skips**, using an explicitly guarded
  synthetic portal transport. They exercise portal-only job creation, 26 rows spanning a
  three-page provider total, pause/reload/resume at row 25, partial identifier extraction,
  original-source plain-text downloads, report refresh after extraction, retired-upload
  rejection, owner/manager/anonymous/origin permissions, the Performance refresh shortcut,
  and desktop/phone fit. Viewport screenshots were inspected. This does not establish live
  portal availability. The broader browser suite was not rerun; earlier unrelated failures
  recorded below remain unresolved. The strict workflow manifest was preserved.
- **TypeScript, ESLint and production webpack build passed.** The build used an unreachable
  build-only database URL and did not migrate business data. **80 build-trace manifests**
  contained zero paths into private verification directories. Generated Next paths were
  restored. Changed-file formatting/whitespace checks pass; whole-repository format:check
  reports **42 untouched baseline files**. No dependencies were added or dependency audit rerun.
- Additive migration `202610180001_vir_history` passed isolated upgrade checks while preserving
  approved payroll/invoice and signed reversal sentinels. Old imports, rows and decisions are
  retained. No real business database, scheduler, payroll approval, certificate balance or
  financial posting was changed.
- **Live authorization/older retrieval/matching: not verified.** GA station credentials are
  absent locally. Synthetic older/current matching proves the code path, not real retention.
  The observed bulk report lacks payment/retest classifications, plate state and stable IDs;
  no OCR or individual PDF reader exists here. Real two-year availability, source limits and
  completed/paid classification remain external acceptance checks. **Not deployed.**

# Operations Manager workspace — October 17, 2026

Pulled shared `main` first (already current at `becd9eb`). Added the management-only Operations manager overview, enriched existing responsibilities, delegated completion review, configurable personal availability and saved preview/approved schedules. Reused certificates, chemicals, payroll, maintenance, vendors, invoices, rentals, financial reporting and marketing. Added general-supply purchase stages, non-posting payment/deposit evidence, and explicit owner-approved eligibility/minimum-price policies on existing promotions. See [OPERATIONS_MANAGER.md](OPERATIONS_MANAGER.md) for setup and exact scope.

- **Full isolated unit/database suite: 87 files, 865 tests passed, no skips.** Final follow-up reruns after generation-audit and promotion-state refinements: **all 64 focused manager/marketing tests passed**, no skips. Coverage includes fresh-role/deactivation locking, recurring duplication and extended-absence catch-up, stale edits, dependencies/cycles/checklists, independent completion review, schedule conflicts/approval/availability, Eastern/DST boundaries, stock triggers, receipt duplication, old-order/transaction pagination, bank limits, payroll-period deduplication, financial separation and promotion approval/lifetime/price floors. A stale sidebar test now preserves the accessible logo while checking removal of the secondary identity pane. The cancellation test now reviews through today's date instead of expecting a later cancellation to change an earlier historical report.
- **Both new isolated browser workflows passed, no skips**, using synthetic fixture records. They cover create/save/reopen/checklist/completion, review by another manager, personal availability and approved schedule persistence, supply-to-task creation, owner/admin/anonymous/legacy access, and desktop/phone document fit. Screenshots were inspected; the phone capture uses a normal viewport after scrolling to priorities, avoiding the browser's repeated fixed-header artifacts in tall stitched captures. These previews are not live business data.
- **Broader browser verification is not green.** The extra 11-scenario manager/operations/marketing/Phases 2–5 selection reported **4 passing and 7 failing** scenarios. Failures were: operations' expected Dashboard demonstration banner and global Tasks navigation link; Phase 2's removed certificate-settings form; Phase 3 vendor save-success expectation; Phase 4 dealership save-success expectation; Phase 5's certification-policy controls and fixed reminder count. These flows include older selectors/fixture assumptions against the current screens; vendor/dealership save failures were not fully diagnosed. No claim is made that the complete browser suite passes. The default strict manifest retains all prior suites and now includes the two manager scenarios (43 total); it was not run in full. `E2E_MANAGER_REGRESSION=1` preserves the reproducible broader selection.
- **TypeScript, ESLint and the final production webpack build passed.** Production build used an unreachable build-only database and synthetic authentication configuration; protected Operations routes remain dynamic. All **79** build-trace manifests were checked: **zero references to the private verification directories**. Generated Next environment paths were restored after the build.
- **Changed-file formatting and whitespace checks passed.** Repository `format:check` still reports **41 untouched baseline files**; no whole-repository formatting claim is made. No dependencies were added. No dependency audit was rerun for this source-only change.
- Additive migration `202610170002_manager_workspace` passed isolated upgrade/migration checks while preserving approved payroll/invoice and signed receipt/reversal sentinels. Only runner-created temporary databases were migrated/truncated; each was removed. No business database was reset, seeded or migrated.
- Manager generation is explicitly access-driven, bounded and audited, with a persistent per-template cursor and unique template/date protection. No new scheduled deployment, subscription, browser timer or always-on worker was provisioned. Original independent jobs remain for their original duties/reminders; they do not generate incomplete manager snapshots. No unattended manager occurrence generation was live-verified.

**Remaining owner configuration / unsupported actions:** personal availability, task ownership/deadlines, stock counts/units/reorder levels, missing vendor phones/matches, bank remote-deposit limits, dealer billing responsibilities/terms, rental terms, marketing dates/budgets/eligibility and the pay-guide conflicts. Grass-cutting compensation remains reference-only pending verified rules; no assumed supplement or separate grass payment is created. Existing approved payroll logic stays authoritative. Promotions currently redeem only in the existing evidenced single-emissions dealership-service workflow; no tag-renewal/carwash prices or payment flow is invented. Payment/deposit records are external evidence, independently reconciled, not bank transfers or ledger postings. No live integration, purchase, ACH, customer/vendor message, public-site change, production migration or deployment was performed.

# Historical inspections and returning vehicles — October 17, 2026

Implemented owner-only two-year historical import scopes on existing canonical inspection records, with persistent monthly/subdivided windows, Start/Pause/Resume foreground batches, token-fenced recovery, shared station export cooldowns, bounded retries/Retry-After, encrypted original evidence, conservative duplicate/conflict handling, additive missing-status enrichment and source/canonical total reconciliation. Returning-vehicle reporting shares Performance dates/employee focus and separately exposes unknown statuses, unmatched records and incomplete coverage. See [INSPECTION_HISTORY.md](INSPECTION_HISTORY.md) for exact operation and external data requirements.

- **All 37 new unit/database tests passed**, with no skips, covering authorization and deactivation races, station isolation, 25-row checkpoints and resume, duplicate imports, existing-record reuse, normalized ambiguous identifiers, plate conflicts, payment/retest exclusions, period deduplication, Eastern/UTC boundaries, missing and conflicting totals, preserved rejection decisions, smaller-window recovery, five-attempt retry bounds, provider Retry-After, shared cooldowns, saved-job pagination, encrypted evidence/enrichment and unchanged operational/financial ledgers.
- **Two isolated browser workflows passed**, no skips. Owners created/uploaded/started an import, paused/reopened/resumed it, reviewed partial errors and a synthetic 50% returning rate, and used desktop/phone layouts without document overflow. Managers, anonymous users and cross-origin requests were rejected. Captures use only synthetic fixture data. The default browser manifest now includes these workflows and its strict coverage guard was updated; a full default browser run was not repeated.
- Full isolated suite: **818 passed, 2 failed, none skipped** across 85 files. Remaining existing assertions are `account-ui.test.ts` rejecting the unchanged logo's accessible brand label and `marketing-database.test.ts` expecting a cancelled redemption where the current report returns RECORDED. No overall green-suite claim is made. The new portal retry-error mock and the expanded browser-count guard were updated and pass.
- TypeScript, ESLint, whitespace checks and the **production webpack build passed**. The build used an unreachable build-only database and synthetic authentication configuration. Database migration verification retained existing approved payroll, invoice and receipt/reversal sentinels. Only runner-created temporary databases were migrated/truncated and removed.
- Changed files are formatted. Repository-wide `format:check` still reports **42 untouched baseline files**; that limitation is separate from changed-file formatting success. No dependency changes were required.
- The importer is absent from unrelated automation enqueue/worker paths. No Replit schedule, paid scheduling service or history worker was created. Processing does not continue after a response; the open, explicitly started screen requests subsequent bounded batches.

**Not live-verified or deployed:** no real two-year collection, provider retention/completeness guarantee, real payment/retest supplementation or production migration/deployment was performed. The original provider export omits payment/retest status and stable IDs, so it can supply inspection history while the paid returning rate remains Insufficient data. Missing facts are not synthesized. That older release supported file ingestion; its upload UI/API are retired by the October 18 VIR workflow above. Source/setup and immutable-record conflicts remain explicit owner review tasks. Preserve the existing stable BETTER_AUTH_SECRET for encrypted source evidence across builds.

# Quick Pass website theme alignment — October 17, 2026

Updated the existing Quick Pass Emissions OS theme to match the verified public-site navy and
blue palette, with neutral white/off-white working surfaces, blue-gray panels, charcoal text,
and subtle borders. Light and dark modes share the revised tokens; login and Performance
styling now follow the app palette while semantic success, warning and error colors remain
distinct. Added self-hosted Barlow Condensed 700 for major headings only; body, controls,
financial values and dense content retain the existing system typography. Authentication,
routes, data, calculations and business workflows were not changed.

- **Theme browser workflow passed, no skips**, using runner-owned synthetic records. It covered
  the main navigation pages in light/dark mode at desktop, tablet and phone sizes, plus keyboard
  forms, dialogs and responsive navigation. **Login browser workflow passed, no skips**, covering
  desktop/tablet/mobile, keyboard access, error states and the native management sign-in.
  The E2E browser ran in its supported direct mode after the proxied session setup could not
  complete. Screenshots are synthetic; no production business records or credentials were used.
- **Isolated unit/database suite: 82 files and 782 tests passed; one test failed.** The unrelated
  failure is `tests/marketing-database.test.ts`, where a cancellation assertion received
  `RECORDED` instead of `CANCELLED`. The theme changes do not touch that module or test.
- TypeScript, ESLint, changed-file Prettier, whitespace checks and the optimized production
  build passed. The build used an unreachable database URL and did not query business data.
  Repository-wide formatting still reports 45 untouched baseline files; it is not an
  all-clean formatting result.
- Remaining non-brand colors are an explicit semantic allowlist: success and meaningful green
  chart data, warning/pending and payday-urgency states (amber/orange), error/critical states
  (red), and informational/report/chart-series distinctions (blue, violet and neutral). The
  status text and icon/color combinations remain intact in both themes. The owner-email renderer
  keeps its existing document palette because downloadable document and email branding are
  outside this task.
- The normal preview restarted and shows the existing sign-in page; no sign-in was attempted.
  An earlier screenshot capture reported a hydration warning for an injected
  `caret-color: transparent` input style (no matching rule exists in app source); it was not
  reproduced in the final desktop/mobile captures. `/favicon.ico` still returns 404. The
  synthetic-fixture browser workflows passed; those screenshots cover signed-in screens without
  exposing business data.
- The public website reference was reconfirmed against its verified navy/blue palette. No
  database schema, business data, authentication behavior, public website or deployment was
  changed. The normal app preview remains behind its existing sign-in.
- The supplied transparent logo is now used in the login brand panel and expanded sidebar; the
  collapsed sidebar retains its compact checkmark. Browser checks verified both image loads and
  the collapsed fallback after the update.
- The login photo now uses a crop of the supplied Option 1 building only, excluding the right-side
  legend and the lower alternatives. The old overlaid caption was removed; the cropped image is
  visible on desktop, tablet and phone.

# Daily owner email — October 12, 2026

Pulled shared main through `bebea19` before implementation. The owner confirmed **6:30 PM Eastern
for the current day**. Added owner-only recipient configuration, live preview, saved dated reports,
HTML/plaintext email, PostgreSQL outbox/retry state and 15-row delivery history. The independent
jobs runner uses the existing protected business snapshot calculations and current owner checks.
Additive migration: `202610120005_owner_email`; no business database reset or migration was run.

- **597 unit/database tests passed in 71 files, none skipped**, using the owned isolated runner.
  New coverage verifies current-day timing and DST, owner-only configuration/reads/recipients,
  concurrent triggers, persistent frozen reports, timeout/permanent-error retry, stale claims,
  recipient removal/pause/deactivation/demotion/address changes, a real queued personnel-lock
  transaction, bounded backlog retention, 15-row pagination and provider idempotency reuse.
  Upgrade sentinels retained approved payroll, invoices and signed reversals.
- **Two focused owner email browser workflows passed, none skipped**, with
  `E2E_OWNER_EMAIL_ONLY=1`: owner preview/recipient save/reopen and manager denial of settings and
  saved reports. Native management login and unrelated-origin rejection passed preflight. The
  default browser manifest now requires 29 checks; the broader suite was not rerun.
- Typecheck, ESLint, changed-file Prettier, Prisma formatting, whitespace checks and the production
  build passed. The build used an unreachable database URL; 63 trace manifests contained no
  private verification/environment references. Repository-wide formatting still reports 46
  untouched files; it is not an all-clean formatting result.
- Email credentials were absent. Sending remains paused until a verified Resend sender, API key,
  HTTPS app origin and selected owner recipients are configured. Provider sends were mocked in
  isolated tests; no real email, inbox receipt, deployment or persistent scheduler was verified.
  Provider acceptance is distinct from delivery. Independent five-minute trigger setup and
  recovery instructions are in [OWNER_DAILY_EMAIL.md](OWNER_DAILY_EMAIL.md).
- The business database and secrets were not used for fixtures or build queries. Runner-owned
  databases, browser sessions and browser build caches were removed after verification.

# Inline street-address suggestions — October 12, 2026

Pulled shared main through `3f6c723`. Removed the separate Find an address input. Typing directly
into Street address now requests suggestions; selecting one fills street, city, state and ZIP.
Apartment/suite preservation, manual saving, source labels and server provenance checks remain.
Legacy multiline addresses retain their original line breaks. Escape dismisses suggestions
without closing the new add-record dialog, and Enter selects without submitting the form.

- **578 unit/database tests passed, none skipped, in 69 files** using the owned isolated runner.
- **Three focused address browser workflows passed, none skipped** across employees, dealerships
  and vendors: direct Street address typing, no separate lookup field, keyboard/pointer selection,
  unit preservation, manual fallback, create/edit/save/reopen, provenance labels and 390px fit.
  Suggestions were controlled fixtures; native login and unrelated-origin rejection also passed.
- Typecheck, ESLint, changed-file Prettier, whitespace checks and the standard production build
  passed. Build database access used an unreachable URL; 61 trace manifests contained no private
  verification/environment references. Repository-wide formatting reports 45 untouched files.
- No schema, credentials, business database or deployment changed. Live suggestions still require
  the optional server-side GEOAPIFY_API_KEY; live provider lookup was not verified. Disposable
  databases, browser state and browser build caches were removed after verification.

# Shared contact address lookup — October 12, 2026

Pulled shared main first through `7b36d3f`. Added one shared address search/structured-fields
component for employee, dealership and vendor create/edit workflows, optional server-only
Geoapify lookup, persistent source/provider metadata and additive migration
`202610120004_contact_address_lookup`. Existing addresses remain manual. Provider selections
identify streets/localities only; apartment/suite details remain manual and delivery validation
is not claimed. Vendor address edits are independent of primary-contact verification.

- **574 unit/database tests passed, none skipped, in 67 files** on a runner-owned disposable
  PostgreSQL database. Address checks cover all three save paths, structured billing, legacy
  billing preservation, signatures/forgery and changed-field downgrade, apartment/suite edits,
  staff/deactivated-management rejection, vendor version conflicts and audit, provider failures,
  query/origin guards and a real concurrent endpoint quota (30 allowed / five limited, then
  window reset). Upgrade checks retained approved payroll, invoice and signed reversal snapshots.
  Updated personnel test fixtures to include the current required job role and exercise owner
  grants through the current management-account action, preserving the concurrency assertions.
- **Three focused Playwright workflows passed, none skipped**, using
  `E2E_ADDRESSES_ONLY=1`: employee/dealership/vendor create → save → reopen → edit → save → reopen,
  keyboard Up/Down/Enter/Escape, pointer selection, existing suites and units entered in search,
  provider/manual source persistence, unit-only edits, real unconfigured-provider fallback and
  390px overflow checks. Native login and unrelated-origin rejection passed preflight. Suggestions
  were synthetic/private fixtures; real server save actions verified signatures. Added these
  workflows to the default manifest/completion guard (27 checks); the broader browser suite was
  not rerun.
- TypeScript, ESLint, changed-file Prettier, Prisma formatting, whitespace checks and the standard
  production build passed. The build used an unreachable build-only database URL; 61 trace
  manifests contained no private verification/environment references. Repository-wide formatting
  still reports 53 untouched files.
- No address-provider credentials were present. Live Geoapify lookup was not verified; set
  `GEOAPIFY_API_KEY` in server secrets using [the setup guide](docs/ADDRESS_LOOKUP.md). Manual saving
  works without it. Runner-owned databases, browser state and build caches were removed. No
  business database migration, external account provisioning or deployment was performed.

# Shared station test-export limits — October 12, 2026

Synced shared main through `44e1736`. Performance history and daily-count exports now claim one persistent per-station reservation across accounts and processes. Manual refresh and different dates share a 60-second completion cooldown and five-minute failure cooldown. The claim transaction releases database locks before network work; source calls/writes re-check authorization, station, token and expiry. A shared 45-second request deadline covers redirects and response bodies, while abandoned reservations recover after two minutes. Only the owning token can finish/release a run. History requests cover at most three days and use at most three requests per run, including explicit empty-day checks, with today isolated first. Verified batches stay cached and later owner-triggered loads continue missing history after cooldown.

- **51 focused non-database tests passed** in five files, covering the shared-gate call path, small/date-safe batches, cancellation before requests/during fetch/during body reads, existing source verification and retest/dashboard rules.
- **11 new PostgreSQL coordination cases passed**: overlapping owners and entry points, requests beyond the old 15-second window, shared manual/date cooldown, five-minute failure cooldown, bounded historical requests and continuation, explicit-empty fallback budget, unauthorized/inactive actors, deactivation during export, independent stations, abandoned reservations, stale-token protection and station changes. Network transport was synthetic; no live provider export was performed.
- The full isolated suite ran **543 tests: 539 passed, four failed, none skipped**, across 61 files. Failures are the same three personnel assertions in `tests/actions.test.ts` and one billing-address fixture assertion in `tests/phase4-database.test.ts`, previously confirmed against unchanged shared main. Those source/tests were untouched. Upgrade checks retained approved payroll, invoice and signed-reversal snapshots, and applied the additive `202610120002_station_test_export_gate` migration.
- **Both focused Performance browser workflows passed with no skips**, including native-login/origin preflight, cached display, panel drag/resize/account persistence/reset, date/employee filters, daily commissions, pagination, mobile fit and manager rejection. The broader business browser suite was not rerun.
- TypeScript, ESLint, changed-file Prettier, whitespace checks and the production build passed. Builds used an unreachable build-only database URL. **60 trace manifests contained no private verification/environment references**. Global formatting still reports 67 untouched files.
- Only runner-owned disposable databases and browser state were used and removed; the owned PostgreSQL server was stopped. No business database, stored station/payroll/finance history or deployment was changed. No new dependency was added.

# Typical time between tests — October 12, 2026

Pulled shared main first through `e5248eb`, then merged incoming changes through `a61e998`, preserving newer account panel layouts, interactions and simpler certificate presentation. Kept pace evidence compact, removing the old timing-window footnotes while retaining required excluded-gap counts and partial-coverage warnings. Replaced first-to-last-window/car estimates with the median of consecutive source test gaps paired separately for each employee and report date. Ranges/all-staff views pool retained gaps; overnight boundaries never enter the median. Free retests now contribute to pace without changing counted cars, revenue or commissions. Owner **Pace settings** stores a station-wide long-gap threshold independently of pay/layouts, with audit history, transaction authorization, revision checks and no assumed default. Only gaps strictly over the limit are excluded and identified as long gaps, with no inferred cause. Missing employee/day timestamps are omitted without bridging; used/excluded counts and timing coverage are visible.

- **42 focused unit tests passed** across four files, including the requested 10/12/60/11 example producing 11 minutes after excluding 60, odd/even medians, threshold equality/all-excluded cases, per-employee/day sorting, overnight boundaries, ties, null/legacy/unlinked timing, free retests despite missing VIN lookback, unchanged financial counts, filters/ranges and strict threshold validation.
- **Two focused Performance browser workflows passed with no skips.** Added threshold save/clear/reload and two-tab stale-edit rejection checks, excluded-gap evidence, free-retest physical-test counts and the new labels while retaining panel drag/resize, account persistence/reset, employee/range filters, pagination, mobile fit and manager rejection. Native login and unrelated-origin rejection passed preflight. A synthetic desktop capture was visually reviewed. The broader business browser suite was not rerun.
- The full isolated unit/database suite ran **520 tests: 516 passed, four failed, none skipped**, across 57 files. The new database case passed for durable owner settings, independent pay data, serialized concurrent writes, stale revisions, audit history and rejection of manager/legacy/inactive accounts. The four failures remain the previously recorded personnel assertions in `tests/actions.test.ts` (three) and billing-address fixture assertion in `tests/phase4-database.test.ts` (one). Those files and services were unchanged. A separate temporary checkout of unchanged shared main reproduced the exact same four failures (509 passed / 513 total), confirming the baseline. Upgrade checks retained approved payroll, invoice and signed-reversal snapshots.
- TypeScript and ESLint passed after generating the client for the incoming panel-layout schema. The production build passed using an unreachable build-only database URL; the existing backup filesystem tracing warning remains. Changed-file Prettier and whitespace checks passed; 60 trace manifests contained no private verification/environment references. Global formatting has existing differences in untouched files.
- Verification uses disposable databases only. No new dependencies, migration, business-data changes or deployment were performed. The temporary baseline copy, runner-owned databases/browser state and owned PostgreSQL server were removed after verification.

# Busy hours publication merge — October 12, 2026

Merged the new Busy hours and Commission progress panels with shared GitHub main through `6c6cd28`, preserving incoming navigation, billing, payroll, Sunday trend behavior and automatic Employees panel height for fewer than seven rows. Both new panels retain drag/drop, resize, saved-layout migration and existing commission estimates. No business data or deployment was changed.

- Combined production build, TypeScript and ESLint passed. Dependencies were installed from the frozen workspace lockfile. No build database access was enabled.
- Both focused Performance panel browser workflows passed with no skips on the final merge, after updating the theme interaction to its new Settings location and respecting the incoming Employees minimum height without changing stored sizes. All 39 focused calculation/layout tests passed. This covers existing and new panel behavior, employee filters, daily commission progress, pagination, mobile and manager access restrictions.
- All 365 non-database tests passed; 143 database tests were explicitly skipped in that run. The isolated full suite then ran 508 tests: 504 passed and four failed, none skipped. Incoming employee action validations failed three assertions in `tests/actions.test.ts`; incoming billing-address validation failed one assertion in `tests/phase4-database.test.ts`. These workflows were not changed by the new panels. The isolated upgrade runner was adapted to seed only baseline User/Employee/Dealership columns, because the latest Prisma client supplies contact fields that do not exist until the subsequent migrations. Before/after payroll, invoice and reversal snapshot assertions remain intact.
- Repository-wide formatting continues to report incoming formatting differences; the panel merge resolutions and verification-runner edits use Prettier. The broader business browser suite was not rerun.

# Busy hours and Commission progress — October 11, 2026

Added two owner Performance panels using the existing theme and report/pay calculation path. Busy hours groups counted inspection timestamps by report-local clock hour, follows date/employee filters, excludes free retests and distinguishes incomplete timing from verified zero activity. Commission progress shows the existing $1-per-shop-test-above-50 daily estimate, resets the threshold every day, preserves eligibility/work adjustments in selected earnings and paginates daily rows at 15. Both panels support drag, keyboard move/resize and saved browser layouts. Legacy two-panel layouts keep their order and sizes, with the new panels appended. These views do not approve or mutate payroll.

- **38 focused calculation/layout tests passed** in three files, covering hour boundaries, ties, employee filters, missing timing/report/VIN coverage, verified empty reports, daily threshold boundaries, range resets, eligibility and saved-layout migration.
- **Two focused browser workflows passed with no skips**, covering existing panel behavior plus hourly evidence/free retests, daily commission progress, employee filters, 15-row range pagination, old-layout migration, pointer dragging, keyboard resizing, reload persistence, unknown-data states, phone fit, dark theme and manager route rejection. Native login and unrelated-origin rejection passed the runner preflight. Synthetic desktop and phone captures were visually reviewed. At initial implementation the default browser manifest required **24 checks**, or 28 with station history; the merged retired-settings flow changes the latter to 27; the broader business browser suite was not rerun.
- The isolated full unit/database suite ran **449 tests: 447 passed, two failed, none skipped**, across 44 files. The two failures are the previously recorded `tests/dashboard.test.ts` presentation assertions for removed Base pay and missing-report wording; that Dashboard source/test was untouched. Upgrade checks retained approved payroll, invoice and signed-reversal sentinels.
- TypeScript, ESLint, changed-file Prettier, whitespace checks and the production build passed. Build database access used an unreachable build-only URL. The existing backup filesystem tracing warning remains; **57 trace manifests contained no private verification/environment references**. Repository-wide formatting reports **13 untouched files**.
- Runner-owned databases, browser state and browser caches were removed, and the owned PostgreSQL server was stopped. No dependencies, migrations, business-data changes, commit, push or deployment were performed.

# Future Security camera viewing — October 11, 2026

Ran `git pull --ff-only` first; shared main was already current at `6b4c2b8`. Added a separate **Security → Camera viewing** navigation category and authenticated `/security` page for OWNER/ADMIN. The responsive page follows the current near-white/charcoal/green theme, identifies Reolink, and clearly shows Coming soon / Not connected. Camera model, secure access and in-app browser compatibility remain future setup. There is no credential form, camera feed, external camera request, integration endpoint or database migration in this change.

- **Four focused browser workflows passed with no skips** on disposable databases: three Security checks plus the existing app-wide theme check. Security covers owner/manager same-tab desktop/mobile navigation, category/breadcrumb/active state, light/dark desktop, tablet and phone layouts without overflow, reloads, and direct-route rejection of anonymous, EMPLOYEE and BOOKKEEPER sessions. The theme workflow passed all **22 current main navigation destinations**, contrast, keyboard forms and responsive navigation. Synthetic desktop and phone/dark Security captures were visually reviewed.
- Added the three Security checks to the default browser manifest and completion guard: **22 required checks**, or 26 with station history. `E2E_SECURITY_ONLY=1 npm run test:e2e` runs only the three new checks. The broader business browser suite was not rerun.
- The isolated full unit/database suite ran **436 tests: 434 passed, two failed, none skipped** across 43 files. Both failures are the previously recorded `tests/dashboard.test.ts` presentation assertions for removed Base pay and missing-report copy. No Dashboard source/tests were changed here. The new navigation authorization/category test and suite guard passed; upgrade checks retained approved payroll, invoice and signed-reversal sentinels.
- TypeScript, ESLint, changed-file Prettier, whitespace checks and the production build passed. The build used an unreachable build-only database URL and retains the existing backup filesystem tracing warning. Repository-wide formatting still reports 17 pre-existing untouched files.
- Runner-owned databases, browser state and browser caches were removed, and the owned PostgreSQL server was stopped. Changes remain local; no commit, push, deployment or business-data change was performed.

# Neutral typography for easier reading — October 11, 2026

Replaced green everyday text with charcoal `#29312D` headings, values, menu labels and form text, plus neutral gray `#626B65` supporting labels. Login copy follows the same treatment. Dark-mode primary text is neutral off-white. Green remains on actions, selected navigation, chart marks and focus accents; near-white surfaces remain unchanged.

- TypeScript, ESLint, changed-file formatting and the standard production build passed. The existing database-maintenance tracing warning remains. Build database access was disabled.
- The focused workspace browser workflow passed all main navigation pages, resolved text color, contrast, light/dark desktop, tablet and phone layouts, keyboard forms and responsive navigation with no skips. The focused login browser workflow also passed desktop/tablet/phone, keyboard/autofill/error states and native management sign-in. Synthetic Performance previews were visually reviewed.
- `npm test`: 290 passed, 143 database tests skipped, and the same two pre-existing dashboard presentation assertions failed. The full database suite was not rerun for this typography-only change. Repository-wide formatting still reports 17 untouched files.
- No business logic, business data or deployment was changed.

# Near-white workspace surfaces — October 11, 2026

Lightened the main background to `#FAFBF8`, panels to `#FFFFFF`, sidebar and login branding panel to `#FCFDFB`, and tab/hover highlights to `#F2F5ED`. Retained green actions/headings, readable input borders and the explicit dark-mode palette. Preserved incoming login artwork and dashboard updates through `8f2d635`. Existing contrast verification now accepts valid three-digit white hex values.

- TypeScript, ESLint, changed-file formatting and the standard production build passed. The existing database-maintenance tracing warning remains; builds used an unreachable build-only database URL.
- Before the incoming merge, all 432 isolated unit/database tests passed and the focused workspace browser workflow passed with no skips. After the merge, 433 tests passed and two existing dashboard presentation assertions failed (removed Base pay and missing-report copy); none skipped. No dashboard calculations or page logic were edited by this surface change.
- The final native login browser workflow passed desktop/tablet/phone layout, resolved colors, error states, keyboard access and management sign-in. The final workspace browser workflow also passed all main navigation pages, contrast, desktop light/dark, tablet, phone light/dark, keyboard and responsive-navigation checks with no skips. Screenshots use synthetic test records.
- Repository-wide formatting continues to fail on untouched files. No deployment or business-data changes occurred.

# Cream, sand and forest theme — October 11, 2026

Applied the owner palette throughout the workspace and native sign-in: `#FBF5DD` backgrounds/light panels, `#E7E1B1` sidebar/tab surfaces, `#306D29` buttons/active tabs/chart accents, and `#0D530E` headings/strong text. Dark mode uses coordinated readable variants. Performance summary text, calendar selections, segmented tabs, panel focus and drag indicators follow the theme. Semantic warning/error colors remain distinct.

Verification includes incoming GitHub main through `f71a96a`:

- **432 unit/database tests passed with no skips in 42 files** against a runner-owned disposable database. Upgrade checks retained approved payroll, invoice and signed-reversal sentinels.
- **Two focused browser workflows passed with no skips.** The workspace check covers all **21 current main navigation destinations** on 1440px desktop light/dark, 768px tablet light and 390px phone light/dark. It verifies resolved palette colors, text contrast of at least 4.5:1, chart/focus/input contrast of at least 3:1, theme persistence, keyboard forms, desktop collapse/expand, mobile drawer focus/Escape and no document overflow/browser exceptions. The login check covers desktop/tablet/phone, palette, keyboard/autofill/errors, dark-preference isolation and actual native management sign-in. Runner preflight also passed native login and unrelated-origin rejection. Synthetic login, Dashboard, payroll, Performance and finance previews were visually reviewed.
- TypeScript, ESLint, changed-file Prettier, whitespace checks and the standard production build passed. The build used an unreachable build-only database URL. The existing backup filesystem tracing warning remains; **56 trace manifests contained no private verification/environment references**.
- Repository-wide formatting reports **16 untouched files**, including the previous eight and eight incoming source/test files. These formatting differences were not folded into the palette update. The broader business browser suite was not rerun; focused theme/login results do not supersede the historical combined-suite failures below.
- Test databases, private browser state and browser build caches were removed. This change contains no dependencies, migrations, business-data mutations or deployment.

# App-wide Quick Pass Emissions theme — October 11, 2026

Extended the professional login theme throughout the application using the `#218845` brand, system typography, quiet white/off-white surfaces, a deep green sidebar, consistent rounded controls and matching Performance charts. Light/dark themes share semantic warning/error colors. Payroll filters now use visible green actions and a compact responsive row. The theme switch exposes its pressed state and uses a sun/moon icon. Domain calculations, authorization and saved-data storage are unchanged.

- **427 unit/database tests passed with no skips in 42 files** against a runner-owned disposable database, including the upgrade/sentinel preservation checks.
- **Two focused browser workflows passed with no skips.** The new workspace workflow waits for loaded content and checks all **24 main navigation destinations** in desktop light/dark (1440px), tablet light (768px) and phone light/dark (390px), with no document overflow or browser exceptions. It exercises theme changes across navigation, desktop collapse/expand, mobile drawer focus/Escape and keyboard password-field access. Dashboard, payroll, Performance and finance captures were reviewed. The native login workflow also passed desktop/tablet/phone, focus/autofill/error states and real management sign-in; stale-cookie login and unrelated-origin rejection passed the runner preflight.
- The workspace test is included in the default manifest, increasing its required count from 18 to **19** (23 with station history). Use `E2E_THEME_ONLY=1 npm run test:e2e` for its isolated run. The broader business-workflow suite was not rerun; its previously recorded combined-suite failures below remain separate from these focused checks.
- TypeScript, ESLint, changed-file Prettier, whitespace checks and the production build passed. The build used an unreachable build-only database URL. The existing backup filesystem tracing warning remains.
- Repository-wide formatting still reports the same eight untouched files listed in the preceding login verification. Test databases, browser state and private browser build caches were removed; the owned PostgreSQL test server was stopped. No business database, migration, deployment, commit or push was changed.

# Professional Quick Pass Emissions login — October 10, 2026

Replaced the illustrated welcome page with a restrained green brand panel, business-focused typography, a clear native sign-in form and responsive layouts. The base color is `#218845`; the submit shade is slightly darker for accessible small white text (4.55:1 contrast). Browser metadata, the application wordmark/footer and invitation branding now use Quick Pass Emissions. The login page sets a same-origin document referrer policy so real browser form submissions retain the origin required by Better Auth; authenticated routes retain their global no-referrer header. CSRF and origin validation remain enabled.

- **427 unit/database tests passed with no skips in 42 files**, on a runner-owned disposable database. The existing automation retry test now claims its retried job directly, preventing its simulated backoff across Eastern midnight from enqueueing an unrelated next-day summary into the assertion.
- **One focused login browser workflow passed with no skips** using `E2E_LOGIN_ONLY=1`: desktop (1440px), tablet (768px), phone (390px), visual captures, no horizontal overflow, mobile submit visibility, labels/autofill, keyboard focus, dark-theme isolation, four error states and actual native form submission to a usable management session. Native login with a stale cookie and unrelated-origin rejection also passed the runner's preflight. The login workflow is included in the default manifest, increasing its required count from 17 to 18. The broader workflows were not rerun for this visual change; the earlier combined-suite failures below remain separate.
- TypeScript, ESLint, changed-file Prettier and whitespace checks passed. The standard production build passed using an unreachable build-only database URL. The existing backup tracing warning remains; 56 build trace manifests had no private verification references.
- Repository-wide Prettier still reports eight untouched files: `scripts/performance-browser-fixtures.ts`, `src/modules/station/dashboard-calculations.ts`, `dashboard-retests.ts`, `dashboard-service.ts`, `dashboard-types.ts`, `portal-client.ts`, `tests/dashboard-retests.test.ts` and `tests/e2e/performance-panels.spec.ts`. These existing formatting differences were not folded into the login change.
- Test databases/browser state were removed. No business data, credentials, schema, deployment, commit or push was changed.

# Dashboard publication merge — October 10, 2026

Merged the business Dashboard snapshot/attention/shortcuts change with incoming GitHub main through `40b3387`, retaining the newer Performance layout, station portal and certificate portal flows. Certificate ordering from Dashboard routes to `/certificates#portal`; compact presentation is preserved. Incoming source formatting was normalized with the configured Prettier formatter.

Fresh combined checks: all **411 unit/database tests passed with no skips** in 41 files, application TypeScript and ESLint passed, and the standard Turbopack production build passed with the existing backup filesystem tracing warning. Test databases were disposable and removed; builds used an unreachable database URL.

The full browser run with station history enabled **failed** and is not counted as passing. It reported assertion failures in navigation's daily Performance check, two operations checks, two legacy Performance checks, payroll's certificate-settings workflow, the Phase 5 certificate-alert workflow and station's legacy Performance entry. Several assertions target the prior Performance/certificate UI. These failures need browser investigation/update against the merged workflows; prior delivery browser results below are historical and do not establish combined browser acceptance. No business database or deployment was changed.

# Dashboard business snapshot and attention — October 10, 2026

Dashboard now leads with today's Eastern-date tests/commission eligibility, separately labeled revenue evidence and approved base/commission pay with incomplete-input flags. The main action list contains only unresolved low stock, approaching/expired employee certifications and overdue unpaid dealer/rental balances; critical items appear first and all matches remain accessible in pages of 15. The four shortcuts open certificate ordering, Service & Support, payroll and owner Performance. Dashboard reads do not mutate records or run automation.

- **333 unit/database tests passed with no skips in 32 files.** New cases cover deduplicated current station revisions, eligibility versus payroll approval, approved/pending/zero personal counts, volume tiers, missing/unsupported calculations, approved daily inputs, immutable daily payroll snapshots, deactivated staff pay, refusal to prorate multi-day hours, billing versus receipts/estimates/manual evidence, signed payment reversals, overdue-only balances, resolved/voided records, inventory/certification urgency, unknown setup, management authorization, read-only behavior and 15-item attention pagination. The isolated upgrade check retained approved payroll, invoices and signed reversal sentinels.
- **21 browser workflows passed with no skips**, including station/Performance coverage. The owner/manager navigation checks now verify the three Dashboard sections and four role-appropriate shortcuts, with 390px overflow checks. Certificate replenishment verifies the Dashboard low-stock alert appears and then resolves after a real fixture receipt. Desktop and mobile synthetic captures were visually inspected.
- Application TypeScript, ESLint, Prettier, whitespace checks and the production build passed. The build used an unreachable build-only database URL. The existing backup-utility dynamic filesystem tracing warning remains; this change adds no storage or startup behavior.
- Only runner-owned disposable databases and private browser state were used and removed. No migration, business-data reset, deployment, commit or push was performed for this change.

# Employee payroll overview — October 10, 2026

Publication rerun: all 324 unit/database tests passed with no skips; application TypeScript, ESLint, Prettier and the standard production build passed. The 21 browser workflows below are the implementation verification and were not repeated during publication. The database runner created and removed only its disposable test database; live deployment and business migration remain separate.

Payroll now leads with paginated employee daily/weekly base-rate equivalents, approved commission subtotals, average commission per approved day, current volume incentives and latest approved gross payroll. Owners can append exact or percentage rate changes with effective dates and reasons. New DAILY/WEEKLY arrangements use approved paid days or full calendar weeks; historical FIXED/HOURLY behavior and approved snapshots retain their original meaning. Progressive commission boosts apply only to personal tests above the configured higher threshold. Pay transaction history, employee lists, count review, periods, inputs, revisions and draft lines display at most 15 records per page; exports remain uncapped.

- **324 unit/database tests passed with no skips in 30 files**, using the owned disposable PostgreSQL runner. New coverage checks tier boundaries/eligibility, exact cents and percentage rounding, daily/weekly bases, explicit zero versus missing data, effective policies, owner-only authorization, stale/concurrent adjustments, source freezes, preserved approved snapshots, shared Performance calculations and 15-row pagination across 101 counts and multiple history/employee/period pages. The upgrade check retained approved payroll, invoices and reversal sentinels after additive migration 012.
- **21 browser workflows passed with no skips**, with station/Performance coverage enabled. The expanded payroll journey verifies daily/weekly rates, dated increases/decreases, tiered commissions, approved-zero averages, retained historical gross, reload persistence, older transactions/counts, management preparation/independent review, export and populated 390px mobile fit. Native login and unrelated-origin rejection passed. Synthetic desktop/mobile captures were inspected.
- Application TypeScript, ESLint, Prettier, whitespace checks and the standard production build passed. The build used an unreachable database URL. The existing backup-utility filesystem tracing warning remains; 55 inspected trace manifests contained no private work/environment references.
- All tests used runner-owned disposable databases and private browser state; business data was not reset or migrated. Additive migration 012 applies through normal guarded startup/migration commands. No deployment was performed.

# Performance trends, employee evidence and panel layout — October 10, 2026

The owner Performance tab now has outcome breakdowns, daily/hourly trends, preceding-period comparisons, employee payroll evidence and thirteen draggable/resizable panels. Missing coverage/time inputs remain visible. Comparisons require complete ended historical coverage and use actual configured open hours; partial pay periods are never prorated. Approved payroll snapshots take precedence over live inputs. Layout dimensions/order are stored per owner in this browser, with keyboard controls, reset, malformed-storage recovery and a session fallback when storage is blocked. See [STATION_HISTORY.md](STATION_HISTORY.md).

- **314 unit/database tests passed, no skips, in 29 files**, using the owned `test:isolated` runner and a fresh disposable PostgreSQL database. Upgrade checks retained approved payroll, approved invoices and signed reversal sentinels. New tests cover inclusive previous ranges, leap/year/DST boundaries, Eastern midnight, missing reports, pending identities, effective hours/timezone, closed dates, missing clock times, daily commission thresholds/rates/eligibility, independent approvals, selected-range boundaries, actual-period allocation/rounding, frozen snapshot precedence, mixed approvals and damaged layout recovery. Database reads verify complete comparisons, station-wide scope under employee filtering, payroll snapshot amounts and missing inputs without creating payroll counts from dashboard reads.
- **21 Playwright workflows passed, no skips**, with `E2E_STATION_HISTORY=1`: the 17 existing main workflows, two station-history workflows and two new Performance checks. Focused `E2E_PERFORMANCE_ONLY=1` also passed both checks on a confirmed synthetic report fixture. Checks exercise pointer reorder/resize, keyboard movement/size, width/auto-height/reset, reload persistence, malformed and blocked browser storage, invalid calendar dates, employee scope, 390px fit and unauthorized-role exclusions. Native login and unrelated-origin rejection passed. Synthetic desktop/mobile captures were visually reviewed.
- Application TypeScript, ESLint, Prettier and whitespace checks passed. The standard **Next 16.4 Turbopack production build passed**, using an unreachable build-only database URL. The existing backup-utility dynamic-filesystem tracing warning remains; inspected trace manifests contained no private work/environment references.
- Runners removed only their owned test databases, private browser state and build caches. No dependencies, schema migrations, business records or external services were changed. No deployment was performed.

# Management-only access publication — October 10, 2026

Only Owner and Manager accounts can sign in or use protected application workflows. Staff and legacy bookkeeper identities remain linked to payroll, schedules and operational history. Additive migration 011 removes their authentication accounts/sessions, expires unused invitations and resolves their personal notifications/reminders without deleting business records. Owners/managers record task progress, maintenance and support contact history; alerts target management.

Fresh publication checks passed application TypeScript, ESLint, Prettier, the standard Turbopack production build and **273 unit/database tests with no skips** in 28 files. Tests used a uniquely owned disposable PostgreSQL database; upgrade sentinels remained intact and the temporary database was removed. The existing backup utility filesystem-tracing warning remains. Implementation verification separately reported **22 browser checks passed with no skips** (17 main workflows plus focused support/certificate checks); browser checks were not repeated during this publication run. No business database migration or deployment was performed during publication.

# Phase 1–5 review fixes — October 10, 2026

The review fixes preserve the existing shared Git history and business database. Changes include paginated/filterable payroll count review; stricter required-number validation; bounded forecast dates; dated invoice/rebill and rental correction checks; stable form labels and invitation activation; and saved-summary handling for unconfigured inventory. The owned browser runner now includes the Phase 1–5 workflows rather than silently excluding them.

Publication checks: application TypeScript, ESLint and Prettier passed. All **271 unit/database tests passed with none skipped** in 27 files on a uniquely owned disposable database; the upgrade check preserved approved payroll, approved invoices and signed-reversal sentinels, and the temporary database was removed. The standard **Next.js Turbopack production build passed**, with the existing backup-utility dynamic-filesystem tracing warning. Builds used an unreachable database URL so compilation did not access business data. **All 17 browser checks passed with no skips**, covering navigation, operations, payroll, certificates, maintenance, rentals, finance and Phase 5 automation. Native preview login and unrelated-origin rejection passed. The runner removed its temporary database, private session state and build cache. No deployment or real external calls/orders were performed.

# Service & Support — October 10, 2026

- Application typecheck, full workspace `pnpm run typecheck`, ESLint and Prettier passed.
  The shared workspace check passed for API, Canvas, application and scripts; no
  unrelated Canvas changes were made.
- All **228 Vitest tests passed, none skipped**, in **26 files**, on a uniquely owned
  disposable `_test` PostgreSQL database. Upgrade checks retained approved payroll,
  approved invoice and signed-reversal sentinels; the isolated database was removed.
  New checks include role/active restrictions, employee private-field exclusion, strict
  provider-only mutation, manager confirmation/category/status versions, explicit
  category preferences and clearing, contact history scope/persistence, archive
  relationships and concurrent/repeated support import preservation.
- **One complete protected Service & Support Playwright journey passed, no skips**,
  using `E2E_DIRECT=1 E2E_SUPPORT_ONLY=1`. The exact completion marker and exit zero
  were independently reported by the tester. It covered desktop filters/preferences,
  contact destinations/extensions, saved management metadata and equipment association,
  employee self-history/reloads/private exclusions, narrow maintenance association,
  archival/history, bookkeeper denial, missing contacts, 390px fit and keyboard focus.
  No phone, email or external destination was activated. Mobile captures were visually
  reviewed; Next's development issue badge partly obscures one captured provider card.
  The final prominent Call label/help text were checked by compilation, not another
  browser pass.
- Standard **`pnpm run build:app` passed** (Next 16.4 Turbopack). One existing backup
  utility dynamic-filesystem tracing warning remains. Emitted trace manifests contained
  no private import inputs, uploaded sources or support backups. No deployment occurred.
- The normal managed application workflow restarted against its unchanged pinned
  business database and reported ready. A screenshot of protected `/vendors` correctly
  showed the public sign-in boundary; protected screens were verified with the isolated
  signed-in browser journey, not that unauthenticated screenshot.
- Source application was **development preview only**, after a private pre-migration
  backup, storage identity verification and another verified backup at apply:
  **4 unconfirmed vendors created, 0 updated, 0 unchanged, 0 conflicted, 2 review-only
  items skipped/staged**. Repeat preview: **4 unchanged, 2 skipped, 0 created/updated/conflicted**.
  No dates, preferences, physical associations, tickets or contact histories were
  manufactured. See [docs/SERVICE_SUPPORT.md](docs/SERVICE_SUPPORT.md) for the exact
  imported-versus-staged mapping and unsupported fields.

# Verification and handoff status

## Manual certificate ordering navigation — October 10, 2026

The latest shared business-import source was fast-forwarded before editing. Inventory now has
**Order Certificates**, short official-portal/login-recovery instructions and same-tab request/history
links. The manager Dashboard and live owner-exception certificate low-stock surfaces reuse the
ordinary anchor to `https://gadashboard.com/Purchasing/Purchasing.aspx`, with `_blank` and
`noopener noreferrer`. No embedding, browser popup script, credential handling, purchase integration,
schema/service mutation, acknowledgement or receipt changes were added. Setup, unknown-stock,
chemical and historical-summary warnings are not relabeled as certificate ordering.

- `pnpm --filter @workspace/quick-pass-emissions-os test:isolated` passed **25 files / 223 tests,
  zero skips**, with upgrade sentinels retained and only the owned temporary database removed.
  Existing independent approval, manual order recording, partial receipts and role regressions
  remained in that run. After adding six rendered warning-state cases and a browser-suite/count
  contract check, a focused run of `certificate-order.test.ts` and `e2e-safety.test.ts` passed
  **2 files / 17 tests, zero skips**. These later counts are not a second full isolated run.
- Root workspace typecheck passed. Final app typecheck, ESLint, Prettier and `git diff --check`
  passed. Standard Next 16.4 Turbopack production build passed. It retains the existing dynamic
  filesystem tracing warning in database-maintenance/business-import backup code; inspected
  **55 emitted traces with zero private input/environment/dump/session/generated-artifact entries**.
  No dependency, migration or backup behavior was changed for this navigation feature.
- Browser checks used a separately bound owned server/database and private native authentication;
  the managed preview and business sessions were not replaced. All Georgia-dashboard requests were
  intercepted as inert test HTML; no real portal login, order, submission or payment occurred.
  The dedicated four-role suite checks exact URL, keyboard Tab/Enter, null-opener new tabs,
  controlled post-login navigation/reopening, same-tab history, mobile overflow and before/after
  purchase/stock/movement/notification/reminder/audit snapshots.
- **Browser evidence limitation:** the first run failed the mock HTTP-redirect URL expectation.
  It was changed to direct inert responses plus controlled intercepted navigation, preventing any
  real redirect-chain request. The second run emitted no failed-spec messages and produced OWNER,
  ADMIN and BOOKKEEPER desktop/mobile screenshots after their keyboard/reopening and unchanged-state
  assertions. Those screenshots were reviewed as readable, with wrapping mobile instructions.
  Its overall wrapper still rejected completion: the new dedicated four-check suite had incorrectly
  inherited the nine-check report-count gate. The expected count and success label are now corrected,
  and the selector/count/no-skips contract is covered by the passing focused unit run. The private
  browser report had already been disposed, so exact final browser counts cannot be certified and
  **no fully green browser-suite rerun is claimed**. Employee restrictions also remain covered by
  rendered role tests and the unchanged server/domain authorization regressions.

Publication is performed normally against shared GitHub main after final source/privacy checks;
the commit URL is reported at completion. Source publication is separate from deployment.
No production deployment or production database operation was performed.

## Controlled configuration import — 2026-10-10

Commands completed on the final implementation:

- `pnpm run typecheck`: all workspace targets passed, including Canvas and the Next app.
- `pnpm --filter @workspace/quick-pass-emissions-os lint`: passed.
- `pnpm --filter @workspace/quick-pass-emissions-os format:check`: passed.
- `pnpm --filter @workspace/quick-pass-emissions-os test:isolated`: **24 files, 217 tests passed**;
  includes 13 dedicated import tests plus upgrade/historical snapshot sentinels.
- `pnpm run build:app`: passed. One dynamically resolved backup-directory tracing
  warning remains; explicit trace exclusions were added. Emitted server trace paths were
  inspected separately for private inputs (not source contents).

Actual application and code publication are separate:

- Privately pinned, owner-verified **development-preview business database**, not the scaffold
  database or production. Successful full custom-format backups were required before
  additive migration and business application; archives stayed private/mode `0600` and
  were checked with `pg_restore --list`.
- Reviewed dry run: **14 created, 0 updated, 0 unchanged, 0 conflicted, 16 skipped/staged**.
  Applied counts matched. Populated records: nine unverified vendor references, four chemical
  catalog names/notes and the certificate minimum setting.
- A repeat application made **0 created, 0 updated, 14 unchanged, 0 conflicted, 16 skipped**;
  a final read-only preview reported those same counts. One durable import ledger remained.
- Read-only persistence checks verified all 30 source sections/items, matching source/actor/
  database provenance, supplier correction fields and retained protected identifiers.
  No financial, stock-movement, compensation, schedule, bay/layout, rental or task records
  were created. Unit, balances, thresholds, assignments and missing dates stayed unconfigured.
- Private source, target IDs, actor identifiers, sealed manifests/receipts and backups are
  intentionally excluded from this public verification note and Git.
- No production deployment, production application, external order/message or ACH execution.

**Desktop/mobile evidence:** the initial isolated owner flow reached dry-run, verified
backup/application, reloadable review history, chemical unknown states, supplier exclusion
and saved certificate minimum. A synthetic desktop screenshot confirms the unknown-unit/
threshold/stock/supplier state. Two test-selector defects were corrected (collapsed evidence
also contains review text; vendor submit is `Update vendor`). A continuation setup initially
failed when importing application services inside Playwright; this was replaced with native
`tsx` runner-owned setup, guarded by the exact disposable datasource and owner identity.

The user-authorized targeted remaining check then **exited 0**, reporting:
`Passed: 1 targeted remaining import UI flow including supplier verification/dropdowns, saved staff changes, mobile repeat conflicts and role restrictions; no skips.`
It verified independent vendor verification and operational dropdown availability, saved ML
unit and threshold 10 after reload, mobile repeat import conflicts for both staff-edited
records, no duplicated vendor/chemical records or changed operational history, and denial
of import data/actions to ADMIN, BOOKKEEPER and EMPLOYEE. The mobile screenshot shows a narrow
single-column layout; its viewport-width assertion passed. Owned private browser state,
build cache and temporary database were removed. These are combined initial-flow and
successful focused-continuation observations, **not a claim that a fresh full suite passed**.
No real business database or managed-preview authentication was used for browser mutations.

See [BUSINESS_IMPORT.md](docs/BUSINESS_IMPORT.md) for mapping, preview/apply/retry procedures,
the owner review list and missing evidence. Required decisions stay in owner-only saved
review history; no compensation, commission or recurrence policy was activated.

## Navigation reorganization — October 10, 2026

Desktop and mobile now share one role-filtered navigation definition, with Overview, Team & Tasks, Payroll, Inventory, Carwash & Maintenance, Dealerships & Billing, Reports, and Settings. Competing module navigation bars were removed. Registered detail links carry validated list/date/filter/page context, and restricted related-module references remain readable without offering an inaccessible link. Existing routes and server permissions are retained.

- The isolated application suite passed 172 tests with no skips, including 31 navigation tests and migration/snapshot protection checks. A subsequent focused run passed those 31 navigation tests plus three new rendered record-link tests; the latter cover owners/managers, bookkeepers and employee module-link restrictions.
- All nine browser checks were verified across desktop and mobile for OWNER, ADMIN, BOOKKEEPER and EMPLOYEE: eight valid checks in the full run, followed by a passing focused Bookkeeper rerun after correcting the expectation for the intentionally empty legacy Tasks view. This is not a claim that the initial full run was entirely green.
- Checks covered same-tab links, permitted destinations, explicit server denials, active states, breadcrumbs, filtered record returns, date ranges, direct URLs, reload, history, independent sidebar scrolling, drawer focus in both directions, Escape/backdrop dismissal and common action discoverability.
- Typecheck, ESLint, Prettier and the webpack production build passed on the navigation changes.
- Browser writes and sign-ins used a separately bound disposable server and owned test database, not business data. Private credentials, states and caches were cleaned up, and the managed preview was restarted.

See `docs/NAVIGATION.md` for maintenance and verification commands.

### Final shared-main reconciliation

The newer station-history and persistent-storage changes were retained, including the owner-only Performance menu destination and its setup/evidence pages. The verified focus-cycle fix, role-safe record links, explicit streamed-denial checks and empty legacy Bookkeeper Tasks contract were kept when resolving overlapping navigation/testing changes.

After installing the committed locked dependencies and regenerating the updated Prisma client, the navigation task's merged application's isolated suite passed **202 tests in 22 files, with no skips**. The upgrade check retained approved payroll, approved invoice and signed reversal snapshots through the storage/station migrations. Typecheck, ESLint, Prettier and the webpack production build also passed on that merged source. The nine browser checks described above verified the navigation flows before that reconciliation; no additional full browser run is claimed here. The subsequent departure-date safeguard and standard-build checks are documented separately below.

## Station history and performance — October 10, 2026

The existing Next/Prisma/Better Auth artifact now has owner-only Performance, original-report imports, evidence/identity/correction review, historical mapping, effective-dated pricing/calendar settings, explicit replacement reconciliation and actual-period payroll explanations through the shared exact-cent period engine. Phases 1–5, existing unique daily counts, independent approval and frozen snapshots remain intact. Original migrations 001–006 match the retained baseline byte-for-byte; 007 is additive and was applied to the confirmed **development** database only. No real portal rows were persisted and no production migration/deployment was performed.

**Live evidence:** authorized read-only configured-station October 9 query exported 94 rows; the actual inert HTML `.xls` parser accepted them in memory and all ten visible first-page samples matched their export cells. This establishes the working original report format, not an API/all-page/zero/payment/timezone/automation contract. No credentials, session files, full VINs, plates or sensitive report bodies are in source or browser payloads. See STATION_HISTORY.md for the exact limitations and manual operations.

**Passing checks:** `pnpm --filter @workspace/quick-pass-emissions-os test:isolated` passed **19 files / 189 tests / zero skips** in a disposable database, retained approved payroll/invoice/signed reversal migration sentinels and removed that database. Includes protected File/FormData action input, concurrency/repeats/corrections, coverage, mapping history, independent approval/freezes, exact cents/actual periods/missing worked time, finance allocation, role/deactivation, inclusive/DST bounds and insufficient projections. Artifact `typecheck`, `lint`, `format:check` and standard `build` passed; production builder was Next 16.4 Turbopack with all new routes successfully compiled. No alternate builder is claimed.

**Private browser evidence, not a falsely green suite:** one combined 11-check attempt had five test-harness assertion failures (three permission probes followed legitimate denial redirects; week history was read before navigation completed; repeat upload omitted its required reason after React reset). Native private sign-in/unrelated-origin rejection passed. Targeted continuation verified repeat upload, wrong-station rejection, evidence review, coverage attestation and daily-count reconciliation with approval still required. Its terminal money assertion expected `$25.01` instead of the actual `$25.01 USD`; that selector is now corrected. No final 11/11 rerun is claimed. Independent private authenticated HTTP checks on an owned fixture confirmed Performance HTTP 200, the actual `$25.01 USD` display, missing-payroll-period/confirmed-evidence state and full CSV HTTP 200 with one data row, minimized vehicle and private/no-store headers. Desktop 1280×720/mobile 390×844 captures of Performance/setup rendered with no measured document overflow; those original captures were empty-state views, not evidence of imported-row persistence. A non-blocking development caret-color hydration warning and resource 404 were observed.

**Workspace limitation:** root `pnpm run typecheck` fails in the unchanged Canvas artifact `artifacts/mockup-sandbox/vite.config.ts:36–37` with TS2769 Vite plugin type incompatibility. Quick Pass's own typecheck and production build pass. No Canvas dependency/library change or unrelated accessibility/legacy approval task was implemented.

**Publication:** normal shared-main publication is recorded at task completion after credential/session/export/generated-artifact inspection. Source publication is not production deployment. Required owner business configuration and provider-approved unattended integration remain operational gates, not guessed defaults.

**Newer shared source preserved:** incoming shared commit `1227fe8` added the independent durable-storage work during this task. It was joined by a normal merge, retaining both original migration-007 directories and all storage checks rather than replacing either branch. Final combined verification passed **21 files / 199 tests / zero skips**, with Phase 4→Phase 5 + storage + station sentinel preservation and disposal of only the owned test database. The combined artifact's typecheck, lint, formatting and standard Turbopack production build passed. Published storage-migration bytes match the incoming commit. The development storage migration was applied through its new guarded operator command; no business records were seeded, cleared or imported, and no production operation was performed.

**Final correction check:** after project synchronization, a departure-date edge case was closed without changing migration bytes: immutable correction audits now carry old/new calendar dates, and coverage/history/reconciliation recheck both dates. Legacy correction audits without date bounds fail closed for the configured station. Final disposable verification passed **21 files / 200 tests / zero skips**, including refusal to turn an older attestation into a completed zero after a row moves to another date. Only that temporary database was dropped. App typecheck, lint, formatting and standard Turbopack production build passed after this correction.

**Latest navigation integration:** newer shared navigation source `1e2acca` was retained, including visible-drawer focus cycling, non-clickable restricted related-module references, explicit streamed permission-denial checks, the intentionally empty legacy Bookkeeper Tasks view, and safe private-runner progress/diagnostics. The station/domain modules and migration files remained byte-identical to the source verified by the 200-test disposable run. All **38 focused navigation, rendered record-link and isolation-gate checks** passed after integration; app typecheck/lint/format and standard Turbopack production build passed again on the combined source. No additional station browser pass is claimed.

**Zero-evidence review correction:** an old nonempty import cannot be re-attested with zero current rows after a date correction. Empty station days also cannot inherit complete coverage from a wider nonempty report, become usable projection observations, or replace payroll counts without separately verified zero-report semantics. A supported employee zero on a nonempty fully mapped station day remains available and independently unapproved. Regression verification covers failed renewed zero attestation, a synthetic legacy/future-dated attestation, blocked zero reconciliation with no count/reconciliation written, and nonempty-range versus employee-zero behavior. Final disposable verification passed **22 files / 204 tests / zero skips**; only its temporary database was removed. App typecheck, lint, formatting and standard Turbopack production build passed. These zero-evidence safeguards, like the departure-date safeguard, remain local under the publication blocker below. No further private browser run is claimed.

**Confirmed publication and remaining blocker:** implementation merge [fd6cafe](https://github.com/MostValuableWebDesign/Quick-Pass-Emissions-OS/commit/fd6cafeb5662b8f4452aea06c25fc7e47284b08b) was published by the authorized GitHub App bridge with exact commit verification and independently matched remote main. Project completion then recreated an unpublished non-UTC ancestor; native Git authentication still rejects its credential and the existing exact-commit bridge refuses that ancestor format. Published ancestry was normally merged back rather than force-pushed. The last correction-date safeguard and final synchronization/evidence commits remain local until a working native Git push or another exact-history transport is available. Do not describe the latest complete source as fully synchronized.

## Persistent data across releases — October 10, 2026

Pulled the complete shared pnpm workspace through `9d9ec90` before these changes. Saved
business records already used Prisma/PostgreSQL; added guarded startup/migrations, permanent
storage identity and optional per-environment pin, full private backup/empty-target restore,
owner-only storage information, and corrected conflicting scaffold/standalone instructions.
Migration 007 adds only the storage marker. Migration files 001–006 are unchanged.

Verified locally with Node 26.8.2, pnpm 10.26.1, PostgreSQL 18 and PostgreSQL client tools 18.6:

- Root `pnpm install --frozen-lockfile` and full workspace `pnpm run typecheck` passed.
  App `npm run typecheck`, `npm run lint`, `npm run format:check` and `git diff --check` passed.
- **18 Vitest files / 150 tests passed, zero skipped**, using newly created disposable `_test`
  databases. Storage tests cover repeat migrations/new connections, wrong/missing database pin,
  owner role/deactivation rechecks, full all-table backup/restore digest equality (including
  credential/migration/history tables), file permissions, refusal of the current/nonempty
  target, invalid archives, public/build-directory refusal and incomplete-backup cleanup.
  Isolated runner environments explicitly clear inherited business storage pins, backup
  directories and recovery targets while keeping their generated test URL. An actual prior-release fixture
  applies migrations 001–006, retains its profile/audit records, refuses migration 007 when
  the configured backup fails, then successfully backs up/upgrades and repeats without
  another backup. Only run-owned temporary databases were dropped.
- **Standard `npm run build` (Turbopack) passed.** The final build also passed with an
  unreachable test database URL, confirming build generation needs no database write.
- A separate private Chromium check ran the real production build/start scripts on a disposable
  local database. Native sign-in happened outside captured browser forms. An owner saved an
  employee through the UI, stopped the server, ran a fresh production build, restarted using
  the same pinned database and existing browser session, and verified the employee record
  was byte-equivalent and visible, with the same storage ID. Owner Settings was checked on
  desktop and at 390px without horizontal overflow. This is one focused local persistence
  workflow; it is not a rerun of all previous browser scenarios or a Replit deployment test.
- The Replit lockfile excludes macOS native build/test bindings. Matching exact-version local
  binaries were supplied only in ignored verification files; no dependency/lockfile or
  platform override was changed. Private credentials, dumps, database files, screenshots and
  runners remain ignored and were not published.

The production-only **workspace** dependency audit reports three pre-existing advisories:
`deepmerge-ts` 7.1.5 (high) through the scaffold Drizzle → Prisma configuration tool chain;
`source-map-js` 1.2.1 (high) through Better Auth's optional Vitest/Vite/PostCSS peer chain; and
`proxy-addr` 2.0.7 (critical) in the separate Express scaffold. The business app does not import
Vitest/source-map processing in request handlers, Prisma configuration processes trusted
operator files, and the Express scaffold does not enable `trust proxy` or use trusted proxy
subnet checks. No affected attacker-controlled request path was established by this review;
these advisories remain open, not clean or patched. Dependencies were not changed in this
storage-focused work. Do not enable proxy trust without reviewing/patching that chain.

**Remaining setup:** no real Replit database, production migration, deployment, managed backup
service, encryption service, persistent backup directory or production restore drill was
configured. Keep each environment's DATABASE_URL stable, record/pin its storage ID and configure
provider backups. Development preview and published data can be separate. Optional local
pre-migration backups require DATA_BACKUP_DIR and matching PostgreSQL tools; they are not a
scheduled backup after every Save. Existing deleted/rolled-back data requires a prior database
backup or provider recovery. See DATA_PERSISTENCE.md for precise setup and commands.

## Phase 5 — October 10, 2026 (America/New_York)

The reviewed GitHub Phase 4 baseline was imported into the existing artifact and both unrelated histories were joined using a normal history-preserving merge after content integration. Newer workspace/authentication security changes remain. Every migration 001–005 was compared byte-for-byte with the reviewed standalone baseline; additive migration 006 supplies the new persistence. The development workspace applied migrations 005 and 006 normally; no production database or production deployment was touched.

**Latest completed checks:** root `pnpm run typecheck` passed across shared libraries, API, mockup, Quick Pass and scripts. Artifact `typecheck`, `lint`, `format:check` and standard `build` passed. The actual standard builder was Next 16.4 Turbopack, with successful production compile, typechecking, static generation and all Phase 5 routes. No webpack fallback was necessary. Final `test:isolated` passed **15 files / 136 tests / zero skipped** on a generated disposable PostgreSQL database, including the native-field rendering test and concurrent personnel-role/delivery serialization. The runner first applied migrations 001–005, inserted approved payroll-line and invoice snapshots plus signed receipt/reversal sentinels, applied 006, compared retained objects and then confirmed no pending migration. The fixture database was removed afterward; no business tables were truncated.

The new unit/database checks cover Eastern DST gap/overlap and 23/25-hour periods, leap-day/weekly windows, operating-day/closure skip behavior, configuration bounds/no blank numeric assumptions, forecast opening coverage/unknown/insufficient/zero-use and consumption exclusions, signed CSV formula safety, concurrent/repeated independent workers, durable missed-date cursors, interrupted/reclaimed leases/stale tokens, atomic rollback/bounded failures/audited retry, schedule revisions, source/policy/assignment/role/deactivation changes, acknowledgement versus completion, dealership payments/reversals/voids, rental partial receipt/reversal/dated void balances, 125-row complete exports and clipped downtime. Earlier Phase 2–4 suites remained passing. One pre-existing Phase 3 concurrent test incorrectly assumed which worker wins; it now checks duplicate rejection against the actually committed reference. This is not separate legacy approval-regression work.

**Browser verification:** one private-fixture pass exercised native owner/employee/bookkeeper sign-in, owner schedule/policy/forecast saves, independent jobs, saved summary and live/snapshot separation, reports/CSV, own employee reminder acknowledgement/source access and privileged-page/export denial, bookkeeper report/finance access and current-role changes. Read-only static captures after workflow restart/owner role restoration verified the retained summary's historical label, Oct 9 period and 132 captured exceptions, with exactly one saved summary for the Oct 10 occurrence. The report export was HTTP 200 private/no-store CSV with 125 data rows (126 logical lines). Employee privileged-page probes redirected to its dashboard and export probes returned 403. A user demoted to BOOKKEEPER lost responsibility export (403) but retained authorized finance export (200), as intended.

Desktop 1280×720 and mobile 390×844 owner overview, automation, reports and summary rendered with no measured document-level horizontal overflow. Screenshot observations: overview `razxub`/`0c7hnc`, automation `ovmexs`/`6dnzay`, reports `bcmgnd`/`xxl8cz`, summary `podn1r`/`0gw94h`. The browser tool did not provide filesystem screenshot outputs, so no saved screenshot files are claimed. The development overlay showed generated Field-ID hydration warnings in the new automation/report forms; a Phase 5-only native implicit-label wrapper removes those generated IDs without altering the separate legacy-label task. Its deterministic server-render/control association test passed alongside all seven Phase 5 rules tests (**2 files / 8 tests**); the final wrapper fix was checked cheaply, not by another full browser pass.

Initial browser setup was blocked by a quote-wrapped temporary datasource override, not a proved app authentication failure. The corrected exact unquoted override connected, and inherited auth configuration remained present. Normal workflow was restored and no project process retained the fixture URL before only that database and its private registry were removed. Saving zero operating weekdays correctly failed the existing at-least-one-day validation; the tester selected Monday and explicitly scheduled the summary for all days. **Not captured:** a separate fresh protected schedule POST after owner role restoration and direct bookkeeper owner-only route probes; server/unit permission tests cover those service denials but are not falsely labeled browser results. No real accounts/business tables were used or truncated.

**Publication:** native Git push still rejected its credential. During verification remote main advanced to `6aff1a1`, containing the separately verified GitHub App upload bridge. That newer work was normally merged, preserving both histories, its safe synchronization implementation and Phase 5. Root frozen-lockfile installation and workspace typechecks passed; the bridge's four tests passed. `pnpm git:check` and `pnpm git:push` used the already authorized GitHub App, verified exact blob/tree/commit identity and advanced main only by fast-forward (`force: false`). The uploaded implementation merge is [4bf865c](https://github.com/MostValuableWebDesign/Quick-Pass-Emissions-OS/commit/4bf865c392f8ce3d565515b748f2350735e7df6b), and an independent `git ls-remote` matched its full hash. Final evidence/last UI clarification are published as a subsequent commit and its final remote hash is checked at completion. No native credential repair or force-push is claimed; source publication is not an app deployment.

**Operational limits:** no actual persistent external scheduler/dead-man monitor was provisioned, no production deployment or production migration was performed, and external email/SMS remains disabled. Independently triggered CLI/POST behavior is testable locally; that is not proof of scheduled production execution. Before live use owner confirmation of schedule/closures, recipients/timing, inventory observation/coverage/lead/threshold values, source records, backups and failure-monitoring responsibility is required. Read PHASE5.md and docs/OPERATIONS.md for exact behavior and recovery.

**Final display clarification:** unconfigured forecast rows suppress technical fallback observation windows, averages and lead times rather than presenting them as owner-selected business values. The two native-field/forecast-rendering tests plus seven automation rule tests passed (**2 files / 9 tests / zero skipped**). Typecheck, lint and the standard production build passed again on the reconciled final source. This cheap confirmation is separate from the completed database-backed 136-test run and the one private browser pass; no second browser pass is claimed.

**Completion synchronization:** the project-main synchronization brought in the existing private browser regression runner, its safety tests and narrow preview-origin checks. Those changes are retained. The isolated runner keeps its owned-database/browser mode and signal cleanup; only its non-browser mode runs the Phase 4→5 sentinel upgrade, so browser fixtures still start empty. An automatic merge corrupted existing Phase 3 test scopes; the verified incoming-main version was restored, including its actual-concurrent-winner duplicate-reference assertion. The final combined isolated run passed **16 files / 140 tests / zero skipped**, retained the migration sentinels and removed only its disposable database. This supersedes the earlier full-suite count. The previously published GitHub history is retained as a merge parent rather than overwritten after project synchronization.

## Phase 4 — October 10, 2026 (America/New_York)

Implemented in the current Quick Pass workspace after confirming it was an empty Git repository with no commits or remote. Imported the complete Phase 3 delivery and preserved all Phases 1–3 source. This checkout contains complete Phases 1–4. Phase 4 publication was authorized on October 10, 2026, together with a standing instruction to commit and push completed, verified Quick Pass OS changes. No production migration or deployment was performed. Earlier publication statements below are historical, not a claim that this checkout is published. Read PHASE4.md for workflows and limits.

Verified on isolated local PostgreSQL 18 and the final production application build:

- All five migrations applied on fresh disposable databases; repeat deployment found no pending migrations. A separate upgrade first applied only migrations 001–004, inserted employee/pay/certificate/bay/rental-agreement/charge/payment sentinels, then applied 005 and confirmed their application snapshots were byte-equivalent. New dealership and finance registers remained empty.
- **91 Vitest tests passed, none skipped, across 10 files:** all prior 71 plus 4 Phase 4 rule tests and 16 PostgreSQL finance workflows. Coverage includes exact subtotal/tax rounding/overflow, dated aging buckets/statuses/reversals/voids, date validation and CSV formula protection; employee read/write/export denial and fresh role/deactivation checks; owner-only billing configuration including rejection of blank tax/net-day values; versioned directory/contact/term records; service dates/references/void history and atomic invoice allocation; retained original invoice billing/line snapshots after account edits; independent approval/version conflicts/external delivery dates; simultaneous payments/overpayment, duplicate/backdated/future receipts and retained full reversals; unpaid void/rebill history; shared references across dealer/rental/manual finance, including simultaneous cross-domain writers; manual/verified/estimated separation and independent evidence review; retained voided entries; all six audited CSV exports with signed cents/original billing identity; direct SQL money/quantity/self-review bounds; and reports/exports including 101 records while the list caps at 100.
- **6 Playwright Chromium workflows passed against the final build:** all five prior workflows plus the complete dealership/finance flow. It creates an illustrative dealer/contact, authorizes net-30 terms and a hypothetical 750-basis-point tax as owner, records ten completed services at 1,000 cents each, snapshots a 10,750-cent invoice, separately approves and records external delivery without sending email, records a 4,000-cent partial receipt (6,750 remaining), appends a full negative reversal, verifies aging includes an older issue date, records and independently verifies a 2,500-cent utility expense, downloads CSV retaining the -4,000-cent reversal, verifies persistence, denies employee direct directory/account/invoice/finance/report/export access, and checks 390px mobile fit. Fixture records are illustrative only.
- `npm run typecheck`, `npm run lint` and `npm run format:check` passed. Package manifest/lockfile and migration files 001–004 match the Phase 3 baseline byte-for-byte. Exact-cent displays use integer arithmetic, including aggregate amounts.
- **`npm run build -- --webpack` passed.** Default `npm run build` again failed because this host prevented Turbopack's CSS worker from binding a port (`Operation not permitted`). The successful alternate production build, with normal authentication/security configuration, was used for browser checks. Default builder success is not claimed.
- Desktop/full-page and 390px mobile finance screenshots were visually reviewed; mobile overflow checks passed. The browser waits for actual page content before negative permission assertions/screenshots.
- Fresh `npm audit --omit=dev` reported **zero vulnerabilities**. Full audit retains the same five high-severity development-tool package entries: braces, micromatch, fast-glob, @next/eslint-plugin-next and eslint-config-next. Dependencies were not changed. Read docs/OPERATIONS.md for exposure/update guidance.

Tests ran only on explicitly disposable local `_test` and `_demo` databases; no real business records were accessed. The local runners, test credentials, databases, builds, dependencies and browser traces are ignored and excluded from source transfer. Current source adds migration 005; never reset business data or rewrite already-applied migrations.

Actual dealer identities/contacts, agreed rates, tax treatment (including explicit zero), payment terms, service/receipt evidence, invoice numbering, opening A/R, independent reviewers, accounting source records and CSV import mappings require owner/accountant confirmation. Reports separate manual records, independently reviewed evidence, estimates and missing completeness; they do not establish profit, bank reconciliation, tax liability or complete books. They use entered effective dates and current review state, so late records/reviews can change prior-date views. Exact-reference checks cannot detect duplicate economic events entered under different references; explicit attestation and external reconciliation remain necessary.

PDF/email delivery, automatic accounting posting, bank/payment integrations, credit notes/discounts/refunds/partial reversals, complex taxes/fees, foreign currency, frozen historical financial statements and Phase 5 automation are not implemented. The supported Phase 4 workflow and accounting CSV boundary are complete locally. Real deployment-origin checks, backups/restore, external scheduler operation and real-data reconciliation remain unverified.

## Phase 4 publication checks — October 10, 2026

Fresh publication checks passed TypeScript, ESLint, Prettier, all 91 tests with none skipped on a newly migrated disposable PostgreSQL database, and the webpack production build using local test authentication configuration. All five migrations applied; repeat migration found no pending migrations. The six passing browser workflows above are the implementation verification results and were not repeated during publication. Publication builds on Phase 3 commit `0c3c3d8`; prior migrations and dependencies remain unchanged. Deployment remains separate.

## Phase 3 — October 10, 2026 (America/New_York)

Implemented locally on the complete Phase 2 source, preserving its package/lockfile and prior migration bytes. This delivery includes all Phases 1–3, rather than a Phase 3-only patch. Read PHASE3.md for the exact workflows and limits. Phase 2 was published as commit `37ae2c4`. Phase 3 publication was authorized on October 10, 2026; this commit builds on that Phase 2 history. No production migration or deployment was performed.

Verified on isolated local PostgreSQL 18 and the production application build:

- Migration 004 and all four migrations on fresh databases applied successfully; repeat deployment found no pending migrations. A separate upgrade check first applied only Phases 1–2, inserted employee/pay/certificate sentinels, then applied 004 and confirmed those records were byte-equivalent in the application snapshot. New business registers remained unconfigured.
- **71 Vitest tests passed, none skipped:** the existing 49 tests plus 4 Phase 3 rule tests and 18 Phase 3 PostgreSQL workflows. Coverage includes role/deactivation checks, owner-only layout/identifier authorization, unknown bay condition, versioned downtime, verified vendor references, equipment archive guards, employee report field restrictions and SQL-safe detail shapes, assignment/work/review/cost history, concurrent ticket updates, closure-aware duplicate-safe preventative generation and bounded catch-up, preserved scheduled due times, alert resolution, chemical opening counts/frozen units/chronological ledger/stale versions/overspend, rental ownership/bay type/overlap, full-month snapshots/month-end dates, duplicate charges, concurrent partial payments/overpayment, reversal permissions/history, unpaid voids, agreement closing and direct database bounds/overlap constraints.
- **5 Playwright Chromium workflows passed:** all three Phase 1 workflows, the full Phase 2 payroll/certificate workflow, and the full Phase 3 workflow. The latter verifies six-bay setup/status, vendor/equipment persistence, employee issue reporting, manager assignment, employee work submission, manager completion with a 2,500-cent cost hidden from the employee, scheduled preventative tickets, chemical opening 1,000 mL → consumption 600 mL → remaining 400 mL and low-stock alert, owner rental authorization, bookkeeper full-month charge/4,000-cent partial receipt with 6,000 cents remaining, manager reversal retaining the negative record, direct employee bay/rental denial and mobile fit. Fixture records are illustrative only.
- `npm run typecheck`, `npm run lint` and `npm run format:check` passed. Source comparison verifies unchanged package manifest/lockfile and unchanged migrations 001–003. The portable-source diff whitespace check was clean. The archive corruption check passed and all 114 archived files matched their source bytes; local credentials and host-specific paths were excluded.
- **`npm run build -- --webpack` passed.** Default `npm run build` failed because this host prevented Turbopack's CSS worker from binding its port, including the permission retry. The standard builder is not reported as passing. The alternate production build uses normal authentication/security configuration and was used for browser verification.
- Desktop and 390px mobile bay screenshots were visually reviewed; overflow assertions passed for bays and the employee ticket screen.
- Fresh `npm audit --omit=dev` reported **zero vulnerabilities**. Full audit reports the same five high-severity development-only Next ESLint/braces package entries: braces, micromatch, fast-glob, @next/eslint-plugin-next and eslint-config-next. Dependencies were not changed. See docs/OPERATIONS.md for exposure and update guidance.

Local tests use explicitly disposable `_test` and `_demo` databases. The source archive excludes all credentials, runtime dependencies, builds, database files and browser traces. Existing real business data was not accessed. Real bay labels/condition, equipment, verified vendor contacts, inspection responsibilities/intervals, chemical units/opening stock/thresholds, tenants, agreements and payment history require owner/staff configuration. The hosting database must support the standard btree_gist extension for migration 004. No actual production backup/restore, deployment hostname, external scheduler, real-data reconciliation or third-party integration was verified.

Phase 3 limits include recorded-time downtime, fixed six-slot types, closed-ticket follow-up corrections, calendar-day maintenance intervals with closure skipping, no chemical unit conversion/order submission, full-calendar-month rent without prorating/deposits/fees/tax/credits, full payment reversals, and no renter portal or photo storage. These are explicit in PHASE3.md and the relevant screens. Phases 4–5 remain planned.

## Phase 2 — October 10, 2026 (America/New_York)

Implemented locally on Phase 1 commit `c590363`: effective-dated owner-authorized pay/commission configuration, personal daily emissions counts and atomic imports, independent source approval, ended payroll periods, approved worked-minute inputs/completeness attestation, exact-cent draft revisions/snapshots/review/export, certificate opening/reconciliation/usage/void ledger, estimated depletion/reorder alerts, purchase request/approval, external-order records and partial physical receipts. See PHASE2.md for precise semantics and limits.

Verified against isolated local PostgreSQL 18 databases and the production application build:

- Additive migrations 002 and 003 applied successfully to the existing `_test` database. Fresh disposable demo databases applied all three migrations. Repeat migration execution found no pending migrations. The original Phase 1 migration is unchanged.
- **49 Vitest tests passed, none skipped:** the existing 27 tests plus 8 Phase 2 calculation/validation/forecast tests and 14 Phase 2 database workflows. Coverage includes personal daily threshold/eligibility, effective-dated selection, exact-cent rounding/overflow, CSV formula escaping, current role/deactivation checks, count/import duplicates and atomic rollback, independent source approval, correction version/reapproval, roster/completeness guards, retained payroll revisions/snapshots, approved-only export, self-compensation denial, period/draft concurrency, unknown opening stock, reconciliation versions, concurrent usage, duplicate movement references, purchase approval separation, partial/duplicate/excess receipts, estimates and database nonnegative checks.
- **4 Playwright Chromium workflows passed:** the 3 Phase 1 workflows and a complete Phase 2 flow from owner-authorized arrangements/policy through separately approved counts/time inputs, gross draft review and downloaded exact-cent CSV; plus opening stock, independently approved purchase, external-order reference and confirmed delivery increasing stock from 100 to 400. Employee direct payroll/certificate reads and CSV were denied. Approval/export persistence was verified across reloads. Tests use a freshly seeded isolated demo database; Phase 2 test contexts simulate distinct client IPs while production login throttling remains enabled.
- `npm run typecheck`, `npm run lint`, `npm run format:check` and `git diff --check` passed.
- **`npm run build -- --webpack` passed.** The default `npm run build` Turbopack CSS-worker process could not bind a port on this host (`Operation not permitted`), including the permission retry. This is recorded as an environment limitation, not a successful default-builder check. No framework/security setting was disabled.
- Desktop and 390px mobile certificate screenshots were visually reviewed. Sidebar overflow was fixed; payroll/inventory screens label demonstration databases. Mobile overflow checks passed.
- Fresh `npm audit --omit=dev` reported **zero** vulnerabilities. Full audit still reports five high-severity package entries in the development-only Next ESLint/braces chain (`braces`, `micromatch`, `fast-glob`, `@next/eslint-plugin-next`, `eslint-config-next`). Dependencies/lockfile are unchanged. Audit's suggested framework-config downgrade was not applied. See docs/OPERATIONS.md.

Phase 2 was published as commit `37ae2c4`. No real-business database migration or deployment was performed. Local test/demo credentials, database runtime, browser traces, generated builds and node_modules are excluded from delivery. Git history records the Phase 2 publication. Real compensation, personal-count definition and completeness, payroll roster/export mapping, stock reconciliation, ordering terms and approvers require owner configuration. The application cannot independently verify manual records against an official analyzer or payroll processor. No automatic payments/orders, tax/overtime engine, email/SMS, external scheduler changes, regulated-system integration or production restore drill is claimed.

Known operating limits include latest-100 lists, fixed pay per entire period, no periods crossing pay-arrangement changes, immutable approved payroll with later amendments handled by the payroll processor, human completeness attestation, one outstanding certificate purchase and no ordered-purchase dispute workflow. See PHASE2.md. At that Phase 2 delivery, Phases 3–5 remained planned; the Phase 3 verification above supersedes that scope.

## Phase 3 publication checks — October 10, 2026

Fresh publication checks passed TypeScript, ESLint, Prettier, all 71 tests with none skipped on a newly migrated disposable PostgreSQL database, and the webpack production build with local test authentication configuration. Repeat migration found no pending migrations. Browser workflows were not repeated during publication; the five passing browser workflows above are the implementation verification results.

## Phase 2 publication checks — October 10, 2026

TypeScript, ESLint, Prettier, git diff whitespace checks and the webpack production build passed again before publication. The publication test rerun passed 24 tests and skipped 25 database tests because TEST_DATABASE_URL was not configured; the full 49-test and 4-browser-workflow results above are from the implementation verification, not this rerun.

## Prior Phase 1 baseline — October 9, 2026

The previous delivery passed 27 logic/database tests and 3 browser workflows, initial/repeated migrations, TypeScript, lint, formatting and a production build. Its production audit was clean, with the same five development-tool findings. It was published separately as commit c590363.

Phase 1 limits remain: one shift per employee/date; one certification-expiry field; no task attachments; recurrence changes use pause/replacement plus audited overrides; closure/open-day changes do not rewrite existing instances; no self-service password recovery email. No real business database, Replit deployment, backup service, external scheduler, email delivery or accounting/regulated integration was verified during that baseline.

Database tests truncate their explicitly isolated `_test` fixtures. `npm test` without TEST_DATABASE_URL skips database suites; never report skipped tests as passed. Never point test credentials at business data.

# Service & Support — October 10, 2026

- Application typecheck, full workspace `pnpm run typecheck`, ESLint and Prettier passed.
  The shared workspace check passed for API, Canvas, application and scripts; no
  unrelated Canvas changes were made.
- All **228 Vitest tests passed, none skipped**, in **26 files**, on a uniquely owned
  disposable `_test` PostgreSQL database. Upgrade checks retained approved payroll,
  approved invoice and signed-reversal sentinels; the isolated database was removed.
  New checks include role/active restrictions, employee private-field exclusion, strict
  provider-only mutation, manager confirmation/category/status versions, explicit
  category preferences and clearing, contact history scope/persistence, archive
  relationships and concurrent/repeated support import preservation.
- **One complete protected Service & Support Playwright journey passed, no skips**,
  using `E2E_DIRECT=1 E2E_SUPPORT_ONLY=1`. The exact completion marker and exit zero
  were independently reported by the tester. It covered desktop filters/preferences,
  contact destinations/extensions, saved management metadata and equipment association,
  employee self-history/reloads/private exclusions, narrow maintenance association,
  archival/history, bookkeeper denial, missing contacts, 390px fit and keyboard focus.
  No phone, email or external destination was activated. Mobile captures were visually
  reviewed; Next's development issue badge partly obscures one captured provider card.
  The final prominent Call label/help text were checked by compilation, not another
  browser pass.
- Standard **`pnpm run build:app` passed** (Next 16.4 Turbopack). One existing backup
  utility dynamic-filesystem tracing warning remains. Emitted trace manifests contained
  no private import inputs, uploaded sources or support backups. No deployment occurred.
- The normal managed application workflow restarted against its unchanged pinned
  business database and reported ready. A screenshot of protected `/vendors` correctly
  showed the public sign-in boundary; protected screens were verified with the isolated
  signed-in browser journey, not that unauthenticated screenshot.
- Source application was **development preview only**, after a private pre-migration
  backup, storage identity verification and another verified backup at apply:
  **4 unconfirmed vendors created, 0 updated, 0 unchanged, 0 conflicted, 2 review-only
  items skipped/staged**. Repeat preview: **4 unchanged, 2 skipped, 0 created/updated/conflicted**.
  No dates, preferences, physical associations, tickets or contact histories were
  manufactured. See [docs/SERVICE_SUPPORT.md](docs/SERVICE_SUPPORT.md) for the exact
  imported-versus-staged mapping and unsupported fields.

## Login branding redesign — 2026-10-10

- Replaced the login branding panel with a navy/seafoam/ivory design, custom inline emissions/carwash illustration, service icons and a compact mobile welcome. Existing sign-in endpoint, field validation and error handling remain unchanged.
- Visually checked at 1440 × 1000 and 390 × 844. The phone layout had no horizontal overflow; required email/password controls and `/api/sign-in` form action were verified in the browser. No credentials were submitted.
- After incorporating shared main through `67f288d`, typecheck, ESLint and the production build passed. All 427 tests passed in 42 files using a separately created and removed disposable test database; none skipped. Login source formatting passed.
- Repository-wide formatting fails on eight pre-existing files from the newly fetched dashboard/retest changes. The existing database-maintenance filesystem tracing build warning remains. The full authenticated browser suite was not rerun for this presentation-only change. No deployment occurred.

## 2026-10-12 — Schlage door access

Added Security → Door access for the owner's selected Schlage Encode BE489WB.
The fixed-origin Seam integration records durable staff/temporary code requests,
replacement/revocation, last-known door status and 15-row code/history pages.
Owners register hardware; management permissions are rechecked under personnel
and security locks at request and provider dispatch. Queued actions cannot use
an inactive actor or remove a newly privileged target's access. Staff removal
queues revocation atomically. No plaintext PINs are stored, returned or audited.
Read [DOOR_ACCESS.md](DOOR_ACCESS.md) for provisioning and confirmation limits.

Verified locally:

- `npm run typecheck` and `npm run lint`: passed.
- Full owned isolated suite: **627 tests in 73 files passed**, no skipped tests.
  Includes 29 new provider/persistence tests for authorization races, timeouts,
  duplicate submission, delayed confirmation, replacement ordering, staff removal,
  temporary native scheduling, event matching, pagination and credential isolation.
- Additive migration `202610120006_door_access` applied to isolated PostgreSQL.
  Existing approved payroll, invoice and signed-reversal upgrade sentinels retained.
- `E2E_DOOR_CONNECTED_ONLY=1` owned browser run: **2 checks passed**, no skips,
  covering registration, staff issue/change/revoke, provider-confirmed removal,
  PIN clearing, reload persistence and manager controls with a synthetic transport.
- `E2E_DOOR_ACCESS_ONLY=1` owned browser run: **3 checks passed**, no skips,
  covering owner/manager setup, responsive navigation and anonymous/legacy denial.
- `npm run build`: passed using an unreachable verification-only database.
  All **64** production trace manifests were checked; none reference private
  verification files or the synthetic door-provider preload/fixture.
- Changed supported files pass Prettier. Repository-wide `format:check` still
  flags **39 untouched files**; no broad formatting rewrite was included.

The full default **32-check browser suite was attempted before integrating concurrent contact-form updates and failed**. Several
existing checks target controls absent in the pulled pre-change source, including
`Toggle theme`, `+ Add an employee`, old certificate settings and the Settings
`Run operations check` button. Other legacy workflow assertions also failed.
The strict completion guard was retained; this run is not counted as passing.
Updating those existing workflow tests is outside this door integration change.

No real Seam credentials, connected Schlage account or physical locks were used.
Live provisioning, actual keypad tests, deployment and a persistent scheduler
remain external setup. Push status is distinct from deployment.

## 2026-10-12 — Google Business Profile Analytics (local, uncommitted)

Pulled shared main through `d2384cc` before implementation. Added Analytics navigation,
explicit station grants/mapping, official OAuth state/browser/PKCE flow, encrypted
server-side tokens, refresh/disconnect/reconnection, persistent bounded sync queue,
raw expiring Google response caches, daily/manual historical requests, metric/monthly
coverage/comparisons, reviews and separate feedback themes/drafts, documented marketing
observations and owner action/follow-up history. No listing or review write endpoint.
See [GOOGLE_ANALYTICS.md](GOOGLE_ANALYTICS.md) for exact setup and reporting limits.

Verification:

- **669 tests in 75 files passed**, none skipped, using a uniquely owned disposable
  PostgreSQL `_test` database. The additive migration applied and retained existing
  approved payroll, approved invoice and signed-reversal upgrade sentinels.
- New tests cover fresh roles and station grants, personnel-lock races, OAuth state
  user/browser/expiry/single-use/generation checks, encrypted tokens/context/tampering,
  required scope, fixed endpoints, refresh and revocation, idempotent queues/caches,
  claims/stale workers, retry failures, pagination, retention, explicit zero versus
  missing/delayed data, DST/leap/month boundaries, incomplete VIN retest evidence,
  thresholded keywords, deterministic recommendations and owner action history.
- **Two Analytics setup/access browser checks passed**, covering owner registration,
  persisted action history, May filters, 390px fit and manager denial without a grant.
- **One complete synthetic Google browser workflow passed**, covering actual application
  OAuth initiation/callback/cookie handling, authorized location discovery/mapping,
  authenticated independent job processing, explicit zero/threshold/review display,
  reload persistence and disconnect removal. Google HTTP responses and consent redirect
  were intercepted only in the explicit runner-owned test mode. No real Google data,
  credentials or account was used; no skips counted. Initial fixture assertions were
  corrected for the shared cooldown and the disappearing disconnect form.
- TypeScript and ESLint passed. Production build passed with an unreachable build-only
  database, confirming rendering/build does not require provider or business DB access.
  **66** production trace manifests contained **zero** private verifier or synthetic
  provider references. Changed supported files pass Prettier; repository-wide formatting
  still fails on **39 untouched files**.
- The default browser manifest now includes the two Analytics checks (**34 total**, or
  37 with station history). Strict per-file/count/skip guards remain. The full default
  suite was not rerun; previously documented stale workflow-selector failures remain.

Read-only observation of the already signed-in Google Performance page showed May–October
2026 with separate interaction views. That browser observation did not populate the app
or verify API authorization. **Live Google authorization: unverified. Live Google sync:
unverified. External scheduler: not provisioned. Deployment: not performed. Commit/push:
not performed, as requested.**

Station-linked retail collections and actual refunds have no existing source register;
Analytics labels those unavailable and keeps unallocated dealership receipts/reversals
separate. Google raw content is cached for 29 days under its current API policy; business
records, mapping, grants and owner-entered actions survive builds/restarts. There is no
permanent Google archive, inferred conversion/ROI, automatic reply or fabricated insight.

## 2026-10-12 — Analytics publication verification

Merged the incoming marketing commit `5ffdb1b` while preserving both feature
histories, schemas, migrations and browser suites (35 default checks).
Post-merge TypeScript and ESLint passed. Focused analytics, marketing rules,
navigation and browser safety tests: 71 passed. Full local Vitest run:
456 passed, 232 skipped; skipped database tests are not verification.
Production webpack build passed with an unreachable build-only database;
it emitted expected missing local auth configuration warnings. The sandboxed
Turbopack attempt was stopped after making no progress. No live Google
authorization/sync, database/browser rerun, scheduler provisioning or deployment
was performed during publication. Earlier implementation verification above
remains a separate record.

## 2026-10-12 — Owner-triggered manual Google sync

Reused the existing OAuth, encrypted token storage/refresh, mapping, grants and
independent worker. Sync now creates an explicit persistent request and advances
bounded worker pages from the submit interaction; Resume sync continues an
interrupted request. Page rendering/filter changes make no Google requests.
There is no daily Google enqueue path or scheduling cursor. Independent jobs
only drain manual requests and maintain expiry; operations, owner email, door
access and Marketing behavior remain unchanged.

Forward migration `202610120008_manual_google_sync` preserves credentials and
cached content, initializes published generations, and cancels ambiguous legacy
queued/running/retry work. Workers cannot claim tasks without manual request
provenance. Published responses, including partial first imports, retain their
original fetch times during failed refreshes. Replacement paginated resources
publish only after their final page. Request success requires every resource to
complete; partial/failed states, explicit coverage, per-source freshness, full
request success time, reconnect instructions and shared Retry-After backoff are
separate. Monthly charts use missing-value gaps and explicit partial coverage.

Verification:

- **702 tests in 77 files passed, none skipped**, in a uniquely owned disposable
  PostgreSQL `_test` database. The normal upgrade verifier retained approved
  payroll/invoice/signed-reversal sentinels. A dedicated migration test retained
  existing encrypted credentials/cache and canceled all three legacy active states.
- Coverage includes OAuth/token refresh/revocation, roles and station grants,
  request-to-worker completion, duplicate prevention, partial failures and review
  pagination, preservation of old/partial data and timestamps, missing/delayed/zero
  definitions, date boundaries, shared quota backoff and disabled daily enqueueing.
  Existing automation/email/door/Marketing tests remain in the full suite.
- **Two Analytics setup/access browser checks passed**. **One complete synthetic
  OAuth → mapping → Sync now → metrics/reviews → reload → disconnect browser check
  passed**, without a terminal command or a separate `/api/jobs` request from the test.
  Provider responses and consent were synthetic; this is not live authorization.
- TypeScript, ESLint and production build passed. Build used an unreachable build-only
  database. **71 production trace manifests** contained zero private verification
  references; **45 client chunks** contained zero checked Google credential/fixture
  markers. Changed supported files pass Prettier. Repository-wide formatting has
  existing unrelated failures; no unrelated formatting sweep was performed.
- Source search found no Google daily enqueuer, scheduling cursor or obsolete backfill
  button in current runtime code. Only migration history mentions the removed cursor.
  The full default browser suite was not rerun; the three targeted Analytics checks
  are the browser coverage claimed here.

**Locally implemented: yes. Tested: isolated automated checks above. Live Google
OAuth authorization: unverified. Live Google sync: unverified. Deployed: no.**
External Google project/API approval, client credentials, production consent
configuration, canonical HTTPS redirect registration and persistent worker recovery
provisioning remain operator setup. A presence-only check found no local Google client ID,
client secret, encryption key or canonical BETTER_AUTH_URL configured; no secret values
were printed. Deployed environment configuration was not inspected. The exact runtime callback is displayed in
Analytics; detailed steps are in [GOOGLE_ANALYTICS.md](GOOGLE_ANALYTICS.md).

## 2026-10-13 — Shared Performance reporting scope and toolbar

Pulled shared main before editing. The compact toolbar precedes headline numbers
and every Performance panel, with employee focus at left and Save layout, reporting
dates and Refresh panels at the top right. The date picker supports a single day,
inclusive range, direct date entry and keyboard navigation. Save layout explicitly
persists the existing account layout; automatic layout saving/reset/retry remain.

Trend previously expanded single-day selections to a separate seven/thirty-day
window and filtered out Sundays. It now uses the same inclusive start/end and
employee as headline totals, Employees, Busy hours and Commission progress. The
independent Trend selector and obsolete Sunday filter are removed. Legacy trendDays
URLs remain accepted but cannot broaden the reporting scope. Missing dates remain
unknown gaps. Station comparison lines and the existing whole-shop daily commission
threshold retain explicit labels while employee metrics follow the selected focus.
Refresh keeps the existing export lock, cooldown, bounded batches and cache fallback.
No business data migration or deployment is included.

Verification:

- 67 focused calculation/calendar/layout/format tests passed. They cover single-day
  scope regardless of legacy trendDays, inclusive ranges, Sundays, missing dates,
  employee totals and retest lookback boundaries.
- Both isolated Performance browser workflows passed: shared toolbar above totals,
  single-day Trend, actual date-range application retaining employee focus, employee
  changes retaining dates, Sunday selection, explicit account saving, reload persistence,
  drag/resize/reset, commission pagination, manager restrictions, mobile sizing and
  mobile date-picker bounds/Escape focus return.
- The full disposable-database suite ran: **712 passed, 1 failed, none skipped** across
  78 files. The remaining Marketing cancellation test has an October 12 report end
  while voidService records today's October 13 cancellation; it expects CANCELLED
  within the earlier report. Marketing source/tests were unchanged. No full-suite
  success is claimed. The related retest expectation was updated to the selected-day
  30-day lookback instead of the obsolete expanded trend window.
- TypeScript, ESLint and changed-file formatting passed. Production build and final
  mobile date-picker checks passed. The build used an unreachable build-only database;
  71 production trace manifests contained zero private verification references. Repository-wide formatting
  retains unrelated existing failures. The default browser suite was not rerun.

Publication follows the standing shared-main policy; pushing is not deployment.

## 2026-10-13 — Employee payroll pay and commission adjustment panel

Pulled shared main, then exposed the existing dated payroll configuration services
in an owner-only **Adjust pay & commissions** panel on Payroll & commissions.
Owners select an employee from the existing 15-item paging scope and save base
pay by hourly/daily/weekly/fixed basis, or configure commission eligibility,
personal/shop approved count basis, daily threshold, rate and optional volume boost.
Existing rates prefill the forms. Exact dollar entry converts to integer cents
without floating-point arithmetic; missing/invalid amounts are rejected while
explicit zero remains valid. Percentage increase/decrease reuses the existing
source-version checks, exact rounding and bounds.

Every save requires an effective date and reason and appends the existing durable
version and audit history. Frozen payroll dates and duplicate effective versions
remain blocked; approved snapshots are unchanged. Performance estimate Pay setup
remains separate and is explicitly identified. Managers can read the overview
and history but cannot authorize rate changes. No migration, wage payment,
external message or deployment is involved.

Verification:

- 54 focused payroll input/calculation/summary/rule/browser-isolation tests passed.
- One complete isolated browser workflow passed: exact daily base, commission and
  volume-boost setup, percentage base increase and commission decrease, updated
  overview, reload persistence, audit reasons, independent employee selection,
  phone fit and manager exclusion. No skips or business data were used. Initial
  checks caught a server/client pagination-prop issue and accessible select-label
  mismatches; both were corrected before the passing run.
- Full isolated PostgreSQL suite: **736 passed, 1 failed, none skipped** across
  80 files. The remaining unchanged Marketing test expects today's October 13
  cancellation in a report ending October 12. Existing payroll authorization,
  frozen-date, concurrency, snapshot and transaction-history checks passed.
- TypeScript, ESLint, changed-file formatting and production build passed. Build
  used an unreachable build-only database. The 71 production trace manifests contained
  zero private verification references. Repository-wide formatting retains unrelated
  baseline failures. The default browser suite was not rerun;
  its strict manifest now additionally includes the payroll-adjustment workflow.

Publication follows the standing shared-main policy; deployment is separate.

## 2026-10-13 — Monday payday banner and daily acknowledgement

The owner confirmed Monday payroll. A shared app banner beside the certificate
alert uses Eastern calendar days: Saturday yellow/two days away, Sunday orange/one
day away, Monday red/payday, absent Tuesday–Friday. Review payroll opens the existing
page. Acknowledge for today persists an account-and-date-scoped audit event, hiding
only that owner/manager's reminder until the next Eastern date. Acknowledgment is
not payment confirmation and does not alter payroll or hide other accounts' alerts.
It survives reloads/builds through the existing PostgreSQL audit ledger. No schema
migration, payment, email or new scheduled job is introduced.

Calendar reads are read-only and roles are rechecked under existing locks. The
acknowledgment transaction resolves today's date after acquiring those locks,
rejects stale/future/off-window dates, and deduplicates repeated clicks. The client
refreshes this display on navigation/focus/visibility and Eastern midnight; it
never enqueues automation or makes a provider request. Unrelated jobs are unchanged.

Verification:

- 17 focused calendar/browser-isolation tests passed, covering Eastern versus UTC
  midnight, Monday windows, non-alert weekdays, DST and year boundaries.
- Full isolated PostgreSQL suite: **759 passed, 1 failed, none skipped** across
  83 files. All eight new database checks passed: read-only display, durable own-day
  acknowledgement, independent accounts/days/weeks, no payment confirmation, stale
  submissions, repeat-click concurrency, legacy-role denial and deactivation races.
  The remaining unchanged Marketing test still expects an October 13 cancellation
  in a reporting period ending October 12; no full-suite success is claimed.
- One isolated browser workflow passed through yellow Saturday, orange Sunday,
  red Monday, acknowledgement/reload/navigation, same-tab next-day return on focus,
  account isolation, next-week return,
  payroll link and phone fit. Computed background colors were verified and synthetic
  desktop/phone banner captures visually inspected. The owned clock fixture extends
  only test sessions while advancing dates and restores their original timestamps;
  production authentication policy is unchanged.
- TypeScript, ESLint and production build passed. Build used an unreachable build-only
  database. The 71 production trace manifests had zero private/clock-fixture references.
  Changed files pass formatting; repository-wide formatting retains existing
  unrelated failures. The default browser suite was not rerun. Its strict manifest
  additionally includes the payday workflow; isolated clock code is never imported by
  application runtime code. Clock manipulation is limited to the explicit targeted
  payday mode; the default browser suite keeps its real clock/session policy.

Publication follows the standing shared-main policy; deployment is not performed.

# Preview business signup and provisioning — December 6, 2026

New visitors can now choose **Create an account and business** from the login page without an
existing account or invitation. They enter their business and Owner details and choose a password;
the app creates the Owner account and unconnected business, signs them in, and opens the setup
wizard. Email verification is not claimed and no email is sent. This public self-signup is
preview-only, origin-checked, and rate-limited by hashed IP and email identifiers.
The first user-facing attempt exposed a routing omission: `/api/business-signup` was not in the
managed artifact's web-service path list, so the preview sent the POST to the shared API service
and received its 404. The route is now explicitly routed to the Quick Pass web service.

The separate Account settings workflow remains available to an active Owner of the original Quick
Pass workspace when creating a business for a different Owner. It returns a private 48-hour
invitation link and does not send email. Production signup/provisioning, publishing, and external
providers remain off.

Verification:

- `pnpm exec tsx scripts/onboarding-browser-check.ts --direct --public-signup-only` passed **6/6**
  on a runner-created disposable database: signup entry from login without a session, account and
  business creation, immediate sign-in to `/setup/business`, password persistence, unverified
  email status, no invitation/email record, and Owner-attributed audit record. The test removed its
  database, isolated cache, and sample file.
- `pnpm exec tsx scripts/onboarding-browser-check.ts --direct --provisioning-only` passed **6/6**
  on a runner-created disposable database: protected Account entry point, form navigation,
  unconnected/setup-required business, preview-origin invitation link, owner-attributed audit
  record, and the invited Owner entering `/setup/business`. The test removed its database, cache
  and sample file.
- `pnpm exec vitest run tests/provisioning-access.test.ts`: **2/2 passed**, including role,
  workspace and production/deployment denial checks.
- Through the managed preview, `GET /signup` returned **200** and a same-origin empty-form
  `POST /api/business-signup` returned **303** to `/signup?error=invalid` (expected validation,
  no database writes), rather than the shared API's 404.
- `pnpm run typecheck`: passed. Changed files pass Prettier. Filtered full-app ESLint has **zero
  errors and five existing warnings**.
- The unfiltered `pnpm run lint` includes an existing `.next-workspace-check-renewals` generated
  cache and reports thousands of generated-code errors. `pnpm run format:check` still reports the
  six unrelated baseline files listed above.
- After the signup addition, the managed preview restarted cleanly, the configured development
  storage identity and ownership checks passed, and `/healthz` returned HTTP 200. Desktop and phone
  signup screens rendered in the preview. The full app test suite and production build were not
  rerun. No production database, email, payments or publishing was touched.

# Solo-owner business feature controls — December 7, 2026

Business Features now use one business-scoped policy for employee management, staff scheduling,
payroll tracking, commissions, staffing alerts, and inspector certification. Owners can enable
or disable each tool and set a payday weekday. A solo owner's directory profile does not count as
a payroll payee. Payroll notices require an active non-owner payee, an effective pay arrangement,
and a saved payday. Disabled payroll and commissions are omitted from their relevant dashboard,
operations, performance, and Daily Owner Email content while historical payroll records remain
available. Staffing jobs stop before station or mail-provider calls unless alerts, a saved rule,
an active owner alert, operating hours, and staff are ready. Quick Pass retains its legacy payroll
defaults and Monday schedule.

Verification:

- Focused Vitest checks: **61/61 passed**, covering new-business defaults, solo-owner/payroll
  readiness, external payroll configuration, Quick Pass defaults, variable payday, dashboard and
  payroll presentation, branded Daily Owner Email output, staffing worker readiness, and no
  provider calls when staffing alerts are disabled.
- App typecheck passed. App ESLint passed with **five existing warnings** in unrelated performance,
  dealership-VIR, and invoice-PDF files. All changed TypeScript/CSS files passed Prettier; Prisma
  schema formatting completed.
- Repository-wide `format:check` still fails on eight unrelated files: `docs/SERVICE_SUPPORT.md`,
  `docs/staffing-alert.md`, `PHASE2.md`, `public/images/invoice-dealerships/SOURCES.md`,
  `ROLLOUT_REHEARSAL.md`, `src/app/(app)/security/doors/page.tsx`,
  `src/modules/automation/overview.ts`, and `tsconfig.json`.
- The full `test:isolated` run exceeded its 300-second limit after its migration-sentinel check and
  isolated migration; it produced no full-suite result. No live business data was used by the
  disposable test database.
- The managed development preview restarted, completed its storage/ownership checks, and Next.js
  reached Ready. Prisma reports the development schema up to date. The browser capture showed the
  sign-in screen, so authenticated Business Features, dashboard, operations, and email-preview
  screens were not visually verified in this pass.
- No production database, email, invitations, payments, or publishing were touched.

# Business feature choices and optional app services — December 7, 2026

Business setup and Business Features now distinguish an enabled feature from a connected
provider. Core emissions areas remain available. Dealer billing and its invoice/payment pages
appear only for businesses that selected billing; invoice drafts do not require Stripe, and
payment links require that business's own Stripe connection. Tag renewal is not a default,
including for Quick Pass, and appears in task creation and schedules only when explicitly
selected. Optional camera, door access, marketing, inbox, and daily owner email choices gate
their own pages and new work without deleting saved settings or history. Quick Pass retains its
configured payroll behavior.

Verification:

- Focused feature, navigation, dashboard, owner-report, and manager tests passed: **93/93**.
  The synthetic solo walk-in, staffed/outside-payroll, dealer-billing, and Quick Pass payroll
  cases passed.
- The isolated manager database suite passed **35/36**. Payroll task history remained visible,
  disabled Payroll did not create new tasks, and the bounded catch-up test passed after using
  the always-available GENERAL area. One unrelated vendor-contact test still expects five rows
  even though the supplied contact list contains two; it observed two rows.
- A combined isolated run passed **185/190** tests across 12 files. Two Marketing database
  cases still supply UUID invoice numbers that the existing invoice-format validator rejects.
  These vendor/Marketing test issues remain open and were not expanded into this feature pass.
- Quick Pass app typecheck passed. ESLint reported **zero errors and five warnings**. All files
  changed for this work pass Prettier. The full app `format:check` still reports seven unrelated
  formatting files. Workspace-wide typecheck remains blocked by existing mockup-sandbox
  TypeScript/Vite errors; the Quick Pass app's own typecheck passes.
- The managed preview restarted, completed its development storage and ownership checks, and
  reached Next.js Ready. The browser preview rendered the login screen; authenticated pages
  were covered by tests, not a signed-in browser session.
- Isolated tests used disposable databases that were removed afterward. No production data,
  publishing, live invitations, email, or payments were touched.

# Disconnected GCAF guidance for Performance — December 7, 2026

Performance and Dashboard now use the same verified connection status as Certificates. With no
connection and no saved report for the selected range, both show one “Connect GCAF to see station
performance” message; only owners get the business-settings link. Counts stay unavailable, and
empty charts, source-refresh statuses, and refresh controls are hidden. Saved reports remain
available while disconnected, and connected stations keep their normal refresh behavior.

Verification:

- Focused UI, Dashboard, source-refresh and report-calculation tests passed: **48/48**.
- The isolated Chromium signup flow created a disposable business with a station named Cedar Lane.
  Its new Dashboard and Performance checks passed: one setup message, owner settings link,
  unavailable counts, and no visible empty charts or refresh status. Overall, **34/38** checks
  passed; four unrelated reminder-policy, camera, door-access and Quick Pass staffing assertions
  failed. The runner removed its disposable database, server cache and sample VIR.
- The isolated database test reached and passed Cedar Lane's disconnected portal status, shared
  render status, Dashboard status and no-saved-report assertions. Its broader test file finished
  **5/6** because a later, unrelated door-access assertion expected a disabled feature to return
  `configured: false`; the current guard rejects it with “Enable door access in Business Features
  first.”
- App typecheck passed. ESLint reported **zero errors and five existing warnings**. Changed files
  pass Prettier. Repository-wide formatting still reports seven unrelated files:
  `docs/SERVICE_SUPPORT.md`, `docs/staffing-alert.md`, `PHASE2.md`,
  `public/images/invoice-dealerships/SOURCES.md`, `ROLLOUT_REHEARSAL.md`,
  `src/app/(app)/security/doors/page.tsx`, and `tsconfig.json`.
- The Cedar Lane browser checks used a synthetic station in the disposable preview flow. The
  existing Cedar Lane preview workspace was not read or changed, and its authenticated pages were
  not visually inspected. No provider calls, production data, publishing, live invitations, email
  or payments were used.
- The managed preview restarted successfully, verified development storage ownership, and reached
  Next.js Ready. An unauthenticated `/dashboard` preview request showed the sign-in page; the
  authenticated state was covered only by the isolated browser flow above.

# App-wide dealership billing and invoice access — December 8, 2026

Dealerships and invoices are available in every business workspace, independent of the legacy
saved `dealershipBilling` value or optional setup selection. Business Features labels billing as
app-wide instead of exposing a workspace toggle. Provider connections remain workspace-specific:
email delivery still requires that workspace's connected sender, and payment links require that
workspace's own Stripe connection. Existing invoices and history are preserved; no schema or
production change was made.

Verification:

- Focused isolated feature, invoice-email, invoice-lifecycle, finance and GCAF checks passed:
  **128/128** across nine files. The business-feature suite was rerun after adding a direct
  protected-feature assertion: **10/10** passed.
- Quick Pass typecheck passed. ESLint reported **zero errors and five existing warnings**.
  `git diff --check` passed.
- The production build completed, including `/invoices/[id]`, `/dashboard`, `/performance` and
  `/settings/gcaf`.
- The managed preview restarted and reached Next.js Ready. Its server compiled the protected
  invoice page without the former feature-gate error. The screenshot browser was unauthenticated
  and showed sign-in; authenticated invoice UI was not visually inspected.
- Isolated tests used disposable databases and removed them. No production database, live email,
  payments or deployment was used.
- After this app-wide change, eligible past-month invoices now precheck “Includes previously
  unbilled inspections” and insert its paragraph into the editable payment note. Invoice-email
  tests passed **18/18**; typecheck, ESLint and Prettier passed. Current/invalid months and resends
  remain unchanged. The restarted preview compiled the protected invoice route; the screenshot
  browser showed sign-in, so the authenticated form was not visually captured.

# Owner-managed GCAF login updates — December 8, 2026

Business Settings → Connect GCAF now offers Cedar Lane owners a username/password form for the
environment-managed GCAF station. The app verifies the login against the configured station and
analyzer before saving an encrypted station-specific override. Failed verification preserves the
previous login. Owners can remove the override and return to the shared Replit environment
credentials. The UI never displays a saved username/password, and the shared environment secrets
are not modified by this form. No schema migration was needed.

Verification:

- The isolated GCAF database suite passed **8/8**, using the synthetic test provider to verify
  successful credential replacement, failed-update preservation, encrypted storage, shared-secret
  fallback and override reset.
- The GCAF setup UI tests passed **2/2**. App typecheck, changed-file ESLint, Prettier and
  `git diff --check` passed.
- The optimized production build completed, including `/dashboard`, `/performance` and
  `/settings/gcaf`. The managed preview restarted and reached Next.js Ready; the protected GCAF
  route redirected to sign-in and returned HTTP 200 after that redirect. The screenshot browser
  was unauthenticated, so the signed-in page was not visually inspected.
- A non-isolated full Vitest invocation also ran and reported **27 failures**, **1,143 passes** and
  **484 skipped**. It included a duplicate-station fixture collision in an existing GCAF test and
  failures in other suites. It was not used as feature evidence; the focused database verification
  used the isolated temporary database and passed.
- No live GCAF login, publish or deployment was performed. The focused GCAF database verification
  used and removed a disposable temporary database.

# Georgia Weekly Brief access — December 8, 2026

Georgia Weekly Brief access now uses the same server-side eligibility rule in the sidebar, the
Emissions page shortcut, and the reader route. OWNER/ADMIN members qualify when an active station
within their authorized workspace has an owner-confirmed Georgia program or a verified GCAF
connection. Unconfirmed station names and addresses do not grant access.

Verification:

- The isolated Georgia Brief database suite passed **2/2**, including an ADMIN restricted to a
  station with no saved program flag: it remained hidden before GCAF verification and appeared in
  navigation and reader access after a verified connection was recorded.
- App typecheck, changed-file ESLint and Prettier passed. The optimized build compiled
  `/emissions/georgia-weekly-brief`; the managed preview restarted and reached Next.js Ready.
- The screenshot browser was signed out and redirected to sign-in, so the signed-in menu was not
  visually inspected. No production database, live provider, publish or deployment was used.
