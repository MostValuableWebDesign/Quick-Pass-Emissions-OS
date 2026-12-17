import { describe, expect, it } from "vitest";
import {
  cancellationRetryReason,
  reviewerCancellationFailure,
} from "@/modules/collections/cancellation-policy";
import { paymentLinkRequiredFailure } from "@/modules/collections/payment-link-policy";

describe("Quick Pass collection cancellation policy", () => {
  it("retries after an authorized reviewer cancels the current message", () => {
    expect(cancellationRetryReason(reviewerCancellationFailure, true)).toBe(
      "reviewer-canceled",
    );
    expect(
      cancellationRetryReason(reviewerCancellationFailure, false),
    ).toBeNull();
  });

  it("retries when a missing payment link blocked the message", () => {
    expect(cancellationRetryReason(paymentLinkRequiredFailure, true)).toBe(
      "payment-link-required",
    );
    expect(
      cancellationRetryReason(paymentLinkRequiredFailure, false),
    ).toBeNull();
  });

  it("does not retry a decline or unrelated cancellation", () => {
    expect(
      cancellationRetryReason(
        "Canceled by the Quick Pass email approver.",
        true,
      ),
    ).toBeNull();
    expect(cancellationRetryReason("The balance changed.", true)).toBeNull();
  });
});
