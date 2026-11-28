import { ActionForm } from "./action-form";
import { PaymentFields } from "./finance";
import { Money } from "./phase3";
import * as actions from "@/app/phase4-actions";
import type { invoiceDetail } from "@/modules/finance/service";
import { Ban } from "lucide-react";
import "./invoice-management-controls.css";
type InvoiceRecord = NonNullable<Awaited<ReturnType<typeof invoiceDetail>>["invoice"]>;
export function InvoiceVoidAction({ invoice: i }: { invoice: InvoiceRecord }) {
  if (
    i.archivedAt ||
    i.state === "VOIDED" ||
    i.payments.reduce((total, payment) => total + payment.amountCents, 0) !== 0 ||
    i.stripePaymentLink?.state === "PAID" ||
    i.stripePaymentLink?.state === "REVIEW"
  )
    return null;
  return (
    <ActionForm
      action={actions.voidDealerInvoice}
      submit="Void invoice"
      submitIcon={<Ban size={18} aria-hidden="true" />}
      submitTooltip="Void invoice and release services for rebilling"
      submitClassName="invoice-archive-icon invoice-delete-icon"
      footerClassName="invoice-archive-action-footer"
      className="invoice-action-form invoice-header-action-form"
      confirmEyebrow="Invoice cancellation"
      confirmTitle={`Void invoice ${i.number}?`}
      confirmConfirmLabel="Void invoice"
      confirmCancelLabel="Keep invoice"
      confirmOnSubmit="This cannot be undone. The app will close any unpaid Stripe payment page and release the saved services for a new invoice. This invoice remains in history as voided. Previously sent emails cannot be recalled. No replacement invoice will be created or sent."
    >
      <input type="hidden" name="id" value={i.id} />
      <input type="hidden" name="version" value={i.version} />
    </ActionForm>
  );
}
export function InvoiceReturnToDraft({
  invoice: i,
  resendUnresolved,
}: {
  invoice: InvoiceRecord;
  resendUnresolved: boolean;
}) {
  const onlinePaymentLink = i.stripePaymentLink;
  const paymentLinkNeedsCancellation =
    onlinePaymentLink && !["VOID", "FAILED"].includes(onlinePaymentLink.state);
  return (
    <>
      {i.state === "SENT" && !i.archivedAt && (
        <div className="invoice-integrated__return">
          {(i.payments.length > 0 ||
            onlinePaymentLink?.state === "PAID" ||
            paymentLinkNeedsCancellation ||
            resendUnresolved) && (
            <span className="invoice-integrated__return-label">Return to draft</span>
          )}
          {i.payments.length > 0 ? (
            <p className="invoice-integrated__caution" role="status">
              Recorded payments prevent returning this invoice to draft.
            </p>
          ) : onlinePaymentLink?.state === "PAID" ? (
            <p className="invoice-integrated__caution" role="status">
              Stripe reports a payment. Check its status before changing the invoice.
            </p>
          ) : paymentLinkNeedsCancellation ? (
            <p className="invoice-integrated__caution" role="status">
              {onlinePaymentLink?.state === "REVIEW"
                ? "Resolve the Stripe payment review before returning to draft."
                : "Cancel the active Stripe payment link first."}
            </p>
          ) : resendUnresolved ? (
            <p className="invoice-integrated__caution" role="status">
              Resolve the pending email attempt before returning to draft.
            </p>
          ) : (
            <ActionForm
              action={actions.returnSentInvoiceToDraft}
              submit="Return to draft"
              className="invoice-integrated__return-form"
              footerClassName="invoice-integrated__return-footer"
              confirmEyebrow="Invoice status"
              confirmTitle="Return this sent invoice to draft?"
              confirmConfirmLabel="Return to draft"
              confirmCancelLabel="Keep sent"
              confirmOnSubmit={`Return invoice ${i.number} to draft? The previous dealership email cannot be recalled; its delivery details remain in history. Any payment link must already be canceled, and invoices with recorded payments cannot be reopened.`}
            >
              <input type="hidden" name="id" value={i.id} />
              <input type="hidden" name="version" value={i.version} />
            </ActionForm>
          )}
        </div>
      )}
    </>
  );
}
export function InvoicePayments({
  invoice: i,
  remainingCents,
  management,
}: {
  invoice: InvoiceRecord;
  remainingCents: number;
  management: boolean;
}) {
  const onlinePaymentLink = i.stripePaymentLink;
  const summary = { remainingCents };
  const paymentStateLabel =
    onlinePaymentLink?.state === "OPEN"
      ? "Unpaid"
      : onlinePaymentLink?.state === "CREATING"
        ? "Preparing"
        : onlinePaymentLink?.state === "PAID"
          ? "Paid"
          : onlinePaymentLink?.state === "REVIEW"
            ? "Review needed"
            : onlinePaymentLink?.state === "VOID"
              ? "Link canceled"
              : onlinePaymentLink?.state === "FAILED"
                ? "Link unavailable"
                : remainingCents === 0
                  ? "No balance due"
                  : "Not created";
  return (
    <section
      className="invoice-integrated__payments"
      id="payments"
      aria-labelledby="payments-heading"
    >
      <div className="invoice-integrated__payments-head">
        <div>
          <p className="invoice-integrated__section-kicker">COLLECTION</p>
          <h2 id="payments-heading">Payments</h2>
        </div>
        <div
          className={`invoice-integrated__payment-status is-${(onlinePaymentLink?.state ?? "none").toLowerCase()}`}
          aria-live="polite"
        >
          <span className="invoice-integrated__status-dot" aria-hidden="true" />
          <span>{paymentStateLabel}</span>
          {onlinePaymentLink?.state === "OPEN" && <small>· balance still due</small>}
          {onlinePaymentLink?.state === "PAID" && <small>· confirmed by Stripe</small>}
        </div>
      </div>

      {onlinePaymentLink?.state === "REVIEW" && (
        <p className="invoice-integrated__caution invoice-integrated__review" role="status">
          {onlinePaymentLink.reviewReason ??
            "Stripe confirmed a payment that needs review before it can be recorded."}
        </p>
      )}
      {summary.remainingCents === 0 && onlinePaymentLink?.state !== "REVIEW" && (
        <p className="invoice-integrated__inline-info">
          {onlinePaymentLink?.state === "PAID"
            ? "Payment confirmed by Stripe."
            : "No unpaid balance."}
        </p>
      )}

      <div className="invoice-integrated__payment-tools">
        {i.state === "SENT" && !i.archivedAt && (
          <div className="invoice-integrated__stripe-tools">
            {onlinePaymentLink?.state === "REVIEW" ? null : i.stripePaymentToken &&
              summary.remainingCents > 0 ? (
              <a
                className="invoice-integrated__payment-link"
                href={`/api/invoices/pay/${i.stripePaymentToken}`}
                target="_blank"
                rel="noreferrer"
              >
                Open secure payment page{" "}
                <span>
                  · <Money cents={summary.remainingCents} /> due
                </span>
              </a>
            ) : summary.remainingCents > 0 ? (
              <>
                <span className="invoice-integrated__inline-info">
                  {onlinePaymentLink?.state === "CREATING"
                    ? "Stripe is preparing the payment page."
                    : onlinePaymentLink?.state === "OPEN"
                      ? "The balance changed; refresh the link to match the amount due."
                      : "No active link for the remaining balance."}
                </span>
                <ActionForm action={actions.createInvoicePaymentLink} submit="Create payment link">
                  <input type="hidden" name="invoiceId" value={i.id} />
                </ActionForm>
              </>
            ) : null}

            {onlinePaymentLink?.stripeInvoiceId && (
              <ActionForm action={actions.refreshInvoicePayment} submit="Check Stripe status">
                <input type="hidden" name="invoiceId" value={i.id} />
              </ActionForm>
            )}
            {onlinePaymentLink && ["CREATING", "OPEN"].includes(onlinePaymentLink.state) && (
              <ActionForm
                action={actions.cancelInvoicePaymentLink}
                submit="Cancel link"
                confirmEyebrow="Online payment"
                confirmCancelLabel="Keep payment link"
                confirmTitle="Cancel this online payment request?"
                confirmOnSubmit="The app will verify Stripe has not received payment, close any unpaid payment page, and disable the old email link. Your invoice and manual payment history will remain."
                confirmConfirmLabel="Cancel online payment"
              >
                <input type="hidden" name="invoiceId" value={i.id} />
              </ActionForm>
            )}
          </div>
        )}
        {onlinePaymentLink?.state === "OPEN" && (
          <p className="invoice-integrated__open-note">
            OPEN means unpaid; Stripe has not confirmed receipt.
          </p>
        )}
      </div>

      <div className="invoice-integrated__history">
        <div className="invoice-integrated__history-heading">
          <h3>Payment history</h3>
          <span>
            {i.payments.length} {i.payments.length === 1 ? "receipt" : "receipts"}
          </span>
        </div>
        {!i.payments.length ? (
          <p className="invoice-integrated__empty">No receipts recorded.</p>
        ) : (
          i.payments.map((p) => (
            <div className="invoice-integrated__receipt" key={p.id}>
              <div className="invoice-integrated__receipt-main">
                <strong>{p.reference}</strong>
                <span>
                  {p.date} · <Money cents={p.amountCents} />
                </span>
              </div>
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
                  <details className="invoice-integrated__reverse">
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
          ))
        )}
      </div>
    </section>
  );
}
