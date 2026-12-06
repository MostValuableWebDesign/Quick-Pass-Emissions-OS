import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  available: vi.fn(),
  start: vi.fn(),
  event: vi.fn(),
}));
vi.mock("@/lib/system-db", () => ({
  systemDb: {
    $extends() {
      return this;
    },
    dealerInvoice: { findUnique: async () => ({ businessId: "quick-pass" }) },
    dealerInvoicePaymentLink: { findUnique: async () => ({ businessId: "quick-pass" }) },
  },
}));
// Routing into the owning business is covered by workspace-isolation-database.test.ts.
vi.mock("@/lib/tenancy/scope", () => ({
  runInBusiness: (_: string, work: () => Promise<unknown>) => work(),
}));
vi.mock("@/modules/finance/stripe-payments", () => ({
  paymentLinkAvailable: mocks.available,
  startInvoicePayment: mocks.start,
  receiveStripePaymentEvent: mocks.event,
}));
import { GET, POST } from "@/app/api/invoices/pay/[token]/route";
import { POST as webhook } from "@/app/api/invoices/stripe-webhook/route";
import { InvoiceBillingEmailRequired } from "@/modules/finance/invoice-billing-email";
const token = `${"a".repeat(36)}${"b".repeat(36)}`;
const context = { params: Promise.resolve({ token }) };
describe("public invoice payment routes", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.available.mockResolvedValue(true);
    mocks.start.mockResolvedValue("https://invoice.stripe.com/i/fixture");
    mocks.event.mockResolvedValue("ignored");
  });
  it("email scanners see a page without creating a Stripe payment", async () => {
    const response = await GET(new Request("https://app.test/api/invoices/pay/fixture"), context);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("Continue to secure payment");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(response.headers.get("Content-Security-Policy")).toContain(
      "form-action 'self' https://invoice.stripe.com",
    );
    expect(mocks.start).not.toHaveBeenCalled();
  });
  it("opens Stripe only after the customer continues", async () => {
    const response = await POST(new Request("https://app.test", { method: "POST" }), context);
    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe("https://invoice.stripe.com/i/fixture");
  });
  it("shows an unavailable page for paid, draft or archived links", async () => {
    mocks.available.mockResolvedValue(false);
    const response = await GET(new Request("https://app.test"), context);
    expect(response.status).toBe(410);
    expect(await response.text()).not.toContain("<form");
  });
  it("shows safe retry text without leaking provider errors", async () => {
    mocks.start.mockRejectedValue(new Error("private provider diagnostics"));
    const response = await POST(new Request("https://app.test", { method: "POST" }), context);
    const text = await response.text();
    expect(response.status).toBe(503);
    expect(text).toContain("No payment was recorded");
    expect(text).not.toContain("private");
  });
  it("explains missing dealership billing details instead of claiming a temporary delay", async () => {
    mocks.start.mockRejectedValue(new InvoiceBillingEmailRequired());
    const response = await POST(new Request("https://app.test", { method: "POST" }), context);
    const text = await response.text();
    expect(response.status).toBe(503);
    expect(text).toContain("add a billing email");
    expect(text).toContain("No payment was recorded");
    expect(text).not.toContain("wait a moment");
  });
  it("rejects missing webhook identity before asking Stripe", async () => {
    const response = await webhook(
      new Request("https://app.test", {
        method: "POST",
        body: JSON.stringify({ id: "evt_forged" }),
      }),
    );
    expect(response.status).toBe(400);
    expect(mocks.event).not.toHaveBeenCalled();
  });
  it("passes only identifiers for server-side provider verification", async () => {
    const response = await webhook(
      new Request("https://app.test", {
        method: "POST",
        body: JSON.stringify({
          id: "evt_fixture",
          data: { object: { id: "in_fixture", status: "paid", amount_paid: 999999 } },
        }),
      }),
    );
    expect(response.status).toBe(200);
    expect(mocks.event).toHaveBeenCalledWith("evt_fixture", "in_fixture");
  });
});
