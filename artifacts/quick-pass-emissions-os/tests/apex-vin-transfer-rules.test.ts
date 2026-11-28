import { describe, expect, it } from "vitest";
import { parseApexVinManifest } from "../src/modules/finance/apex-vin-transfer";

const entries = [
  {
    date: "2026-09-23",
    certificate: "KM888214",
    testNumber: "81399850757",
    vin: "1M8GDM9AXKP042788",
  },
  {
    date: "2026-10-29",
    certificate: "KN175413",
    testNumber: "19904535611",
    vin: "1M8GDM9AXKP042789",
  },
  {
    date: "2026-11-12",
    certificate: "KN310812",
    testNumber: "51214691861",
    vin: "1M8GDM9AXKP042790",
  },
];

const manifest = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    format: "quick-pass-apex-vin-transfer",
    version: 1,
    dealership: "Apex Motors",
    invoiceNumber: "QP-2026-0006",
    entries,
    ...overrides,
  });

describe("Apex VIN transfer manifest", () => {
  it("accepts only the three approved Apex reports", () => {
    expect(parseApexVinManifest(manifest()).entries).toHaveLength(3);
  });

  it("rejects other invoices, changed reports, duplicate rows, and malformed VINs", () => {
    expect(() => parseApexVinManifest(manifest({ invoiceNumber: "QP-2026-0007" }))).toThrow();
    expect(() =>
      parseApexVinManifest(
        manifest({
          entries: entries.map((entry, index) =>
            index === 0 ? { ...entry, testNumber: "81399850758" } : entry,
          ),
        }),
      ),
    ).toThrow("outside the approved Apex transfer");
    expect(() =>
      parseApexVinManifest(manifest({ entries: [entries[0], entries[0], entries[2]] })),
    ).toThrow("repeats a VIR report");
    expect(() =>
      parseApexVinManifest(
        manifest({
          entries: entries.map((entry, index) =>
            index === 0 ? { ...entry, vin: "not a VIN" } : entry,
          ),
        }),
      ),
    ).toThrow();
  });

  it("rejects oversized or malformed JSON", () => {
    expect(() => parseApexVinManifest("x".repeat(20_001))).toThrow(
      "Choose the provided Apex VIN transfer file",
    );
    expect(() => parseApexVinManifest("{")).toThrow("The transfer file is not valid JSON");
  });
});
