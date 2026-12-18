import { collectionBusinessDate } from "@/modules/collections/accounts";
import { authorizeDraftCreditAction } from "@/app/collections-actions";
import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { currentUser } from "@/lib/access";
import { businessDate, formatDate } from "@/lib/time";
import { eligibleServicesForDraftInvoice, invoiceDetail } from "@/modules/finance/service";
import { invoiceBalanceForDisplay, receivable } from "@/modules/finance/rules";
import { PageHeader } from "@/components/shared";
import { ActionForm } from "@/components/action-form";
import { DemoNotice, Money } from "@/components/phase3";
import {
  InvoicePayments,
  InvoiceReturnToDraft,
  InvoiceVoidAction,
} from "@/components/invoice-management-controls";
import { InvoiceEmailComposer } from "@/components/invoice-email-composer";
import { invoiceIssuer, invoiceSnapshotSchema } from "@/modules/finance/invoice-document";
import { InvoiceCustomerBrand } from "@/components/invoice-customer-brand";
import { DealerVirUpload } from "@/components/dealer-vir-upload";
import { AddServicesToDraftInvoice } from "@/components/add-services-to-draft-invoice";
import { pendingDealerVirReview } from "@/modules/finance/dealer-vir-service";
import { invoiceLineDescription } from "@/modules/finance/invoice-document";
import * as actions from "@/app/phase4-actions";
import Link from "next/link";
import { safeReturnPath } from "@/lib/navigation";
import { Figure, StatusPill } from "@/components/billing-workspace";
import { checkInvoiceResend, resolveInvoiceResendNotSent } from "@/app/invoice-email-actions";
import { Archive, ArchiveRestore, Trash2 } from "lucide-react";
import { billingMonthLabel } from "@/modules/finance/monthly-billing-calendar";
import { invoiceIssuerProfile } from "@/modules/setup/branding";
import { hasEnvironmentIntegrations } from "@/lib/tenancy/scope";
import { paymentAppUrl } from "@/modules/finance/stripe-api";
export default async function Invoice({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ from?: string }>;
}) {
  const actor = await currentUser(),
    from = (await searchParams).from,
    data = await invoiceDetail(actor.id, (await params).id, true),
    i = data.invoice;
  if (!i) notFound();
  const collectionsDate = await collectionBusinessDate(actor.id);
  const summary = receivable(
      { ...i, state: i.approvedAt ? i.state : "DRAFT" },
      i.payments,
      collectionsDate,
    ),
    emailBalanceCents = invoiceBalanceForDisplay(
      { ...i, state: i.approvedAt ? i.state : "DRAFT" },
      i.payments,
      collectionsDate,
    ),
    management = true;
  const snap = invoiceSnapshotSchema.parse(i.snapshot);
  const [issuer, emailConnected] = await Promise.all([
    invoiceIssuerProfile(),
    hasEnvironmentIntegrations(),
  ]);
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
  let paymentUrl: string | null = null;
  if (emailBalanceCents > 0 && i.stripePaymentToken && onlinePaymentLink?.state !== "REVIEW") {
    try {
      paymentUrl = `${paymentAppUrl()}/api/invoices/pay/${i.stripePaymentToken}`;
    } catch {
      // The composer can still show the invoice when payment is not configured.
    }
  }
  const latestResend = i.emailResends[0];
  const resendUnresolved = latestResend && ["PREPARING", "UNCERTAIN"].includes(latestResend.state);
  const wasPreviouslySent = !!i.sentDate && !!i.deliveryReference;
  const reissueMode = (i.state === "DRAFT" || i.state === "APPROVED") && wasPreviouslySent;
  const latestServiceDate = i.lines.reduce(
    (latest, line) => (line.date > latest ? line.date : latest),
    "",
  );
  const issueYear = /^[A-Z0-9]{1,8}-(\d{4})-\d{4,}$/.exec(i.number)?.[1] ?? i.issueDate.slice(0, 4);
  const issueDateYearStart = `${issueYear}-01-01`;
  const issueDateYearEnd = `${issueYear}-12-31`;
  const minimumIssueDate =
    latestServiceDate > issueDateYearStart ? latestServiceDate : issueDateYearStart;
  const today = businessDate();
  const maximumIssueDate = issueDateYearEnd;
  const paymentLinkNeedsCancellation =
    onlinePaymentLink && !["VOID", "FAILED"].includes(onlinePaymentLink.state);
  const pendingVirReview =
    !i.archivedAt && i.state !== "VOIDED"
      ? await pendingDealerVirReview(actor.id, i.dealershipId)
      : null;
  const canAddDraftServices =
    i.state === "DRAFT" &&
    !i.approvedAt &&
    !i.sentDate &&
    !i.deliveryReference &&
    !i.archivedAt &&
    !i.voidDate &&
    i.payments.length === 0 &&
    (!i.stripePaymentLink || ["VOID", "FAILED"].includes(i.stripePaymentLink.state));
  const draftServices = canAddDraftServices
    ? await eligibleServicesForDraftInvoice(actor.id, i.id)
    : { services: [], hasMore: false };
  const canDeleteDraft =
    i.state === "DRAFT" &&
    !i.approvedAt &&
    !i.sentDate &&
    !i.deliveryReference &&
    i.payments.length === 0;
  const safeFrom = safeReturnPath(from, actor.role);
  const origins: string[] = [];
  for (let origin = safeFrom; origin && origins.length < 3;) {
    origins.push(origin);
    origin = safeReturnPath(
      new URL(origin, "http://quickpass.invalid").searchParams.get("from"),
      actor.role,
    );
  }
  const listHref = origins.find((origin) => origin.split("?")[0] === "/invoices") || "/invoices";
  const accountOrigin = safeFrom || listHref;
  const accountHref =
    safeFrom?.split("?")[0] === `/dealerships/${i.dealershipId}`
      ? safeFrom
      : `/dealerships/${i.dealershipId}?from=${encodeURIComponent(accountOrigin)}`;
  return (
    <>
      <PageHeader
        className="invoice-page-heading"
        eyebrow="DEALERSHIPS & BILLING"
        title={`Invoice ${i.number}`}
        description={`${i.dealership.name}${i.billingMonth ? ` · ${billingMonthLabel(i.billingMonth)} services` : ""} · Issued ${i.issueDate} · Due ${i.dueDate}${i.sentDate ? ` · ${i.state === "DRAFT" ? "Previously sent" : "Sent"} ${i.sentDate}` : ""}`}
      >
        <div className="invoice-header-actions">
          <InvoiceVoidAction invoice={i} />
          <ActionForm
            action={actions.setDealerInvoiceArchived}
            submit={i.archivedAt ? "Restore invoice" : "Archive invoice"}
            submitIcon={
              i.archivedAt ? (
                <ArchiveRestore size={18} aria-hidden="true" />
              ) : (
                <Archive size={18} aria-hidden="true" />
              )
            }
            submitTooltip={i.archivedAt ? "Restore invoice" : "Archive invoice"}
            submitClassName="invoice-archive-icon"
            footerClassName="invoice-archive-action-footer"
            className="invoice-action-form invoice-header-action-form"
            confirmEyebrow="Invoice records"
            confirmTitle="Archive this invoice?"
            confirmConfirmLabel="Archive invoice"
            confirmCancelLabel="Keep active"
            confirmOnSubmit={
              i.archivedAt
                ? undefined
                : `Archive invoice ${i.number}? It will leave the active list, but its payment history, service rows, and report totals will be retained. You can restore it later.`
            }
          >
            <input type="hidden" name="id" value={i.id} />
            <input type="hidden" name="version" value={i.version} />
            <input type="hidden" name="archived" value={i.archivedAt ? "false" : "true"} />
          </ActionForm>
          {canDeleteDraft && (
            <ActionForm
              action={actions.deleteDraftInvoice}
              submit="Delete draft invoice"
              submitIcon={<Trash2 size={18} aria-hidden="true" />}
              submitTooltip="Delete draft invoice"
              submitClassName="invoice-archive-icon invoice-delete-icon"
              footerClassName="invoice-archive-action-footer"
              className="invoice-action-form invoice-header-action-form"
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
      </PageHeader>
      <nav className="bw-backlinks" aria-label="Related pages">
        <Link href={listHref}>Back to invoice list</Link>
        <Link href={accountHref}>{i.dealership.name} account</Link>
        <Link
          href={`/dealerships/${i.dealershipId}?section=invoices&from=${encodeURIComponent(accountOrigin)}`}
        >
          All invoices for this dealership
        </Link>
      </nav>
      <div className="bw-actions">
        <Link href={`/invoices/collections/${i.dealershipId}`}>Collections account</Link>
      </div>
      {i.state === "DRAFT" && !i.archivedAt && (
        <details className="card">
          <summary>Review a credit restriction</summary>
          <ActionForm
            action={authorizeDraftCreditAction}
            submit="Authorize credit for this draft"
            confirmOnSubmit="Allow additional credit for the amount on this draft?"
            confirmEyebrow="Dealership credit"
            confirmTitle="Confirm credit override"
            confirmConfirmLabel="Authorize credit"
            confirmCancelLabel="Keep draft restricted"
          >
            <input type="hidden" name="invoiceId" value={i.id} />
            <label className="field">
              <span>Reason for this exception</span>
              <input name="reason" maxLength={500} required />
            </label>
          </ActionForm>
        </details>
      )}
      <DemoNotice demo={data.demo} />
      <section className="bw-figures" aria-label="Invoice balance">
        <Figure label="Status" note={i.archivedAt ? "Archived" : undefined}>
          <StatusPill status={summary.status} />
        </Figure>
        <Figure label="Original total">
          <Money cents={i.totalCents} />
        </Figure>
        <Figure label="Payments received">
          <Money cents={summary.paidCents} />
        </Figure>
        <Figure label="Amount due" emphasis note={`Due ${i.dueDate}`}>
          <Money cents={emailBalanceCents} />
        </Figure>
      </section>
      <nav className="bw-anchors" aria-label="Invoice sections">
        <a href="#items">Line items</a>
        <a href="#send">Email & send</a>
        <a href="#payments">Payments</a>
        <a href="#activity">Activity</a>
        <a href="#snapshot">Billing snapshot</a>
      </nav>
      {i.archivedAt && (
        <div className="invoice-record-actions space-top" aria-label="Invoice actions">
          <p className="notice warning">
            Archived {formatDate(i.archivedAt)} · retained in history.
          </p>
        </div>
      )}
      <section className="card card-body invoice-billing-snapshot bw-anchor-target" id="snapshot">
        <h2>Billing snapshot</h2>
        <InvoiceCustomerBrand
          name={snap.name}
          billingAddress={snap.billingAddress}
          phone={snap.phone}
          contacts={snap.contacts}
          issuerName={issuer.name}
        />
        {i.voidDate && (
          <p className="notice warning">
            Voided {i.voidDate} · {i.voidReason}
          </p>
        )}
      </section>
      <section className="card space-top bw-anchor-target" id="items">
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
          <dl className="bw-totals">
            <dt>Subtotal</dt>
            <dd>
              <Money cents={i.subtotalCents} />
            </dd>
            <dt>
              Tax (
              {new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(i.taxBps / 100)}
              %)
            </dt>
            <dd>
              <Money cents={i.taxCents} />
            </dd>
            <dt className="bw-total-row">Total</dt>
            <dd className="bw-total-row">
              <Money cents={i.totalCents} />
            </dd>
            <dt>Received net payments</dt>
            <dd>
              <Money cents={summary.paidCents} />
            </dd>
            <dt className="bw-total-row">Outstanding</dt>
            <dd className="bw-total-row">
              <Money cents={emailBalanceCents} />
            </dd>
          </dl>
        </div>
      </section>
      {canAddDraftServices && (
        <AddServicesToDraftInvoice
          invoiceId={i.id}
          version={i.version}
          billingMonth={i.billingMonth ?? i.lines[0]?.date.slice(0, 7) ?? ""}
          services={draftServices.services}
          hasMore={draftServices.hasMore}
        />
      )}
      <div className="invoice-integrated invoice-management">
        <div id="send" className="bw-anchor-target invoice-integrated__send-area">
          <InvoiceReturnToDraft invoice={i} resendUnresolved={!!resendUnresolved} />
          <InvoiceEmailComposer
            key={`${i.id}:${summary.paidCents}`}
            invoiceId={i.id}
            billingMonth={i.billingMonth}
            initialEmailContent={data.lastEmailContent}
            paymentAuthorizedBeforeSend={i.state === "APPROVED" && i.paymentAuthorizedBeforeSend}
            paymentUrl={paymentUrl}
            paymentLinkNeeded={
              emailBalanceCents > 0 &&
              (onlinePaymentLink?.state === "REVIEW" || (i.payments.length > 0 && !paymentUrl))
            }
            invoice={{
              number: i.number,
              dealershipName: snap.name,
              dueDate: i.dueDate,
              serviceDates: i.lines.map((line) => line.date),
              totalCents: i.totalCents,
              paidCents: summary.paidCents,
              remainingCents: emailBalanceCents,
            }}
            contacts={sendContacts}
            sender={
              emailConnected
                ? { name: invoiceIssuer.name, email: invoiceIssuer.email }
                : { name: issuer.name, email: "" }
            }
            isDraft={i.state === "DRAFT"}
            isResend={i.state === "SENT"}
            isReissue={reissueMode}
            resendRequestId={i.state === "SENT" ? randomUUID() : undefined}
            eligible={
              emailConnected &&
              !i.archivedAt &&
              !resendUnresolved &&
              (i.state === "SENT" ||
                (reissueMode
                  ? i.payments.length === 0 &&
                    (!onlinePaymentLink || ["VOID", "FAILED"].includes(onlinePaymentLink.state))
                  : i.state === "DRAFT" && emailBalanceCents > 0) ||
                i.state === "APPROVED")
            }
            ineligibleMessage={
              !emailConnected
                ? "Invoice email is not set up for this business yet. Download the PDF to send it yourself."
                : i.archivedAt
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
            invoiceVersion={i.version}
            today={today}
          />
        </div>
        {latestResend && (
          <section
            className="invoice-integrated__email-history"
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
        <InvoicePayments
          invoice={i}
          remainingCents={summary.remainingCents}
          paidCents={summary.paidCents}
          enteredBy={data.paymentEnteredBy}
          management={management}
        />
      </div>
      <section className="card card-body space-top bw-anchor-target" id="activity">
        <h2>Activity</h2>
        {data.history.map((h) => (
          <p key={h.id}>
            {formatDate(h.createdAt)} · {h.action.replaceAll("_", " ").toLowerCase()} ·{" "}
            {h.actor?.name ??
              (h.action.includes("STRIPE")
                ? "Stripe"
                : h.action.includes("AUTO_APPROVED")
                  ? "Automatic"
                  : "Former user")}
          </p>
        ))}
      </section>
    </>
  );
}
