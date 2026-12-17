import { describe, expect, it } from "vitest";
import { QUICK_PASS_BUSINESS_ID } from "@/modules/setup/branding";
import { automaticCollectionPaymentLinkReady } from "@/modules/collections/payment-link-policy";

describe("automatic collection payment-link policy", () => {
  it("requires a live link for every Quick Pass invoice", () => {
    expect(
      automaticCollectionPaymentLinkReady(QUICK_PASS_BUSINESS_ID, []),
    ).toBe(false);
    expect(
      automaticCollectionPaymentLinkReady(QUICK_PASS_BUSINESS_ID, [
        { paymentUrl: "https://app.example.test/pay/one" },
        {},
      ]),
    ).toBe(false);
    expect(
      automaticCollectionPaymentLinkReady(QUICK_PASS_BUSINESS_ID, [
        { paymentUrl: "https://app.example.test/pay/one" },
      ]),
    ).toBe(true);
  });

  it("keeps the existing PDF fallback for other businesses", () => {
    expect(
      automaticCollectionPaymentLinkReady("another-business", [
        { paymentUrl: undefined },
      ]),
    ).toBe(true);
  });
});
