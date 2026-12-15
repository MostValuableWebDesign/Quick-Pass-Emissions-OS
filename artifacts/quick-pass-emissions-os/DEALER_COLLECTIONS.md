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
  dealership by default. A paused invoice is excluded from automated notices.
  Account and promise pauses affect automatic delivery. Manual sending
  requires a preview and confirmation.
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

Set **COLLECTIONS_RESEND_API_KEY** to a platform sending key and
**COLLECTIONS_FROM_EMAIL** to its verified sender address. These are separate
from legacy Quick Pass email configuration. Messages use the current business's
invoice branding and its business contact email as Reply-To when available.
Review each dealership's current billing contact and the business's contact
and payment details before enabling. Keep these secrets out of development
and disposable preview. Integration tests mock the existing Resend transport.

Optionally configure **COLLECTIONS_APP_URL** as the published app's HTTPS
origin to include already-authorized secure invoice payment links. Otherwise
reminders attach existing invoice PDFs. A consolidated reminder also attaches
a dated statement. Statement PDFs can be downloaded only by authorized
workspace members. No public document URL is created. Large reminder
attachments may need separate notices.

Provider acceptance is recorded separately from delivery. Retries use the same
saved payload and delivery key within the provider's idempotency window. If
the balance, recipient, or wording changes during an uncertain retry, or the
window expires, review provider activity before sending a new copy.
[Resend idempotency keys](https://resend.com/docs/dashboard/emails/idempotency-keys)

## Data and permissions

The database change adds five collections tables for policy, account controls,
invoice pauses, activity, and deliveries, plus receivables query indexes. It
uses the same signed payment ledger and invoice lifecycle already used by
Dealer Billing. There is no backfill that schedules or sends email.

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
