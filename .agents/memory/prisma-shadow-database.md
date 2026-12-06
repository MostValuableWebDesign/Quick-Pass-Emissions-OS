---
name: Prisma shadow database danger
description: Never give Prisma a real database as its shadow database; it wipes it.
---

Never pass `DATABASE_URL` (or any database holding data) to `--shadow-database-url`, and never run `prisma migrate dev`/`migrate diff --from-migrations` against it.

**Why:** On 2026-12-06 `prisma migrate diff --from-migrations ... --shadow-database-url "$DATABASE_URL"` reset the development database; recovery needed a checkpoint database rollback.

**How to apply:** To check a schema/migration match, create a throwaway database whose name ends in `_shadow`, use it, then drop it. Take a `pg_dump` of the dev database before any schema tooling that could touch it.
