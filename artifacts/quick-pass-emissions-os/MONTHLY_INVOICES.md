# Monthly dealership invoice drafts

## Confirmed billing rule

Each dealership's invoice covers the previous calendar month. Prepare **drafts for owner
review**, not automatic customer emails, on the first Monday–Friday excluding observed U.S.
federal holidays. Preparation is due at 9:00 AM America/New_York. For example:

- October 2026 services → November 2, 2026 preparation.
- November 2026 services → December 1, 2026 preparation.
- December 2026 services → January 4, 2027 preparation.

Invoices retain the existing 15-calendar-day issue-date terms. Their list, detail page, PDF
and accounting invoice CSV identify the service month separately from the issue date.
Sent invoices are never changed, recalculated, resent, regrouped or returned to draft.
New manual selections and reviewed VIR imports also create separate drafts per service month.
When multiple months are selected, leave the custom number blank; every draft receives its own
yearly invoice number and is available separately for review and sending.

## Activation

On **Dealerships** or **Invoices**, expand **Monthly invoice drafts** as an owner.
Monthly billing is the standing policy; there is no enable/pause switch. Owners can set the
first service month with **Save billing settings**. The earliest initial
month is the previous calendar month; historical catch-up remains an explicit manual action.
Without a saved cursor, the first independent run initializes the previous calendar month
under an active owner. Managers can read status but cannot configure or trigger preparation.

Saving settings **does not provision a scheduler**. The independent operations runner
calls preparation, or an operator can use the dedicated draft-only command:

```
pnpm --filter @workspace/quick-pass-emissions-os monthly-invoice-drafts-job
```

The dedicated command requires the intended database and `EXPECTED_DATABASE_ID` storage pin.
For an external persistent scheduler, authenticated POST `/api/jobs/monthly-invoices` runs
only draft preparation, using the same minimum-32-character `CRON_SECRET` bearer convention
as `/api/jobs`. Configure secrets through the workspace secrets flow, never in source or chat.
Use the published app's verified URL, not a private development preview.

Run every five minutes, or daily at/after 9 AM Eastern. Calendar matching is inside the job;
do not use a weekday-only cron to approximate federal holidays. A same-date trigger before
9 AM does not run early. A delayed trigger processes the pending month without silently
discarding it; repeated triggers catch up one month at a time. Scheduler provisioning,
monitoring and production activation must be verified separately. No scheduler or production
configuration was created by the app change.

**Prepare due drafts** provides owner-triggered recovery without sending email or invoking
other operations jobs. A web request, sign-in or page render never runs the schedule.

## Safeguards and limits

- One atomic preparation record per dealership/service month, including empty months.
  Repeated or concurrent workers cannot allocate the same service twice.
- Only active, unvoided, unbilled saved services whose dates fall in that month are selected.
  Existing rates, quantities, tax, VINs and frozen billing contact information are preserved
  by the normal invoice creation service. No source report is fetched or invented.
- Every prepared invoice remains Draft, without auto-approval, Stripe creation or Gmail.
  The owner reviews and uses **Send invoice** through the existing confirmed-send process.
- No empty invoice is created. Up to 5,000 service records fit one monthly draft. Unsupported
  totals, missing authorized terms, incompatible prior void history or excess services fail
  that dealership atomically and keep the month's cursor retryable. Other dealerships'
  successful drafts remain saved. Names requiring review are shown in schedule status.
- Deleting, archiving or voiding a prepared invoice does not recreate it automatically.
  Its retained preparation identity is intentional; use the manual replacement workflow.
- Late uploads after a completed preparation are not silently added to an existing bill.
  They remain saved and available for a separate manual invoice.
- Configuration is version-checked and audited. Loss of the authorizing owner's active OWNER role stops
  preparation until an active owner reauthorizes the schedule.
- Existing mixed-month drafts are not regrouped by a worker or page read. Explicit owner-only
  correction verifies Draft status, no sending/audit/payment history, and no Stripe link before
  moving line snapshots into monthly drafts. It retains original rates, VINs, contacts, issue
  and due dates and the original number on the earliest month, without changing sent invoices.
