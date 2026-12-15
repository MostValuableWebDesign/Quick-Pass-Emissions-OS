import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const provider = vi.hoisted(() => ({ proxy: vi.fn() }));
vi.mock("@replit/connectors-sdk", () => ({
  ReplitConnectors: class {
    proxy = provider.proxy;
  },
}));
import { stripeApi, StripeCustomerEmailRequiredError } from "@/modules/finance/stripe-api";

describe("safe Stripe provider diagnostics", () => {
  beforeEach(() => vi.stubEnv("STRIPE_CONNECTION_ID", "conn_live_fixture"));
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });
  it("pins requests to the configured connection rather than the default account", async () => {
    provider.proxy.mockResolvedValue(Response.json({ id: "in_fixture" }));
    await stripeApi("/v1/invoices/in_fixture", "GET");
    expect(provider.proxy).toHaveBeenLastCalledWith(
      "stripe",
      "/v1/invoices/in_fixture",
      expect.objectContaining({ connectionId: "conn_live_fixture", method: "GET" }),
    );
  });
  it("fails closed without a configured connection", async () => {
    vi.stubEnv("STRIPE_CONNECTION_ID", "");
    provider.proxy.mockClear();
    await expect(stripeApi("/v1/invoices", "POST")).rejects.toThrow(
      "Stripe connection is not configured",
    );
    expect(provider.proxy).not.toHaveBeenCalled();
  });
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
  it("classifies only the definite missing-customer-email invoice rejection", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    provider.proxy.mockImplementation(async () =>
      Response.json(
        {
          error: {
            type: "invalid_request_error",
            message:
              "The customer needs a valid email when `collection_method=send_invoice`. (Sandbox context)",
          },
        },
        { status: 400 },
      ),
    );
    await expect(stripeApi("/v1/invoices", "POST")).rejects.toBeInstanceOf(
      StripeCustomerEmailRequiredError,
    );
    await expect(stripeApi("/v1/customers", "POST")).rejects.not.toBeInstanceOf(
      StripeCustomerEmailRequiredError,
    );
  });
});
