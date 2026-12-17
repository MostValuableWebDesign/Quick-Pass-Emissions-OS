import { paymentLinkRequiredFailure } from "./payment-link-policy";

export const reviewerCancellationFailure =
  "Canceled by an authorized reviewer.";

export type CancellationRetryReason =
  "reviewer-canceled" | "payment-link-required";

export function cancellationRetryReason(
  failure: string | null | undefined,
  isQuickPass: boolean,
): CancellationRetryReason | null {
  if (!isQuickPass) return null;
  if (failure === reviewerCancellationFailure) return "reviewer-canceled";
  if (failure?.startsWith(paymentLinkRequiredFailure))
    return "payment-link-required";
  return null;
}
