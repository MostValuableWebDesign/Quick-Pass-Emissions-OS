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

- Publish does not copy PostgreSQL functions/triggers; the guard and new-business gate exist in production only after the workspace backfill runs there. **Why:** schema-diff publishing. **How to apply:** warn the owner before any publish that the backfill must follow.
- Manager business-wide permission defaults to true so Publish (no data UPDATEs) keeps existing access; certificates were deliberately left out of the business-wide set (station-operational).

- Preview supports no-existing-account signup for a person's own unconnected business; a separate
  cross-business invite flow stays limited to active Owners of the original Quick Pass workspace.
  **Why:** the user says a new visitor should be able to create an account and business without
  signing into an existing account first.
  **How to apply:** keep self-signup, new businesses and unverified emails preview-only with rate
  limits; do not grant cross-business invitation rights to other workspaces, Managers or staff,
  or enable production/email without approval.

- Reconcile fixture ownership before taking a no-op migration preservation baseline; never
  weaken the new-business gate to make a full-table digest match.
  **Why:** shared database suites can leave unregistered station rows after verification was
  recorded. Rechecking correctly clears the stale ownership attestation even when no business
  record changed; that legitimate metadata transition must be tested separately.
  **How to apply:** retain exact whole-table comparisons after reconciliation and a focused
  regression proving that only the verification metadata changes when ownership becomes invalid.
