import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ overview: vi.fn() }));
vi.mock("@/modules/finance/monthly-billing", () => ({ monthlyBillingOverview: mocks.overview }));
vi.mock("@/app/monthly-billing-actions", () => ({
  saveMonthlyBilling: vi.fn(),
  checkMonthlyBilling: vi.fn(),
}));
vi.mock("@/components/action-form", () => ({
  ActionForm: ({ children, submit }: { children: ReactNode; submit: string }) =>
    createElement("form", {}, children, createElement("button", {}, submit)),
}));
import { MonthlyBilling } from "@/components/monthly-billing";

describe("monthly billing controls", () => {
  beforeEach(() => mocks.overview.mockResolvedValue({ schedule: null }));
  it("shows owner activation with a start month, while clearly preserving manual sending", async () => {
    const html = renderToStaticMarkup(await MonthlyBilling({ actorId: "owner", owner: true }));
    expect(html).toContain("Save billing settings");
    expect(html).not.toContain("Pause monthly drafts");
    expect(html).toContain("Calendar-month billing");
    expect(html).toContain('name="firstMonth"');
    expect(html).toContain('name="version" value="-1"');
    expect(html).toContain("You review and send each invoice");
    expect(html).toContain("A persistent scheduler must run the invoice job");
    expect(mocks.overview).toHaveBeenCalledWith("owner");
  });
  it("shows the next service month, preparation date and retry action for enabled schedules", async () => {
    mocks.overview.mockResolvedValue({
      schedule: {
        enabled: true,
        nextMonth: "2026-12",
        version: 3,
        lastCheckedAt: new Date("2026-12-01T15:00:00Z"),
        lastError: "Fixture Motors needs reviewed terms.",
      },
    });
    const html = renderToStaticMarkup(await MonthlyBilling({ actorId: "owner", owner: true }));
    expect(html).toContain("December 2026");
    expect(html).toContain("2027-01-04");
    expect(html).toContain("Prepare due drafts");
    expect(html).not.toContain("Pause monthly drafts");
    expect(html).toContain('name="version" value="3"');
    expect(html).toContain('role="alert"');
    expect(html).not.toContain('name="firstMonth"');
  });
  it("does not offer owner-only controls to managers", async () => {
    const html = renderToStaticMarkup(await MonthlyBilling({ actorId: "manager", owner: false }));
    expect(html).not.toContain("<form");
    expect(html).not.toContain("Save billing settings");
  });
});
