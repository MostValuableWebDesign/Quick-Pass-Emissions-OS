import type { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { addDays, businessDate } from "../src/lib/time";

export async function billingBrowserFixtures(db: PrismaClient, ownerId: string) {
  const date = businessDate();
  const dealer = await db.dealership.create({
    data: {
      code: randomUUID(),
      name: "Billing fixture Account",
      billingAddress: "100 Synthetic Street, Atlanta, GA 30303",
      email: "billing@example.test",
      termsDays: 15,
      defaultRateCents: 1500,
      taxBps: 0,
      termsReference: "Synthetic authorized fixture terms",
      termsAuthorizedBy: ownerId,
      termsAuthorizedAt: new Date(),
      contacts: {
        create: {
          name: "Fixture Billing",
          email: "billing@example.test",
          phone: "",
          purpose: "Billing",
          source: "Synthetic fixture",
        },
      },
    },
  });
  const empty = await db.dealership.create({
    data: {
      code: randomUUID(),
      name: "Billing fixture Empty",
      billingAddress: "200 Synthetic Street",
    },
  });
  const unconfigured = await db.dealership.create({
    data: {
      code: randomUUID(),
      name: "Billing fixture Missing terms",
      billingAddress: "300 Synthetic Street",
    },
  });
  await db.dealerService.createMany({
    data: Array.from({ length: 105 }, (_, n) => ({
      dealershipId: dealer.id,
      date: addDays(date, -1),
      description: `Synthetic inspection ${String(n + 1).padStart(3, "0")}`,
      quantity: 1,
      unitCents: 1500,
      reference: randomUUID(),
      evidence: "Synthetic browser fixture only",
      createdBy: ownerId,
    })),
  });
  await db.dealerService.create({
    data: {
      dealershipId: unconfigured.id,
      date,
      description: "Synthetic missing-terms service",
      quantity: 1,
      unitCents: 1500,
      reference: randomUUID(),
      evidence: "Synthetic fixture only",
      createdBy: ownerId,
    },
  });
  const snapshot = {
    name: dealer.name,
    code: dealer.code,
    billingAddress: dealer.billingAddress,
    phone: "",
    termsDays: 15,
    termsReference: dealer.termsReference!,
    contacts: [
      { name: "Fixture Billing", email: "billing@example.test", phone: "", purpose: "Billing" },
    ],
  };
  const year = date.slice(0, 4);
  await db.dealerInvoice.createMany({
    data: Array.from({ length: 110 }, (_, n) => ({
      dealershipId: dealer.id,
      number: `QP-${year}-${String(n + 1).padStart(4, "0")}`,
      issueDate: addDays(date, -120),
      dueDate: addDays(date, -105),
      state: "DRAFT" as const,
      subtotalCents: 1500,
      taxCents: 0,
      totalCents: 1500,
      taxBps: 0,
      snapshot,
      createdBy: ownerId,
      notes: "Synthetic history fixture",
      createdAt: new Date(Date.now() - n * 1000),
    })),
  });
  const archived = await db.dealerInvoice.create({
    data: {
      dealershipId: dealer.id,
      number: `QP-${year}-0111`,
      issueDate: date,
      dueDate: addDays(date, 15),
      subtotalCents: 1500,
      taxCents: 0,
      totalCents: 1500,
      taxBps: 0,
      snapshot,
      createdBy: ownerId,
      archivedAt: new Date(),
      notes: "Synthetic archive fixture",
    },
  });
  return {
    dealerId: dealer.id,
    emptyId: empty.id,
    missingTermsId: unconfigured.id,
    archivedId: archived.id,
    date,
  };
}
