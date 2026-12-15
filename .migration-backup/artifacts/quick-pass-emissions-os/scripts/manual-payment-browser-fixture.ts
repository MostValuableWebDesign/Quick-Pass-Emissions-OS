import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import type { PrismaClient } from "@prisma/client";
import { addDays, businessDate } from "../src/lib/time";

export async function manualPaymentBrowserFixture(
  db: PrismaClient,
  directory: string,
  ownerId: string,
) {
  const date = businessDate();
  const dueDate = addDays(date, 15);
  const name = "Preview Motors";
  const number = `QP-${date.slice(0, 4)}-1260`;
  const dealer = await db.dealership.create({
    data: {
      code: randomUUID(),
      name,
      billingAddress: "100 Fixture Street",
      email: "billing@example.test",
    },
  });
  const token = randomUUID() + randomUUID();
  const invoice = await db.dealerInvoice.create({
    data: {
      number,
      dealershipId: dealer.id,
      issueDate: date,
      dueDate,
      state: "SENT",
      subtotalCents: 126000,
      totalCents: 126000,
      taxCents: 0,
      taxBps: 0,
      approvedBy: ownerId,
      approvedAt: new Date(),
      sentDate: date,
      deliveryReference: "GMAIL:privatefixture",
      snapshot: {
        name,
        code: dealer.code,
        billingAddress: "100 Fixture Street",
        termsDays: 15,
        termsReference: "Synthetic fixture terms",
      },
      createdBy: ownerId,
      stripePaymentToken: token,
      notes: "",
    },
  });
  const line = {
    date,
    description: "Preview emissions inspections",
    quantity: 84,
    unitCents: 1500,
  };
  const service = await db.dealerService.create({
    data: {
      ...line,
      invoiceId: invoice.id,
      dealershipId: dealer.id,
      createdBy: ownerId,
      reference: randomUUID(),
      evidence: "Synthetic preview fixture",
    },
  });
  await db.dealerInvoiceLine.create({
    data: { ...line, serviceId: service.id, invoiceId: invoice.id, amountCents: 126000 },
  });
  const requestId = randomUUID();
  const old = {
    id: "in_browseroriginal",
    customer: "cus_browseroriginal",
    status: "open",
    currency: "usd",
    amount_due: 126000,
    amount_paid: 0,
    amount_remaining: 126000,
    hosted_invoice_url: "https://invoice.stripe.com/i/in_browseroriginal",
    metadata: { quick_pass_invoice_id: invoice.id, quick_pass_payment_request_id: requestId },
    status_transitions: { paid_at: null },
  };
  await db.dealerInvoicePaymentLink.create({
    data: {
      invoiceId: invoice.id,
      requestId,
      state: "OPEN",
      stripeInvoiceId: old.id,
      stripeCustomerId: old.customer,
      hostedUrl: old.hosted_invoice_url,
      amountCents: 126000,
    },
  });
  await writeFile(
    path.join(directory, "manual-payment-provider.json"),
    JSON.stringify({
      fixture: { invoiceId: invoice.id, dueDate, number, token, oldId: old.id, name },
      stripe: { [old.id]: old },
    }),
    { mode: 0o600 },
  );
}
