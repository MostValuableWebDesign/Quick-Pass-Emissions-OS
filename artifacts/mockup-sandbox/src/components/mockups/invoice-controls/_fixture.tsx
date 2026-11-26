import "./_group.css";
import { ActionForm } from "./_ActionForm";
import { PaymentFields } from "./_Finance";
import { InvoiceEmailComposer } from "./_Composer";
import { useState } from "react";
export function Money({ cents }: { cents: number }) {
  return (
    <>
      {new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
      }).format(cents / 100)}
    </>
  );
}
export const formatDate = (v: string) => v;
export const randomUUID = () => "design-preview";
const noSend = async () => ({
  ok: true,
  message: "Design preview only. No changes saved or messages sent.",
});
export const actions: Record<string, typeof noSend> = new Proxy(
  {},
  { get: () => noSend },
);
export const checkInvoiceResend = noSend,
  resolveInvoiceResendNotSent = noSend;
export function usePreview() {
  const [paymentState, setPaymentState] = useState(() => {
    const requested =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("state")
        : null;
    return requested && ["OPEN", "VOID", "PAID", "REVIEW"].includes(requested)
      ? requested
      : "OPEN";
  });
  const onlinePaymentLink = {
    state: paymentState,
    stripeInvoiceId: "preview",
    reviewReason: "Payment requires review before it can be recorded.",
  };
  const i = {
    id: "preview",
    number: "QP-2026-0002",
    state: "SENT",
    archivedAt: null,
    version: 1,
    stripePaymentToken: paymentState === "OPEN" ? "preview" : null,
    payments: [] as {
      id: string;
      date: string;
      amountCents: number;
      reference: string;
      evidence: string;
      reversesId: string | null;
      stripeInvoiceId: string | null;
      reversal: unknown;
    }[],
    dueDate: "2026-12-11",
    issueDate: "2026-11-26",
    lines: [{ date: "2026-11-25" }],
  };
  const summary = { remainingCents: paymentState === "PAID" ? 0 : 6000 };
  return {
    i,
    onlinePaymentLink,
    summary,
    paymentLinkNeedsCancellation: !["VOID", "FAILED"].includes(paymentState),
    resendUnresolved: false,
    latestResend: null as null | {
      id: string;
      state: string;
      recipient: string;
      sentAt: string | null;
      createdAt: string;
    },
    snap: { name: "Conyers Nissan" },
    emailBalanceCents: summary.remainingCents,
    sendContacts: [
      {
        name: "Accounts payable",
        email: "billing@example.com",
        purpose: "Billing",
      },
    ],
    invoiceIssuer: {
      name: "Quick Pass Emissions",
      email: "qpemissions@gmail.com",
    },
    reissueMode: false,
    minimumIssueDate: "2026-11-25",
    maximumIssueDate: "2026-11-26",
    canRecordPayment: summary.remainingCents > 0,
    management: true,
    paymentState,
    setPaymentState,
  };
}
