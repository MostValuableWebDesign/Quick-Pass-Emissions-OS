---
name: Business workspaces and station scope
description: Non-obvious rules of the multi-business tenancy layer (station hashes, singletons, scope timing, production backfill).
---

- Station rule: only hashes registered as a Station of the business are station-scoped. Unregistered hashes (analytics-only stations) stay business-level records.
  **Why:** existing analytics data uses station hashes that never became stations; hiding them broke per-manager analytics grants.
  **How to apply:** when adding a station-level model, scope it by active station only for registered hashes.
- One-row settings keep their fixed IDs for Quick Pass; other businesses use `<fixed>:<businessId>`. Creates of these models are always rewritten to the business's own ID.
  **Why:** existing code and tests upsert/create by the fixed ID; unique-per-business constraints otherwise collide.
- Prisma queries are lazy: a scope runner must `await` the work inside the AsyncLocalStorage context, or `() => db.x.findMany()` executes after the scope ends ("Sign in to continue").
- Production: Publish applies the schema only; the workspace backfill must run against production right after, or every request is refused (no workspace exists). Warn the user before publishing.
- Many isolated-suite failures (Car Wash retired, `INV-1` invoice numbers, record-link /carwash, etc.) predate this work; compare against a `git archive HEAD` copy before attributing failures.
