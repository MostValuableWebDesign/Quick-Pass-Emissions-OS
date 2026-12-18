import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { addDays } from "@/lib/time";
import type { StripeInvoice } from "@/modules/finance/stripe-api";
import { runInScope } from "@/lib/tenancy/context";
import { memberScope } from "@/lib/tenancy/scope";

const provider = vi.hoisted(() => ({ proxy: vi.fn() }));
vi.mock("@replit/connectors-sdk", () => ({
  ReplitConnectors: class {
    proxy = provider.proxy;
  },
}));
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith("_test"))
    throw Error("Stripe verification requires an isolated _test database.");
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

(enabled ? describe : describe.skip)(
  "invoice-specific Stripe payments (isolated PostgreSQL)",
  () => {
    let db: PrismaClient;
    let payments: typeof import("@/modules/finance/stripe-payments");
    let finance: typeof import("@/modules/finance/service");
    let owner: string, outsider: string, invoiceId: string;
    const remote = new Map<string, StripeInvoice>();
    const customers = new Map<string, { email: string | null }>();
    const idempotency = new Map<string, unknown>();
    let cachedEmailFailureKey: string | null = null;
    let cachedInvoiceConflictKey: string | null = null;
    const events = new Map<
      string,
      { id: string; type: string; data: { object: { id: string } } }
    >();
    let failVoid = false,
      failFinalize = false,
      loseInvoiceResponse = false,
      intentStatus = "succeeded";
    let processing = false;
    let payDuringVoid = false;
    let racingEvent: Promise<unknown> | undefined;
    const date = "2026-11-18";
    const eventId = "evt_fixturepaid";

    beforeAll(async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-11-18T20:00:00Z"));
      vi.stubEnv("OWNER_SUMMARY_APP_URL", "https://payments.example.test");
      vi.stubEnv("STRIPE_CONNECTION_ID", "fixture-stripe");
      db = (await import("@/lib/db")).db;
      payments = await import("@/modules/finance/stripe-payments");
      finance = await import("@/modules/finance/service");
    });
    afterAll(() => {
      vi.unstubAllEnvs();
      vi.useRealTimers();
    });
    beforeEach(async () => {
      await db.$executeRawUnsafe('TRUNCATE "Dealership", "User" CASCADE');
      remote.clear();
      customers.clear();
      idempotency.clear();
      cachedEmailFailureKey = null;
      cachedInvoiceConflictKey = null;
      events.clear();
      failVoid = false;
      failFinalize = false;
      loseInvoiceResponse = false;
      intentStatus = "succeeded";
      processing = false;
      payDuringVoid = false;
      racingEvent = undefined;
      owner = (
        await db.user.create({
          data: {
            name: "Payment fixture owner",
            email: `${randomUUID()}@example.test`,
            role: "OWNER",
          },
        })
      ).id;
      outsider = (
        await db.user.create({
          data: {
            name: "Payment fixture staff",
            email: `${randomUUID()}@example.test`,
            role: "EMPLOYEE",
          },
        })
      ).id;
      const dealer = await db.dealership.create({
        data: {
          code: randomUUID(),
          name: "Fixture dealer",
          billingAddress: "Fixture street",
          email: "billing@example.test",
        },
      });
      invoiceId = (
        await db.dealerInvoice.create({
          data: {
            number: `QP-2026-${randomUUID()}`,
            dealershipId: dealer.id,
            issueDate: date,
            dueDate: addDays(date, 15),
            state: "SENT",
            approvedAt: new Date(),
            approvedBy: owner,
            sentDate: date,
            deliveryReference: "GMAIL:fixture",
            subtotalCents: 15000,
            taxBps: 0,
            taxCents: 0,
            totalCents: 15000,
            snapshot: { fixture: true },
            notes: "",
            createdBy: owner,
          },
        })
      ).id;
      provider.proxy.mockReset();
      provider.proxy.mockImplementation(
        async (service: string, path: string, init: RequestInit) => {
          expect(service).toBe("stripe");
          const params = new URLSearchParams(String(init.body ?? ""));
          const key = new Headers(init.headers).get("Idempotency-Key");
          if (key && key === cachedInvoiceConflictKey)
            return Response.json(
              { error: { type: "idempotency_error" } },
              { status: 400 },
            );
          if (key && key === cachedEmailFailureKey)
            return Response.json(
              {
                error: {
                  type: "invalid_request_error",
                  message:
                    "The customer needs a valid email when `collection_method=send_invoice`.",
                },
              },
              { status: 400 },
            );
          if (key && idempotency.has(key)) return Response.json(idempotency.get(key));
          const url = new URL(path, "https://api.stripe.test");
          let result: unknown;
          if (path.startsWith("/v1/webhook_endpoints"))
            result = init.method === "GET" ? { data: [] } : { id: "we_fixture" };
          else if (path === "/v1/customers") {
            const id = `cus_fixture${idempotency.size}`;
            customers.set(id, { email: params.get("email") });
            result = { id };
          } else if (path.startsWith("/v1/customers/") && init.method === "POST") {
            const id = path.split("/").at(-1)!;
            const customer = customers.get(id)!;
            customer.email = params.get("email");
            result = { id, email: customer.email };
          } else if (url.pathname === "/v1/invoices" && init.method === "GET")
            result = {
              has_more: false,
              data: [...remote.values()].filter(
                (invoice) => invoice.customer === url.searchParams.get("customer"),
              ),
            };
          else if (path === "/v1/invoices") {
            if (!customers.get(params.get("customer")!)?.email)
              return Response.json(
                { error: { type: "invalid_request_error", param: "customer" } },
                { status: 400 },
              );
            const id = `in_fixture${remote.size + 1}`;
            const invoice: StripeInvoice = {
              id,
              status: "draft",
              customer: params.get("customer")!,
              amount_due: 0,
              amount_paid: 0,
              amount_remaining: 0,
              currency: "usd",
              hosted_invoice_url: null,
              due_date: Number(params.get("due_date")),
              description: params.get("description"),
              status_transitions: { paid_at: null },
              payment_settings: {
                payment_method_types: [
                  params.get("payment_settings[payment_method_types][0]")!,
                  params.get("payment_settings[payment_method_types][1]")!,
                ],
              },
              metadata: {
                quick_pass_invoice_id: params.get("metadata[quick_pass_invoice_id]")!,
                quick_pass_payment_request_id: params.get(
                  "metadata[quick_pass_payment_request_id]",
                )!,
              },
            };
            expect(params.get("auto_advance")).toBe("false");
            expect(params.get("collection_method")).toBe("send_invoice");
            remote.set(id, invoice);
            result = invoice;
          } else if (path === "/v1/invoiceitems") {
            const row = remote.get(params.get("invoice")!)!;
            row.amount_due += Number(params.get("amount"));
            row.amount_remaining = row.amount_due;
            result = { id: "ii_fixture" };
          } else if (
            url.pathname === "/v1/invoice_payments" &&
            url.searchParams.get("status") === "open"
          ) {
            result = {
              has_more: false,
              data: processing
                ? [
                    {
                      invoice: url.searchParams.get("invoice"),
                      status: "open",
                      payment: {
                        type: "payment_intent",
                        payment_intent: { id: "pi_fixture", status: "processing" },
                      },
                    },
                  ]
                : [],
            };
          } else if (url.pathname === "/v1/invoice_payments") {
            const invoice = remote.get(url.searchParams.get("invoice")!)!;
            result = {
              has_more: false,
              data: [
                {
                  invoice: invoice.id,
                  status: "paid",
                  amount_paid: invoice.amount_paid,
                  currency: invoice.currency,
                  payment: { type: "payment_intent", payment_intent: "pi_fixture" },
                },
              ],
            };
          } else if (path.startsWith("/v1/payment_intents/")) {
            const invoice = [...remote.values()].find((item) => item.status === "paid")!;
            result = {
              id: "pi_fixture",
              status: intentStatus,
              currency: "usd",
              customer: invoice.customer,
              amount_received: invoice.amount_paid,
            };
          } else if (path.startsWith("/v1/events/")) result = events.get(path.split("/").at(-1)!);
          else {
            const row = remote.get(path.split("/")[3])!;
            if (path.endsWith("/finalize")) {
              if (failFinalize) return Response.json({ error: "fixture failure" }, { status: 503 });
              row.status = "open";
              row.hosted_invoice_url = `https://invoice.stripe.com/i/${row.id}`;
            }
            if (path.endsWith("/void")) {
              if (payDuringVoid) {
                paid(row);
                racingEvent = payments.receiveStripePaymentEvent(eventId, row.id);
              }
              if (failVoid || row.status === "paid")
                return Response.json({ error: "fixture failure" }, { status: 400 });
              row.status = "void";
            }
            if (path === `/v1/invoices/${row.id}` && init.method === "POST") {
              row.payment_settings = {
                payment_method_types: [
                  params.get("payment_settings[payment_method_types][0]")!,
                  params.get("payment_settings[payment_method_types][1]")!,
                ],
              };
            }
            if (init.method === "DELETE") row.status = "void";
            result = init.method === "DELETE" ? { id: row.id, deleted: true } : row;
          }
          if (key) idempotency.set(key, structuredClone(result));
          if (path === "/v1/invoices" && loseInvoiceResponse) {
            loseInvoiceResponse = false;
            throw new Error("Fixture lost invoice response");
          }
          return Response.json(result);
        },
      );
    });
    async function prepare() {
      await payments.createInvoicePaymentLink(owner, invoiceId);
      return (await db.dealerInvoice.findUniqueOrThrow({ where: { id: invoiceId } }))
        .stripePaymentToken!;
    }
    async function opened() {
      const token = await prepare();
      const url = await payments.startInvoicePayment(token);
      return { token, url, invoice: [...remote.values()].at(-1)! };
    }
    function paid(invoice: StripeInvoice) {
      invoice.status = "paid";
      invoice.amount_paid = invoice.amount_due;
      invoice.amount_remaining = 0;
      invoice.status_transitions.paid_at = Math.floor(Date.parse(`${date}T20:00:00Z`) / 1000);
      events.set(eventId, {
        id: eventId,
        type: "invoice.paid",
        data: { object: { id: invoice.id } },
      });
    }
    function manual(overrides: Record<string, unknown> = {}) {
      return {
        invoiceId,
        requestId: randomUUID(),
        method: "CHECK",
        amount: "1230.00",
        date,
        payerReference: "00123",
        note: "Received at the front desk.",
        ...overrides,
      };
    }

    it("records a $1,230 check, retires the $1,260 link and prepares a $30 replacement", async () => {
      await db.dealerInvoice.update({
        where: { id: invoiceId },
        data: { subtotalCents: 126000, totalCents: 126000 },
      });
      const first = await opened();
      const original = await db.dealerInvoice.findUniqueOrThrow({ where: { id: invoiceId } });
      expect(first.invoice.amount_due).toBe(126000);
      const receipt = await finance.recordManualDealerPayment(owner, manual());
      const { payment, needsReview } = receipt;
      expect(needsReview).toBe(false);
      expect(receipt).toMatchObject({
        remainingCents: 3000,
        replacementLinkReady: true,
        replacementLinkFailed: false,
      });
      expect(payment).toMatchObject({
        method: "CHECK",
        payerReference: "00123",
        createdBy: owner,
        amountCents: 123000,
      });
      const { receivable } = await import("@/modules/finance/rules");
      expect(receivable(original, [payment], date)).toMatchObject({
        status: "Partially paid",
        remainingCents: 3000,
      });
      expect(first.invoice.status).toBe("void");
      expect(await payments.paymentLinkAvailable(first.token)).toBe(false);
      const replacement = await opened();
      expect(replacement.token).not.toBe(first.token);
      expect(replacement.invoice.amount_due).toBe(3000);
      paid(replacement.invoice);
      expect(await payments.receiveStripePaymentEvent(eventId, replacement.invoice.id)).toBe(
        "recorded",
      );
      const saved = await db.dealerInvoice.findUniqueOrThrow({
        where: { id: invoiceId },
        include: { payments: true },
      });
      expect(saved).toMatchObject({
        number: original.number,
        dueDate: original.dueDate,
        totalCents: 126000,
      });
      expect(receivable(saved, saved.payments, date)).toMatchObject({
        status: "Paid",
        paidCents: 126000,
        remainingCents: 0,
      });
      expect(
        await db.auditLog.count({
          where: { entityId: payment.id, actorId: owner, action: "DEALER_PAYMENT" },
        }),
      ).toBe(1);
    });

    it("records full cash once on concurrent retry and restores the balance through reversal", async () => {
      const { token, invoice } = await opened();
      const form = manual({ method: "CASH", amount: "150", payerReference: "", note: "" });
      const [first, second] = await Promise.all([
        finance.recordManualDealerPayment(owner, form),
        finance.recordManualDealerPayment(owner, form),
      ]);
      expect(first.payment.id).toBe(second.payment.id);
      expect([first.retry, second.retry].sort()).toEqual([false, true]);
      expect(await db.dealerPayment.count()).toBe(1);
      expect(invoice.status).toBe("void");
      expect(await payments.paymentLinkAvailable(token)).toBe(false);
      await expect(payments.createInvoicePaymentLink(owner, invoiceId)).rejects.toThrow(
        "unpaid balance",
      );
      await finance.reverseDealerPayment(owner, {
        id: first.payment.id,
        date,
        reference: "cash-correction",
        evidence: "Cash receipt entered on the wrong invoice.",
      });
      expect(await payments.paymentLinkAvailable(token)).toBe(false);
      const replacement = await opened();
      expect(replacement.invoice.amount_due).toBe(15000);
      expect(await db.dealerPayment.count()).toBe(2);
    });

    it("prepares a replacement link for the balance after a partial receipt", async () => {
      const first = await opened();
      const receipt = await finance.recordManualDealerPayment(
        owner,
        manual({ amount: "45.00" }),
      );
      expect(receipt).toMatchObject({
        needsReview: false,
        remainingCents: 10500,
        replacementLinkReady: true,
        replacementLinkFailed: false,
      });
      expect(first.invoice.status).toBe("void");

      const updated = await db.dealerInvoice.findUniqueOrThrow({
        where: { id: invoiceId },
        include: { stripePaymentLink: true },
      });
      expect(updated.stripePaymentToken).toBeTruthy();
      expect(updated.stripePaymentToken).not.toBe(first.token);
      expect(await payments.paymentLinkAvailable(first.token)).toBe(false);
      expect(await payments.paymentLinkAvailable(updated.stripePaymentToken!)).toBe(true);

      const replacementUrl = await payments.startInvoicePayment(updated.stripePaymentToken!);
      expect(replacementUrl).not.toBe(first.url);
      expect([...remote.values()].at(-1)!.amount_due).toBe(10500);
    });

    it("keeps the receipt and blocks every new link when Stripe cannot cancel; retry resolves the old request", async () => {
      const { token, invoice } = await opened();
      failVoid = true;
      const form = manual({ amount: "100" });
      await expect(finance.recordManualDealerPayment(owner, form)).resolves.toMatchObject({
        needsReview: true,
      });
      await expect(finance.recordManualDealerPayment(owner, form)).resolves.toMatchObject({
        retry: true,
      });
      expect(await db.dealerPayment.count()).toBe(1);
      expect(invoice.status).toBe("open");
      expect(await payments.paymentLinkAvailable(token)).toBe(false);
      await expect(payments.startInvoicePayment(token)).rejects.toThrow("unavailable");
      await expect(payments.createInvoicePaymentLink(owner, invoiceId)).rejects.toThrow(
        "needs review",
      );
      await expect(payments.prepareInvoicePaymentLink(owner, invoiceId)).rejects.toThrow(
        "needs review",
      );
      expect(await payments.refreshInvoicePayment(owner, invoiceId)).toEqual({
        state: "retirementPending",
      });
      failVoid = false;
      expect(await payments.retryBalanceLinkRetirement(owner, invoiceId)).toBe(false);
      expect(invoice.status).toBe("void");
      expect((await opened()).invoice.amount_due).toBe(5000);
    });

    it("does not void a Stripe payment in progress", async () => {
      const { invoice } = await opened();
      processing = true;
      await expect(
        finance.recordManualDealerPayment(owner, manual({ amount: "100" })),
      ).resolves.toMatchObject({ needsReview: true });
      expect(invoice.status).toBe("open");
      expect(provider.proxy.mock.calls.some(([, path]) => String(path).endsWith("/void"))).toBe(
        false,
      );
      await expect(payments.createInvoicePaymentLink(owner, invoiceId)).rejects.toThrow(
        "needs review",
      );
    });

    it("reconciles a verified Stripe event during cancellation and flags the excess without removing the check", async () => {
      const first = await opened();
      payDuringVoid = true;
      const manualReceipt = await finance.recordManualDealerPayment(
        owner,
        manual({ amount: "100" }),
      );
      expect(["recorded", "duplicate"]).toContain(await racingEvent);
      expect(await payments.receiveStripePaymentEvent(eventId, first.invoice.id)).toBe("duplicate");
      const saved = await db.dealerInvoice.findUniqueOrThrow({
        where: { id: invoiceId },
        include: { payments: true, stripePaymentLink: true },
      });
      const { receivable } = await import("@/modules/finance/rules");
      expect(saved.payments).toHaveLength(2);
      expect(saved.payments).toContainEqual(manualReceipt.payment);
      expect(saved.stripePaymentLink?.state).toBe("PAID");
      expect(receivable(saved, saved.payments, date)).toMatchObject({
        status: "Paid",
        paidCents: 25000,
        remainingCents: 0,
      });
      expect(await payments.paymentLinkAvailable(first.token)).toBe(false);
      await expect(payments.createInvoicePaymentLink(owner, invoiceId)).rejects.toThrow(
        "unpaid balance",
      );
    });

    it("preserves management permissions, rejects invalid amounts and guards reused check numbers", async () => {
      await expect(
        finance.recordManualDealerPayment(outsider, manual({ amount: "12" })),
      ).rejects.toThrow("permission");
      for (const amount of ["", "0", "1.001", "100.00e0"])
        await expect(
          finance.recordManualDealerPayment(owner, manual({ amount })),
        ).rejects.toThrow();
      const manager = await db.user.create({
        data: {
          name: "Payment fixture manager",
          email: `${randomUUID()}@example.test`,
          role: "ADMIN",
          businessWideAccess: false,
        },
      });
      const recordAsManager = async () =>
        runInScope(await memberScope(manager.id, null), () =>
          finance.recordManualDealerPayment(manager.id, manual({ amount: "10.01" })),
        );
      await expect(recordAsManager()).rejects.toThrow("business-wide");
      await db.user.update({ where: { id: manager.id }, data: { businessWideAccess: true } });
      expect((await recordAsManager()).payment.createdBy).toBe(manager.id);
      await expect(
        finance.recordManualDealerPayment(owner, manual({ amount: "10.01" })),
      ).rejects.toThrow("already recorded");
      expect(await db.dealerPayment.count()).toBe(1);
    });
    it("creates no payable Stripe page until a sent invoice's customer continues", async () => {
      const token = await prepare();
      expect(await payments.paymentLinkAvailable(token)).toBe(true);
      expect(remote.size).toBe(0);
      const url = await payments.startInvoicePayment(token);
      expect(url).toMatch(/^https:\/\/invoice.stripe.com\//);
      expect([...remote.values()][0].amount_due).toBe(15000);
      expect([...remote.values()][0].payment_settings?.payment_method_types).toEqual([
        "card",
        "us_bank_account",
      ]);
      const quickPassInvoice = await db.dealerInvoice.findUniqueOrThrow({
        where: { id: invoiceId },
      });
      const paymentLink = await db.dealerInvoicePaymentLink.findUniqueOrThrow({
        where: { invoiceId },
      });
      expect([...remote.values()][0].description).toBe(
        `Payment for Quick Pass invoice ${quickPassInvoice.number}`,
      );
      expect([...remote.values()][0].due_date).toBe(
        Math.floor(
          Math.max(
            Date.parse(`${quickPassInvoice.dueDate}T23:59:59Z`),
            paymentLink.requestStartedAt.getTime() + 24 * 60 * 60 * 1000,
          ) / 1000,
        ),
      );
      expect(await payments.startInvoicePayment(token)).toBe(url);
      expect(remote.size).toBe(1);
      expect(provider.proxy.mock.calls.some((call) => call[1].endsWith("/send"))).toBe(false);
      expect([...customers.values()]).toEqual([{ email: "billing@example.test" }]);
    });
    it("keeps overdue Quick Pass dates while giving Stripe one day to pay", async () => {
      const overdueDate = addDays(date, -1);
      await db.dealerInvoice.update({
        where: { id: invoiceId },
        data: { issueDate: addDays(date, -20), dueDate: overdueDate },
      });

      const { url } = await opened();
      const quickPassInvoice = await db.dealerInvoice.findUniqueOrThrow({
        where: { id: invoiceId },
      });
      const paymentLink = await db.dealerInvoicePaymentLink.findUniqueOrThrow({
        where: { invoiceId },
      });

      expect(url).toMatch(/^https:\/\/invoice.stripe.com\//);
      expect(quickPassInvoice.dueDate).toBe(overdueDate);
      expect([...remote.values()][0].due_date).toBe(
        Math.floor(
          (paymentLink.requestStartedAt.getTime() + 24 * 60 * 60 * 1000) / 1000,
        ),
      );
    });
    it("resumes an overdue payment request with the same future Stripe due date", async () => {
      const overdueDate = addDays(date, -1);
      await db.dealerInvoice.update({
        where: { id: invoiceId },
        data: { issueDate: addDays(date, -20), dueDate: overdueDate },
      });
      const token = await prepare();
      const requestId = randomUUID();
      const requestStartedAt = new Date(Date.now() - 100_000);
      customers.set("cus_retry", { email: "billing@example.test" });
      await db.dealerInvoicePaymentLink.create({
        data: {
          invoiceId,
          stripeCustomerId: "cus_retry",
          amountCents: 15000,
          requestId,
          requestStartedAt,
          updatedAt: requestStartedAt,
        },
      });

      const url = await payments.startInvoicePayment(token);
      const link = await db.dealerInvoicePaymentLink.findUniqueOrThrow({
        where: { invoiceId },
      });

      expect(url).toMatch(/^https:\/\/invoice.stripe.com\//);
      expect(link.requestId).toBe(requestId);
      expect(link.state).toBe("OPEN");
      expect([...remote.values()][0].due_date).toBe(
        Math.floor(
          (requestStartedAt.getTime() + 24 * 60 * 60 * 1000) / 1000,
        ),
      );
    });
    it("recovers an idempotency conflict without creating a duplicate invoice", async () => {
      const overdueDate = addDays(date, -1);
      await db.dealerInvoice.update({
        where: { id: invoiceId },
        data: { issueDate: addDays(date, -20), dueDate: overdueDate },
      });
      const token = await prepare();
      const requestId = randomUUID();
      const requestStartedAt = new Date(Date.now() - 100_000);
      customers.set("cus_conflict", { email: "billing@example.test" });
      await db.dealerInvoicePaymentLink.create({
        data: {
          invoiceId,
          stripeCustomerId: "cus_conflict",
          amountCents: 15000,
          requestId,
          requestStartedAt,
          updatedAt: requestStartedAt,
        },
      });
      cachedInvoiceConflictKey = `qp-invoice-${requestId}`;

      const url = await payments.startInvoicePayment(token);
      const invoice = [...remote.values()][0];
      const createCalls = provider.proxy.mock.calls.filter(
        ([, path, init]) => path === "/v1/invoices" && init.method === "POST",
      );

      expect(url).toBe(`https://invoice.stripe.com/i/${invoice.id}`);
      expect(remote.size).toBe(1);
      expect(createCalls.map(([, , init]) => new Headers(init.headers).get("Idempotency-Key")))
        .toEqual([
          `qp-invoice-${requestId}`,
          `qp-invoice-due-date-v2-${requestId}`,
        ]);
      expect(invoice.due_date).toBe(
        Math.floor((requestStartedAt.getTime() + 24 * 60 * 60 * 1000) / 1000),
      );
    });
    it("reuses a matching Stripe invoice after an idempotency conflict", async () => {
      const overdueDate = addDays(date, -1);
      await db.dealerInvoice.update({
        where: { id: invoiceId },
        data: { issueDate: addDays(date, -20), dueDate: overdueDate },
      });
      const token = await prepare();
      const requestId = randomUUID();
      const requestStartedAt = new Date(Date.now() - 100_000);
      customers.set("cus_existing", { email: "billing@example.test" });
      const existing: StripeInvoice = {
        id: "in_existing",
        status: "draft",
        customer: "cus_existing",
        amount_due: 0,
        amount_paid: 0,
        amount_remaining: 0,
        currency: "usd",
        hosted_invoice_url: null,
        due_date: Math.floor((requestStartedAt.getTime() + 24 * 60 * 60 * 1000) / 1000),
        status_transitions: { paid_at: null },
        payment_settings: { payment_method_types: ["card", "us_bank_account"] },
        metadata: {
          quick_pass_invoice_id: invoiceId,
          quick_pass_payment_request_id: requestId,
        },
      };
      remote.set(existing.id, existing);
      await db.dealerInvoicePaymentLink.create({
        data: {
          invoiceId,
          stripeCustomerId: "cus_existing",
          amountCents: 15000,
          requestId,
          requestStartedAt,
          updatedAt: requestStartedAt,
        },
      });
      cachedInvoiceConflictKey = `qp-invoice-${requestId}`;

      const url = await payments.startInvoicePayment(token);
      const saved = await db.dealerInvoicePaymentLink.findUniqueOrThrow({
        where: { invoiceId },
      });

      expect(url).toBe(`https://invoice.stripe.com/i/${existing.id}`);
      expect(saved.stripeInvoiceId).toBe(existing.id);
      expect(remote.size).toBe(1);
    });
    it("adds ACH to an already-open card-only payment page", async () => {
      const { invoice, token, url } = await opened();
      invoice.payment_settings = { payment_method_types: ["card"] };
      expect(await payments.startInvoicePayment(token)).toBe(url);
      expect(invoice.payment_settings.payment_method_types).toEqual(["card", "us_bank_account"]);
    });
    it("repairs the same customer on a legacy attempt that has no billing email", async () => {
      const token = await prepare();
      const requestId = randomUUID();
      customers.set("cus_legacy", { email: null });
      await db.dealerInvoicePaymentLink.create({
        data: {
          invoiceId,
          stripeCustomerId: "cus_legacy",
          amountCents: 15000,
          requestId,
          requestStartedAt: new Date(Date.now() - 100_000),
          updatedAt: new Date(Date.now() - 100_000),
        },
      });
      expect(await payments.startInvoicePayment(token)).toMatch(/^https:\/\/invoice.stripe.com\//);
      expect(customers.size).toBe(1);
      expect(customers.get("cus_legacy")?.email).toBe("billing@example.test");
      expect(remote.size).toBe(1);
      const link = await db.dealerInvoicePaymentLink.findUniqueOrThrow({ where: { invoiceId } });
      expect(link.requestId).toBe(requestId);
      expect(link.stripeCustomerId).toBe("cus_legacy");
    });
    it("requires a real billing email before reserving or creating a Stripe payment", async () => {
      const token = await prepare();
      const invoice = await db.dealerInvoice.findUniqueOrThrow({ where: { id: invoiceId } });
      await db.dealership.update({ where: { id: invoice.dealershipId }, data: { email: "" } });
      await expect(payments.startInvoicePayment(token)).rejects.toThrow("billing email");
      expect(customers.size).toBe(0);
      expect(remote.size).toBe(0);
      expect(await db.dealerInvoicePaymentLink.findUnique({ where: { invoiceId } })).toBeNull();
    });
    it("recovers a cached email rejection even if the recovery response is lost", async () => {
      const token = await prepare();
      const requestId = randomUUID();
      customers.set("cus_legacy", { email: null });
      cachedEmailFailureKey = `qp-invoice-${requestId}`;
      await db.dealerInvoicePaymentLink.create({
        data: {
          invoiceId,
          stripeCustomerId: "cus_legacy",
          amountCents: 15000,
          requestId,
          requestStartedAt: new Date(Date.now() - 100_000),
          updatedAt: new Date(Date.now() - 100_000),
        },
      });
      loseInvoiceResponse = true;
      await expect(payments.startInvoicePayment(token)).rejects.toThrow("lost invoice response");
      expect(remote.size).toBe(1);
      await db.dealerInvoicePaymentLink.update({
        where: { invoiceId },
        data: { updatedAt: new Date(Date.now() - 100_000) },
      });
      expect(await payments.startInvoicePayment(token)).toMatch(/^https:\/\/invoice.stripe.com\//);
      expect(remote.size).toBe(1);
      expect(customers.size).toBe(1);
      const link = await db.dealerInvoicePaymentLink.findUniqueOrThrow({ where: { invoiceId } });
      expect(link.requestId).toBe(requestId);
      expect(link.state).toBe("OPEN");
      expect(
        provider.proxy.mock.calls.some(
          (call) =>
            new Headers(call[2].headers).get("Idempotency-Key") ===
            `qp-invoice-email-ready-${requestId}`,
        ),
      ).toBe(true);
    });
    it("uses an active billing contact when a dealership has no primary email", async () => {
      const token = await prepare();
      const invoice = await db.dealerInvoice.findUniqueOrThrow({ where: { id: invoiceId } });
      await db.dealership.update({ where: { id: invoice.dealershipId }, data: { email: "" } });
      await db.dealerContact.createMany({
        data: [
          {
            id: "a_inactive",
            dealershipId: invoice.dealershipId,
            name: "Former billing contact",
            email: "former@example.test",
            phone: "",
            purpose: "Billing",
            source: "Fixture",
            active: false,
          },
          {
            id: "b_active",
            dealershipId: invoice.dealershipId,
            name: "Billing contact",
            email: "accounts@example.test",
            phone: "",
            purpose: "Billing",
            source: "Fixture",
          },
        ],
      });
      await payments.startInvoicePayment(token);
      expect([...customers.values()]).toEqual([{ email: "accounts@example.test" }]);
    });
    it.each(["DRAFT", "VOIDED", "ARCHIVED", "PAID"] as const)(
      "refuses payable links for %s invoices",
      async (state) => {
        const token = await prepare();
        await db.dealerInvoice.update({
          where: { id: invoiceId },
          data:
            state === "ARCHIVED"
              ? { archivedAt: new Date() }
              : state === "PAID"
                ? {}
                : state === "DRAFT"
                  ? {
                      state,
                      approvedAt: null,
                      approvedBy: null,
                      sentDate: null,
                      deliveryReference: null,
                    }
                  : { state, voidDate: date, voidReason: "Fixture void" },
        });
        if (state === "PAID")
          await db.dealerPayment.create({
            data: {
              invoiceId,
              date,
              amountCents: 15000,
              reference: "already-paid",
              evidence: "Fixture",
              createdBy: owner,
            },
          });
        await expect(payments.createInvoicePaymentLink(owner, invoiceId)).rejects.toThrow();
        await expect(payments.startInvoicePayment(token)).rejects.toThrow();
        expect(await payments.paymentLinkAvailable(token)).toBe(false);
        expect(remote.size).toBe(0);
      },
    );
    it("lets a draft email contain a dormant link without creating a Stripe invoice", async () => {
      await db.dealerInvoice.update({
        where: { id: invoiceId },
        data: {
          state: "DRAFT",
          approvedAt: null,
          approvedBy: null,
          sentDate: null,
          deliveryReference: null,
        },
      });
      const link = await payments.prepareInvoicePaymentLink(owner, invoiceId);
      expect(link.hostedUrl).toContain("/api/invoices/pay/");
      expect(await payments.paymentLinkAvailable(link.hostedUrl.split("/").at(-1)!)).toBe(false);
      expect(remote.size).toBe(0);
    });
    it("accepts and reconciles payment before dealer delivery after explicit test-send authorization", async () => {
      await db.dealerInvoice.update({
        where: { id: invoiceId },
        data: {
          state: "DRAFT",
          approvedAt: null,
          approvedBy: null,
          sentDate: null,
          deliveryReference: null,
        },
      });
      await expect(finance.authorizeInvoicePaymentBeforeSend(outsider, invoiceId)).rejects.toThrow(
        "permission",
      );
      await finance.authorizeInvoicePaymentBeforeSend(owner, invoiceId);
      const authorized = await db.dealerInvoice.findUniqueOrThrow({ where: { id: invoiceId } });
      expect(authorized).toMatchObject({
        state: "APPROVED",
        approvedBy: owner,
        paymentAuthorizedBeforeSend: true,
        sentDate: null,
        deliveryReference: null,
      });
      const { invoice, token } = await opened();
      expect(await payments.paymentLinkAvailable(token)).toBe(true);
      expect(invoice.amount_due).toBe(15000);
      paid(invoice);
      expect(await payments.receiveStripePaymentEvent(eventId, invoice.id)).toBe("recorded");
      expect(await payments.receiveStripePaymentEvent(eventId, invoice.id)).toBe("duplicate");
      expect(await db.dealerPayment.count()).toBe(1);
      expect(await payments.paymentLinkAvailable(token)).toBe(false);
      const latest = await db.dealerInvoice.findUniqueOrThrow({ where: { id: invoiceId } });
      // Delivery on a later day must not discard or reject the earlier verified payment.
      vi.setSystemTime(new Date("2026-11-19T20:00:00Z"));
      try {
        await finance.recordGmailInvoiceSent(owner, {
          id: invoiceId,
          version: latest.version,
          date: "2026-11-19",
          reference: "GMAIL:after-prepayment",
        });
      } finally {
        vi.setSystemTime(new Date("2026-11-18T20:00:00Z"));
      }
      expect(await db.dealerPayment.count()).toBe(1);
    });
    it("does not authorize archived, voided or future-dated drafts", async () => {
      await db.dealerInvoice.update({
        where: { id: invoiceId },
        data: { state: "DRAFT", approvedAt: null, approvedBy: null, archivedAt: new Date() },
      });
      await expect(finance.authorizeInvoicePaymentBeforeSend(owner, invoiceId)).rejects.toThrow();
      await db.dealerInvoice.update({
        where: { id: invoiceId },
        data: { archivedAt: null, state: "VOIDED", voidDate: date, voidReason: "Fixture void" },
      });
      await expect(finance.authorizeInvoicePaymentBeforeSend(owner, invoiceId)).rejects.toThrow();
      await db.dealerInvoice.update({
        where: { id: invoiceId },
        data: { state: "DRAFT", issueDate: "2026-11-19", voidDate: null, voidReason: null },
      });
      await expect(finance.authorizeInvoicePaymentBeforeSend(owner, invoiceId)).rejects.toThrow();
    });
    it("keeps role checks on link creation and payment refresh", async () => {
      await expect(payments.createInvoicePaymentLink(outsider, invoiceId)).rejects.toThrow(
        "permission",
      );
      await expect(payments.refreshInvoicePayment(outsider, invoiceId)).rejects.toThrow(
        "permission",
      );
      expect(provider.proxy).not.toHaveBeenCalled();
    });
    it("uses the remaining amount after a manual partial payment and preserves reversals", async () => {
      const first = await opened();
      const receipt = await finance.recordDealerPayment(owner, {
        invoiceId,
        amountCents: 4500,
        date,
        reference: "check-fixture",
        evidence: "Confirmed fixture receipt",
      });
      expect(first.invoice.status).toBe("void");
      const updated = await db.dealerInvoice.findUniqueOrThrow({
        where: { id: invoiceId },
      });
      expect(updated.stripePaymentToken).toBeTruthy();
      expect(updated.stripePaymentToken).not.toBe(first.token);
      expect(await payments.paymentLinkAvailable(first.token)).toBe(false);
      const nextUrl = await payments.startInvoicePayment(updated.stripePaymentToken!);
      expect(nextUrl).not.toBe(first.url);
      expect([...remote.values()].at(-1)!.amount_due).toBe(10500);
      await finance.reverseDealerPayment(owner, {
        id: receipt.id,
        date,
        reference: "reversal-fixture",
        evidence: "Fixture reversal confirmed",
      });
      expect([...remote.values()].at(-1)!.status).toBe("void");
      expect((await db.dealerPayment.findMany()).reduce((sum, p) => sum + p.amountCents, 0)).toBe(
        0,
      );
    });
    it("does not change manual balances if Stripe cannot close the old page", async () => {
      await opened();
      failVoid = true;
      await expect(
        finance.recordDealerPayment(owner, {
          invoiceId,
          amountCents: 4500,
          date,
          reference: "blocked-fixture",
          evidence: "Fixture receipt",
        }),
      ).rejects.toThrow("Stripe");
      expect(await db.dealerPayment.count()).toBe(0);
    });
    it("closes an unpaid payment page when the invoice is archived", async () => {
      const { invoice, token } = await opened();
      await finance.setInvoiceArchived(owner, { id: invoiceId, version: 0, archived: true });
      expect(invoice.status).toBe("void");
      expect(await payments.paymentLinkAvailable(token)).toBe(false);
      expect(await db.dealerPayment.count()).toBe(0);
    });
    it("retries a failed finalize with the same request and no duplicate amount", async () => {
      const token = await prepare();
      failFinalize = true;
      await expect(payments.startInvoicePayment(token)).rejects.toThrow();
      expect(remote.size).toBe(1);
      await db.dealerInvoicePaymentLink.update({
        where: { invoiceId },
        data: { updatedAt: new Date(Date.now() - 100_000) },
      });
      failFinalize = false;
      await payments.startInvoicePayment(token);
      expect(remote.size).toBe(1);
      expect([...remote.values()][0].amount_due).toBe(15000);
    });
    it("rejects duplicate concurrent creation attempts", async () => {
      const token = await prepare();
      const results = await Promise.allSettled([
        payments.startInvoicePayment(token),
        payments.startInvoicePayment(token),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(remote.size).toBe(1);
    });
    it("records a verified payment once, including concurrent webhook delivery", async () => {
      const { invoice } = await opened();
      paid(invoice);
      const result = await Promise.all([
        payments.receiveStripePaymentEvent(eventId, invoice.id),
        payments.receiveStripePaymentEvent(eventId, invoice.id),
      ]);
      expect(result.sort()).toEqual(["duplicate", "recorded"]);
      expect(await db.dealerPayment.count()).toBe(1);
      expect(await db.dealerPayment.findFirst()).toMatchObject({
        amountCents: 15000,
        stripeInvoiceId: invoice.id,
        stripePaymentIntentId: "pi_fixture",
      });
      expect(
        (await db.dealerInvoicePaymentLink.findUniqueOrThrow({ where: { invoiceId } })).state,
      ).toBe("PAID");
      await expect(
        finance.reverseDealerPayment(owner, {
          id: (await db.dealerPayment.findFirstOrThrow()).id,
          date,
          reference: "not-a-refund",
          evidence: "Fixture",
        }),
      ).rejects.toThrow("Stripe");
    });
    it("does not accept a fabricated or unrelated event as proof", async () => {
      const { invoice } = await opened();
      events.set(eventId, {
        id: eventId,
        type: "invoice.created",
        data: { object: { id: invoice.id } },
      });
      expect(await payments.receiveStripePaymentEvent(eventId, invoice.id)).toBe("ignored");
      expect(await payments.receiveStripePaymentEvent("invalid", invoice.id)).toBe("ignored");
      expect(await payments.receiveStripePaymentEvent(eventId, "in_other")).toBe("ignored");
      expect(await db.dealerPayment.count()).toBe(0);
    });
    it.each(["mismatch", "pending", "out-of-band"] as const)(
      "does not book %s payment evidence",
      async (change) => {
        const { invoice } = await opened();
        paid(invoice);
        if (change === "mismatch") invoice.amount_paid = 14900;
        if (change === "pending") intentStatus = "processing";
        if (change === "out-of-band") invoice.paid_out_of_band = true;
        expect(await payments.receiveStripePaymentEvent(eventId, invoice.id)).toBe("review");
        expect(await db.dealerPayment.count()).toBe(0);
        expect(
          (await db.dealerInvoicePaymentLink.findUniqueOrThrow({ where: { invoiceId } })).state,
        ).toBe("REVIEW");
      },
    );
    it("rejects an otherwise paid invoice with foreign Quick Pass metadata", async () => {
      const { invoice } = await opened();
      paid(invoice);
      invoice.metadata.quick_pass_invoice_id = "foreign-invoice";
      await expect(payments.receiveStripePaymentEvent(eventId, invoice.id)).rejects.toThrow(
        "identity",
      );
      expect(await db.dealerPayment.count()).toBe(0);
    });
    it("supports a manual provider-status check when a webhook is delayed", async () => {
      const { invoice, token } = await opened();
      paid(invoice);
      expect(await payments.refreshInvoicePayment(owner, invoiceId)).toEqual({
        state: "paid",
        outcome: "recorded",
      });
      expect(await db.dealerPayment.count()).toBe(1);
      expect(await payments.paymentLinkAvailable(token)).toBe(false);
      expect(await payments.refreshInvoicePayment(owner, invoiceId)).toEqual({
        state: "paid",
        outcome: "duplicate",
      });
      expect(await db.dealerPayment.count()).toBe(1);
    });
    it("reports an open invoice as unpaid with its remaining balance", async () => {
      await opened();
      expect(await payments.refreshInvoicePayment(owner, invoiceId)).toEqual({
        state: "unpaid",
        amountRemainingCents: 15000,
      });
      expect(await db.dealerPayment.count()).toBe(0);
    });
    it("reports partial Stripe payment without creating a Quick Pass receipt", async () => {
      const { invoice } = await opened();
      invoice.amount_paid = 5000;
      invoice.amount_remaining = 10000;
      expect(await payments.refreshInvoicePayment(owner, invoiceId)).toEqual({
        state: "partial",
        amountPaidCents: 5000,
        amountRemainingCents: 10000,
      });
      expect(await db.dealerPayment.count()).toBe(0);
    });
    it("preserves cross-invoice receipt-reference uniqueness", async () => {
      const { invoice } = await opened();
      const original = await db.dealerInvoice.findUniqueOrThrow({ where: { id: invoiceId } });
      const other = await db.dealerInvoice.create({
        data: {
          ...original,
          id: undefined,
          number: `QP-2026-${randomUUID()}`,
          stripePaymentToken: null,
          snapshot: { fixture: true },
        },
      });
      await db.dealerPayment.create({
        data: {
          invoiceId: other.id,
          date,
          amountCents: 1500,
          reference: `STRIPE:${invoice.id}`,
          evidence: "Fixture pre-existing receipt reference",
          createdBy: owner,
        },
      });
      paid(invoice);
      await expect(payments.receiveStripePaymentEvent(eventId, invoice.id)).rejects.toThrow(
        "reference",
      );
      expect(await db.dealerPayment.count({ where: { invoiceId } })).toBe(0);
    });
    it("safely cancels failed preparation before accepting a manual receipt", async () => {
      const token = await prepare();
      failFinalize = true;
      await expect(payments.startInvoicePayment(token)).rejects.toThrow();
      await db.dealerInvoicePaymentLink.update({
        where: { invoiceId },
        data: { updatedAt: new Date(Date.now() - 100_000) },
      });
      await payments.cancelInvoicePaymentLink(owner, invoiceId);
      expect([...remote.values()][0].status).toBe("void");
      expect(await payments.paymentLinkAvailable(token)).toBe(false);
      await finance.recordDealerPayment(owner, {
        invoiceId,
        amountCents: 15000,
        date,
        reference: "cancelled-to-check",
        evidence: "Fixture confirmed check",
      });
      expect(await db.dealerPayment.count()).toBe(1);
    });
    it("recovers cancellation when Stripe voided a still-CREATING invoice", async () => {
      const token = await prepare();
      failFinalize = true;
      await expect(payments.startInvoicePayment(token)).rejects.toThrow();
      [...remote.values()][0].status = "void";
      await db.dealerInvoicePaymentLink.update({
        where: { invoiceId },
        data: { updatedAt: new Date(Date.now() - 100_000) },
      });
      await payments.cancelInvoicePaymentLink(owner, invoiceId);
      expect(
        (await db.dealerInvoicePaymentLink.findUniqueOrThrow({ where: { invoiceId } })).state,
      ).toBe("VOID");
      await finance.setInvoiceArchived(owner, { id: invoiceId, version: 0, archived: true });
      expect(
        (await db.dealerInvoice.findUniqueOrThrow({ where: { id: invoiceId } })).archivedAt,
      ).not.toBeNull();
    });
    it("finds and closes a remote invoice after its create response was lost", async () => {
      const token = await prepare();
      loseInvoiceResponse = true;
      await expect(payments.startInvoicePayment(token)).rejects.toThrow();
      const request = await db.dealerInvoicePaymentLink.findUniqueOrThrow({ where: { invoiceId } });
      expect(request.stripeInvoiceId).toBeNull();
      expect(request.stripeCustomerId).toBeTruthy();
      expect(remote.size).toBe(1);
      await db.dealerInvoicePaymentLink.update({
        where: { invoiceId },
        data: { updatedAt: new Date(Date.now() - 100_000) },
      });
      await payments.cancelInvoicePaymentLink(owner, invoiceId);
      expect([...remote.values()][0].status).toBe("void");
      expect(
        (await db.dealerInvoicePaymentLink.findUniqueOrThrow({ where: { invoiceId } }))
          .stripeInvoiceId,
      ).toBe([...remote.values()][0].id);
    });
    it("does not release the invoice when cancellation discovers a paid request", async () => {
      const { invoice } = await opened();
      paid(invoice);
      await expect(payments.cancelInvoicePaymentLink(owner, invoiceId)).rejects.toThrow(
        "already received",
      );
      expect(
        (await db.dealerInvoicePaymentLink.findUniqueOrThrow({ where: { invoiceId } })).state,
      ).toBe("OPEN");
    });
  },
);
