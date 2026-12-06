import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const run = vi.hoisted(() => vi.fn());
vi.mock("@/modules/finance/monthly-billing", () => ({ prepareMonthlyInvoiceDrafts: run }));
// One fixture workspace; per-business routing is covered by workspace-isolation-database.test.ts.
vi.mock("@/lib/tenancy/scope", () => ({
  forEachBusiness: async (work: () => Promise<unknown>) => [
    { businessId: "quick-pass", stationId: null, result: await work() },
  ],
}));
import { POST } from "@/app/api/jobs/monthly-invoices/route";

describe("monthly draft-only scheduler endpoint", () => {
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", "fixture-secret-".repeat(4));
    run.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());
  const request = (token = "fixture-secret-".repeat(4)) =>
    new Request("https://example.test/api/jobs/monthly-invoices", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
  it("rejects missing or incorrect credentials without running anything", async () => {
    expect((await POST(request("incorrect"))).status).toBe(401);
    vi.stubEnv("CRON_SECRET", "");
    expect((await POST(request())).status).toBe(401);
    expect(run).not.toHaveBeenCalled();
  });
  it("runs only draft preparation and reports partial failures as failures", async () => {
    run.mockResolvedValue({ status: "checked", prepared: 2, failed: 0 });
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ prepared: 2 });
    expect(run).toHaveBeenCalledTimes(1);
    run.mockResolvedValue({ status: "needs-attention", prepared: 1, failed: 1 });
    expect((await POST(request())).status).toBe(500);
  });
});
