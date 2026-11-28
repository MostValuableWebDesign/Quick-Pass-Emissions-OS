---
name: Invoice payment boundaries
description: Why invoice-specific Stripe payments remain tied to explicit sending and current balances.
---

The user authorized invoice-specific Stripe amounts instead of the existing fixed-price payment
link. Quick Pass remains the invoice and balance authority; Stripe provides the hosted payment
page, not a separate dealership rate or billing schedule.

**Why:** The user needs each dealership to pay what it actually owes, while preserving manual
invoice emailing and existing payments.

For invoices, due dates are 15 calendar days after the user-selected issue date in both Quick Pass
and Stripe, overriding dealership-specific payment terms. Draft issue dates may be in the future;
do not email or create a payment link until that date. Sending or resending does not restart the term.

**Why:** The user chose 15 days for all dealerships, clarified that the issue date starts the term,
and requested future issue dates while keeping the invoice unsent until that date. They explicitly
said existing invoice due dates do not need app updates.

**How to apply:** Set the due date from issueDate when creating an invoice and preserve it on send
and resend. Allow future dates on drafts, recalculate only that draft's due date when its issue
date changes, and block dealer/test email and payment-link creation until the issue date. Use the
saved due date when emailing or creating the Stripe invoice, including for older records. Never
bulk-recalculate or silently revise an existing invoice or Stripe payment page unless the user asks.

Future-dated drafts automatically become Approved on or after their issue date, bypassing second-
manager review only for those drafts. This status change sends no email and does not authorize a
Stripe payment; ordinary drafts and invoices returned to draft remain outside this automatic rule.

**Why:** The user chose automatic approval when the future date arrives and explicitly accepted
skipping second-manager review for that date-based approval.

**How to apply:** Keep date-based approval separate from sending and payment authorization. The
scheduled jobs runner must be configured independently; page reads must never substitute for a
persistent schedule.

The dealership-facing Balance due total includes unpaid future-dated invoices immediately. This
display does not make them issued receivables; issue-date recognition and automatic approval remain
separate.

**Why:** The user wants the dealership balance to reflect an invoice as soon as it is created,
even when its issue date is in the future.

**How to apply:** Include future-dated invoices in the dealership balance display, while leaving
receivable reports, issue-date gates, and payment authorization rules unchanged.

Draft invoices may have their issue date changed. Only that draft's due date is recalculated; the
invoice number year and included service dates must remain valid. A sent invoice may return to
draft only with no recorded payments, no unresolved email attempt, and after its Stripe link is
closed. Keep previous delivery details and track the next email as a new delivery.

**Why:** The user requested editing draft invoice dates and chose manual payment-link cancellation
before returning a sent invoice to draft. They want to resend it through the draft flow without
losing the original delivery record.

**How to apply:** Reject date changes when payments or an active/unresolved payment link exist.
For a sent-to-draft transition, keep sentDate and deliveryReference as history, clear the stale
payment token, and route the next email through the tracked resend identity so Gmail does not
mistake it for the original message.

Invoice preparation should expose only the issue-date picker within the send form, not a separate
"Draft invoice dates" section or "Save issue date" step.

**Why:** The user repeatedly clarified that choosing the date belongs to preparing and sending the
invoice, and approved a compact panel with optional email details collapsed.

**How to apply:** Preserve the selected-date behavior and payment safeguards when revising the panel.
Keep extra recipients, notes, signature details, and BCC accessible without expanding them by default.

**How to apply:** Test-send explicitly authorizes an invoice for real payment before dealership
delivery; retain approval without claiming it was sent. Unapproved drafts remain unpayable.
Preserve cash/check receipts and close stale payable pages before changing the balance.

**Why this exception:** The user explicitly chose to allow real payment from the test email before
sending the invoice to the dealership. A test email is internal-only, not a Stripe sandbox payment.
An early payment must reconcile once and must not prevent later dealership delivery.

This project's connected Stripe service is an API-proxy connection, not the credential-based
Stripe starter setup. Do not replace it with a parallel key-based integration.

**Why:** The installed connection's own contract supplies authenticated server-side API access;
generic Stripe starter instructions describe a different setup.

**How to apply:** Follow the installed connection's instructions and verify payments against its
authenticated provider records. Never treat a browser return URL or posted event body as payment
proof. Development checks must not send customer invoices or initiate live charges.

Treat test-mode and live Stripe invoices as separate records even when they represent the
same Quick Pass invoice. Never select a Stripe connection solely by its position in a list.

The owner explicitly chose live Stripe payments in both preview and production.

**Why:** The owner wants real payment links in both environments, including preview.

**How to apply:** Pin the live connection explicitly in both environments. Preview database
copies may retain test-mode references: verify the matching live invoice, customer, request
metadata and balance before repairing a reference. Never recreate or charge an invoice merely
because the selected account returns a missing-resource error.

**Why:** Both connections were available, and correcting the test invoice did not change the
live payment page the user was viewing.

**How to apply:** Match the saved provider invoice, customer and request metadata, verify
`livemode`, and state explicitly whether an operation changed test data, live data, or only
prepared code for publishing. Keep provider revisions and the app's saved payment reference
together; do not void a live page before its replacement can be saved safely.

Chromium can enforce a payment form's `form-action` policy against a cross-origin 303 redirect,
not just the same-origin form target.

**Why:** An HTTP-level redirect check passed even though the original restrictive policy prevented
the browser from continuing to Stripe.

**How to apply:** Keep the intended payment destination explicitly allowed and verify the browser
handoff, using mocked external navigation when a live payment is not authorized.

Failed provider preparation must have a safe cancellation path, not merely another retry.

**Why:** Retaining an in-progress state without recovery can indefinitely block cash/check receipts
and invoice archival even when no payable provider page remains.

**How to apply:** Fence each remote creation step against cancellation, retain request identity
between steps, verify or recover the provider request before releasing it, and remain fail-closed
when payment status is uncertain.

Stripe's `send_invoice` collection method requires a real customer billing email, even when
automatic advancement is disabled and Quick Pass sends its own email.

**Why:** A customer could be created without an email, but Stripe rejected invoice creation.
The generic retry screen concealed that required business contact data was missing.

**How to apply:** Validate the dealership's saved billing contact before reserving a payment
request, repair email-less customers on the same resumable request, and never substitute a
made-up address or the issuer's address for an unknown dealership email. Keep provider errors
diagnosable without logging raw messages or personal contact details.

Stripe can cache the missing-customer-email failure under an invoice-creation idempotency key,
even after the same customer's email is corrected.

**Why:** Sandbox reproduction confirmed that replaying the original request returned the old
400 with `idempotent-replayed: true`; correcting the customer alone did not unblock payment.

**How to apply:** Keep retries stable, but permit a separate deterministic recovery key only
after a definite no-invoice missing-email rejection and successful customer repair. Never change
keys for timeouts or ambiguous failures, and test lost responses on the recovery path too.
