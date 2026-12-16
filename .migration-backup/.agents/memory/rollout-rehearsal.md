---
name: Publish rehearsal simulation
description: How to faithfully simulate Replit Publish for schema rollouts on a disposable database.
---

Simulate Publish as a Prisma url-to-url diff between a database with only production's
migrations and one with all current migrations; never diff against the schema file.

**Why:** a schema-file diff also emits unmodeled drift (raw-SQL unique constraints, checks) and
fails; Prisma writes `DROP INDEX "public"."X"` for constraint-backed indexes, which must be
applied as DROP CONSTRAINT. Publish copies no functions, triggers or ledger rows. Sentinel
rows on the old schema must be raw SQL inserts: the current Prisma client sends columns that
do not exist yet even with a narrow select.

**How to apply:** update the production-last-migration constant from a read-only production
query before each rehearsal.
