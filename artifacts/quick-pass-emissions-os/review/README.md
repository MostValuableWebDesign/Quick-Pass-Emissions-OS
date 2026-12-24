# Phase 1 SQL review

These files are independent of Prisma migrations, application startup and Replit Publish. No command here grants permission to change production. Review the [preservation gates](../DATA_PRESERVATION.md) first.

## Replit schema drift

Read the [release assessment](../REPLIT_SCHEMA_REHEARSAL.md) first. [replit-profile.sql](replit-profile.sql) is a read-only aggregate diagnostic. The [schedule signal repair](schedule-notifications.sql) and [dealer guards](dealer-collection-guards.sql) are two separate additive migrations for the verified historical shape, outside the Prisma chain. Use the [same transaction safeguards](#dealer-collections) for each on a verified working clone. Check handler ownership and schema privileges first. Never run the [synthetic fixture builder](replit-fixture.ts) on that clone.

The signal candidate locks the 13 relations briefly and refuses a bad pin, bypass, contention or an unexpected existing object. It creates only the missing function and triggers. Its new handler is invoker-only with a pinned catalog search path. Compare the trigger definitions, enabled flags, empty payload and commit-only behavior. Verify rollback before testing a commit. Repeat for idempotence. Expect 13 verified signals and no data changes. If a listener test is needed, use synthetic data only. Do not start a real worker, send a notification to a provider or re-enable retired schedules. Never remove a functioning guard during rollback.

## Phase 4 identity rehearsal

The [membership design](../SAAS_PHASE_4.md) has a [dedicated test harness](identity-verification.md). Its [trial schema and read policies](identity-trial.sql) require a fresh synthetic database with the Phase 2 and Phase 3 policies. Keep these overlays out of migrations, application startup and normal tenant connections.

## Phase 2 rehearsal

The [tenant boundary migration](tenant-boundaries.ts) and [station guard SQL](tenant-boundaries.sql) are separate from the tenant key migration in Prisma. Only the [synthetic drill](../tests/tenant-rehearsal.ts) invokes this transaction on a randomly named, pinned test clone. The [Phase 2 report](../SAAS_PHASE_2.md) describes role prerequisites, the exact index comparison and outstanding recovery work. Never run this fixture package against a production copy containing customer data.

## Dealer collections

The [original migration](../prisma/migrations/202612140001_dealer_collections/migration.sql) includes the five triggers. A managed table diff can omit them. The cause of this environment's gap is unconfirmed. The [candidate](dealer-collection-guards.sql) attaches only missing guards and leaves the shared function, existing correct triggers and all rows alone.

1. Use a separate rehearsal clone with workers and egress disabled. Confirm the provider target independently of the storage UUID, which is preserved on copies. Capture the baseline using the read-only verifier. Check function privileges, search path, role grants, all foreign keys and the existing trigger list. Preserve the exact missing set and before-state SQL privately.
2. In a dedicated migration session begin a transaction, set a short local statement timeout and bind the independently verified storage UUID using parameterized `SELECT set_config('app.review_storage_id', $1, true)`. Never derive the expected pin from the current connection. Run only the reviewed candidate in that transaction with stop-on-error. It checks the existing function body against [the application definition](../src/lib/tenancy/guard.ts), validates dealer/invoice ownership and refuses disabled or malformed triggers. It needs brief write locks. Abort on contention or unexpected differences.
3. Inspect the proposed triggers. Roll back the first rehearsal. Repeat on the isolated working clone, commit there and reapply to prove idempotence. Re-run the read-only census, compare all IDs, relationships and totals, and verify the enabled guards on all 139 scoped tables plus the creation gate. The migration comparator deliberately flags prior findings and changed findings. Account for exactly the five expected guard changes independently. Do not suppress other findings or treat exit 2 as a release pass.
4. Test cross-business inserts, transfers and normal collections workflows only on synthetic data. The [drill](../tests/review-candidates.ts) removes the five triggers inside a rollback-only transaction on a fresh synthetic database and checks these boundaries. If production use is later approved, require a fresh recovery point, validated release plan and a write fence. Roll back the transaction on failure. After commit, preserve the guards and newer writes, fence affected operations and review a forward correction. Never drop guards as an automatic application rollback.

## Invoice ledger

The [read-only diagnosis](invoice-ledger.sql) now evaluates the [scheduled approval rule](../prisma/migrations/202611280001_auto_approve_future_invoice_issue_date/migration.sql), which superseded the November 26 rule. A valid scheduled approval can have a timestamp without an approving user. No application rules or rows are changed.

### Resolution candidate for one disposable working clone

1. Keep the recovered original sealed. Require independent review of resource ID, storage UUID, deployed SQL history, PostgreSQL version, untouched archive, baseline and the exact 41 prior migration checksums. No deployment secrets, project environment files, automatic migration or schema push. Disable writes by others. Use a dedicated direct connection to the clone. The storage UUID alone cannot distinguish it from the source.
2. In a repeatable-read, read-only transaction on PostgreSQL 16 with `SET LOCAL search_path=pg_catalog,public` and a short statement timeout, run [the narrow check](invoice-resolution-check.sql) before the diagnosis. Require three true results, exactly one open duplicate-column failure and zero missing flags or rule violations. The check fingerprints committed names and checksums, both approved field shapes and the validated constraint rendered on a clean reference database. Inspect both Booleans and the complete constraint, indexes, triggers and later changes independently. Rendering changes or unknown DDL require review. Never weaken the fingerprint to pass a different database.
3. Only after the above and approval of this specific working-clone exercise, use a clean pinned checkout and Prisma 6.19.3 with `DATABASE_URL` bound solely by the operator to that disposable target. The one candidate is `pnpm exec prisma migrate resolve --applied 202611250001_presend_payment_authorization --schema prisma/schema.prisma`. This is a [migration history correction](https://www.prisma.io/docs/orm/prisma-migrate/workflows/patching-and-hotfixing). Never replay the DDL, run deploy to fix the ledger, edit historical SQL or use this on production.
4. Expect exactly 43 rows. The first 41 are byte-equivalent, the original failed entry differs only by its rollback timestamp and one completed entry has the same name and checksum. Require no open failures, an unchanged schema and identical business data, including prior approvals. The precondition must now refuse another attempt. The [synthetic drill](../tests/pilot-ledger.ts) also checks Prisma's duplicate refusal. On interruption inspect actual state before proceeding. Quarantine any discrepancy and start from a fresh working clone.
5. Retain the signed comparison and explicitly account for the intended ledger change and resolved finding. A comparator reporting prior findings is still a failed gate. Never filter the report. Establish a fresh reviewed baseline only after disposition. Independently map all 44 subsequent files to observed objects, constraints, custom SQL and data effects. No automatic adoption of that suffix. Keep the [collection correction](dealer-collection-guards.sql) separate.

## Wash retirement

[The independent review](wash-retirement.sql) is a read-only preflight with an empty deletion set. No cleanup migration belongs in the deployment chain while the exclusive tables are empty. Any new row or dependency requires a fresh review. Do not infer exclusivity from the name of a person, vendor, category, note, station, file or task. Preserve all shared references and historical evidence.
