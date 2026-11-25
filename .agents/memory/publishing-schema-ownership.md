---
name: Publishing schema ownership
description: Why Prisma migration replay must not run at published startup on managed PostgreSQL.
---

Replit Publish owns production schema changes even though development uses Prisma migrations.
Published startup must check storage identity without replaying Prisma migration history.

**Why:** Publish applied an additive invoice column and constraint successfully, but the
production Prisma ledger did not record that migration. Startup replay then failed with
“column already exists,” stopping the app despite a successful compilation and correct schema.
Fresh-database migration tests alone did not reproduce this two-owner conflict.

**How to apply:** Apply schema changes in development and publish the resulting schema diff.
Keep production reads read-only when diagnosing. Do not repair this by adding idempotent
startup DDL, clearing the migration ledger, resetting data, or disabling storage identity checks.
