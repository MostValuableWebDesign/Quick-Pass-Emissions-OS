# Dealer collections

Open **Dealerships & Billing → Collections** for aging, outstanding accounts, and
collection history. Filter or sort accounts, then open a dealership to preview
a notice, generate or email a statement, record a promise, or manage credit.
Use the Payments panel on the linked invoice for receipts and reversals.

## Defaults and activation

- Collections email starts off. Activating it begins with reminder stages due
  on or after activation. A missed run considers only the latest eligible
  stage for each invoice. Renewed activation also leaves older stages quiet.
- The default stages are three days before the due date, on the due date, and
  one, seven, fourteen, and thirty days after the due date. The default
  delivery hour is 9 a.m. in the collections time zone.
- Statements group eligible sent invoices into one automated email per
  dealership by default. Every automatic email waits in the approval queue until
  an active owner or business-wide manager reviews its exact content and chooses
  **Approve and send**. An authorized reviewer can cancel it instead. A paused
  invoice is excluded from automated notices. Account and promise pauses affect
  automatic delivery. Manual sending remains a separate preview-and-confirm action.
- Account standing changes to Past Due after one day and Delinquent after
  fourteen days. The default automatic hold threshold is thirty days.
  Automatic holds, delinquency restrictions, and credit limit enforcement are
  off. Owners or authorized managers may record a manual hold, a dealership
  limit, or an audited invoice-specific credit exception. Limits include
  other draft reservations when evaluating additional credit.
- Automatic holds may clear after payment. If auto-restoration is turned off,
  use **Clear a retained automatic hold** once the conditions have cleared.
  Manual holds require explicit removal. Review and collect upfront payment through the existing point of
  sale if you choose to withhold additional dealership credit. The app does
  not charge customers or restrict inspection procedures.
- Internal notices and the optional weekly digest appear in the notification
  bell for selected owners and managers with business-wide billing access.
  Configure them separately from customer email.
- Collections days and reminder hours use the policy time zone. The initial
  time zone follows the saved daily business summary when present, otherwise
  Eastern. Use whole-hour times. For a time zone whose local hour does not
  coincide with the hosting trigger, pickup occurs on the following hourly
  tick.

## Hosting and email

Use the existing minute-zero hourly hosting trigger documented in
[Job schedules](JOB_SCHEDULES.md#hourly-replit-setup). The existing authenticated
dispatcher and one-shot command share the workspace hourly claim. In **Settings →
Automations → Schedules**, **Hourly automation** must be On for automatic
collections work. The separate **Automated collections** switch controls
customer reminders. It does not start the hosting service. Internal notices can
run without external email.

Quick Pass sends both approval notices and dealership collection messages from
the connected Google Mail account **qpemissions@gmail.com**. The connector needs
permission to send mail and read/search Gmail Sent. Connect and verify that same
mailbox in the environment that runs the hourly job. Messages use Quick Pass
invoice branding and the dealership's billing contact as Reply-To when available.

Other business workspaces keep the existing Resend transport. Set
**COLLECTIONS_RESEND_API_KEY** and **COLLECTIONS_FROM_EMAIL** to the verified
sender for those workspaces. These settings are separate from Quick Pass Gmail.
Review each dealership's current billing contact and the business's contact and
payment details before enabling. Keep Resend secrets out of development and
disposable preview.

The Quick Pass runner checks the connected mailbox before sending an approval
request, searches only sent replies to its unique approval subject, and accepts
only an exact first-line `YES` or `NO` from that account. Replies are checked
hourly. If Gmail is unavailable, the request stays unsent to the dealership and
the approval queue reports the issue.

Quick Pass approval emails include the exact proposed recipient, subject, message,
and attachment names. `YES` approves that unchanged message; `NO` cancels it.
Changed balances, recipients, reminder stages, or message content invalidate a
`YES` reply. Each email decision is audited without storing the reply body. Other
business workspaces continue to use their own authorized in-app approval queue.

Configure **COLLECTIONS_APP_URL** as the published app's HTTPS origin to add a
link to the approval queue and enable already-authorized secure invoice payment
links; otherwise reminders attach existing invoice PDFs. A consolidated reminder
also attaches a dated statement. Statement PDFs can be downloaded only by
authorized workspace members. No public document URL is created. Large reminder
attachments may need separate notices.

Provider retries are limited to the same approved message and use its existing
idempotency key. If the balance, recipient, or wording changes during an uncertain
retry, or the window expires, review provider activity before sending a new copy.

Provider acceptance is recorded separately from delivery. Retries use the same
saved payload and delivery key within the provider's idempotency window. If
the balance, recipient, or wording changes during an uncertain retry, or the
window expires, review provider activity before sending a new copy.
[Resend idempotency keys](https://resend.com/docs/dashboard/emails/idempotency-keys)

## Data and permissions

The database change adds five collections tables for policy, account controls,
invoice pauses, activity, and deliveries, plus receivables query indexes. A
subsequent additive migration adds approval history and moves unattempted
automatic emails to the approval queue. Previously attempted uncertain automatic
emails move to review instead of being sent again. It uses the same signed payment
ledger and invoice lifecycle already used by Dealer Billing.

Use the existing guarded database migration and backup workflow in
[Data persistence](DATA_PERSISTENCE.md). For a disposable local or preview
database, run `pnpm --filter @workspace/quick-pass-emissions-os db:migrate` with
the database URL and identity for that environment. For Replit production,
inspect the additive diff through the established Publish workflow and
verify workspace ownership guards afterward. No migration runs at published
server startup.

Invoice and dealership billing is business-wide. A manager with only station
access cannot read accounts, download statements, or perform collections
actions. Older invoices do not have a reliable per-station attribution and
are not partitioned into inferred station balances. Statements and notices
pursue sent invoices. Approved, unsent receivables remain visible internally.
