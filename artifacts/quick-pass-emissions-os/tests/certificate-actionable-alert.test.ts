import { describe, expect, it } from "vitest";
import { certificateActionableAlert } from "../src/modules/certificates/actionable-alert";
import type { CertificatePortalStatus } from "../src/modules/certificates/portal-types";

const now = new Date("2026-10-10T13:00:00.000Z");
const current = (balance: number | null, threshold = 86): CertificatePortalStatus => ({
  connected: true,
  station: "GA102539 - QUICK PASS EMISSIONS INC",
  analyzer: "HT111411",
  balance,
  startingBalance: balance,
  checkedAt: balance === null ? null : "2026-10-10T12:58:00.000Z",
  threshold,
});
const noForecast = {
  averageDailyRate: null,
  daysRemaining: null,
  sampleQuantity: 0,
  sampleStart: null,
  sampleEnd: null,
  sampleDays: 0,
};
const twoDays = {
  averageDailyRate: 65,
  daysRemaining: 2,
  sampleQuantity: 130,
  sampleStart: "2026-10-08",
  sampleEnd: "2026-10-10",
  sampleDays: 2,
};

describe("single GCAF certificate action", () => {
  it("does not reorder 130 current certificates against a threshold of 86", () => {
    expect(certificateActionableAlert(current(130), noForecast, "2026-10-10", now)).toBeNull();
  });
  it("warns when a current above-threshold count is forecast to run out inside two days", () => {
    expect(certificateActionableAlert(current(130), twoDays, "2026-10-10", now)).toMatchObject({
      title: "May run out soon",
      href: "/certificates#portal",
      detail: expect.stringContaining(
        "Based on historical GCAF orders: 130 certificates over 2 days",
      ),
    });
  });
  it.each([86, 0])("reorders at the configured threshold, including verified %s", (balance) => {
    expect(certificateActionableAlert(current(balance), twoDays, "2026-10-10", now)).toMatchObject({
      title: "Reorder now",
      severity: balance === 0 ? "critical" : "urgent",
    });
  });
  it("requires a fresh successful balance before reorder or runout alerts", () => {
    const stale = {
      ...current(86),
      checkedAt: "2026-10-10T12:54:59.000Z",
      error: "Refresh failed",
    };
    expect(certificateActionableAlert(stale, twoDays, "2026-10-10", now)).toMatchObject({
      title: "Verify certificate stock",
      detail: expect.stringContaining("Last known balance: 86"),
    });
    expect(certificateActionableAlert(stale, noForecast, "2026-10-10", now)?.title).not.toBe(
      "Reorder now",
    );
  });
  it("never creates station-specific alerts for a disconnected business", () => {
    expect(
      certificateActionableAlert(
        { ...current(0), connected: false, station: null, analyzer: null, balance: null },
        twoDays,
        "2026-10-10",
        now,
      ),
    ).toBeNull();
  });
  it("asks to verify when no successful GCAF count exists and skips incomplete forecasts", () => {
    expect(certificateActionableAlert(current(null), twoDays, "2026-10-10", now)).toMatchObject({
      title: "Verify certificate stock",
      detail: expect.stringContaining("Stock unavailable"),
    });
    expect(certificateActionableAlert(current(130), noForecast, "2026-10-10", now)).toBeNull();
    expect(
      certificateActionableAlert(
        current(130),
        { ...twoDays, sampleStart: null },
        "2026-10-10",
        now,
      ),
    ).toBeNull();
  });
  it("changes from verify stock to current reorder status after a successful refresh", () => {
    const failed = {
      ...current(120),
      checkedAt: "2026-10-10T12:40:00.000Z",
      error: "Refresh failed",
    };
    expect(certificateActionableAlert(failed, twoDays, "2026-10-10", now)?.title).toBe(
      "Verify certificate stock",
    );
    expect(certificateActionableAlert(current(86), twoDays, "2026-10-10", now)?.title).toBe(
      "Reorder now",
    );
  });
});
