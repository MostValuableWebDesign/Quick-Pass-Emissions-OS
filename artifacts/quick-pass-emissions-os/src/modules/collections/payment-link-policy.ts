import { QUICK_PASS_BUSINESS_ID } from "../setup/branding";

export const paymentLinkRequiredFailure =
  "An active secure payment link is required before approval. No dealership email was sent.";

export function automaticCollectionPaymentLinkReady(
  businessId: string,
  invoices: { paymentUrl?: string }[],
) {
  return (
    businessId !== QUICK_PASS_BUSINESS_ID ||
    (invoices.length > 0 && invoices.every((invoice) => !!invoice.paymentUrl))
  );
}
