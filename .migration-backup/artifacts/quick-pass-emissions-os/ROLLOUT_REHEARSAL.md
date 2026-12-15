# Business workspace rollout: Publish → setup → verification

Production is still on the pre-workspace schema (latest recorded migration
`202611250001_presend_payment_authorization`, read-only check on 2026-12-06). Publishing
the current app adds business workspaces, station access and the certificate station scope.
This is the exact order to follow, and how it was rehearsed in preview.

## Rehearse in preview first (no production access)

```sh
# Stop the managed web workflow so the rehearsal can serve the preview port, then:
pnpm --filter @workspace/quick-pass-emissions-os exec tsx scripts/rollout-rehearsal.ts
# Restart the web workflow afterwards. Use --direct to run on a private local port instead.
```

The rehearsal builds a disposable database with only production's migrations plus sentinel
records (an Owner, a Manager and a sent invoice with a payment link), then:

1. **Publish:** applies the structural diff between that database and the current schema —
   tables, columns, indexes and keys only. No functions, triggers or Prisma migration-ledger
   entries are copied, the same as Publish. Verification at this point fails on the missing
   guard, which is expected.
2. **Startup check:** `db:check`, which the published `start` runs. It never replays migrations.
3. **Workspace setup:** `db:tenancy-backfill`.
4. **Verification:** `scripts/workspace-rollout-verify.ts` (read-only), plus a signed-in
   Dashboard, the existing invoice PDF, and the existing invoice's public payment page.
5. **Failure drill:** removes one guard trigger, confirms verification stops, reruns setup and
   confirms verification passes again.

The disposable databases are removed afterwards. The last run passed 16 of 16 checks.

## Production order (only when the owner approves Publish)

1. Take a managed database backup/checkpoint and note the time.
2. Publish. Publish applies the schema change. Existing Owner/Manager accounts receive
   `businessWideAccess = true` from the column default, so their access is unchanged. Only
   Managers invited after this release start with Business-wide records off.
3. Immediately run workspace setup against production:
   `pnpm --filter @workspace/quick-pass-emissions-os run db:tenancy-backfill`
   Until it runs, sign-ins are refused (no workspace exists yet); no data is exposed.
   Expected final line: `Record ownership verified. Additional businesses may be added.`
4. Run the read-only verification against production:
   `pnpm --filter @workspace/quick-pass-emissions-os exec tsx scripts/workspace-rollout-verify.ts --app-url=<published URL>`
   Every line must be `PASS`, including:
   - **Database guard active:** `Database guard function installed`, `Guard trigger on every
     business table` (N of N), `New-business ownership gate installed`, `Guard triggers enabled`.
   - **Existing invoice links:** `Existing payment link opens` (HTTP 200, or 410 if that invoice is
     already settled). Opening the page never creates a Stripe invoice.
5. Sign in as the Owner and open the Dashboard and one existing invoice PDF.

## If workspace setup fails

- **Stop.** Do not invite users, add a business, rerun Publish, or edit production records.
  Exit code 2 means ownership could not be verified; exit code 1 means the database could not
  be reached.
- **Keep the output.** The summary and JSON report list exactly which tables have records
  without a business, cross-business references, unverified station records, or missing guard
  triggers.
- **Confirm the database.** `db:check` must show the production storage ID (and
  `EXPECTED_DATABASE_ID`, when set, must match). A mismatch means the wrong database.
- **Rerun only after the cause is understood.** Setup is safe to rerun: it only fills empty
  ownership, never changes IDs, amounts or files, and reinstalls the guard (the failure drill
  proves this repairs a missing trigger).
- **Common causes:** `GA_STATION_ID` missing in production secrets (no station is created;
  set it and rerun), or a database connection interruption (rerun).
- **If it still fails:** leave the app as it is (sign-ins refused, no data exposed) and restore
  the backup from step 1 only with the owner's approval. Do not use reset or push commands.
