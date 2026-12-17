import { describe, expect, it } from "vitest";
import {
  cancellationRetryReason,
  reviewerCancellationFailure,
  staleApprovalNoticeFailure,
  staleApprovalRetryLimitFailure,
  stalePreviewRetryAlreadyUsed,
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

  it("recalculates a stale approval once, then stops if the fresh preview is stale too", () => {
    expect(
      cancellationRetryReason(
        `${staleApprovalNoticeFailure} A fresh approval will be prepared at the next hourly check.`,
        true,
      ),
    ).toBe("stale-preview");
    expect(
      cancellationRetryReason(staleApprovalRetryLimitFailure, true),
    ).toBeNull();
    expect(
      stalePreviewRetryAlreadyUsed(
        "auto:dealer:2026-12-17:stale-preview:old-mail",
      ),
    ).toBe(true);
    expect(stalePreviewRetryAlreadyUsed("auto:dealer:2026-12-17")).toBe(false);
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
