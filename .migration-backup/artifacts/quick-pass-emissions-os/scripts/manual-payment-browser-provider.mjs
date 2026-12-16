import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { assertOwnedDatabase } from "./e2e-safety.mjs";
assertOwnedDatabase(process.env);
if (
  process.env.E2E_MANUAL_INVOICE_PAYMENTS_ONLY !== "1" ||
  process.env.STRIPE_CONNECTION_ID !== "synthetic-invoice-stripe" ||
  !process.env.E2E_PRIVATE_DIR
)
  throw new Error("Synthetic Stripe requires the owned invoice preview.");
const file = path.join(process.env.E2E_PRIVATE_DIR, "manual-payment-provider.json");
const fetchOutsideFixture = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(
    typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
  );
  if (url.hostname !== "stripe-fixture.example.test") {
    if (/stripe\.com$|connectors\.replit\.(com|internal)$/.test(url.hostname))
      throw new Error("Live connectors are disabled in the owned invoice preview.");
    return fetchOutsideFixture(input, init);
  }
  const headers = new Headers(init?.headers);
  if (headers.get("connector-name") !== "stripe")
    throw new Error("The invoice preview only permits synthetic Stripe requests.");
  const state = JSON.parse(readFileSync(file, "utf8"));
  const persist = (result) => {
    writeFileSync(file, JSON.stringify(state), { mode: 0o600 });
    return Response.json(result);
  };
  const pathname = url.pathname.replace(/^\/api\/v2\/proxy/, "");
  const params = new URLSearchParams(String(init?.body ?? ""));
  const method = init?.method ?? "GET";
  const invoices = Object.values(state.stripe);
  if (pathname === "/v1/webhook_endpoints")
    return Response.json({
      data: [
        {
          url: "https://payments.example.test/api/invoices/stripe-webhook",
          status: "enabled",
          enabled_events: ["invoice.paid"],
        },
      ],
    });
  if (pathname === "/v1/customers" || pathname === "/v1/customers/cus_preview")
    return Response.json({ id: "cus_preview" });
  if (pathname === "/v1/invoices" && method === "POST") {
    const id = "in_browserreplacement";
    state.stripe[id] = {
      id,
      customer: params.get("customer"),
      status: "draft",
      hosted_invoice_url: null,
      currency: "usd",
      amount_due: 0,
      amount_paid: 0,
      amount_remaining: 0,
      metadata: {
        quick_pass_invoice_id: params.get("metadata[quick_pass_invoice_id]"),
        quick_pass_payment_request_id: params.get("metadata[quick_pass_payment_request_id]"),
      },
      status_transitions: { paid_at: null },
    };
    return persist(state.stripe[id]);
  }
  if (pathname === "/v1/invoiceitems") {
    const invoice = state.stripe[params.get("invoice")];
    invoice.amount_due = Number(params.get("amount"));
    invoice.amount_remaining = invoice.amount_due;
    return persist({ id: "ii_preview" });
  }
  if (pathname === "/v1/invoice_payments") {
    const invoice = state.stripe[url.searchParams.get("invoice")];
    return Response.json({
      has_more: false,
      data:
        url.searchParams.get("status") === "open"
          ? []
          : [
              {
                invoice: invoice.id,
                status: "paid",
                amount_paid: invoice.amount_paid,
                currency: "usd",
                payment: { type: "payment_intent", payment_intent: "pi_browserreplacement" },
              },
            ],
    });
  }
  if (pathname === "/v1/payment_intents/pi_browserreplacement") {
    const invoice = state.stripe.in_browserreplacement;
    return Response.json({
      id: "pi_browserreplacement",
      status: "succeeded",
      currency: "usd",
      amount_received: invoice.amount_paid,
      customer: invoice.customer,
    });
  }
  if (pathname === "/v1/events/evt_browserpaid")
    return Response.json({
      id: "evt_browserpaid",
      type: "invoice.paid",
      data: { object: { id: "in_browserreplacement" } },
    });
  const invoice = invoices.find(({ id }) => pathname.startsWith(`/v1/invoices/${id}`));
  if (invoice && pathname.endsWith("/void")) {
    invoice.status = "void";
    return persist(invoice);
  }
  if (invoice && pathname.endsWith("/finalize")) {
    invoice.status = "open";
    invoice.hosted_invoice_url = `https://invoice.stripe.com/i/${invoice.id}`;
    return persist(invoice);
  }
  if (invoice && method === "GET") return Response.json(invoice);
  throw new Error("Unsupported synthetic Stripe request.");
};
