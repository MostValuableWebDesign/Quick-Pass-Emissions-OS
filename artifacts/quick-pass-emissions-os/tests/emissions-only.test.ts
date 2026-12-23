import { describe, expect, it } from "vitest";
import { GET, POST } from "../src/app/api/chemical-monitoring/route";
import { POST as ingest } from "../src/app/api/integrations/proteus/events/route";
import { isEmissionsAsset, retiredWashPath } from "../src/lib/product-scope";
import { categories } from "../src/modules/finance/service";
import { category } from "../src/modules/support/rules";
import { areas } from "../src/modules/manager/rules";
import { operationalDatasets } from "../src/modules/automation/reports";

describe("Emissions-only product boundaries", () => {
  it("retires monitoring and ingestion endpoints before reading credentials or event bodies", async () => {
    for (const endpoint of [GET, POST, ingest]) {
      const response = endpoint();
      expect(response.status).toBe(410);
      expect((await response.json()).dashboard).toBe("/dashboard");
    }
  });
  it("retains analyzers, tag-renewal kiosks and shared property assets, not wash targets", () => {
    for (const category of ["ANALYZER", "KIOSK", "PROPERTY", "OTHER"])
      expect(isEmissionsAsset({ bayId: null, category })).toBe(true);
    for (const category of ["PUMP", "HOSE", "BRUSH", "NOZZLE", "DISPENSER", "DRAIN_PIT"])
      expect(isEmissionsAsset({ bayId: null, category })).toBe(false);
    expect(isEmissionsAsset({ bayId: "historical-bay", category: "OTHER" })).toBe(false);
  });
  it("recognizes retired links without matching lookalike emissions URLs", () => {
    for (const path of [
      "/carwash",
      "/carwash/old",
      "/chemicals?tab=monitor",
      "/rentals/old",
      "/bay-rentals",
      "/detailing",
    ])
      expect(retiredWashPath(path)).toBe(true);
    for (const path of ["/emissions", "/carwash-other", "/certificates", "/maintenance"])
      expect(retiredWashPath(path)).toBe(false);
  });
  it("removes wash choices from new duties and active reports", () => {
    expect(categories).not.toContain("CARWASH");
    expect(categories).not.toContain("DETAILING");
    expect(categories).toContain("PAYROLL");
    expect(category.safeParse("Carwash Equipment Service").success).toBe(false);
    expect(category.safeParse("Analyzer Service & Technical Support").success).toBe(true);
    expect(areas).not.toContain("SELF_SERVICE_WASH");
    expect(areas).not.toContain("DETAIL_RENTALS");
    expect(areas).toContain("TAG_RENEWAL");
    expect(operationalDatasets).not.toContain("chemicals");
    expect(operationalDatasets).not.toContain("rental-charges");
  });
});
