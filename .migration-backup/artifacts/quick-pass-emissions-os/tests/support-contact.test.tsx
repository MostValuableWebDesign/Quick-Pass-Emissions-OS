import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ProviderPhoneContacts } from "../src/components/support-contact";

describe("provider phone contacts", () => {
  it("shows the labeled customer-service main number before the billing alternate", () => {
    const markup = renderToStaticMarkup(
      createElement(ProviderPhoneContacts, {
        primaryLabel: "Customer Service",
        primaryPhone: "800 695-4377",
        alternateLabel: "Billing",
        alternatePhone: "800-526-9574",
      }),
    );

    const customerServiceIndex = markup.indexOf("Customer Service");
    const customerServicePhoneIndex = markup.indexOf("Call · 800 695-4377");
    const billingIndex = markup.indexOf("Billing");
    const billingPhoneIndex = markup.indexOf("Call · 800-526-9574");
    expect(customerServiceIndex).toBeGreaterThanOrEqual(0);
    expect(customerServicePhoneIndex).toBeGreaterThan(customerServiceIndex);
    expect(billingIndex).toBeGreaterThan(customerServicePhoneIndex);
    expect(billingPhoneIndex).toBeGreaterThan(billingIndex);
    expect(markup).toContain('href="tel:8006954377"');
    expect(markup).toContain('href="tel:8005269574"');
  });
});
