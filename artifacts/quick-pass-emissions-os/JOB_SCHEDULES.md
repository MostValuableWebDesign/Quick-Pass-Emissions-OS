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

In **Settings → Automations → Schedules**, Owners can turn **Hourly automation**
on or off for the current workspace. This covers automated reminders and in-app
daily and weekly business summaries. The individual switches, delivery times,
time zones, recipients, and history are preserved. Pausing supersedes unfinished
hourly work. Resuming starts at the next eligible hour and skips summary
occurrences from the paused period. Reminders use current records when they resume.

The status display uses the workspace's Eastern business time zone. It shows when
the runner is waiting, actively checking, or failed, and retains the last verified
check. An enabled workspace without a successful check shows “Runner not verified
yet.” A quiet check still records a result. Expected check times use the last
recorded hourly slot. A missed check stays in “Waiting for runner” until activity
is recorded. The browser only reads status.

Existing minute-specific summary targets have already been moved to whole hours.
For example, 6:30 p.m. Eastern became 7:00 p.m. Targets after 11:00 p.m. moved to
11:00 p.m. to preserve the selected weekday and reporting date.

| Work                             | Targets and catch-up                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Automated reminders              | Enabled workspaces reconcile on the hour. A missed tick reconciles the current records once. Lead times, escalation rules, recipients, and feature permissions still apply.                                                                                                                                                                                                                                                               |
| Daily and weekly summaries       | Owners select delivery days, a whole hour, and the workspace reporting schedule's time zone. Existing schedules default to Eastern. Open-day and closure rules still apply. The reporting interval uses the scheduled local date and the existing Eastern business-day boundaries. The previous day or preceding seven days go to the in-app archive and authorized Owners. Missed dates remain due and are processed in bounded batches. |
| Georgia Weekly Brief             | The allowlisted platform operator sets source collection under Weekly Brief status. A workspace may delay or pause delivery without collecting the same sources again. The reader retains previously released issues. The shared collector covers notices since the last verified issue.                                                                                                                                                  |
| Personal Notes summaries         | A user can choose a private in-app schedule of 7, 14, or 28 days. Existing 14-day schedules retain their midnight Eastern target. Closed periods resume from their own cursor.                                                                                                                                                                                                                                                            |
| Recurring duties and maintenance | Keep source cadence and occurrence uniqueness. The operations worker generates a bounded lookahead and checks when an upcoming duty is due.                                                                                                                                                                                                                                                                                               |
| Dealership invoice drafts        | Select the first, fifth, or tenth non-holiday weekday and a time. The authorized monthly cursor advances after successful review-only draft preparation. Unfinished months remain due.                                                                                                                                                                                                                                                    |
| Certificate stock checks         | Choose the workspace’s designated verified GCAF certificate station and hourly, four-hour, or daily cadence. An optional first-check time anchors new checks within the approved window. Closures and inactive connections prevent provider reads.                                                                                                                                                                                        |
| Staffing                         | Check at most once per minute during the 15-minute window when station hours, closures and saved rules permit. Skip a missed window without sending a recommendation.                                                                                                                                                                                                                                                                     |
| Weekly payroll review            | Generate the Sunday-ending review snapshot according to the selected day and time. A late tick uses the original due week. The PDF is rendered when an authorized owner downloads the report.                                                                                                                                                                                                                                             |
| Owner email                      | Edit time, days and recipients on the delivery page. New delivery stays paused and existing authorization and provider checks still apply. The outbox retains the existing delivery identifiers and retry window.                                                                                                                                                                                                                         |

Workspaces and stations are selected from indexed due records or an existing due
outbox. The dispatcher enters a verified workspace and station before calling job
services. Claims and occurrence keys live in PostgreSQL. Workspace run history records
timestamps and outcomes, while existing source job and delivery history remains
available. Personal event alerts continue to use their individual timestamps.

## Hourly Replit setup

Prepare one [Scheduled Deployment](https://docs.replit.com/features/publishing/deployment-types#scheduled)
in a separate Replit project imported from the same GitHub repository. Do not change the
existing Quick Pass website's Autoscale deployment. Use the Emissions OS workspace root.
See [Dealer collections](DEALER_COLLECTIONS.md) for workspace activation, email setup and hourly retry rules.

| Replit field       | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schedule           | `0 * * * *`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Time zone          | `UTC`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Build command      | `pnpm install --frozen-lockfile && pnpm --filter @workspace/quick-pass-emissions-os run db:generate`                                                                                                                                                                                                                                                                                                                                                                                                              |
| Run command        | `pnpm --filter @workspace/quick-pass-emissions-os run jobs:hourly`                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Run timeout        | Start with 10 minutes and monitor actual runtimes, especially after a long outage.                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Deployment secrets | Set `DATABASE_URL` and `EXPECTED_DATABASE_ID` to the same intended environment as the app. Connect Gmail as `qpemissions@gmail.com` in the scheduler project's Replit integrations with permission to send and read/search Sent; Quick Pass approval and dealership emails come from that address. Other business workspaces use `COLLECTIONS_RESEND_API_KEY` and `COLLECTIONS_FROM_EMAIL`. `COLLECTIONS_APP_URL` adds an app link and enables secure payment links; it is optional for Quick Pass email replies. |

Use the normal release flow to apply the committed schema migration before enabling
the schedule. The one-shot command verifies storage and exits after processing
due work and reports a failed run with a nonzero exit code.
When automated collections are enabled, the Quick Pass workspace sends each
eligible customer-email preview to `qpemissions@gmail.com`. The hourly job checks
that mailbox and accepts only an exact first-line `YES` or `NO` reply from the
connected account; it sends nothing to a dealership before approval. Connect
Google Mail as `qpemissions@gmail.com` in the scheduler project's Replit
integrations. The same account sends approval notices and dealership messages,
and reads approval replies. Without that connection, approval requests and
dealership messages stay unsent.
Other businesses keep their own authorized in-app approval queue. Do not enable
automated collections until the sender and required approval path are configured.
The one-shot command verifies storage and exits after processing due work. A
delayed invocation picks up missed dates, and PostgreSQL claims and occurrence
keys fence overlapping runs. The deployment operator configures the trigger once.
Workspace Owners pause or resume their own jobs in the app and do not need a
terminal for routine use.
Changing the workspace switch does not create, change, or pause a Replit deployment.

## Trigger options and costs

The hourly command only runs automated reminders and in-app business summaries.
Keep any existing minute-by-minute staffing trigger, personal event timestamps and
the notification bell. Keep existing job-specific triggers or the shared worker for
recurring duties and maintenance, Georgia Weekly Brief collection and delivery,
personal Notes summaries, invoice draft preparation and authorized approval,
payroll PDFs and authorized delivery, certificate checks and alert email, daily
owner email, manually requested Google sync and cache cleanup, and door checks.
Their existing schedules, pause states and provider guards still apply.

- **Shared one-shot dispatcher.** Run `pnpm --filter @workspace/quick-pass-emissions-os run jobs`
  or authenticated `POST /api/jobs` on its existing schedule. Its hourly checks use the
  same workspace switch, lease, history, and job claims as the one-shot hourly command.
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
