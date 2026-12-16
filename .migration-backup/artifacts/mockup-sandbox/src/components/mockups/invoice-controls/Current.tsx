import "./_group.css";
import { InvoiceEmailComposer } from "./_Composer";
import { ActionForm } from "./_ActionForm";
import { PaymentFields } from "./_Finance";
import {
  usePreview,
  Money,
  actions,
  formatDate,
  randomUUID,
  checkInvoiceResend,
  resolveInvoiceResendNotSent,
} from "./_fixture";
export function Current() {
  const {
    i,
    onlinePaymentLink,
    summary,
    paymentLinkNeedsCancellation,
    resendUnresolved,
    latestResend,
    snap,
    emailBalanceCents,
    sendContacts,
    invoiceIssuer,
    reissueMode,
    minimumIssueDate,
    maximumIssueDate,
    canRecordPayment,
    management,
  } = usePreview();
  return (
    <div
      className="invoice-control-preview"
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("a")) e.preventDefault();
      }}
    >
      <div style={{ marginBottom: 24 }}>
        <p className="eyebrow">INVOICE DETAIL · CURRENT SECTIONS</p>
        <h1>Invoice QP-2026-0002</h1>
      </div>{" "}
      {i.state === "SENT" && !i.archivedAt && (
        <section
          className="card card-body space-top"
          aria-labelledby="return-to-draft-heading"
        >
          <h2 id="return-to-draft-heading">Return invoice to draft</h2>
          <p className="muted">
            The previous dealership email cannot be recalled. Its delivery
            details remain in history; sending again from draft will be tracked
            as a new delivery.
          </p>
          {i.payments.length > 0 ? (
            <p className="notice warning">
              This invoice has recorded payments and cannot be returned to
              draft.
            </p>
          ) : onlinePaymentLink?.state === "PAID" ? (
            <p className="notice warning">
              Stripe reports a payment. Refresh the payment status before
              returning this invoice to draft.
            </p>
          ) : paymentLinkNeedsCancellation ? (
            <p className="notice warning">
              {onlinePaymentLink.state === "REVIEW"
                ? "Resolve the Stripe payment review before returning this invoice to draft."
                : "Cancel the active Stripe payment link in the Online payment section first. The previous link must be closed to prevent payment against a draft."}
            </p>
          ) : resendUnresolved ? (
            <p className="notice warning">
              Resolve the pending email attempt before returning this invoice to
              draft.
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
        <section
          className="card card-body space-top"
          aria-labelledby="stripe-payment-heading"
        >
          <h2 id="stripe-payment-heading">Online payment</h2>
          <p className="muted">
            The invoice PDF includes a clickable payment link when one is
            active. Sending an invoice with a balance creates the
            invoice-specific link automatically.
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
                <ActionForm
                  action={actions.createInvoicePaymentLink}
                  submit="Create payment link"
                >
                  <input type="hidden" name="invoiceId" value={i.id} />
                </ActionForm>
              )}
            </>
          )}
          {onlinePaymentLink?.stripeInvoiceId && (
            <ActionForm
              action={actions.refreshInvoicePayment}
              submit="Check Stripe payment status"
            >
              <input type="hidden" name="invoiceId" value={i.id} />
            </ActionForm>
          )}
          {onlinePaymentLink &&
            ["CREATING", "OPEN"].includes(onlinePaymentLink.state) && (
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
      <div id="send" className="bw-anchor-target">
        {i.state === "SENT" && !i.archivedAt && (
          <div className="bw-explain">
            <strong>Resending</strong>A resend emails the current invoice again
            and records the new Gmail-confirmed delivery. The invoice status and
            balance do not change.
          </div>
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
          issueDate={i.issueDate}
          minIssueDate={minimumIssueDate}
          maxIssueDate={maximumIssueDate}
        />
      </div>
      {latestResend && (
        <section
          className="card card-body space-top"
          aria-labelledby="invoice-resend-status"
        >
          <h2 id="invoice-resend-status">Invoice resend history</h2>
          <p>
            {latestResend.state} · {latestResend.recipient} ·{" "}
            {formatDate(latestResend.sentAt ?? latestResend.createdAt)}
          </p>
          {resendUnresolved && (
            <>
              <p className="notice warning">
                Check Gmail Sent before starting another resend. An uncertain
                attempt is blocked from sending again until it is reconciled.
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
      {canRecordPayment && (
        <section
          className="card card-body space-top bw-anchor-target"
          id="record-payment"
        >
          <h2>Record received payment</h2>
          <p className="muted">
            Record cash, check or other confirmed receipts in chronological
            order. Any unpaid Stripe payment page is closed before the balance
            changes.
          </p>
          <ActionForm
            action={actions.recordDealerPayment}
            submit="Record dealership payment"
          >
            <input type="hidden" name="invoiceId" value={i.id} />
            <PaymentFields />
          </ActionForm>
        </section>
      )}
      <section
        className="card card-body space-top bw-anchor-target"
        id="payments"
      >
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
              <p className="muted">
                Confirmed by Stripe. Refunds are managed in Stripe.
              </p>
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
    </div>
  );
}
