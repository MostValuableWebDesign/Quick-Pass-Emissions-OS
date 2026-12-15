# Quick Pass Emissions

> Saved records live in persistent PostgreSQL, outside build files. Normal startup applies safe migrations and checks the storage connection. Read [DATA_PERSISTENCE.md](DATA_PERSISTENCE.md) before entering live records, changing databases or restoring backups.

> This app now lives inside the shared pnpm workspace. Start with the
> [repository README](../../README.md) for installation, builds, and normal Git
> synchronization. The npm instructions below also apply to a standalone export
> of this app; do not run root `npm ci` in the pnpm workspace.

A PostgreSQL-backed Phases 1–5 business application for Quick Pass Emissions, Tag Renewal & Carwash. Next.js App Router, TypeScript, React, Tailwind, a shadcn-style Button primitive, Lucide, Prisma, Better Auth, and Zod. No real business records or financial balances are included.

**Operations manager:** `/operations` joins existing operational registers with persistent responsibilities, execution/oversight ownership, checklists, dependencies, independent review, inventory/problem follow-ups, and an editable weekly schedule with availability, breaks, commitments, interruption capacity and preview/approval. Supplies and external payment/deposit evidence remain separate from financial confirmations. Existing promotions gain explicit owner-approved eligibility/minimum-price rules. Manager duties generate idempotently on workspace access with a retained catch-up cursor; no new runner or automatic external action is added. Read [OPERATIONS_MANAGER.md](OPERATIONS_MANAGER.md) for configuration, safeguards and limits. `E2E_MANAGER_ONLY=1 pnpm run test:e2e` runs the isolated browser workflows.

**Emissions-only product:** one login opens `/dashboard`, the **Manager Dashboard**.
Desktop and phone navigation provide Emissions, Performance (owner only), Certificates,
Certification & Renewals, Employees, Payroll, Dealerships, Invoices, Payments and shared station
tools without a workspace selector. Existing emissions URLs and server-side role checks are unchanged.
Car Wash, chemical inventory/monitoring and detail rentals are retired for every account.
Old pages explain retirement and link to Dashboard; sensor receivers return HTTP 410.
Wash-only task generation, maintenance plans, alerts, rental reminders and inventory forecasts
are excluded from current operations. Shared property equipment, analyzer service, vendor
follow-ups and independent tag renewal remain available. Historical tables/records are not
dropped, deleted or seeded over; no schema migration is required. Archived reports remain
historical evidence, not a live operational interface.

**Actionable alerts:** Manager Dashboard → Needs attention consolidates the former Owner
Exceptions rules, with owner-only exceptions still restricted to owners. The old `/overview`
landing redirects owners to that panel; historical summaries remain available from Dashboard.
Only overdue, unpaid invoices become attention items; invoices within terms stay in Invoices.

**Certificate stock:** Dashboard, Certificates and Operations Manager use the same last
successful station/analyzer-scoped GCAF reading, timestamp and configured GCAF threshold.
The separate physical-count ledger remains historical evidence, not a competing live balance.
Freshness uses the existing five-minute provider-cache lifetime. A stale or failed read retains
the last known count and asks to verify stock rather than presenting a fresh reorder decision.
Owner-configured background refresh runs only Monday–Friday 8 AM–6 PM and Saturday 8 AM–5 PM
Eastern time; Sundays and recorded closure dates are skipped.
Verified zero is valid; no successful reading displays “Stock unavailable.” A current count
above the threshold can warn of depletion within two days, based on positive-quantity
analyzer order intervals—not proven consumption. No separate depletion-warning setting exists;
observation-window and planning-lead settings are not warning windows. Orders remain in the
official GCAF portal. Run `E2E_DIRECT=1 E2E_DASHBOARD_ALERTS_ONLY=1 pnpm run test:e2e`
for the disposable, separately bound browser checks without switching the normal preview.

**Workspace theme:** the Quick Pass Emissions palette uses navy `#00345B` navigation, blue `#0078BD` actions and selected states, white/off-white work surfaces, blue-gray `#F5F8FB` panels and `#D8E2EB` rules, with charcoal `#343B3F` text and muted `#586166` labels. Locally hosted Barlow Condensed is reserved for major headings; ordinary text remains system sans-serif. The palette covers the shell, login, Dashboard, payroll, inventory, maintenance, billing, reports, settings and Performance charts in light/dark themes and desktop/tablet/phone layouts. Green remains for passing and other positive status semantics. Run `E2E_THEME_ONLY=1 npm run test:e2e` to verify every main navigation page in an isolated browser.

**Sign-in:** a professional management login with the Quick Pass navy/blue branding, preserved station photography and native sign-in, plus responsive desktop/tablet/phone layouts and accessible form controls. Run `E2E_LOGIN_ONLY=1 npm run test:e2e` for its isolated browser workflow.

**Security:** a separate **Security → Camera viewing** category reserves an authenticated page for future Reolink viewing. Owners and managers can open the responsive coming-soon page; it has no camera connection or credential entry yet. Confirm the camera/NVR model and connection details before implementing playback inside Quick Pass. Reolink browser support varies by model ([official compatibility guide](https://support.reolink.com/articles/900000501083-Which-Cameras-NVRs-Home-Hub-Can-be-Accessed-via-Web-Browsers/)); browser support alone does not establish that embedding will work. Run `E2E_SECURITY_ONLY=1 npm run test:e2e` for owner/manager navigation and anonymous/legacy-role rejection checks.

**Dashboard:** today’s Eastern-date snapshot separates imported tests and reviewed commission eligibility, dealer/rental receipts, dealer billing, retail estimates, other recorded estimates and verified manual revenue. Employee gross separates approved base and commissions; missing daily inputs remain incomplete. The main action list contains only current low stock, certifications due soon, and overdue unpaid dealer/rental balances, ordered by urgency with 15 items per page. Quick actions open certificate ordering, Service & Support, payroll and owner Performance. Dashboard visits are read-only; they do not generate jobs, approve sources or change balances.

**Station performance:** the owner-only **Performance** view adds verified original-report imports, explicit identity/coverage/count review, revenue evidence separation, outcome breakdowns, daily/hourly trends, an employee payroll-evidence table, and draggable/resizable panels saved per owner in this browser. Comparisons require reviewed complete historical coverage; partial pay periods are not prorated. Live portal synchronization and current-day earnings forecasts remain unverified/unsupported, not simulated. Read [STATION_HISTORY.md](STATION_HISTORY.md) for secure setup, source discovery, operating instructions and limitations.

**Retired chemical monitoring:** sensor ingestion, inventory screens, refill controls and related operational alerts are disabled. Existing records and internal historical readers are retained; [CHEMICAL_LEVEL_MONITORING.md](CHEMICAL_LEVEL_MONITORING.md) documents the old implementation, not an active product feature.

**Test export limits:** Performance and daily-count lookups share one persistent station reservation across owners and app processes. Manual refresh uses the same 60-second completion cooldown and five-minute failure cooldown. Each Performance run issues at most three requests, each covering at most three historical days; single-day empty checks count toward that budget and today is fetched separately first. Verified batches stay cached and missing history can continue after cooldown. Network work has a shared 45-second deadline, with a two-minute abandoned-reservation recovery window. Cached reads remain available; there is no background polling. Additive migration `202610120002_station_test_export_gate` creates coordination state without changing station snapshots or business ledgers.

**Performance scope:** a compact toolbar above all numbers and panels controls the inclusive reporting dates and employee focus. Trend, Busy hours, Commission progress, Employees and headline totals use the same selection, including selected Sundays. There is no independent Trend period. Date range, Save layout and Refresh panels sit at the top right; Save layout stores the current panel arrangement in the owner account (layout changes also save automatically). Source refresh retains its shared cooldown and cached-data fallback.

**Performance panels:** **Busy hours** shows counted tests by report-local clock hour for the selected dates and employee, identifies the busiest observed hour, and flags incomplete timing instead of filling missing hours with zero. Free retests are excluded. **Commission progress** follows the existing Performance estimate: $1 per counted whole-shop test above 50, resetting each day. Employee filters retain the shop threshold; selected estimates respect Pay setup eligibility and work adjustments. Daily progress has 15 days per page, with unknown counts explicitly unavailable. These are Performance estimates, separate from approved payroll. Both panels support move/resize and saved browser layouts; existing two-panel layouts retain their order and sizes. Run `E2E_PERFORMANCE_PANELS=1 npm run test:e2e` for the two isolated panel workflows.

**Testing pace:** the headline and Employees table show **Typical time between tests**, the median of consecutive test gaps paired separately for each employee and report date. Free retests count toward pace but retain their revenue/commission exclusions. All-staff/range values pool eligible gaps, not employee/daily medians; overnight boundaries never contribute. Open **Performance → Pace settings** as an owner to save a station-wide long-gap threshold (1–1439 whole minutes). Only gaps strictly longer than the limit are excluded and labeled “Excluded long gap”; no cause is assumed. Blank means no long-gap limit. Settings persist in PostgreSQL with audit history and stale-edit protection, independently of wages and personal panel layouts. The metric reports used/excluded gaps and fully timed date coverage; incomplete employee/day timing is omitted rather than bridged. Source timestamps have minute precision and do not measure inspection duration.

**Payroll & commissions:** employee-first daily/weekly base rates, approved daily/weekly commissions,
average commission per approved day, effective-dated exact/percentage pay changes, progressive
personal-volume incentives, latest approved gross payroll and a durable transaction history.
The owner-only **Adjust pay & commissions** panel selects each employee and saves exact-dollar
or percentage base/rate changes, eligibility, personal/shop count basis, daily thresholds and
optional volume boosts. Choose an effective date and record the reason; the existing ledger
retains every version. Employee selection and history use 15 items per page. Performance
report-estimate Pay setup remains separate from payroll rates.
Payroll display lists use 15 items per page; approved exports include all rows. Owners configure
rates and changes; management prepares/reviews records. Read [PHASE2.md](PHASE2.md) for pay
bases, approval evidence and the additive migration that preserves existing data.

**Contact addresses:** employee, dealership and vendor create/edit forms share keyboard-accessible
US address suggestions, structured fields, apartment/suite preservation and a manual fallback.
Saved source labels distinguish provider-selected streets from manual entries; neither claims
postal validation. Configure the optional server-only `GEOAPIFY_API_KEY` to enable live lookup.
See [address lookup setup and behavior](docs/ADDRESS_LOOKUP.md). Vendor address edits are separate
from business-contact verification. `E2E_ADDRESSES_ONLY=1 npm run test:e2e` verifies all three workflows.

## Quick start

**Historical inspections:** **Performance → Refresh panels → Retrieve historical VIRs** collects structured VIR history through the existing station portal. Defaults to 24 months, with authorized scope, bounded foreground processing, persistent checkpoints, source downloads and separate retrieval/extraction coverage. Normal refreshes retain incremental VIR history. No CSV/Excel upload workflow or paid scheduler is used. Returning-vehicle reporting excludes all known retests, separates unknown classifications and requires explicit payment evidence. Live two-year availability is unverified. Read [INSPECTION_HISTORY.md](INSPECTION_HISTORY.md).

Use Node.js 22.12+ (22 or 24 LTS recommended), npm, and PostgreSQL 16+. Actual validation for this delivery is recorded in [VERIFICATION.md](VERIFICATION.md).

```sh
npm ci
cp .env.example .env
# Set DATABASE_URL, BETTER_AUTH_URL and a random BETTER_AUTH_SECRET (32+ characters).
npm run db:generate
npm run db:migrate
```

Provision an empty database separately using your PostgreSQL host. Migration 004 requires the standard `btree_gist` extension; ask the database administrator to provision it if your migration role cannot create extensions. Set an HTTPS `BETTER_AUTH_URL` in production. Generate each secret independently with `openssl rand -hex 32`. Never commit `.env`.

Create the first owner once, on a database with no users. Set `BOOTSTRAP_EMAIL`, `BOOTSTRAP_NAME`, and a unique `BOOTSTRAP_PASSWORD` (12–128 characters) in your local environment or secret manager, then:

```sh
npm run bootstrap
# Remove BOOTSTRAP_PASSWORD from your environment after bootstrap.
npm run dev
```

Open [localhost:3000](http://localhost:3000). Configure operating days in **Settings & audit**, create staff records, create recurring responsibilities, and record shifts. Staff records have no login. Owners may grant Owner or Manager access and issue a private invitation from that profile. Share invitation links privately; invitations are not emailed automatically. Invitation tokens are stored as hashes and expire after 48 hours.

Normal production commands:

```sh
npm ci
npm run db:generate
npm run build
npm run db:migrate
npm start
```

The server binds to `0.0.0.0`; set `PORT` for a different port. If npm 12 reports blocked lifecycle scripts, explicitly run `npm run db:generate` and approve only reviewed package install scripts if your environment needs them. Linux/macOS native packages must be installed on the target platform with `npm ci`; do not transfer `node_modules`.

## Management-only access

Only OWNER and ADMIN (Manager) accounts can sign in, use existing sessions, activate invitations or change passwords. Legacy EMPLOYEE and BOOKKEEPER identities are retained for business history but have no app access. Migration `202610100011_management_access` retires their credentials, sessions, unused invitations and unresolved personal alerts while retaining staff, payroll, schedules, tasks, maintenance and finance records. Startup applies migrations automatically; builds never reset data.

Owners and managers enter all task progress, maintenance work, support history and approvals. Automated alerts go only to management. The employee self-service certification route has been removed. Staff records remain available for management's payroll, scheduling, certifications and assignment tracking.

## What works

- Invite-only email/password accounts, server-stored sessions, Owner and Manager access only, current role/active-account checks, login throttling, and session revocation on deactivation/role changes.
- Employee profiles, role assignment, archival through deactivation, duties, work areas, manager-only notes and a certification expiry field. Compensation is configured separately in the owner-only payroll workflow.
- One shift per employee/date, a navigable seven-day schedule, shift edits/removal and assigned duties.
- One-time, daily, weekly, monthly, quarterly and annual task templates; assignments, deadlines, priorities, notes, blocked work, completion and manager review.
- Persistent task history, audited corrections/reassignment, live overdue counts, management dashboard data and operational notifications.
- Dark/light themes, collapsible desktop navigation, mobile navigation and touch-friendly task actions.
- Authenticated independently triggered operations jobs, PostgreSQL advisory locking, duplicate prevention, closure exclusions and job-run history.

- Effective-dated owner-authorized pay/commission arrangements, approved personal daily test counts, versioned corrections and duplicate-safe count imports.
- Ended payroll periods, independently approved time inputs/completeness attestations, exact-cent gross drafts, retained calculation revisions, separate approval and approved CSV export.
- Certificate opening/reconciliation counts, consumption/void ledger, estimated depletion/reorder alerts, independent purchase approval, external-order references and partial physical receipts.

- Owner-confirmed six-bay layout, equipment/vendor registry, downtime, corrective tickets, management-recorded issues and work progress, reviewed repairs and scheduled preventative maintenance.
- Chemical stock ledger/low-stock alerts and owner-authorized detailing agreements, monthly charges, received payments and reversal history.

Read [PHASE2.md](PHASE2.md), [PHASE3.md](PHASE3.md) and [PHASE4.md](PHASE4.md) for workflows, permissions, configuration and operating limits. Dealership billing includes immutable approved snapshots, signed receipts/reversals, dated aging and complete CSV exports. Finance separates manual, independently reviewed and estimated records; it is not bank reconciliation or complete accounting. No business wage/stock values are seeded and no payments or external orders are executed.

## Phase 5 automation

Phase 5 adds **Owner exceptions**, **Schedules**, **Automated reminders**, **Summary archive**, **Events & reminders** and **Operational reports**. Read [PHASE5.md](PHASE5.md) before configuring schedules, recipients or forecasts. The independent CLI/POST worker persists duplicate-safe historical summaries and in-app deliveries; opening a page never schedules work. Reminder email/SMS remains disabled; daily owner email is separately configured as described below. See VERIFICATION.md for publication status and the repository README for the authorized GitHub App fast-forward fallback when native Git authentication fails. Production deployment and actual persistent scheduler provisioning are separate.

## Local demonstration data

Use a **separate, empty, local** database whose name ends in `_demo`. The seed refuses production mode, remote hosts, non-demo names and any database containing users. Do not bootstrap an owner first on a demo database.

Set `ALLOW_DEMO_SEED=true` and a unique `DEMO_PASSWORD` (12–128 characters), then:

```sh
npm run db:migrate
npm run seed:demo
npm run dev
```

Demo login accounts: `owner@example.test` and `manager@example.test`. Staff records for Demo Al and Demo John have no credentials. Both management accounts use the password **you supplied**. The app shows a prominent demonstration banner. Sample shifts, operating days and completed duties are illustrative, never confirmed business facts. Demo employee names deliberately include “Demo.” Nothing sets real employee wages, actual certificates, revenue, rental terms or dealer rates.

For this delivered workspace only, an ignored `.env` and isolated PostgreSQL data under the parent `work/` folder were used for verification. They are not in the portable source archive or Git. Provision your own PostgreSQL database for ongoing use.

## Verification commands

```sh
npm run typecheck
npm run lint
npm run format:check
npm test
npm run build
```

`npm test` runs unit tests and clearly skips database tests unless `TEST_DATABASE_URL` is set. For database tests, use a disposable database with a name ending in `_test`:

```sh
DATABASE_URL="$TEST_DATABASE_URL" npm run db:migrate
TEST_DATABASE_URL="$TEST_DATABASE_URL" npm test
```

**Database tests truncate their isolated fixtures. Never point them at business data.** The isolated runners create and remove their own temporary databases and synthetic accounts; they do not seed or restart the business app. The database connection must allow creating a temporary database.

```sh
npx playwright install chromium
# On a local development machine (uses a private ephemeral server port):
E2E_DIRECT=1 npm run test:isolated
E2E_DIRECT=1 npm run test:e2e
```

In Replit, omit `E2E_DIRECT=1` to use the configured preview port; that port must be free. `DATABASE_URL` supplies the connection to the PostgreSQL server, and the runners generate their own database name, signing secret and private sessions. `DEMO_PASSWORD` and a pre-seeded app are unnecessary. `E2E_CHROMIUM_PATH` optionally selects an installed browser.

The default browser command requires all 47 checks across navigation, personnel/invitations, tasks, payroll, certificates, maintenance, chemicals, rentals, dealer billing, finance, Phase 5 automation and Performance panels (50 with station history enabled). Phase 5 covers configuration, summary delivery and immutability, reminders, CSV reports, failed-job retry and role restrictions. A missing workflow file, skipped test, failure or retry fails the completion guard. Targeted security/theme/login/support/import/certificate/station modes remain available and report only their selected coverage. Browser traces, screenshots and video are disabled; temporary sessions and reports are private and removed on completion.

## Scheduling

Monthly dealership draft preparation is described in [MONTHLY_INVOICES.md](MONTHLY_INVOICES.md).
It covers the previous month's saved unbilled services, excludes observed federal holidays,
and preserves owner review before emailing. Enabling the app setting does not provision a
persistent scheduler.

**Automated reminders and in-app business summaries** use the
[hourly Replit schedule](JOB_SCHEDULES.md#hourly-replit-setup). Use `0 * * * *` in UTC
and run `pnpm --filter @workspace/quick-pass-emissions-os run jobs:hourly`.
Settings → Automations → Schedules shows saved times, hourly pickup, and recent
runner evidence. Editing those settings does not configure Replit.

For other jobs, configure a [compatible job trigger](JOB_SCHEDULES.md#trigger-options-and-costs) to execute `pnpm run jobs` or POST to `/api/jobs` with `Authorization: Bearer <CRON_SECRET>`. For arbitrary minute targets, use the persistent worker. Use a random token of at least 32 characters. Jobs must have the same DATABASE_URL and business deployment configuration. The browser is not the scheduler. The manual **Run operations check** button is for setup/recovery.

New task templates attempt immediate generation. A failed generation keeps the template and tells the manager to retry; it does not falsely report that the task was lost. Due dates and overdue dashboard counts are computed against current server time. Notification generation occurs on the next successful job. Inspect job history and monitor failures externally.

Read [BUSINESS_RULES.md](BUSINESS_RULES.md) before configuring recurrence or changing already generated duties.

## Handoff

- [REPLIT_SETUP.md](REPLIT_SETUP.md): GitHub transfer, provisioning and deployment.
- [PHASE3.md](PHASE3.md): carwash, maintenance, chemicals and rental workflows.
- [PHASE2.md](PHASE2.md): payroll and inventory workflows, permissions and limits.
- [ARCHITECTURE.md](ARCHITECTURE.md): boundaries, data model and security.
- [BUSINESS_RULES.md](BUSINESS_RULES.md): time, lifecycle and business assumptions.
- [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md): owner decisions before live operations.
- [DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md): remaining phases.
- [AGENTS.md](AGENTS.md): future coding-agent instructions.
- [docs/OPERATIONS.md](docs/OPERATIONS.md): backup, recovery, maintenance and security notes.

## Door access

**Security → Door access** supports the selected Schlage Encode BE489WB through Seam: staff and temporary keypad codes, staff-code changes, revocation, last-known door status and durable history with 15 items per page. Owner connection setup is required; API acceptance remains pending until provider confirmation. See [DOOR_ACCESS.md](DOOR_ACCESS.md). Existing credentials and hardware have not been live-verified.

## Monday payday reminder

Payroll is paid every **Monday**. The shared management banner is **yellow Saturday**
(two days away), **orange Sunday** (one day away), and **red Monday** (payday), using
America/New_York calendar dates. It is absent Tuesday–Friday. **Review payroll** opens
Payroll & commissions. **Acknowledge for today** hides the banner for the signed-in
owner/manager's current Eastern day, persists across reloads/builds in the existing
PostgreSQL audit ledger, and does not hide other managers' reminders. The next day
and next week's reminders return independently. Acknowledging does not record a
wage payment. The UI refreshes calendar state on navigation, focus and Eastern
midnight; it creates no scheduled jobs, email or payments. No external scheduler or
new database migration is required. `E2E_PAYDAY_ONLY=1 npm run test:e2e` verifies the
full banner flow with an owned synthetic clock.

## Daily owner email

Owner-only **Settings → Automations → Daily owner email** provides recipient selection, a live report preview, saved reports and email history with 15 rows per page. The owner-requested schedule is **6:30 PM America/New_York**, every day, for the **current day**. Delivery starts paused; configure the server email provider and persistent scheduler, then enable it explicitly. Reports separate estimated revenue, billing, receipts and incomplete payroll. Read [OWNER_DAILY_EMAIL.md](OWNER_DAILY_EMAIL.md) for activation and recovery.

## Google Business Profile Analytics

**Analytics** connects an authorized Google business account, maps its location to
an owner-confirmed Quick Pass station, and compares available daily/monthly Google
metrics with cached paid-inspection/free-retest evidence and documented marketing
observations. Managers need explicit Analytics station access. Reviews, separate
feedback themes, suggested replies and owner action/follow-up records are included.
Click **Sync now** for the selected period and comparison dates; the explicit interaction
processes the durable request, with **Resume sync** after interruption. Google daily
enqueueing is disabled; independent jobs only recover manually requested pages/retries
and maintain retention. Previously usable data stays visible with its original freshness.
No replies are posted. Unavailable collections/refunds and incomplete days remain
clearly labeled. Setup, source retention and independent sync instructions are in
[GOOGLE_ANALYTICS.md](GOOGLE_ANALYTICS.md). Google authorization, real sync and
production deployment must be verified separately.

## Marketing

**Marketing** provides persistent campaigns, separate budget/spending records, optional customer-reported sources, validated single-service dealership promotions, receipt-based results, action reviews and private approved/draft materials. **Analytics** is grouped here as well. Google Business insights/reviews are explicitly unavailable until authorized data is connected. Nothing sends marketing messages, buys ads or publishes replies. See [MARKETING.md](MARKETING.md) for metric definitions, permissions, billing boundaries and local verification.
