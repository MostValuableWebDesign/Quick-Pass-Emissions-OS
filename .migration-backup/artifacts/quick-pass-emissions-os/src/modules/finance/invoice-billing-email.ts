import { z } from "zod";
import { BusinessError } from "../phase4";
import { invoiceSnapshotSchema } from "./invoice-document";

export class InvoiceBillingEmailRequired extends BusinessError {
  constructor() {
    super("Add a valid billing email to this dealership before opening its Stripe payment page.");
  }
}

/** Never invent a customer email or substitute the issuer's email for missing dealer details. */
export function invoiceBillingEmail(
  snapshot: unknown,
  dealership: { email: string; contacts: { email: string; purpose: string }[] },
) {
  const saved = invoiceSnapshotSchema.pick({ contacts: true }).safeParse(snapshot);
  const prioritized = (contacts: { email: string; purpose: string }[]) =>
    [...contacts].sort(
      (a, b) =>
        Number(/billing|invoice|account/i.test(b.purpose)) -
        Number(/billing|invoice|account/i.test(a.purpose)),
    );
  const candidates = [
    ...(saved.success ? prioritized(saved.data.contacts).map((contact) => contact.email) : []),
    dealership.email,
    ...prioritized(dealership.contacts).map((contact) => contact.email),
  ];
  for (const candidate of candidates) {
    const parsed = z.email().max(254).safeParse(candidate.trim().toLowerCase());
    if (parsed.success) return parsed.data;
  }
  throw new InvoiceBillingEmailRequired();
}
