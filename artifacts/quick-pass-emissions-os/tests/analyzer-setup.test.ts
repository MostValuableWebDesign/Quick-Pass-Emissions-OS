import { describe, expect, it } from "vitest";
import { parseAnalyzerSetupForm } from "@/modules/setup/analyzers";
import {
  ANALYZER_MANUFACTURER_OTHER,
  ANALYZER_MANUFACTURER_UNKNOWN,
  ANALYZER_MODEL_OTHER,
  ANALYZER_MODEL_UNKNOWN,
  GCAF_MANUFACTURER_LIST,
  analyzerManufacturerByKey,
} from "@/modules/support/analyzer-catalog";

function formWithRow(
  stationId: string,
  values: {
    manufacturer: string;
    model: string;
    manufacturerOther?: string;
    modelOther?: string;
    serial?: string;
  },
) {
  const form = new FormData();
  form.set(`analyzer-${stationId}-count`, "1");
  form.set(`analyzer-${stationId}-0-id`, "");
  form.set(`analyzer-${stationId}-0-manufacturer`, values.manufacturer);
  form.set(`analyzer-${stationId}-0-manufacturer-other`, values.manufacturerOther ?? "");
  form.set(`analyzer-${stationId}-0-model`, values.model);
  form.set(`analyzer-${stationId}-0-model-other`, values.modelOther ?? "");
  form.set(`analyzer-${stationId}-0-serial`, values.serial ?? "");
  return form;
}

describe("Georgia analyzer setup", () => {
  it("saves multiple manufacturer/model selections per station using the verified catalog", () => {
    const stationId = "station-1";
    const form = new FormData();
    form.set(`analyzer-${stationId}-count`, "2");
    for (const [index, row] of [
      { manufacturer: "WEP", model: "EIS_6000", serial: "EIS-001" },
      { manufacturer: "OPUS_ESP", model: "SYSTEM1_GEN3", serial: "" },
    ].entries()) {
      form.set(`analyzer-${stationId}-${index}-id`, "");
      form.set(`analyzer-${stationId}-${index}-manufacturer`, row.manufacturer);
      form.set(`analyzer-${stationId}-${index}-manufacturer-other`, "");
      form.set(`analyzer-${stationId}-${index}-model`, row.model);
      form.set(`analyzer-${stationId}-${index}-model-other`, "");
      form.set(`analyzer-${stationId}-${index}-serial`, row.serial);
    }

    const [result] = parseAnalyzerSetupForm(form, [stationId]);
    expect(
      result.entries.map(({ manufacturerName, model, serial }) => [
        manufacturerName,
        model,
        serial,
      ]),
    ).toEqual([
      ["Worldwide Environmental Products", "EIS 6000", "EIS-001"],
      ["Opus Inspection (ESP)", "System1 Gen3", ""],
    ]);
    expect(analyzerManufacturerByKey("WEP")?.support.phone).toBe("877-832-7664");
    expect(GCAF_MANUFACTURER_LIST.updated).toBe("August 2025");
  });

  it("allows explicit unknowns and manually entered equipment details without guessing", () => {
    const unknown = parseAnalyzerSetupForm(
      formWithRow("station-unknown", {
        manufacturer: ANALYZER_MANUFACTURER_UNKNOWN,
        model: ANALYZER_MODEL_UNKNOWN,
      }),
      ["station-unknown"],
    );
    expect(unknown[0].entries[0].manufacturerName).toBe("Not sure");
    expect(unknown[0].entries[0].model).toBe("Not sure");

    const other = parseAnalyzerSetupForm(
      formWithRow("station-other", {
        manufacturer: ANALYZER_MANUFACTURER_OTHER,
        manufacturerOther: "Regional Analyzer Co.",
        model: ANALYZER_MODEL_OTHER,
        modelOther: "Model Q",
      }),
      ["station-other"],
    );
    expect(other[0].entries[0].manufacturerName).toBe("Regional Analyzer Co.");
    expect(other[0].entries[0].model).toBe("Model Q");
  });

  it("rejects missing manufacturer/model details and cross-manufacturer model choices", () => {
    expect(() =>
      parseAnalyzerSetupForm(formWithRow("station-empty", { manufacturer: "", model: "" }), [
        "station-empty",
      ]),
    ).toThrow();
    expect(() =>
      parseAnalyzerSetupForm(
        formWithRow("station-mismatch", {
          manufacturer: "WEP",
          model: "SYSTEM1_GEN3",
        }),
        ["station-mismatch"],
      ),
    ).toThrow();
  });
});
