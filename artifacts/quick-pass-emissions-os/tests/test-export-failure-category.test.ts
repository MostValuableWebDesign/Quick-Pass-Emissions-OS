import { describe, expect, it } from "vitest";
import { BusinessError } from "../src/modules/phase2";
import { testExportFailureCategory } from "../src/modules/station/test-export-gate";

describe("safe station export failure categories", () => {
  it.each([
    ["Station portal is unavailable or timed out. Try later.", "SOURCE_TIMEOUT_OR_UNAVAILABLE"],
    ["Unable to sign in to the station portal. Check the portal credentials.", "SOURCE_SIGN_IN"],
    ["Station portal requires a security check. Sign in manually.", "SOURCE_SECURITY_CHECK"],
    ["Station portal redirected to an unsupported location.", "SOURCE_REDIRECT"],
    [
      "Station portal rejected the request. Try later or sign in manually.",
      "SOURCE_REQUEST_REJECTED",
    ],
    ["Station export totals or dates changed. Refresh to try again.", "SOURCE_REPORT_VERIFICATION"],
  ])("categorizes %s without persisting the original message", (message, category) => {
    expect(testExportFailureCategory(new BusinessError(message))).toBe(category);
  });
  it("does not retain arbitrary exception text", () => {
    expect(testExportFailureCategory(new Error("sensitive provider response"))).toBe(
      "INTERNAL_ERROR",
    );
    expect(testExportFailureCategory(new BusinessError("unknown private input"))).toBe(
      "SOURCE_ERROR",
    );
  });
});
