# Instructions for future coding agents

## Scope and workflow

This is Quick Pass Business OS, currently Phases 1–5. Read README, ARCHITECTURE, BUSINESS_RULES, OPEN_QUESTIONS, PHASE4, PHASE5 and VERIFICATION before changes. Inspect source and git status; preserve existing work and both joined histories. Standing user instruction: commit and push completed, verified Quick Pass OS changes to shared GitHub main normally. Do not force-push or deploy unless requested. Never treat sample data as business fact. External sending and real persistent scheduler provisioning require separate setup; do not describe page visits or manual triggers as scheduled execution.

## Code conventions

For SaaS changes, read DATA_PRESERVATION.md, DATA_OWNERSHIP.md and SAAS_PHASE_1.md first. They supersede conflicting storage and rollout instructions in the historical import snapshot. Preserve every business and station ID, reference, historical record, private object and key binding. Use the read-only db:preserve command for verification. Never treat a backfill or workspace recovery action as an inventory. Require a verified backup, isolated rehearsal, reconciliation including later writes, recovery plan and explicit release authorization before any production change.

Read DATA_PERSISTENCE.md before storage, startup or environment changes. Preserve the configured persistent DATABASE_URL across code updates. Keep the storage identity and optional per-environment pin; use the guarded deploy-migration/backup/recovery scripts. Never use reset, fixture truncation, demo seeding or the scaffold Drizzle schema against business records. Builds must not modify the database. Preview and published databases may contain different data.

Production startup must only check storage and start the server. Replit Publish applies the development-to-production schema diff; do not run Prisma migrations, schema pushes, or automatic backups at published startup. Keep committed migrations for development and isolated tests.

Use strict TypeScript, Next.js App Router, React, Tailwind/CSS variables, reusable components, Prisma/PostgreSQL and Zod. Use the configured Prettier formatter. Add domain logic in src/modules; infrastructure belongs in src/lib; pages/actions coordinate services. Keep client components limited to interaction. Do not introduce vendor lock-in, proprietary storage, microservices or unnecessary global state. Pin dependencies and retain the root pnpm lockfile; use root pnpm workspace commands, not root npm ci. Keep setup portable; no hardcoded machine paths.

## Security boundaries

Every protected read and mutation must authenticate on the server. Re-read current roles/active status; never rely on navigation visibility or stale client claims. Only OWNER and ADMIN (Manager) accounts may access the app. EMPLOYEE and BOOKKEEPER identities remain as historical staff records without login or self-service access. No employee directory, private manager notes, peer wages or future finance data. Only owners can manage privileged roles. Production signup remains disabled; preview self-signup is a separate, rate-limited flow and must remain deployment-gated. Never set default production passwords. Invites are high-entropy, hashed, expiring, single-use and privately delivered. Do not log passwords, session tokens or raw invitations. Do not implement financial approvals by simply hiding buttons. Environment/secret management is mandatory.

Audit sensitive mutations in their transaction. Preserve record history; deactivate rather than delete employees/templates. Use version checks for concurrent task edits. Unique (templateId, occurrenceDate) is mandatory. Job triggers must authenticate and jobs must remain independently runnable, idempotent and observable. Do not schedule in a request-render path or browser.

## Business rules

All dates use America/New_York semantics from src/lib/time.ts. Preserve tested DST, month-end and leap-year behavior. Respect configured operating days and closures. Operating hours, compensation, commission attribution, certificate stock, vendors, dealer rates and financial balances are unverified until owner configuration. Never infer profit. Commission calculations require owner-authorized effective-dated personal attribution and independently approved sources. Preserve draft snapshots, approval separation, source freezes, exact-cent bounds, versioned corrections and certificate ledger locking. Read PHASE2.md, PHASE3.md and PHASE4.md. Quick Pass OS serves emissions operations only. Keep carwash, chemical monitoring, detailing and bay rentals retired. Preserve shared equipment, management-only maintenance, downtime, financial history, staff and archived records. Use Replit managed database recovery first and preserve private files separately. Phase 2 development is allowed only in isolated environments. Store money as integer cents or exact decimals, not JavaScript floating-point currency. Preserve owner-authorized dealer terms/tax, independent invoice/finance reviews, frozen invoice lines/billing snapshots, allocation locking, dated receipt reversals/voids, cross-register reference checks and uncapped role-protected CSV exports. Distinguish billing, receipts, manual records, verified evidence and estimates. No bank credentials, SSNs, unsupervised ACH or unofficial state analyzer calls.

## Verification

Run npm run typecheck, npm run lint, npm run format:check, npm test and npm run build. Use meaningful tests for authorization, database persistence, lifecycle, recurrence and concurrency. Database tests require an explicitly isolated TEST_DATABASE_URL ending in _test and truncate fixtures. Playwright uses a local demo environment. Never silently count skipped tests as passing. Report exact checks and any remaining limitations. Add migrations; never edit an already-deployed migration or use destructive reset against business data. Review npm audit findings with their actual runtime exposure.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
