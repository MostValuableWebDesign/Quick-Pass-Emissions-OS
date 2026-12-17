import { describe, expect, it } from "vitest";
import {
  invoiceBillingEmail,
  InvoiceBillingEmailRequired,
} from "@/modules/finance/invoice-billing-email";

describe("Stripe invoice billing email", () => {
  const dealership = { email: "current@example.test", contacts: [] };
  it("prefers a saved invoice billing contact and normalizes its address", () => {
    expect(
      invoiceBillingEmail(
        {
          contacts: [
            { name: "Sales", email: "sales@example.test", purpose: "Sales" },
            {
              name: "Billing",
              email: " BILLING@EXAMPLE.TEST ",
              purpose: "Invoice payments",
            },
          ],
        },
        dealership,
      ),
    ).toBe("billing@example.test");
  });
  it("uses the current dealership contact regardless of its responsibility label", () => {
    expect(
      invoiceBillingEmail(
        {
          contacts: [
            {
              name: "Old contact",
              email: "old@example.test",
              purpose: "Billing",
            },
          ],
        },
        {
          email: "office@example.test",
          contacts: [
            { email: "primary@example.test", purpose: "Dealership contact" },
          ],
        },
      ),
    ).toBe("primary@example.test");
  });
  it("falls back to current dealership information on older invoices", () => {
    expect(invoiceBillingEmail({ legacy: true }, dealership)).toBe(
      "current@example.test",
    );
    expect(
      invoiceBillingEmail(
        {},
        {
          email: "",
          contacts: [{ email: "accounts@example.test", purpose: "Billing" }],
        },
      ),
    ).toBe("accounts@example.test");
  });
  it("skips invalid candidates but never substitutes the Quick Pass sender email", () => {
    expect(
      invoiceBillingEmail(
        {
          contacts: [{ name: "Invalid", email: "not an email" }],
        },
        dealership,
      ),
    ).toBe("current@example.test");
    expect(() => invoiceBillingEmail({}, { email: "", contacts: [] })).toThrow(
      InvoiceBillingEmailRequired,
    );
  });
});
