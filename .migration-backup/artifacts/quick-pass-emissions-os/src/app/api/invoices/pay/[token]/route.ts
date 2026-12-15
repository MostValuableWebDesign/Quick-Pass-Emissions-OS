import { systemDb } from "@/lib/system-db";
import { runInBusiness } from "@/lib/tenancy/scope";
import { paymentLinkAvailable, startInvoicePayment } from "@/modules/finance/stripe-payments";
import { paymentPage as page, paymentPageHeaders as headers } from "@/modules/finance/payment-page";
import { InvoiceBillingEmailRequired } from "@/modules/finance/invoice-billing-email";

export const runtime = "nodejs";

/** A payment token identifies one invoice; the invoice's business becomes the only scope. */
async function inTokenBusiness<T>(token: string, work: () => Promise<T>, missing: T) {
  if (!/^[a-f0-9-]{72}$/.test(token)) return missing;
  const owner = await systemDb.dealerInvoice.findUnique({
    where: { stripePaymentToken: token },
    select: { businessId: true },
  });
  if (!owner?.businessId) return missing;
  return runInBusiness(owner.businessId, work, { source: "token" });
}

type Context = { params: Promise<{ token: string }> };
export async function GET(_request: Request, { params }: Context) {
  const token = (await params).token;
  const available = await inTokenBusiness(token, () => paymentLinkAvailable(token), false);
  // Opening/scanning the email alone never creates a Stripe invoice.
  return new Response(page(available), { status: available ? 200 : 410, headers });
}
export async function POST(_request: Request, { params }: Context) {
  const token = (await params).token;
  try {
    const url = await inTokenBusiness(
      token,
      () => startInvoicePayment(token),
      null as string | null,
    );
    if (!url) return new Response(page(false), { status: 410, headers });
    return new Response(null, {
      status: 303,
      headers: {
        Location: url,
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch (error) {
    const available = await inTokenBusiness(token, () => paymentLinkAvailable(token), false).catch(
      () => false,
    );
    return new Response(page(available, true, error instanceof InvoiceBillingEmailRequired), {
      status: available ? 503 : 410,
      headers,
    });
  }
}
