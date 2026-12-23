import { createHmac } from "node:crypto";
import { vi, expect } from "vitest";
export function signature(
  raw: Buffer,
  seconds = Math.floor(Date.now() / 1000),
) {
  const digest = createHmac("sha256", "whsec_" + "s".repeat(32))
    .update(seconds + ".")
    .update(raw)
    .digest("hex");
  return "t=" + seconds + ",v1=" + "0".repeat(64) + ",v1=" + digest;
}
export const prices = {
  "audit-1:Professional:monthly": { base: "price_base", extra: "price_extra" },
  "audit-1:Professional:annual": {
    base: "price_year",
    extra: "price_location",
  },
};
export function stripeFixture() {
  vi.stubEnv("QP_SUBSCRIPTIONS", "stripe-test");
  vi.stubEnv("QP_STRIPE_TEST_ACCOUNT", "acct_test");
  vi.stubEnv("QP_STRIPE_TEST_SECRET", "sk_test_" + "a".repeat(32));
  vi.stubEnv("QP_STRIPE_TEST_WEBHOOK", "whsec_" + "s".repeat(32));
  vi.stubEnv("QP_STRIPE_TEST_PORTAL", "bpc_test");
  vi.stubEnv("QP_STRIPE_TEST_PRICES", JSON.stringify(prices));
  const state = {
    workspace: "",
    order: "",
    done: false,
    ending: false,
    schedule: null as string | null,
    customer: "cus_saas",
    foreign: false,
    status: "active",
    invoice: "in_first",
    start: Math.floor(Date.now() / 1000) - 5,
    checkout: 0,
  };
  const calls = new Map<string, URLSearchParams>();
  const send = vi.fn(async (path: string, options: RequestInit) => {
    expect(options.redirect).toBe("error");
    expect(path.startsWith("https://api.stripe.com/v1/")).toBe(true);
    const url = new URL(path).pathname.slice(4);
    const body = options.body as URLSearchParams;
    if (body) calls.set(url, body);
    const reply = (data: object) => Response.json({ livemode: false, ...data });
    const { customer, order, workspace } = state;
    if (url === "account") return reply({ id: "acct_test" });
    if (url === "customers/cus_saas")
      return reply({ id: customer, metadata: { workspace } });
    if (url === "customers") {
      state.workspace = body.get("metadata[workspace]")!;
      return reply({ id: customer, metadata: { workspace: state.workspace } });
    }
    if (url.startsWith("prices/")) {
      const id = url.slice(7);
      const annual = ["price_year", "price_location"].includes(id);
      return reply({
        id,
        active: true,
        currency: "usd",
        billing_scheme: "per_unit",
        unit_amount:
          (["price_base", "price_year"].includes(id) ? 11900 : 6900) *
          (annual ? 10 : 1),
        transform_quantity: null,
        recurring: {
          interval: annual ? "year" : "month",
          interval_count: 1,
          usage_type: "licensed",
        },
      });
    }
    if (url.startsWith("checkout/sessions")) {
      if (body) {
        state.checkout++;
        state.order = body.get("client_reference_id")!;
      }
      return reply({
        id: "cs_test_saas",
        mode: "subscription",
        customer,
        metadata: { workspace, order: state.order },
        client_reference_id: state.order,
        url: "https://checkout.stripe.com/c/pay/cs_test_saas",
        subscription: state.done ? "sub_saas" : null,
        status: state.done ? "complete" : "open",
      });
    }
    if (url === "billing_portal/configurations/bpc_test")
      return reply({
        id: "bpc_test",
        active: true,
        features: {
          subscription_update: { enabled: false },
          subscription_cancel: { enabled: false },
          payment_method_update: { enabled: true },
        },
      });
    if (url === "billing_portal/sessions")
      return reply({
        customer,
        configuration: "bpc_test",
        url: "https://billing.stripe.com/p/session/test",
      });
    if (url === "subscriptions/sub_saas" && body) {
      state.order = body.get("metadata[order]")!;
      state.ending = body.get("cancel_at_period_end") === "true";
      return reply({ id: "sub_saas", customer });
    }
    if (url === "subscriptions/sub_saas")
      return reply({
        id: "sub_saas",
        customer: state.foreign ? "cus_other" : customer,
        metadata: { order, workspace },
        cancel_at_period_end: state.ending,
        status: state.status,
        schedule: state.schedule,
        items: {
          has_more: false,
          data: [
            {
              id: "si_a",
              price: { id: "price_base" },
              quantity: 1,
              current_period_start: state.start,
              current_period_end: state.start + 2592000,
            },
          ],
        },
        latest_invoice: {
          id: state.invoice,
          livemode: false,
          customer,
          currency: "usd",
          status: state.status === "active" ? "paid" : "open",
          amount_paid: 11900,
          parent: { subscription_details: { subscription: "sub_saas" } },
        },
      });
    if (url === "invoices/create_preview")
      return reply({ customer, currency: "usd", amount_due: 3500 });
    if (url.startsWith("subscription_schedules")) {
      state.schedule = url.endsWith("/release") ? null : "sub_sched_demo";
      return reply({
        customer,
        id: "sub_sched_demo",
        subscription: "sub_saas",
        metadata: { order: body.get("metadata[order]") },
      });
    }
    throw Error("Unexpected request");
  });
  vi.stubGlobal("fetch", send);
  return { state, send, calls };
}
export function eventBody(customer = "cus_saas", id = "evt_one") {
  return Buffer.from(
    JSON.stringify({
      id,
      object: "event",
      type: "invoice.paid",
      livemode: false,
      data: { object: { livemode: false, customer } },
    }),
  );
}
