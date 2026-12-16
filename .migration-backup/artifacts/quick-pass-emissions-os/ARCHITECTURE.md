# Architecture

## Certificate email delivery

Certificate emails use a versioned `CERTIFICATE_EMAIL` ReminderPolicy, not generic dated
ActionReminders. GCAF readings stay current for a fixed five minutes shared by status checks
and Dashboard; this is independent of the background runner schedule. No policy means no
standalone email opt-in.

`CertificateAlertSchedule` is the owner-controlled hourly/four-hour/daily refresh interval,
separate from outbound email opt-in. A dedicated, one-hour Scheduled Deployment command checks
this row, uses a durable lease, and only refreshes the existing read-only GCAF balance workflow
when due during Monday–Friday 08:00–18:00 or Saturday 08:00–17:00 Eastern time. Sundays and
recorded closure dates skip refresh and certificate alert processing; an eligible check resumes
at the next open window. After failures it retries on the next eligible invocation. A selected interval alone
does not create or activate Replit's Scheduled Deployment. The deployed website remains the
existing Autoscale target.

The existing protected jobs CLI/API and owner-email job call the certificate worker, reusing
the scoped GCAF refresh, source cooldowns and shared actionable-alert function before daily
summary generation. A post-refresh clock prevents a newly fetched reading from being treated
as future-dated relative to job start. Page reads never evaluate or send email.

`CertificateEmailIncident` has a database-enforced single open scope/kind incident.
`CertificateAlertEmail` has one frozen message per incident/user, durable leases, first
attempt time, retry state and provider acceptance. Certificate alerts use the connected Quick Pass
Gmail mailbox, independently of the Resend-based daily owner/payroll emails. The existing public
HTTPS email app URL remains required. Every send verifies the Gmail profile and reconciles
Sent using a stable Message-ID and per-delivery header. A timeout, uncertain response, abandoned
worker or post-send transaction failure enters REVIEW, never a blind automatic retry.
Owners may check Sent and retry after five minutes, within a 23-hour review window.
The same existing personnel/automation
locks serialize incident transitions, opt-out/role rechecks and bounded sends. A successful
GCAF cache write also closes recovered incidents transactionally, so recovery is not lost
between worker polls. Previously attempted old-sender records require manual provider review.
Accepted records are never retried; opt-out and resolution cancel undelivered work.

No live opt-in or new scheduled deployment is seeded. The isolated browser email sink refuses
business databases and blocks external networking; its synthetic messages/credentials are
never application configuration or production delivery fallbacks.

## Emissions-only product boundaries

The same role-filtered registry supplies complete desktop/mobile navigation without
workspace switching. Manager Dashboard remains the signed-in home. Emissions composes
the existing certificate and owner-only Performance views; original URLs, fresh-role
checks, streaming, payroll and payment contracts remain in place.

Shared product-scope predicates exclude bay-linked/wash-only equipment and maintenance,
explicit wash work areas, legacy wash duty titles/sources, and sensor incidents from
live lists, exception reports, schedules, notifications and generators. Analyzer,
tag-renewal kiosk and unassigned shared property equipment remain supported. Wash
targets are rejected by mutation services as well as hidden in forms. Retired pages
explain the change and link to Dashboard; chemical/sensor endpoints return HTTP 410.
Rental reminders and chemical forecasts no longer generate current operational work.

Historical tables and rows stay intact, with no schema migration or destructive cleanup.
Historical category identities remain stable for archive/import readers, but new directory
settings expose emissions/shared categories only. Outgoing owner snapshots carry their
product scope; pre-retirement queued emails require review rather than changing a frozen
message/idempotency key or automatically delivering obsolete wash alerts. No new external
service, worker, payment system or deployment was introduced.

The Georgia Weekly Brief is shared, read-only emissions news for every authenticated OWNER
and ADMIN across all business workspaces; it never depends on a station, jurisdiction choice
or GCAF connection. The Dashboard, sidebar, Emissions shortcut and reader route are always
available to management. The existing independent scheduler verifies public Georgia sources
and publishes one shared issue per week. The operator can inspect run status or retry an
incomplete check. See [Georgia Weekly Brief](GEORGIA_WEEKLY_BRIEF.md) for coverage and setup.

## Certification renewals

`src/modules/renewals` reads the existing employee certification date and a new
`StationAuthorization` record scoped by the hash of the current `GA_STATION_ID`. The raw station
ID is not persisted in renewal records or returned to the page. `CertificationRenewalHistory`
stores append-only before/after expiration, progress, owner and application-submission snapshots
with actor name and time; a database check requires exactly one employee or station source per event.
Georgia filing dates and warnings apply when the active station matches a verified GCAF connection
or has an owner-confirmed `Station.emissionsProgram` value. Station name, address and employee home
address are not jurisdiction signals. Without either confirmation, File by stays blank and no
Georgia filing warning is created. The date-only filing deadline is 30 calendar days before
expiration, with a 60-day default warning. A complete application submission is owner-recorded and
suppresses the filing reminder without changing expiration; expiry still alerts. Confirming a
renewed expiration closes the old cycle and calculates the next deadline from the new date.

The read uses a fresh OWNER/ADMIN check in a read-only transaction. Mutations recheck roles under
the existing automation lock order; employee changes retain the existing owner-only restriction
for privileged employee records; only OWNER can record a complete application submission.
Confirmed date changes update the existing employee expiration field or the current station record
and reconcile only `CERTIFICATION` in-app reminders in the same transaction. Missing dates do not
create Dashboard alerts, and Dashboard links each due record directly to its tracker row. Saved
owner email snapshots keep their prior shape, and no renewal email or new scheduled job is added.

## Operations Manager

`src/modules/manager` extends the existing responsibility records and joins existing operational modules into `/operations`. Personnel → Phase 2 → Phase 3 → Phase 4 → automation → manager locks serialize fresh management authorization, task/dependency edits, inventory-trigger deduplication, schedule proposals/approval and external evidence. Versioned availability, commitments and saved plans are separate from employee shifts; proposals never rewrite deadlines or payroll. General supplies do not duplicate certificate/chemical ledgers. Payment/deposit evidence is a separate non-posting register, with unique period/check keys and independent reconciliation. Existing MarketingPromo definitions retain their original redemption lock and gain explicit owner policy/price-floor approval. The workspace has the user-requested explicit access-generation exception: bounded, cursor-based manager recurrence and source triggers run when opened, without calling other automation or providers. Original operations-job templates and independent reminders remain intact. See [OPERATIONS_MANAGER.md](OPERATIONS_MANAGER.md).

## Historical inspection import

`station/history` adds owner-authorized foreground batches to existing StationRecord/StationRevision identities. Database jobs/windows, encrypted staging, append-only row decisions and context-bound source evidence persist checkpoints across restarts. Short personnel → station → history transactions claim 120-second leases; the existing test-export gate bounds provider work outside locks and shares cooldowns with Performance/daily counts. Source-total reconciliation includes existing canonical inspections. New historical-only records stay outside operational and Marketing totals until explicitly introduced to the original review workflow. Period grouping and indexed candidate lookbacks calculate returning vehicles from explicit paid/completed/non-free facts; no heuristic paid estimate is reused. No new scheduler, independent worker or financial posting exists. See [INSPECTION_HISTORY.md](INSPECTION_HISTORY.md).

## Marketing

`src/modules/marketing` holds validation, exact-money/promo rules, evidence reporting and transactional services. App Router pages/actions coordinate those services without creating customers or a second payment system. Additive relational records preserve campaign history, optional source responses, frozen offer terms, expenses and owner reviews. Existing dealership receipts/reversals and individually linked verified retail evidence supply collected revenue, never portal revenue estimates. Private marketing files use a replaceable App Storage adapter with authenticated ID-based downloads; PostgreSQL holds approval metadata. See [MARKETING.md](MARKETING.md).

## Durable storage lifecycle

All saved domain records remain in PostgreSQL across builds. Migration 007 adds a singleton storage identity without changing existing business data. The dev/start package scripts apply committed deploy migrations and verify the optional EXPECTED_DATABASE_ID before accepting traffic; builds never seed/reset/migrate. Infrastructure in src/lib/database-maintenance.ts provides complete private PostgreSQL dumps and transactional restore into a separate empty database. Optional DATA_BACKUP_DIR requires a successful full backup before pending migrations. Only fresh active owners can read storage identity/counts in Settings. Preview and production may use separate databases. See DATA_PERSISTENCE.md.

## Modular monolith

`src/app` contains Next.js server-rendered pages, server actions and route handlers for Better Auth, the authenticated operations job trigger and approved payroll CSV export. `src/components` contains reusable presentation primitives, the responsive shell and action forms. `src/lib` contains Prisma, authentication, access policy, validation and business-time helpers. `src/modules/tasks` contains recurrence decisions, task transitions and the operations job. `prisma` contains the relational schema and SQL migration history. `scripts` provides operator commands; `tests` contains unit, database and browser verification.

The application runs on one Node process per web replica and standard PostgreSQL. No platform-specific database API, browser cron, local-upload persistence or microservices are required. No Pages/Sites hosting service or proprietary runtime is part of the app.

## Authentication and authorization

Better Auth provides credential hashing (its supported scrypt implementation), database sessions, origin/CSRF protection and database-backed request throttling. Public signup is disabled. Secure cookies are enabled in production; HTTPS is required. Sessions expire after 12 hours and do not use a cached role-bearing cookie. `currentUser()` re-reads the database role, active flag and employee ID on every protected operation. Deactivation revokes sessions and pending invitations; an authentication hook also refuses new sessions for inactive users.

Managers can administer employee-role accounts. Only owners may grant or change privileged roles. Self-demotion/deactivation is prohibited. Email identity is immutable after provisioning. No user can edit a role through the auth client's user profile endpoint. Privileged application mutations never trust a client-supplied actor ID or role. Server actions use the authenticated actor, server-side Zod parsing, and transactional audit writes. Next.js server actions enforce same-origin submission; Better Auth handles origin checks for its endpoints. The scheduler uses a timing-safe bearer-token check instead of cookies.

Employee task list queries filter by employee ID; task detail and mutations independently enforce ownership. Schedules are similarly scoped. Bookkeepers have payroll/inventory preparation access but no Phase 1 task management or Phase 2 approvals. The manager directory is inaccessible to employees. Employee queries deliberately select only needed names rather than private notes. Payroll and inventory services re-read current roles and active status inside each protected transaction; employees cannot read or mutate Phase 2 data.

Invitations have 256-bit random tokens, hashed storage, atomic single-use consumption and 48-hour expiry. Raw tokens are returned only to the authorized inviter, never recorded in audit details. Invite links place the token in the URL fragment, then remove it from the visible URL on page load; server access logs do not receive the fragment. Invitations still have no automatic email transport; daily owner summaries use the separately configured transport below. Lost access is recovered through the documented operator procedure.

## Business workspaces

The app is multi-business. Each business is a private workspace with one or more stations, and every request runs inside a verified scope (business, granted stations, active station) resolved from the signed-in Owner/Manager. The scoped Prisma client limits all reads and writes to that business and active station; an unscoped system client is reserved for sign-in, invite and payment-token/webhook routing, jobs and the backfill. A database trigger independently enforces ownership. Jobs run once per business. Details, migration and gaps: [BUSINESS_WORKSPACES.md](BUSINESS_WORKSPACES.md).

## Data and consistency

`User`, `Session`, `Account`, `Verification` and `RateLimit` support authentication. A one-to-one `Employee` profile contains operational details. `EmployeeSchedule` has a unique employee/date pair. A template contains its recurrence rule in normalized scalar fields (a separate one-to-one rule table is unnecessary in Phase 1). Each `TaskInstance` snapshots the original title, instructions, employee, deadline, priority, escalation delay and review requirement. The template/date uniqueness constraint protects against duplicate generation. A version counter protects task status changes and reassignment against lost updates.

`TaskEvent` is append-only application history; `AuditLog` records manager and employee operations. Profiles and templates are deactivated, not deleted. Audit rows are created in the same transaction as their business changes. There is no audit-editing endpoint. Database operators remain trusted and can modify the underlying database; this is not cryptographically tamper-proof logging.

Overdue is a derived status, not a stale persisted state. Task completion has an authoritative timestamp and an independent review timestamp. Manager reassignment resets no historical events. Notification uniqueness is recipient/task-specific; completion/cancellation resolves related alerts. Reassigned employees cannot see the former employee's notification through the notification page.

The original scheduler takes a transaction-scoped PostgreSQL advisory lock and creates instances with unique-key duplicate skipping. Each job has an observable run record. A failed job rolls back generation; a failed run is recorded outside that transaction. Original duty generation and alerts remain independently triggered by CLI/endpoint. The explicitly requested Operations Manager access-generation exception is described above; its page states this behavior and does not claim unattended execution.

## Payroll and inventory

`src/modules/payroll` contains exact-cent calculations, effective-dated configuration, source approval, payroll draft/review and CSV export. `src/modules/certificates` contains inventory reconciliation/consumption, forecasts, purchase approval and receipts. `src/modules/phase2.ts` centralizes the fresh-role check, transaction-scoped PostgreSQL advisory lock and audit helper. Pages authenticate then use these services; server actions never accept a client actor or role. A single Phase 2 transaction lock deliberately favors correctness over throughput for this small operation. READ COMMITTED queries after acquisition see the previous writer's committed state. Transactional audits roll back with rejected mutations.

PayArrangement, CommissionPolicy, DailyEmission, PayrollPeriod/Input/Draft/Line and CertificateSetting/Stock/Movement/Purchase are added in versioned migrations, including check constraints for money, quantity and approval-pair bounds. Payroll drafts retain JSON calculation evidence plus relational exact-cent line items. Source corrections preserve previous values in audit and invalidate approval. Active period overlap is checked while holding the shared lock; cancelled period history remains. Inventory stock is a balance cache updated atomically with an append-only application ledger. Trusted database operators can still modify data directly; independent tamper-proof logging is not claimed.

Read PHASE2.md for calculation semantics, roster completeness boundaries, locking, approvals and operational limits. Existing Phase 1 migrations are unchanged. Receivables are covered by Phase 4 below; regulated integrations, external storage and advanced automation remain separate future domains.

## Phase 5 automation and operational reports

`src/modules/automation` extends the modular monolith with versioned owner policies, historical exception snapshots, operational datasets and a durable independently triggered worker. Current owner-only exception rules also feed Dashboard Needs attention; the old `/overview` landing is an authorized redirect, not a second current alert list. The original Phase 4 finance services remain the financial calculation/export boundary; no domain database is moved to the scaffold API.

Live certificate views use the same scoped GCAF AuditLog balance and official order-history
cache through the certificate module. The older local CertificateStock/CertificateMovement
ledger is retained for history, but does not supply a competing live balance or certificate
alert. Dashboard and Operations previously disagreed because they read those two independent
sources. Current/failure/age classification and one station/analyzer-keyed certificate alert
are shared; a five-minute-old or failed check becomes a verify-stock action. Order intervals
are explicitly a depletion-planning proxy, not measured consumption.

The GCAF owner login is shared app-wide and lives in Replit Secrets; new live connections do not
copy it into station records or return it to the UI. Legacy encrypted station overrides may remain
stored, but live portal reads ignore them. Each business still verifies its own authorized station
and analyzer, and all portal data reads remain scoped to the active business and station. Changing
the shared login requires updating Secrets, then verifying and refreshing each configured station.
This is separate from Gmail, Stripe, Resend, Google and Seam connectors, which remain Quick Pass
environment integrations only.

Migration 006 adds summary schedule revisions/cursors, reminder and forecast policy revisions, unique job occurrences with committed claim leases, saved self-contained summary payloads, source-condition recipient reminders and unique internal deliveries. Combined read/processing transactions acquire personnel → Phase 2 → Phase 3 → Phase 4 → automation locks in that order; claim/enqueue-only transactions take the final lock alone. The existing generator lock is acquired before any domain lock, never from a domain mutation. The personnel lock serializes authorization/certification reads and delivery with existing employee/role edits. Job processing atomically commits business-side snapshot/reminder effects, in-app deliveries and success status; interrupted claims and bounded retry failures remain observable. See PHASE5.md for exact keys, boundaries, DST, revision, permission and failure-recovery behavior.

Only current active owners can read consolidated payloads/configuration/job history. Other report permissions retain existing domains. Recipient reads/mutations revalidate current source/assignment/policy and active roles rather than treating an old delivery as a capability. Summary links lead to currently protected records while captured figures remain independent. Data operators remain trusted; application immutability is not cryptographic tamper-proof storage.

The implementation uses the official [Better Auth Prisma adapter](https://better-auth.com/docs/adapters/prisma), [database/session model](https://better-auth.com/docs/concepts/database), and [security guidance](https://better-auth.com/docs/reference/security). Framework behavior follows [Next.js App Router documentation](https://nextjs.org/docs/app). Exact package versions are pinned in package.json and package-lock.json.

Phase 2 transaction boundaries follow [PostgreSQL advisory-lock semantics](https://www.postgresql.org/docs/current/explicit-locking.html#ADVISORY-LOCKS); the application uses the pinned Prisma 6 client API, not newer ORM API examples.

## Carwash, maintenance, chemicals and rentals

`src/modules/maintenance` owns registries, role-scoped issue/work services and preventative generation. `src/modules/chemicals` owns exact-unit stock and movement history. `src/modules/rentals` owns owner-authorized terms, full-month snapshots, payments and reversals. `src/modules/phase3.ts` provides a separate advisory-lock transaction and fresh role/active check. Phase 2 services and locks remain intact. `phase3-actions.ts` supplies the authenticated actor; no browser role or actor ID is trusted.

Migration 004 adds relational bay/equipment/vendor/ticket/event/plan/downtime, chemical item/movement and rental agreement/charge/payment entities. Check constraints bound quantities/cents and enforce target/sign consistency. Partial unique indexes permit only one open outage per target. Standard `btree_gist` plus an inclusive date-range exclusion prevents overlapping noncancelled contracts, including direct writes. Notification gains an optional maintenance FK for employee ownership filtering and links. There is no object/file upload subsystem.

The existing observable scheduler transaction takes the job lock followed by Phase 3's lock, generates unique preventative occurrences with a persisted bounded catch-up cursor, and reconciles scoped overdue alerts. Domain mutations never take the job lock, avoiding reverse lock order. Services select an explicit employee-safe ticket shape before returning data; manager cost/history/vendor fields are omitted in SQL. Register edits, movement versions and payment checks serialize before audit commits. See PHASE3.md for workflows and limitations.

## Dealerships and operational finance

`src/modules/finance` owns directory/contacts, owner-authorized billing configuration, completed services, invoice allocation/snapshots, separate reviews, signed receipts/reversals, manual/estimated finance entries, date-scoped reports and safe CSV. `src/modules/phase4.ts` rechecks active roles and takes rental lock 7183504 followed by finance lock 7183505 in READ COMMITTED transactions. The shared receipt-reference helper is also called by rental writes under lock 7183504. No Phase 4 service takes the job lock or Phase 2 lock. Audit and business writes commit together. Employees never enter this data boundary. `phase4-actions.ts` supplies the authenticated actor; `/api/finance/export` validates selection/dates, uses no-store responses and audits exports.

Migration 005 adds dealerships/contacts/services/invoices/lines/payments/finance-entry tables, uniqueness and database bounds/lifecycle checks. Invoice calculations use BigInt intermediates and integer USD cents. Lists cap at 100; report totals/export queries do not truncate matching rows. Aging uses entered effective payment/void dates; review state is current rather than a historical frozen statement. Accounting exports preserve original invoice billing snapshots, signed reversals and provenance markers. The application does not infer complete books or profit. Read PHASE4.md for scope and limits.

### Employee payroll overview

`payroll/dashboard.ts` provides role-checked employee summaries and a paginated audit ledger.
Display equivalents use explicit schedule inputs, while the shared calculation engine still uses
approved minutes (hourly), approved paid days (daily), full seven-day weeks (weekly), or the
original whole-period amount (fixed). Progressive personal daily commission boosts are selected
by effective date and copied into immutable payroll snapshots. Percentage adjustments re-read
the expected source version under the Phase 2 transaction lock and append a new dated version
and audit record atomically. Migration 012 adds nullable schedule, paid-day and boost fields,
leaving existing compensation and historical JSON snapshots unchanged. Presentation lists have
a fixed 15-item page size; financial calculations and approved exports use complete source data.

## Shared station test-export coordination

`StationTestExportState` stores one active reservation token/expiry and shared cooldown per station hash. `test-export-gate.ts` claims it under existing owner authorization and station transaction locks, then releases those locks before any network request. Performance history and daily counts use the same gate. Source calls and snapshot writes re-check authorization, configured station, token and expiry; only the owning token may finish the run. Cleanup is internal and still clears its own reservation after actor deactivation. Database time controls the two-minute lease and 60-second completion/five-minute failure cooldown; a shared AbortSignal bounds provider work to 45 seconds, including redirects and response bodies. History requests are sequential, limited to three days each and three requests per run including empty-day fallbacks. Cached domain data is independent of coordination state and remains available during cooldown.

## Shared address lookup and provenance

`ContactAddressFields` owns only interactive search/selection state. `/api/addresses` authenticates
current management access, checks origin and input, and applies a PostgreSQL-backed lookup quota.
`address-lookup.ts` maps Geoapify building results to structured US fields; `address-provenance.ts`
signs and verifies base-address selections. Employee, dealership and vendor save transactions
persist those fields/source/provider ID and retain manually entered units. Client source flags
are ignored; no postal validation is claimed. Vendors have an independent versioned address edit
so primary-contact verification remains separate. See docs/ADDRESS_LOOKUP.md and additive
migration 202610120004_contact_address_lookup. Saved data never depends on a provider being online.

## Daily owner email

`OwnerEmailSetting`, `OwnerEmailReport` and `OwnerSummaryEmail` persist configuration, dated snapshots and the email outbox in PostgreSQL. The independent automation worker calls the shared dashboard transaction reader, freezes HTML/plaintext and recipients before sending, and serializes generation/claims with existing advisory locks. A unique owner/date key prevents duplicate reports to the same owner. The bounded Resend transport uses a stable delivery idempotency key; automatic retries stop after 23 hours and require provider review afterward. Provider acceptance is recorded separately from inbox delivery. Personnel and automation locks remain held during the eight-second bounded send so deactivation, demotion and configuration revocation cannot race the final recipient check. No provider calls run on reads, previews or builds. Existing daily/weekly in-app summaries remain independent. See OWNER_DAILY_EMAIL.md.

## Physical door access

Security uses a fixed-origin server-side Seam adapter, persistent DoorLock / DoorAccessCode records and sanitized audit events. Keyed PIN fingerprints are retained; plaintext codes are never stored. Personnel lock 7183502 precedes security lock 7183508, with fresh actor/target checks inside the transaction. Creation intent commits before the bounded provider call; ambiguous calls are reconciled, never replayed. Staff deactivation queues revocation atomically. Independent jobs reconcile one door and 15 codes per trigger; reads remain inert. See DOOR_ACCESS.md for setup and confirmation limits.

## Google Business Profile Analytics

Analytics uses official OAuth with hashed single-use state, a browser binding and PKCE.
Server tokens and unmodified response caches use authenticated encryption. Persistent
station mappings/grants, per-resource/month sync queues with leases/pagination/retries,
owner actions and documented marketing observations share PostgreSQL. Google content
expires after 29 days; calculated aggregates and review findings are read-time only.
Manual request records authorize bounded processing from the explicit Sync now interaction.
The independent worker drains only those requests (three pages per trigger) and purges
expired content even without provider configuration; it never enqueues Google collection.
Published cycle pointers keep existing usable results visible while replacement pages stage.
Fresh role/station checks use personnel and domain locks followed by station lock
7183507 and Analytics lock 7183509. Rendering performs no network I/O. See
[GOOGLE_ANALYTICS.md](GOOGLE_ANALYTICS.md) for scope, provisioning, retention and limits.
