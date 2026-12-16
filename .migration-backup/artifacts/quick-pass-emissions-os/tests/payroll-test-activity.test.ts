import { describe, expect, it, vi } from "vitest";
import type { Tx } from "../src/modules/phase2";
import { employeeTestActivity } from "../src/modules/payroll/test-activity";

describe("physical inspection attendance evidence", () => {
  it("counts free-only inspections without making them commission-eligible cars", async () => {
    const count = {
      id: "count",
      employeeId: "employee",
      count: 0,
      version: 1,
      approvedAt: new Date(),
    };
    const tx = {
      stationReconciliation: {
        findMany: vi.fn().mockResolvedValue([
          {
            dailyEmissionId: count.id,
            countVersion: 0,
            evidence: [
              { employeeId: "employee", eligible: false },
              { employeeId: "other", eligible: true },
            ],
          },
        ]),
      },
    } as unknown as Tx;
    const activity = await employeeTestActivity(tx, [count]);
    expect(activity.get(count.id)).toBe(1);
    expect(count.count).toBe(0);
  });

  it("rejects stale reconciliation evidence after count corrections", async () => {
    const count = {
      id: "count",
      employeeId: "employee",
      count: 0,
      version: 3,
      approvedAt: new Date(),
    };
    const tx = {
      stationReconciliation: {
        findMany: vi.fn().mockResolvedValue([
          {
            dailyEmissionId: count.id,
            countVersion: 0,
            evidence: [{ employeeId: "employee" }],
          },
        ]),
      },
    } as unknown as Tx;
    expect((await employeeTestActivity(tx, [count])).get(count.id)).toBe(0);
  });
});
