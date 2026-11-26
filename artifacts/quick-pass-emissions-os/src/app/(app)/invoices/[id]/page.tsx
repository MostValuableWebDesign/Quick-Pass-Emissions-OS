import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { currentUser } from "@/lib/access";
import { businessDate, formatDate } from "@/lib/time";
import { invoiceDetail } from "@/modules/finance/service";
import { invoiceBalanceForDisplay, receivable } from "@/modules/finance/rules";
import { PageHeader } from "@/components/shared";
import { ActionForm } from "@/components/action-form";
import { DemoNotice, Money } from "@/components/phase3";
import { PaymentFields } from "@/components/finance";
import { InvoiceEmailComposer } from "@/components/invoice-email-composer";
import { invoiceIssuer, invoiceSnapshotSchema } from "@/modules/finance/invoice-document";
import { InvoiceCustomerBrand } from "@/components/invoice-customer-brand";
import { DealerVirUpload } from "@/components/dealer-vir-upload";
import { pendingDealerVirReview } from "@/modules/finance/dealer-vir-service";
import { invoiceLineDescription } from "@/modules/finance/invoice-document";
import { INVOICE_DUE_DAYS_AFTER_ISSUE } from "@/modules/finance/rules";
import * as actions from "@/app/phase4-actions";
import { checkInvoiceResend, resolveInvoiceResendNotSent } from "@/app/invoice-email-actions";
export default async function Invoice({ params }: { params: Promise<{ id: string }> }) {
  const actor = await currentUser(),
    data = await invoiceDetail(actor.id, (await params).id),
    i = data.invoice;
  if (!i) notFound();
  const summary = receivable(
      { ...i, state: i.approvedAt ? i.state : "DRAFT" },
      i.payments,
      businessDate(),
    ),
    emailBalanceCents = invoiceBalanceForDisplay(
      { ...i, state: i.approvedAt ? i.state : "DRAFT" },
      i.payments,
      businessDate(),
    ),
    management = true;
  const snap = invoiceSnapshotSchema.parse(i.snapshot);
  const currentEmailContacts = [
    ...i.dealership.contacts.filter((contact) => contact.email.trim()),
    ...(i.dealership.email.trim() &&
    !i.dealership.contacts.some(
      (contact) => contact.email.toLowerCase() === i.dealership.email.toLowerCase(),
    )
      ? [
          {
            name: i.dealership.name,
            email: i.dealership.email,
            purpose: "Primary email",
          },
        ]
      : []),
  ];
  const sendContacts = currentEmailContacts.length ? currentEmailContacts : snap.contacts;
  const onlinePaymentLink = i.stripePaymentLink;
  const latestResend = i.emailResends[0];
  const resendUnresolved = latestResend && ["PREPARING", "UNCERTAIN"].includes(latestResend.state);
  const wasPreviouslySent = !!i.sentDate && !!i.deliveryReference;
  const reissueMode =
    (i.state === "DRAFT" || i.state === "APPROVED") && wasPreviouslySent;
  const latestServiceDate = i.lines.reduce(
    (latest, line) => (line.date > latest ? line.date : latest),
    "",
  );
  const paymentLinkNeedsCancellation =
    onlinePaymentLink && !["VOID", "FAILED"].includes(onlinePaymentLink.state);
  const pendingVirReview =
    !i.archivedAt && i.state !== "VOIDED"
      ? await pendingDealerVirReview(actor.id, i.dealershipId)
      : null;
  return (
    <>
      <PageHeader
        title={`Invoice ${i.number}`}
        description={`${summary.status} · Issued ${i.issueDate}${i.sentDate ? ` · ${i.state === "DRAFT" ? "Previously sent" : "Sent"} ${i.sentDate}` : ""}`}
      />
      <DemoNotice demo={data.demo} />
      <div className="invoice-record-actions space-top" aria-label="Invoice actions">
        {i.archivedAt ? (
          <>
            <p className="notice warning">
              Archived {formatDate(i.archivedAt)} · retained in history.
            </p>
            <ActionForm
              action={actions.setDealerInvoiceArchived}
              submit="Restore invoice"
              className="invoice-action-form"
            >
              <input type="hidden" name="id" value={i.id} />
              <input type="hidden" name="version" value={i.version} />
              <input type="hidden" name="archived" value="false" />
            </ActionForm>
          </>
        ) : (
          <ActionForm
            action={actions.setDealerInvoiceArchived}
            submit="Archive invoice"
            className="invoice-action-form"
            confirmEyebrow="Invoice records"
            confirmTitle="Archive this invoice?"
            confirmConfirmLabel="Archive invoice"
            confirmCancelLabel="Keep active"
            confirmOnSubmit={`Archive invoice ${i.number}? It will leave the active list, but its payment history, service rows, and report totals will be retained. You can restore it later.`}
          >
            <input type="hidden" name="id" value={i.id} />
            <input type="hidden" name="version" value={i.version} />
            <input type="hidden" name="archived" value="true" />
          </ActionForm>
        )}
        {i.state === "DRAFT" &&
          !i.approvedAt &&
          !i.sentDate &&
          !i.deliveryReference &&
          i.payments.length === 0 && (
            <ActionForm
              action={actions.deleteDraftInvoice}
              submit="Delete draft invoice"
              className="invoice-action-form"
              confirmEyebrow="Permanent invoice deletion"
              confirmTitle="Delete this draft permanently?"
              confirmConfirmLabel="Delete permanently"
              confirmCancelLabel="Keep draft"
              confirmOnSubmit={`Permanently delete draft ${i.number}? It has no payments and has not been sent. Its service rows will be released for billing again. An audit record will remain; this cannot be undone.`}
            >
              <input type="hidden" name="id" value={i.id} />
              <input type="hidden" name="version" value={i.version} />
            </ActionForm>
          )}
      </div>
      <section className="card card-body">
        <h2>Billing snapshot</h2>
        <InvoiceCustomerBrand
          name={snap.name}
          billingAddress={snap.billingAddress}
          phone={snap.phone}
          contacts={snap.contacts}
        />
        {i.voidDate && (
          <p className="notice warning">
            Voided {i.voidDate} · {i.voidReason}
          </p>
        )}
      </section>
      <section className="card space-top">
        <div className="card-heading">
          <h2>Invoice line items</h2>
          {!i.archivedAt && i.state !== "VOIDED" && (
            <DealerVirUpload dealershipId={i.dealershipId} resumeUploadId={pendingVirReview?.id} />
          )}
        </div>
        <div className="table-scroll invoice-line-items-scroll">
          <table>
            <thead>
              <tr>
                <th>Service date</th>
                <th>Description</th>
                <th>Quantity</th>
                <th>Unit rate</th>
                <th>Amount</th>
              </tr>
            </thead>
            <tbody>
              {i.lines.map((l) => (
                <tr key={l.id}>
                  <td>{l.date}</td>
                  <td style={{ whiteSpace: "pre-line" }}>
                    {invoiceLineDescription(l.description)}
                  </td>
                  <td>{l.quantity}</td>
                  <td>
                    <Money cents={l.unitCents} />
                  </td>
                  <td>
                    <Money cents={l.amountCents} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card-body">
          <p>
            Subtotal: <Money cents={i.subtotalCents} /> · Tax ({i.taxBps} basis points):{" "}
            <Money cents={i.taxCents} />
          </p>
          <h3>
            Total: <Money cents={i.totalCents} />
          </h3>
          <p>
            Received net payments: <Money cents={summary.paidCents} /> · Outstanding:{" "}
            <Money cents={emailBalanceCents} />
          </p>
          {i.state === "DRAFT" && (
            <p className="muted">
              Drafts remain outside receivables until sent. Sending from this page sends the email
              and issues the invoice.
            </p>
          )}
        </div>
      </section>
      {i.state === "DRAFT" && !i.archivedAt && (
        <section className="card card-body space-top" aria-labelledby="draft-issue-date-heading">
          <h2 id="draft-issue-date-heading">Draft invoice dates</h2>
          <p className="muted">
            Changing the issue date updates this draft’s due date to{" "}
            {INVOICE_DUE_DAYS_AFTER_ISSUE} calendar days later. Keep the date in the invoice-number
            year. Services dated after it cannot be included.
          </p>
          <ActionForm action={actions.updateDraftInvoiceIssueDate} submit="Save issue date">
            <input type="hidden" name="id" value={i.id} />
            <input type="hidden" name="version" value={i.version} />
            <label className="field">
              <span>Invoice issue date</span>
              <input
                type="date"
                name="issueDate"
                defaultValue={i.issueDate}
                min={latestServiceDate || undefined}
                max={businessDate()}
                required
              />
            </label>
            <p className="muted">Current due date: {i.dueDate}</p>
          </ActionForm>
        </section>
      )}
      {i.state === "SENT" && !i.archivedAt && (
        <section className="card card-body space-top" aria-labelledby="return-to-draft-heading">
          <h2 id="return-to-draft-heading">Return invoice to draft</h2>
          <p className="muted">
            The previous dealership email cannot be recalled. Its delivery details remain in
            history; sending again from draft will be tracked as a new delivery.
          </p>
          {i.payments.length > 0 ? (
            <p className="notice warning">
              This invoice has recorded payments and cannot be returned to draft.
            </p>
          ) : onlinePaymentLink?.state === "PAID" ? (
            <p className="notice warning">
              Stripe reports a payment. Refresh the payment status before returning this invoice
              to draft.
            </p>
          ) : paymentLinkNeedsCancellation ? (
            <p className="notice warning">
              {onlinePaymentLink.state === "REVIEW"
                ? "Resolve the Stripe payment review before returning this invoice to draft."
                : "Cancel the active Stripe payment link in the Online payment section first. The previous link must be closed to prevent payment against a draft."}
            </p>
          ) : resendUnresolved ? (
            <p className="notice warning">
              Resolve the pending email attempt before returning this invoice to draft.
            </p>
          ) : (
            <ActionForm
              action={actions.returnSentInvoiceToDraft}
              submit="Return to draft"
              confirmEyebrow="Invoice status"
              confirmTitle="Return this sent invoice to draft?"
              confirmConfirmLabel="Return to draft"
              confirmCancelLabel="Keep sent"
              confirmOnSubmit={`Return invoice ${i.number} to draft? The previous email cannot be recalled; its delivery details will remain in history. The payment link must already be canceled, and invoices with payments cannot be reopened.`}
            >
              <input type="hidden" name="id" value={i.id} />
              <input type="hidden" name="version" value={i.version} />
            </ActionForm>
          )}
        </section>
      )}
      {i.state === "SENT" && !i.archivedAt && (
        <section className="card card-body space-top" aria-labelledby="stripe-payment-heading">
          <h2 id="stripe-payment-heading">Online payment</h2>
          <p className="muted">
            The invoice PDF includes a clickable payment link when one is active. Sending an invoice
            with a balance creates the invoice-specific link automatically.
          </p>
          {onlinePaymentLink?.state === "REVIEW" ? (
            <p className="notice warning">
              {onlinePaymentLink.reviewReason ??
                "Stripe confirmed a payment that needs review before it can be recorded."}
            </p>
          ) : summary.remainingCents === 0 ? (
            <p className="notice success">
              {onlinePaymentLink?.state === "PAID"
                ? "Stripe confirmed this invoice payment."
                : "This invoice has no unpaid balance."}
            </p>
          ) : (
            <>
              {i.stripePaymentToken && summary.remainingCents > 0 ? (
                <p>
                  <a
                    className="button"
                    href={`/api/invoices/pay/${i.stripePaymentToken}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open secure Stripe payment page
                  </a>
                  <span className="muted">
                    {" "}
                    · For <Money cents={summary.remainingCents} />
                  </span>
                </p>
              ) : (
                <p className="muted">
                  {onlinePaymentLink?.state === "CREATING"
                    ? "Stripe is preparing the payment page."
                    : onlinePaymentLink?.state === "OPEN"
                      ? "The balance changed; refresh the link to match the current amount due."
                      : "Create a Stripe-hosted payment page for the remaining balance."}
                </p>
              )}
              {!i.stripePaymentToken && summary.remainingCents > 0 && (
                <ActionForm action={actions.createInvoicePaymentLink} submit="Create payment link">
                  <input type="hidden" name="invoiceId" value={i.id} />
                </ActionForm>
              )}
            </>
          )}
          {onlinePaymentLink?.stripeInvoiceId && (
            <ActionForm action={actions.refreshInvoicePayment} submit="Check Stripe payment status">
              <input type="hidden" name="invoiceId" value={i.id} />
            </ActionForm>
          )}
          {onlinePaymentLink && ["CREATING", "OPEN"].includes(onlinePaymentLink.state) && (
            <ActionForm
              action={actions.cancelInvoicePaymentLink}
              submit="Cancel online payment"
              confirmTitle="Cancel this online payment request?"
              confirmOnSubmit="The app will verify Stripe has not received payment, close any unpaid payment page, and disable the old email link. Your invoice and manual payment history will remain."
              confirmConfirmLabel="Cancel online payment"
            >
              <input type="hidden" name="invoiceId" value={i.id} />
            </ActionForm>
          )}
        </section>
      )}
      <InvoiceEmailComposer
        invoiceId={i.id}
        invoice={{
          number: i.number,
          dealershipName: snap.name,
          dueDate: i.dueDate,
          serviceDates: i.lines.map((line) => line.date),
          remainingCents: emailBalanceCents,
        }}
        contacts={sendContacts}
        sender={{ name: invoiceIssuer.name, email: invoiceIssuer.email }}
        isDraft={i.state === "DRAFT"}
        isResend={i.state === "SENT"}
        isReissue={reissueMode}
        resendRequestId={i.state === "SENT" ? randomUUID() : undefined}
        eligible={
          !i.archivedAt &&
          !resendUnresolved &&
          (i.state === "SENT" ||
            (reissueMode
              ? i.payments.length === 0 &&
                (!onlinePaymentLink ||
                  ["VOID", "FAILED"].includes(onlinePaymentLink.state))
              : i.state === "DRAFT" && emailBalanceCents > 0) ||
            i.state === "APPROVED")
        }
        ineligibleMessage={
          i.archivedAt
            ? "This invoice is archived. Restore it before sending."
            : resendUnresolved
              ? "A previous resend needs to be checked before another email can be sent."
              : reissueMode && i.payments.length > 0
                ? "This previously sent invoice has recorded payments and cannot be reissued from draft."
                : reissueMode && paymentLinkNeedsCancellation
                  ? "Cancel the previous Stripe payment link before sending this invoice from draft."
              : i.state === "SENT"
                ? "This sent invoice cannot be resent in its current state."
                : i.state === "VOIDED"
                  ? "Voided invoices cannot be sent."
                  : "This invoice has no unpaid balance."
        }
      />
      {latestResend && (
        <section className="card card-body space-top" aria-labelledby="invoice-resend-status">
          <h2 id="invoice-resend-status">Invoice resend history</h2>
          <p>
            {latestResend.state} · {latestResend.recipient} ·{" "}
            {formatDate(latestResend.sentAt ?? latestResend.createdAt)}
          </p>
          {resendUnresolved && (
            <>
              <p className="notice warning">
                Check Gmail Sent before starting another resend. An uncertain attempt is blocked
                from sending again until it is reconciled.
              </p>
              <ActionForm action={checkInvoiceResend} submit="Check Gmail Sent">
                <input type="hidden" name="invoiceId" value={i.id} />
                <input type="hidden" name="attemptId" value={latestResend.id} />
              </ActionForm>
              <ActionForm
                action={resolveInvoiceResendNotSent}
                submit="I checked Sent; allow another resend"
                confirmEyebrow="Invoice email"
                confirmTitle="Release this resend attempt?"
                confirmConfirmLabel="Confirm no email was sent"
                confirmCancelLabel="Keep it blocked"
                confirmOnSubmit="Only continue after checking the connected Gmail Sent folder and confirming this resend is not there. If the email was sent, releasing it could allow a duplicate."
              >
                <input type="hidden" name="invoiceId" value={i.id} />
                <input type="hidden" name="attemptId" value={latestResend.id} />
                <input type="hidden" name="confirmNoEmail" value="true" />
              </ActionForm>
            </>
          )}
        </section>
      )}
      {i.approvedAt && i.state !== "VOIDED" && summary.remainingCents > 0 && (
        <section className="card card-body space-top">
          <h2>Record received payment</h2>
          <p className="muted">
            Record cash, check or other confirmed receipts in chronological order. Any unpaid Stripe
            payment page is closed before the balance changes.
          </p>
          <ActionForm action={actions.recordDealerPayment} submit="Record dealership payment">
            <input type="hidden" name="invoiceId" value={i.id} />
            <PaymentFields />
          </ActionForm>
        </section>
      )}
      <section className="card card-body space-top">
        <h2>Payment history</h2>
        {!i.payments.length && <p>No receipts recorded.</p>}
        {i.payments.map((p) => (
          <div className="history-item" key={p.id}>
            <p>
              {p.date} · <Money cents={p.amountCents} /> · {p.reference}
            </p>
            <p>
              {p.evidence}
              {p.reversesId ? " · Full reversal" : ""}
            </p>
            {p.stripeInvoiceId && (
              <p className="muted">Confirmed by Stripe. Refunds are managed in Stripe.</p>
            )}
            {management &&
              p.amountCents > 0 &&
              !p.reversal &&
              !p.stripeInvoiceId &&
              i.state !== "VOIDED" && (
                <details>
                  <summary>Reverse this receipt</summary>
                  <ActionForm
                    action={actions.reverseDealerPayment}
                    submit="Reverse dealership payment"
                  >
                    <input type="hidden" name="id" value={p.id} />
                    <PaymentFields reversal />
                  </ActionForm>
                </details>
              )}
          </div>
        ))}
      </section>
      <section className="card card-body space-top">
        <h2>Invoice history</h2>
        {data.history.map((h) => (
          <p key={h.id}>
            {formatDate(h.createdAt)} · {h.action.replaceAll("_", " ").toLowerCase()} ·{" "}
            {h.actor?.name ?? (h.action.includes("STRIPE") ? "Stripe" : "Former user")}
          </p>
        ))}
      </section>
    </>
  );
}
