# Business workspaces and station access (Phase 1)

One shared app serves several businesses. Each business is a private workspace with one or
more stations. Quick Pass is the first workspace (`quick-pass`) and keeps every existing record
ID, invoice number, payment link, historical amount and VIR file.

The onboarding wizard is not part of Phase 1. Production rollout (Publish, then the workspace
backfill) is a separate, owner-approved step.

## Who can sign in

- Only active Owner and Manager (`ADMIN`) accounts sign in. Employee, inspector and bookkeeper
  records stay as business history and cannot sign in.
- Every login belongs to exactly one business.
- Owners, and Managers with **All stations**, may use every station of their business. Other
  Managers use only the stations an owner granted them (Settings → Account → Stations).
- **Business-wide records** (invoices and dealership billing, payroll and pay, finance,
  marketing) need a separate per-Manager grant (Settings → Account → Stations → "Business-wide
  records"). Owners always have it. Existing Managers keep it (the stored default is on, so
  Publish preserves their access); Managers invited from now on start with it **off** and an
  owner grants it explicitly with the checkbox on the invite form. Without it, those menu items
  and pages are hidden and the database client refuses every read and write of those models,
  including nested includes. Station reports, tasks and analytics stay available (analytics
  keeps its own per-Manager grants; only marketing attribution needs the business-wide grant).
- **Certificates** are separate from that checkbox. Certificate balances, forecasts, order
  history, stock, purchases and alerts belong to the station with the certificate portal
  connection (`GA_STATION_ID`). Owners, Managers with All stations, and Managers granted that
  station see them; other Managers see none of it on Certificates, the Dashboard, Needs
  Attention, Operations, the Emissions overview or the shell banner, and the database client
  returns no certificate records and refuses certificate writes for them. All certificate
  records belong to that one station today; a second certificate-portal station would need its
  own station identifier on certificate records.
- The top bar shows the business and lets members switch between their own stations. The
  choice is a cookie that is re-verified against current grants on every request; a forged or
  stale value falls back to a granted station.

## How the server enforces it

- `src/lib/tenancy` resolves a verified scope for every request from the signed-in session:
  active membership, business, granted stations and the active station. When no scope can be
  verified, the operation is refused (`TenantScopeError`), never guessed.
- The application database client (`@/lib/db`) is wrapped so every read, write, count,
  aggregate, nested include and export is limited to the scope's business. Creates are stamped
  with the business; moving a record or referencing another business's record is refused.
- Station-level records (station reports, authorizations, history windows, test-export state
  and similar) are additionally limited to the active station. Records for a station the
  member was not granted are invisible and cannot be written.
- A PostgreSQL trigger (`business_scope_guard`) independently requires business ownership on
  insert, refuses changing a record's business and refuses cross-business foreign keys.
  **Rollback safety:** while exactly one business exists, an insert without a business (for
  example from older code after a rollback) is assigned to that business instead of failing.
  Once a second business exists, such inserts are refused.
- A second trigger (`business_ownership_gate`) refuses creating a business while any existing
  business has unverified record ownership (`Business.ownershipVerifiedAt` is empty).
- `@/lib/system-db` (unscoped) is used only for sign-in, invite lookup, payment-token and
  webhook routing (to find the owning business first), jobs and the backfill.
- Public payment links and Stripe webhooks look up the owning business from the token or
  invoice, then run only inside that business. Unknown items return 410 or are ignored.
- Jobs and cron endpoints run once per business (`forEachBusiness`), and per station where
  station data is involved. Operator scripts need `BUSINESS_SLUG` when more than one
  business exists.
- Environment connections (station portal, Gmail, Resend, Stripe, Seam, Google) belong only to
  the workspace marked `environmentIntegrations` (Quick Pass). A new business starts with its
  own empty settings and no connections.
- Invoice numbers use each business's own prefix (Quick Pass keeps `QP`).
- One-row settings (business, certificates, monthly invoices, owner email, etc.) are per
  business. Quick Pass keeps the original fixed IDs.

## Migration and backfill

- Migration `202612060001_business_workspaces` adds `Business`, `Station`,
  `UserStationAccess`, a nullable `businessId` on every business table and the guard trigger.
  `businessId` stays nullable in the schema because Publish applies schema diffs; the app and
  trigger enforce ownership.
- `npm run db:tenancy-backfill` (also run by `db:migrate`) creates the Quick Pass business and
  its station from `GA_STATION_ID`, assigns every unowned row to Quick Pass, grants existing
  Owner/Manager accounts all stations, and reports rows whose ownership or station cannot be
  verified. It only fills empty ownership, so rerunning it changes nothing.
- Migration `202612070001_workspace_hardening` adds `User.businessWideAccess` (default true)
  and `Business.ownershipVerifiedAt`, refreshes the guard and adds the ownership gate. The SQL
  lives in `src/lib/tenancy/guard.ts`; a test keeps the migration identical to it.
- The backfill also (re)installs the guard and gate, because Publish copies schema changes but
  not functions or triggers. It marks ownership verified only when no rows lack a business, no
  cross-business references or unverified station rows exist, and the guard covers every table.
  Otherwise it clears verification for every business and `db:tenancy-backfill` exits with
  code 2.
- **Production:** after Publish applies the schema, run the backfill against production before
  anyone uses the app. The rehearsed order, verification and failure procedure are in
  [ROLLOUT_REHEARSAL.md](ROLLOUT_REHEARSAL.md). Until it runs, requests are refused because no workspace exists, the
  guard is not installed, and no second business can be verified.

## Known Phase 1 gaps

- Invoices, payroll, certificates, finance and marketing are business-level, not station-level.
  Certificates are deliberately not part of the business-wide grant.
- API routes report a refused business-wide request as an error page rather than a specific
  "no access" response.
- Invoice PDF filenames still begin with `Quick-Pass-`.
- Existing stored files keep their original object paths; new marketing uploads are stored under
  the business ID. Access is checked through the owning record either way.
- The Google sign-in callback relies on the current session's business.
- Analytics-only stations (hashes not registered as a business station) remain business-level
  records governed by their existing per-manager grants.
