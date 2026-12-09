# Daily owner email

The owner-requested report becomes due at **6:30 PM America/New_York** every calendar day and covers **that same day**. Eastern daylight saving time follows the business calendar. Actual sending occurs on the first successful independent job trigger at or after that time. Late entries are included only if saved before generation; later changes do not rewrite a saved report.

## Activate

1. Set up a Resend account and verify its sending domain. Store `RESEND_API_KEY` as a Replit Secret. Set the shared environment variables `OWNER_SUMMARY_FROM_EMAIL` (the verified sender address) and `OWNER_SUMMARY_APP_URL` (the published app's HTTPS origin only, without credentials, path, query or fragment). Keep the existing persistent `DATABASE_URL` and storage identity. The provider key never appears in browser bundles or responses.
2. Apply the additive migration through the existing guarded migration/startup procedure. Do not reset, seed or replace the business database.
3. The production scheduler is not configured and remains on hold. If automatic delivery is resumed, create a separate Replit Scheduled Deployment with `pnpm --filter @workspace/quick-pass-emissions-os run owner-email-job`, using the published app's production environment and persistent database. This one-shot worker processes owner email only; it does not run door-access, analytics or other business automations. Choose its frequency deliberately: the app does not inspect external schedule settings.
4. As an owner, open **Settings → Automations → Daily owner email**, preview the report, select active owner recipients and enable delivery. New configuration starts today, so enabling after 6:30 makes today's report due on the next trigger. Saving an already-active configuration preserves its catch-up cursor.
5. Confirm the first provider acceptance in Email history and actual receipt at the intended inbox. A configured API key does not prove domain verification, scheduler execution or inbox delivery.

No test or real message has been sent, and inbox receipt has not been verified. The published app URL and production scheduler are not configured. The page reports whether an email address is syntactically valid; Resend domain verification must be checked in Resend. Local mocked acceptance is not delivery evidence.

## Scheduled job cost reference

Replit's current [deployment pricing](https://docs.replit.com/billing/deployment-pricing) lists a $1 monthly base fee per Scheduled Deployment plus $3.20 per million compute units (CUs). At the documentation's illustrative 50,000 CUs per run—not a measurement of this job—monthly totals for 30 days are approximately $1,383.40 every five minutes, $461.80 every 15 minutes, $116.20 hourly, or $5.80 once daily. Actual use must be measured from Replit's Usage dashboard after the first scheduled runs. No cadence is selected and no Scheduled Deployment is currently running.

## Report contents

- Imported station test volume, reviewed commission eligibility, pending review and separately approved employee counts. No imported coverage is unavailable, not zero.
- Dealer billing, dealer/rental recorded receipts, retail estimates/unpriced tests, other estimates and verified/unverified manual revenue. These measures overlap and must not be added together. Receipts do not claim to cover all cash/retail income.
- Daily employee base pay, commissions, gross pay and known partial amounts, with missing policies/approvals/daily inputs flagged. Weekly inputs are not prorated.
- Unresolved stock reorder alerts, expiring certifications and overdue unpaid dealer/rental balances, ordered by urgency. Unknown stock/settings are flagged separately. Up to 15 attention items and missing-payroll explanations appear in email.

HTML and plaintext share the same saved contents, branded Quick Pass Emissions with `#218845`. Stored names/details are escaped in HTML. Email links require ordinary app authentication. The report is an entered-data snapshot, not frozen books, a completeness guarantee or profit. Demo data is explicitly flagged. Catch-up reports use their historical date for daily metrics and current unresolved attention state at generation; history edits can affect metrics before that snapshot is captured.

## Persistence and recovery

Configuration, cursor, report snapshot, frozen email content, attempts and provider result live in PostgreSQL and survive builds/restarts using the same database. At most seven due report dates are generated per trigger; the remaining cursor is retained. At most four emails are attempted per trigger. One owner/date delivery is enforced by a unique database key, including after configuration saves. First-attempt timing, frozen body and provider idempotency key are persisted before network access. Expired worker claims can resume with the same key/body.

Transient provider errors/timeouts retry with backoff, up to four attempts. Permanent rejection becomes **failed**. Owners may authorize a failed retry within 23 hours of the first attempt; it retains the original body and key. After 23 hours, pending/failed/abandoned attempts move to **review** rather than risk resending beyond the provider's 24-hour idempotency retention. Check the provider's records before arranging any separate resend. Changing the sender environment does not change an already-queued body; keep retries on the same provider account.

**Accepted** records provider acceptance and its ID, not delivery to the inbox. Bounce/delivery webhooks are not implemented. Provider errors are sanitized; private response bodies and credentials are not logged. Owner email history paginates at 15 entries and links to the saved copy. Audit records cover configuration, report generation, acceptance and authorized retry.

Pausing or removing a recipient cancels unsent deliveries. Demotion, deactivation or an email-address change is rechecked under the personnel lock before sending. Cancellation cannot recall provider-accepted messages. Re-enabling does not recreate a cancelled owner/date email; the next eligible date proceeds normally. Removing provider configuration suspends sending/generation without discarding the due cursor. Owners can inspect configuration/history and decide how to recover.

Provider references: [send email](https://resend.com/docs/api-reference/emails/send-email), [verified domains](https://resend.com/docs/dashboard/domains/introduction), [24-hour idempotency keys](https://resend.com/docs/dashboard/emails/idempotency-keys).
