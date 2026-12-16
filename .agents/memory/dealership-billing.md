---
name: Dealership billing
description: The user's regular invoice-email requirement for dealership partners.
---

The user needs to bill partnered auto dealerships and said: “Email invoices regularly. Stay organized and consistent.”

**Why:** The user explicitly requested regular dealership invoice emailing, not just storing delivery notes.

**How to apply:** Treat invoice preparation, the dealership billing contact, actual email delivery, and delivery tracking as related work. Do not equate a saved delivery record with an email having been sent or invent a recurring cadence.

The user authorized on-demand invoice sending through the connected `qpemissions@gmail.com` account without leaving the app.

**Why:** The user wants to send each dealership invoice manually from the app, with a final recipient and attachment confirmation rather than a Gmail-browser handoff or automatic schedule.

**How to apply:** Verify the connected mailbox, show the recipient and invoice PDF before send, and require an explicit in-app confirmation for every message. Mark an invoice sent only after Gmail confirms; if the result is uncertain, check Gmail Sent before retrying.

Dealership VIR uploads should tally inspections and prepare draft invoices. The user chose “OCR plus manual review” for scanned PDFs.

**Why:** The sample's embedded text was unreliable; the user explicitly selected scan recognition with review instead of rejecting scanned reports.

**How to apply:** Keep OCR local and require reviewed fields before billing. Use the dealership's authorized rate rather than treating a printed test fee as its contracted price. Uploading a report is not authorization to approve, send or collect payment.

VIR uploads must show upload and processed counts and automatically process larger submissions in sequential batches of no more than 40 VIRs.

**Why:** The user explicitly requested visible counts and automatic splitting above 40 reports.

**How to apply:** Preserve the full-upload tally across batch boundaries and distinguish processed pages from billable inspections; free or excluded reports must not disappear from processing counts.

Billable VIR invoices should include the VIN printed for each inspection, without rejecting provider-accepted VINs for format or check-digit reasons.

**Why:** The user needs the test vehicle identified on the customer invoice, and says a GCAF-accepted test remains countable even when its VIN is invalid.

**How to apply:** Require a VIN value for a billable report but preserve the reviewed value as printed. Show each report's test ID paired with its VIN in invoice details. Retain VIN values only on billable service records and invoice snapshots; never retain PDF bytes or full OCR text. A duplicate report may backfill a missing VIN only when it matches the saved inspection, without creating a second charge.

Re-uploading saved VIRs must support VIN updates and reuse of unbilled services, not simply disable all duplicate reports.

**Why:** The user could not re-upload older reports to put VINs on a replacement invoice; an excluded-row-only review made the intended recovery path unusable.

**How to apply:** Distinguish updating an existing draft from invoicing an unbilled saved service. Explicitly show the whole saved-service quantity and original rate before reuse, deduplicate service selections, and never bill a service already allocated to another invoice.

Explicitly reviewed VIN enrichment must also appear on existing sent invoice downloads, not only drafts.

**Why:** The user re-uploaded old VIRs for an already-sent invoice and still downloaded a PDF without VINs; restricting description enrichment to drafts made the fix ineffective.

**How to apply:** Permit audited, hash-matched VIN detail additions to active issued invoice descriptions without altering quantities, rates, totals, due dates, payment or sending history. Do not resend automatically or claim an already-sent email attachment was changed. Let the user resume a pending VIR review from the invoice instead of demanding another upload.

When a duplicate report matches a saved inspection identity, use its saved date during VIN recovery.

**Why:** A re-scan missed one report's date while reading its VIN correctly; the disabled duplicate date field and all-or-nothing save then blocked every VIN in the batch.

**How to apply:** Recover a blank re-scanned date from the matched saved inspection, retain exact VIN-hash checks, and reject conflicting nonblank dates instead of changing billing history.

Dealership invoices should be tailored to each recipient using their official website branding, while Quick Pass remains clearly identified as the invoice issuer.

**Why:** The user asked for dealership-specific invoice designs referenced from their five partner websites. Customer branding must not imply that the dealership issued the invoice.

**How to apply:** Use reviewed local branding assets, not live website requests during PDF creation. Public contact information is not permission to overwrite saved billing contacts, addresses, rates, payment instructions or terms.

Dealerships are billed for the previous calendar month. The user chose the first weekday excluding U.S. federal holidays for preparation and explicitly selected “Prepare drafts for my review,” not automatic sending.

**Why:** The user wants October, November, December and other service months kept distinct for accounting, with review before invoices go to dealerships.

**How to apply:** Keep monthly draft preparation distinct from payment terms and customer delivery. An independent schedule may prepare drafts, but must not email customers automatically or alter existing invoices.

Calendar-month separation is the standing policy, with no monthly-draft panel or enablement. New
manual invoices and VIR-created invoices must keep service months separate. Existing
sent invoices must remain sent and unchanged; the user's existing-draft regrouping scope
was Apex and Top Deals Automotive only.

**Why:** The user said creating invoices should automatically separate months without a panel
or enablement, and corrected the monthly rollout: “only the invoices that were in draft
state which were Apex and top deals automotive” and “there should be no pause monthly draft.”

**How to apply:** Never infer permission to return issued invoices to Draft, regroup other
existing invoices, or overwrite sent history. Resolve missing dealer records or environment
differences before changing them. Keep customer sending manual.

All dealerships are charged $15 per car, with 0% tax. The later owner-selected 15-day invoice rule supersedes earlier Net 30 terms.

**Why:** The user stated “all dealerships are 15$” after a newly added partner was blocked by a missing rate; they previously confirmed the tax and due period.

**How to apply:** Include the owner-authorized rate and tax when creating a dealership, not just for the existing partner list. Follow the current invoice due-date rule and preserve historical services and invoice snapshots.

Dealership invoice numbers use `QP-YYYY-NNNN` (for example, `QP-2026-0001`), with a yearly sequence.

**Why:** The user specified the invoice-number format.

**How to apply:** Use the issue-date year, increment the yearly sequence, preserve existing invoice identifiers, and reject manually entered numbers that do not match the format or issue year.

Quick Pass invoice PDFs reference the website; the email address is the Gmail From identity, not a repeated line in the email sign-off.

**Why:** The user specified the sender address and website, then asked to remove both from the email's “Best,” sign-off.

**How to apply:** Keep both business details on invoice PDFs, but do not append them to the email sign-off. Verify the connected Gmail mailbox is `qpemissions@gmail.com` and use it as the From address.

Invoice BCC to `askforjay@gmail.com` is optional for each email and must remain hidden from the dealership recipient.

**Why:** The user changed the earlier always-BCC rule so the sender can choose whether to include a blind copy.

**How to apply:** Provide a per-send control, include the BCC only when selected, and accurately show the choice in the sender's confirmation.

The owner sends invoice emails from the app after reviewing the billing snapshot, without a separate approval or delivery-record panel.

**Why:** The user explicitly chose composing invoice emails without separate approval and asked to remove the review/delivery panel.

**How to apply:** Allow a manual confirmed send for unpaid, non-void invoices. Sending issues a draft and records it as sent only after Gmail confirms. Never send automatically.

Automatic dealership collection emails and approval notices for Quick Pass use the connected `qpemissions@gmail.com` account as sender and require approval from that mailbox; other business workspaces keep their own in-app approval process and Resend transport.

**Why:** The user selected connected Gmail as the collection sender and specified Quick Pass only as the approval scope.

**How to apply:** Require an exact first-line `YES` or `NO` reply from the connected Quick Pass Gmail account in the matching approval thread. Check replies hourly, reject stale message previews, and do not allow the Quick Pass UI to bypass email approval. Verify the Gmail sender and check Sent before retrying an uncertain dealership send; keep other workspaces' approval providers and access separate.

Confirmed Gmail sends may be performed by the invoice creator; legacy separate-review database constraints must not block that transition.

**Why:** The owner chose no separate approval. An older database constraint prevented an actually sent email from leaving Draft. Gmail also replaced the supplied Message-ID, making that identifier alone insufficient for recovery.

**How to apply:** Keep database constraints consistent with owner-confirmed sending. When the Message-ID lookup misses, verify the uniquely numbered invoice attachment in Gmail Sent before retrying; never resend solely because the app still says Draft.

Invoices of any status may be archived and restored; permanent deletion is limited to unsent drafts with no payments.

**Why:** The user approved archiving all invoices while allowing deletion only for drafts, preserving sent, paid and voided financial history.

**How to apply:** Keep archived invoices in reports/history but out of the active list. Before deleting a draft, verify Gmail Sent, release its service allocations for rebilling, retain an audit tombstone, and never reuse its invoice number.

Intentional resends must be distinguished from retries of the same email attempt.

**Why:** The user requested both resending existing invoices and recreating deleted drafts from saved VIRs. A matching invoice attachment alone proves an earlier email, not a particular resend.

**How to apply:** Reconcile a resend using its unique delivery-attempt identity, recipient and attachment. Preserve the original bill and reports; unresolved delivery must block a new send until checked.

The Quick Pass inbox reads `qpemissions@gmail.com` live and stores only team annotations: topic, importance, follow-up status and notes.

**Why:** The user wants to triage incoming business email in the app without creating another stored copy of message content.

**How to apply:** Restrict inbox access to finance managers, fetch messages on demand, and never persist bodies or attachments. For removal, use the reversible Gmail Trash action only after explicit confirmation; the current standard Gmail connector lacks `gmail.modify`, so actual Trash requires a custom OAuth client configured with that scope.
