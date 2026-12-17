import { paymentLinkRequiredFailure } from "./payment-link-policy";

export const reviewerCancellationFailure =
  "Canceled by an authorized reviewer.";
export const staleApprovalNoticeFailure =
  "The balance, recipient, or reminder changed before the approval notice. No dealership email was sent.";
export const staleApprovalRetryLimitFailure =
  "The refreshed reminder changed again before approval. No dealership email was sent. Review the current balance, recipient, and reminder before sending.";
const stalePreviewRequestMarker = ":stale-preview:";

export type CancellationRetryReason =
  "reviewer-canceled" | "payment-link-required" | "stale-preview";

export function cancellationRetryReason(
  failure: string | null | undefined,
  isQuickPass: boolean,
): CancellationRetryReason | null {
  if (!isQuickPass) return null;
  if (failure === reviewerCancellationFailure) return "reviewer-canceled";
  if (failure?.startsWith(paymentLinkRequiredFailure))
    return "payment-link-required";
  if (failure?.startsWith(staleApprovalNoticeFailure)) return "stale-preview";
  return null;
}

export function stalePreviewRetryAlreadyUsed(requestKey: string) {
  return requestKey.includes(stalePreviewRequestMarker);
}
