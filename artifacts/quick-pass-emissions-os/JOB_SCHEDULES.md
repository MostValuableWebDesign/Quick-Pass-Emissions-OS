# Job schedules

## Baseline audit before implementation

The application repository contains trigger commands and suggested cron expressions.
The actual Replit deployment schedules and live database settings were not inspected.

| Work                       | Entry points before this change                                   | Application timing and effects                                                                                                                                                                                       |
| -------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Operations job             | `jobs`, authenticated `POST /api/jobs`, manual operations check   | Walks every workspace, creates duties and maintenance, updates overdue notices, prepares invoices, then runs automation and personal summaries. The documented five-minute cadence is an external suggestion.        |
| Automated reminders        | Shared operations job                                             | Enqueues a reconciliation once per UTC 15-minute slot, even without active policies. Source policies control advance days and recipients.                                                                            |
| Daily and weekly summaries | Shared operations job                                             | Enabled revisions use a saved local time, weekly day and optional open-day restriction. Durable jobs capture the preceding day or seven days, deliver in-app to active Owners and keep missed occurrences.           |
| Georgia Weekly Brief       | Shared CLI and authenticated endpoint                             | Platform collects and publishes one issue on or after Monday at 8 a.m. Eastern. Failures retry on later ticks. All readers receive the shared published issue immediately.                                           |
| Personal Notes summaries   | Shared operations job                                             | Per-user opt-in creates snapshots for closed 14-day periods. The runner walks enabled accounts on every tick. Delivery is in-app.                                                                                    |
| Duties and maintenance     | Shared and manual operations checks                               | Recurrence lives on task templates and maintenance plans. Unique occurrences and plan cursors protect generation.                                                                                                    |
| Dealership invoice drafts  | Shared operations job and `monthly-invoice-drafts-job`            | Previous month is due on the next month's first non-holiday weekday at 9 a.m. Eastern. The month cursor and dealership preparation records prevent replacement or duplicate drafts.                                  |
| Certificates               | Shared automation, `certificate-check-job`, and `owner-email-job` | Owner enables checks at 1, 4, or 24-hour minimum spacing for the connected station. The fixed provider window and closures also apply. Separate rules govern reorder notices and authorized emails.                  |
| Staffing                   | Shared automation and `staffing:check`                            | Quick Pass provider, saved active owners, and a fixed 2:00–2:14 p.m. Eastern window. The dedicated guide specifies one trigger per minute inside the window.                                                         |
| Weekly payroll review      | Shared automation and `payroll-weekly-report-job`                 | Sunday from 6:30 a.m. Eastern after payroll setup. The report is unique per payroll week and does not approve or pay staff.                                                                                          |
| Daily owner email          | Shared automation and `owner-email-job`                           | Opt-in plus valid provider, sender, URL and active owner recipients. The job uses 6:30 p.m. Eastern. Deployment setup is documented as on hold. The dedicated command also invokes the separate certificate checker. |

Existing explicit invoice-approval rules, payroll email retries, manually requested Google
work, and door-access reconciliation also use the shared operations job. Personal event
alerts are timestamp-driven when the notification inbox is read.

## Preview implementation

**Settings → Automations → Schedules** shows the workspace schedule, last attempt,
and next Eastern target. Permissions still come from the source workflow. Active
configuration does not establish that a hosted trigger is running. Existing summary,
certificate, personal, email and monthly billing settings remain in their original
records. The new schedule fields are additive and prior job and delivery history stays
available. Existing reminder workspaces retain their 15-minute window. New workspaces
default to hourly reminder evaluation.

| Work                             | Targets and catch-up                                                                                                                                                                                                                                                                     |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Automated reminders              | Evaluate current records on the saved interval. A delayed run reconciles current state once. Warning windows and recipients remain under Automated reminders.                                                                                                                            |
| Daily and weekly summaries       | Selected days and time, optional open-day restriction, and active Owner recipients. Resume from the saved date cursor and process missed reporting periods in bounded batches.                                                                                                           |
| Georgia Weekly Brief             | The allowlisted platform operator sets source collection under Weekly Brief status. A workspace may delay or pause delivery without collecting the same sources again. The reader retains previously released issues. The shared collector covers notices since the last verified issue. |
| Personal Notes summaries         | A user can choose a private in-app schedule of 7, 14, or 28 days. Existing 14-day schedules retain their midnight Eastern target. Closed periods resume from their own cursor.                                                                                                           |
| Recurring duties and maintenance | Keep source cadence and occurrence uniqueness. The operations worker generates a bounded lookahead and checks when an upcoming duty is due.                                                                                                                                              |
| Dealership invoice drafts        | Select the first, fifth, or tenth non-holiday weekday and a time. The authorized monthly cursor advances after successful review-only draft preparation. Unfinished months remain due.                                                                                                   |
| Certificate stock checks         | Choose the workspace’s designated verified GCAF certificate station and hourly, four-hour, or daily cadence. An optional first-check time anchors new checks within the approved window. Closures and inactive connections prevent provider reads.                                       |
| Staffing                         | Check at most once per minute during the 15-minute window when station hours, closures and saved rules permit. Skip a missed window without sending a recommendation.                                                                                                                    |
| Weekly payroll review            | Generate the Sunday-ending review snapshot according to the selected day and time. A late tick uses the original due week. The PDF is rendered when an authorized owner downloads the report.                                                                                            |
| Owner email                      | Edit time, days and recipients on the delivery page. New delivery stays paused and existing authorization and provider checks still apply. The outbox retains the existing delivery identifiers and retry window.                                                                        |

Workspaces and stations are selected from indexed due records or an existing due
outbox. The dispatcher enters a verified workspace and station before calling job
services. Claims and occurrence keys live in PostgreSQL. Workspace run history records
timestamps and outcomes, while existing source job and delivery history remains
available. Personal event alerts continue to use their individual timestamps.

## Trigger options and costs

- **One-shot Replit Scheduled Deployment or external scheduler.** Run
  `pnpm --filter @workspace/quick-pass-emissions-os run jobs` or authenticated
  `POST /api/jobs`. The selected app time is the target. With an hourly trigger a
  6:30 p.m. target can start at 7 p.m. if that is the next tick. A narrow staffing
  window can be missed. An existing job-specific trigger can cover a specific time
  when the app and deployment schedule agree. Edits in the app do not change cron.
- **Persistent worker.** Run
  `pnpm --filter @workspace/quick-pass-emissions-os run jobs:worker` in an environment
  that stays running. It sleeps until a due timestamp or a PostgreSQL schedule-change
  notification. Lightweight reconciliation is a fallback for missed notifications and
  interrupted jobs. Use the same persistent database as the target app. A direct,
  session-capable database connection is needed for PostgreSQL notifications. A
  disconnected notification listener falls back to checking the due indexes.
- **Existing dedicated commands.** The certificate, staffing, monthly invoice,
  weekly payroll and owner email commands still accept independent triggers. They
  use the same dispatcher and job guards. `staffing:setup-check` stays read-only.

No paid deployment was configured. Before estimating monthly cost, measure cold-start
time, active worker runtime, CPU and memory, actual trigger and retry counts, and
usage of included credits. Account separately for the persistent database and any
provider charges. See [current Replit publishing costs](https://docs.replit.com/billing/deployment-pricing).
