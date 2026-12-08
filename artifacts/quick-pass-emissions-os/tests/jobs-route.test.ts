import { afterEach, describe, expect, it, vi } from "vitest";
const run = vi.hoisted(() => vi.fn(async () => ({ generated: 0, runId: "test" })));
const brief = vi.hoisted(() => vi.fn(async () => ({ status: "not-due" })));
vi.mock("@/modules/tasks/jobs", () => ({ runJobs: run }));
vi.mock("@/modules/georgia-brief/service", () => ({ runWeeklyBriefJob: brief }));
// One fixture workspace; per-business job routing is covered by workspace-isolation-database.test.ts.
vi.mock("@/lib/tenancy/scope", () => ({
  forEachBusiness: async (work: () => Promise<unknown>) => [
    { businessId: "quick-pass", stationId: null, result: await work() },
  ],
}));
import { POST } from "../src/app/api/jobs/route";
const previous = process.env.CRON_SECRET;
afterEach(() => {
  if (previous === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = previous;
  run.mockClear();
  brief.mockClear();
});
describe("Scheduled endpoint authentication", () => {
  it("rejects absent configuration and invalid bearer credentials", async () => {
    delete process.env.CRON_SECRET;
    expect(
      (await POST(new Request("https://example.test/api/jobs", { method: "POST" }))).status,
    ).toBe(401);
    process.env.CRON_SECRET = "a".repeat(32);
    for (const value of ["Bearer invalid", `Bearer ${"ü".repeat(32)}`, `Bearer ${"b".repeat(32)}`])
      expect(
        (
          await POST(
            new Request("https://example.test/api/jobs", {
              method: "POST",
              headers: { authorization: value },
            }),
          )
        ).status,
      ).toBe(401);
    expect(run).not.toHaveBeenCalled();
    expect(brief).not.toHaveBeenCalled();
  });
  it("executes only with the configured bearer token", async () => {
    process.env.CRON_SECRET = "a".repeat(32);
    expect(
      (
        await POST(
          new Request("https://example.test/api/jobs", {
            method: "POST",
            headers: { authorization: `Bearer ${process.env.CRON_SECRET}` },
          }),
        )
      ).status,
    ).toBe(200);
    expect(run).toHaveBeenCalledOnce();
    expect(brief).toHaveBeenCalledOnce();
  });
});
