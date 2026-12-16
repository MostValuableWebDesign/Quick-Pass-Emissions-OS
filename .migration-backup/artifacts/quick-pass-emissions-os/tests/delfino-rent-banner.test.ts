import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DelfinoRentBanner } from "../src/components/delfino-rent-banner";

vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard" }));
vi.mock("@/app/delfino-rent-actions", () => ({
  clearDelfinoRentReminderAction: async () => ({ ok: true, message: "" }),
  readDelfinoRentReminderAction: async () => ({
    month: "2026-12",
    date: "2026-12-01",
    pendingCount: 1,
    nextRefreshAt: "2026-12-02T05:00:00.000Z",
  }),
}));

describe("Delfino rent alert", () => {
  it("renders as a shared payroll-style alert with separate reminder and payment behavior", () => {
    const html = renderToStaticMarkup(
      createElement(DelfinoRentBanner, {
        initial: {
          month: "2026-12",
          date: "2026-12-01",
          pendingCount: 1,
          nextRefreshAt: "2026-12-02T05:00:00.000Z",
        },
      }),
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('data-testid="banner-delfino-rent"');
    expect(html).toContain("Collect Delfino’s rent");
    expect(html).toContain("Due Dec 1, 2026");
    expect(html).not.toContain("Open rentals");
    expect(html).not.toContain('href="/rentals"');
    expect(html).toContain("Mark collected");
    expect(html).toContain('name="month" value="2026-12"');
    expect(html).toContain("it does not record a payment");
    expect(html).toContain("payday-banner");
  });
});
