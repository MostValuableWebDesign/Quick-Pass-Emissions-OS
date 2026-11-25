import { afterEach, describe, expect, it, vi } from "vitest";
const provider = vi.hoisted(() => ({ proxy: vi.fn() }));
vi.mock("@replit/connectors-sdk", () => ({
  ReplitConnectors: class {
    proxy = provider.proxy;
  },
}));
import { stripeApi } from "@/modules/finance/stripe-api";

describe("safe Stripe provider diagnostics", () => {
  afterEach(() => vi.restoreAllMocks());
  it("logs error identifiers without exposing messages or request details", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    provider.proxy.mockResolvedValue(
      Response.json(
        {
          error: {
            type: "invalid_request_error",
            code: "parameter_invalid",
            param: "customer",
            message: "Private contact billing@example.test could not be used",
          },
        },
        { status: 400, headers: { "request-id": "req_fixture" } },
      ),
    );
    await expect(stripeApi("/v1/invoices", "POST")).rejects.toThrow("Stripe could not confirm");
    expect(log).toHaveBeenCalledWith("Stripe request failed", {
      method: "POST",
      status: 400,
      requestId: "req_fixture",
      type: "invalid_request_error",
      code: "parameter_invalid",
      parameter: "customer",
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain("billing@example.test");
  });
});
