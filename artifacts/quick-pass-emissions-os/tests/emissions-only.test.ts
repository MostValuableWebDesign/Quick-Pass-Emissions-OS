import { describe, expect, it } from "vitest";
import { GET, POST } from "../src/app/api/chemical-monitoring/route";
import { POST as ingest } from "../src/app/api/integrations/proteus/events/route";
import { isEmissionsAsset, retiredWashPath } from "../src/lib/product-scope";
import { areas, operationsScheduleInput } from "../src/modules/manager/rules";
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
    for (const path of ["/carwash", "/carwash/old", "/chemicals?tab=monitor", "/rentals/old"])
      expect(retiredWashPath(path)).toBe(true);
    for (const path of ["/emissions", "/carwash-other", "/certificates", "/maintenance"])
      expect(retiredWashPath(path)).toBe(false);
  });
  it("removes wash choices from new duties and active reports", () => {
    expect(areas).not.toContain("SELF_SERVICE_WASH");
    expect(areas).not.toContain("DETAIL_RENTALS");
    expect(areas).toContain("TAG_RENEWAL");
    expect(operationalDatasets).not.toContain("chemicals");
    expect(operationalDatasets).not.toContain("rental-charges");
  });
  it("decodes historical schedules without exposing wash-only blocks or changing the saved object", () => {
    const block = {
      id: "old-wash",
      title: "Wash check",
      weekdays: [1],
      start: "08:00",
      end: "08:30",
      area: "SELF_SERVICE_WASH",
      priority: "NORMAL",
      description: "",
    };
    const saved = {
      kind: "OPERATIONS_MANAGER_WEEK",
      revision: 2,
      timezone: "America/New_York",
      blocks: [block],
    };
    expect(operationsScheduleInput.parse(saved).blocks).toEqual([]);
    expect(saved.blocks).toEqual([block]);
  });
  it("projects old mixed-purpose schedule defaults into emissions copy without rewriting their history", () => {
    const block = {
      id: "opening-review",
      title: "Opening review",
      weekdays: [1],
      start: "08:00",
      end: "08:30",
      area: "GENERAL",
      priority: "NORMAL",
      description:
        "Review staffing, analyzer and kiosk availability, cameras, certificate balance, wash chemicals, leaks and bay condition.",
    };
    const saved = {
      kind: "OPERATIONS_MANAGER_WEEK",
      revision: 2,
      timezone: "America/New_York",
      blocks: [block],
    };
    const current = operationsScheduleInput.parse(saved);
    expect(current.blocks[0].description).toContain("tag-renewal kiosk");
    expect(current.blocks[0].description).not.toContain("wash");
    expect(saved.blocks[0].description).toContain("wash chemicals");
    expect(current.blocks[0].start).toBe("08:00");
  });
});
