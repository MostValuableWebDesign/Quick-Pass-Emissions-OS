# Quick Pass Emissions OS

Quick Pass Emissions OS is an operations workspace for emissions inspection businesses, covering station operations, employee workflows, payroll preparation, inventory, maintenance, dealership billing, finance, and owner summaries.

## Run & Operate

Before any database, storage or rollout work, follow the [Quick Pass preservation and release gates](artifacts/quick-pass-emissions-os/DATA_PRESERVATION.md). Review the [ownership inventory](artifacts/quick-pass-emissions-os/DATA_OWNERSHIP.md) and [Phase 1 verification record](artifacts/quick-pass-emissions-os/SAAS_PHASE_1.md). Merging does not authorize publishing. The scaffold cannot use Quick Pass storage.

- The managed web workflow runs `pnpm --filter @workspace/quick-pass-emissions-os run dev`.
- `pnpm install` installs the pnpm workspace dependencies.
- `pnpm --filter @workspace/quick-pass-emissions-os run db:check` checks the app database.
- `pnpm --filter @workspace/quick-pass-emissions-os run test` runs the app's unit tests.
- `pnpm --filter @workspace/quick-pass-emissions-os run typecheck` checks the Next.js application.
- The app requires `DATABASE_URL` and `BETTER_AUTH_SECRET`. Optional integrations and job settings are documented in `artifacts/quick-pass-emissions-os/.env.example`.

## Stack

- pnpm workspaces, Node.js 22+, Next.js 16, React 19, and TypeScript
- Prisma with PostgreSQL
- Better Auth for email/password sign-in
- Express scaffold service at `/__workspace-api`; the application keeps its own Next.js API routes under `/api`

## Where things live

- `artifacts/quick-pass-emissions-os/src/app/` — page routes, layouts, server actions, and application API routes
- `artifacts/quick-pass-emissions-os/src/components/` — shared UI and product components
- `artifacts/quick-pass-emissions-os/src/modules/` — domain and business logic
- `artifacts/quick-pass-emissions-os/prisma/` — database schema and migrations
- `artifacts/quick-pass-emissions-os/scripts/` — database, scheduled-job, and verification scripts
- `.migration-backup/` — untouched import snapshot retained for recovery and comparison

## Architecture decisions

- The original Next.js runtime is retained so server-rendered routes, server actions, authentication, and API handlers keep their behavior.
- The Express scaffold uses `/__workspace-api` so it does not intercept the app's `/api/*` routes.
- The web artifact remains registered at `/` and runs through its managed Replit workflow.
- A separate Scheduled project must call the authenticated `POST /api/jobs` endpoint with `CRON_SECRET` to use the same Quick Pass data; it must not run database jobs against its own Replit database.
- Recurring duty templates and maintenance plans are retired. The existing operations dispatch checks overdue notifications for saved work; its recurrence generator has been removed. Manual task and maintenance ticket workflows and hourly due-date reminder rules remain available. Apply the retirement migration using the guarded database workflow for the intended environment.
- Georgia Weekly Brief uses the shared general dispatcher. Its default publication time is Monday at 8:00 a.m. Eastern. A recurring authenticated `POST /api/jobs` trigger, the same-database `pnpm --filter @workspace/quick-pass-emissions-os run jobs` command, or the existing `jobs:worker` processes the due edition and retries incomplete checks. The `jobs:hourly` command remains limited to hourly reminders and dealership collections. Workspace owners control visibility of new briefs without changing the hosting schedule; publication makes each issue immediately available to enabled workspaces.
- Emissions operations only. Carwash, chemical monitoring, detailing and bay rentals are retired. Keep historical data and shared equipment intact. Replit managed production recovery is primary. Verify private uploads independently. Phase 2 development is isolated only. Production changes require recovery evidence, migration validation and written release authorization.

## Product

The workspace supports emissions-station operations, dashboard and analytics views, employees and payroll, schedules and tasks, maintenance, dealership billing and collections, finance, marketing, personal workspaces, and owner summaries.

## Gotchas

- The development command generates Prisma Client and runs the app's guarded migrations before starting Next.js.
- Add a stable `BETTER_AUTH_SECRET` before relying on sign-in and protected credentials. Do not place secret values in source files.
- Additional services such as email, payment, station, and Google integrations require their documented secrets from `.env.example`.

## Pointers

- See `artifacts/quick-pass-emissions-os/AGENTS.md` for the application's contributor guidance.
- See the `pnpm-workspace` skill for workspace structure and package management.

## Hourly trigger setup

Configure a single one-shot hosting schedule with cron `0 * * * *`, using the same database and application secrets as the web app. The command is:

```sh
pnpm --filter @workspace/quick-pass-emissions-os run jobs:hourly
```

This checks in-app due-date reminders and dealership collections for enabled workspaces. Their master switch pauses workspace work; the hosting trigger itself remains independently configured. Other jobs retain their own general dispatcher or dedicated timing.
