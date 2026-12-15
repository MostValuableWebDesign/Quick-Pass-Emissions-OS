import { describe, expect, it } from "vitest";
import { businessDate } from "@/lib/time";
import { receivable } from "@/modules/finance/rules";
import {
  automationHourReached,
  accountStanding,
  agingIndex,
  collectionPaused,
  currentStage,
  defaultPolicy,
  policySchema,
} from "@/modules/collections/rules";

describe("collections dates and credit policy", () => {
  it("ages a partial payment from the due date in the configured timezone", () => {
    const now = new Date("2026-12-15T06:59:00Z");
    const invoice = {
      state: "SENT",
      issueDate: "2026-11-30",
      dueDate: "2026-12-14",
      voidDate: null,
      totalCents: 126000,
    };
    const payment = [{ date: "2026-12-01", amountCents: 123000 }];
    expect(receivable(invoice, payment, businessDate(now, "America/Los_Angeles"))).toMatchObject({
      status: "Partially paid",
      remainingCents: 3000,
      days: 0,
    });
    expect(receivable(invoice, payment, businessDate(now, "America/New_York"))).toMatchObject({
      status: "Partially paid · Overdue",
      remainingCents: 3000,
      days: 1,
    });
    expect([0, 1, 7, 8, 14, 15, 30, 31, 60, 61].map(agingIndex)).toEqual([
      0, 1, 1, 2, 2, 3, 3, 4, 4, 5,
    ]);
  });
  it("catches up one current stage and suppresses historical stages on activation", () => {
    expect(
      currentStage(defaultPolicy, "2026-12-01", "2026-12-17", new Date("2026-11-01"))?.name,
    ).toBe("URGENT");
    expect(
      currentStage(defaultPolicy, "2026-12-01", "2026-12-17", new Date("2026-12-17")),
    ).toBeNull();
    const changed = {
      ...defaultPolicy,
      stages: defaultPolicy.stages.map((stage) =>
        stage.name === "URGENT" ? { ...stage, enabled: false } : stage,
      ),
    };
    expect(currentStage(changed, "2026-12-01", "2026-12-17", new Date("2026-11-01"))?.name).toBe(
      "SECOND",
    );
  });
  it("uses the local hour across daylight saving and rejects fractional hours", () => {
    const policy = policySchema.parse({ hour: 9, timeZone: "America/Los_Angeles" });
    expect(automationHourReached(policy, "2026-03-08", new Date("2026-03-08T15:59:00Z"))).toBe(
      false,
    );
    expect(automationHourReached(policy, "2026-03-08", new Date("2026-03-08T16:00:00Z"))).toBe(
      true,
    );
    expect(policySchema.safeParse({ hour: 9.5 }).success).toBe(false);
  });
  it("preserves manual holds after payment and optionally restores automatic holds", () => {
    expect(accountStanding(defaultPolicy, null, 30, 100)).toBe("DELINQUENT");
    expect(accountStanding(defaultPolicy, { manualHold: true, standing: "HOLD" }, 0, 0)).toBe(
      "HOLD",
    );
    expect(accountStanding({ ...defaultPolicy, automaticHold: true }, null, 30, 100)).toBe("HOLD");
    expect(
      accountStanding(
        { ...defaultPolicy, automaticHold: true },
        { manualHold: false, standing: "HOLD" },
        0,
        0,
      ),
    ).toBe("GOOD");
    expect(
      accountStanding(
        { ...defaultPolicy, automaticHold: true, restoreAutomaticHold: false },
        { manualHold: false, standing: "HOLD" },
        0,
        0,
      ),
    ).toBe("HOLD");
    expect(
      collectionPaused(
        { promisedDate: "2026-12-14", paused: false, pauseUntilPromise: true },
        "2026-12-13",
      ),
    ).toBe(true);
    expect(
      collectionPaused(
        { promisedDate: "2026-12-14", paused: false, pauseUntilPromise: true },
        "2026-12-14",
      ),
    ).toBe(false);
  });
});
