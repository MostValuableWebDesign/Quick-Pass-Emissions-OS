import { z } from "zod";
import {
  ANALYZER_MANUFACTURER_OTHER,
  ANALYZER_MANUFACTURER_UNKNOWN,
  ANALYZER_MODEL_OTHER,
  ANALYZER_MODEL_UNKNOWN,
  analyzerManufacturerByKey,
} from "@/modules/support/analyzer-catalog";

const analyzerEntrySchema = z
  .object({
    id: z.string().trim().max(100).default(""),
    manufacturerKey: z.string().trim().min(1).max(40),
    manufacturerOther: z.string().trim().max(160).default(""),
    modelKey: z.string().trim().min(1).max(40),
    modelOther: z.string().trim().max(160).default(""),
    serial: z.string().trim().max(160).default(""),
  })
  .transform((value) => {
    const manufacturer = analyzerManufacturerByKey(value.manufacturerKey);
    const manufacturerName =
      manufacturer?.label ??
      (value.manufacturerKey === ANALYZER_MANUFACTURER_OTHER
        ? value.manufacturerOther
        : value.manufacturerKey === ANALYZER_MANUFACTURER_UNKNOWN
          ? "Not sure"
          : "");
    const knownModel = manufacturer?.models.find((model) => model.key === value.modelKey);
    const model =
      knownModel?.label ??
      (value.modelKey === ANALYZER_MODEL_OTHER
        ? value.modelOther
        : value.modelKey === ANALYZER_MODEL_UNKNOWN
          ? "Not sure"
          : "");
    return { ...value, manufacturerName, model, manufacturer };
  })
  .refine((value) => !!value.manufacturerName, "Choose a manufacturer or enter its name.")
  .refine((value) => !!value.model, "Choose a model or enter the model from its label.")
  .refine(
    (value) =>
      value.manufacturerKey === ANALYZER_MANUFACTURER_OTHER ||
      value.manufacturerKey === ANALYZER_MANUFACTURER_UNKNOWN ||
      !!value.manufacturer,
    "Choose a listed manufacturer or select Other / not sure.",
  );

export type AnalyzerSetupEntry = z.infer<typeof analyzerEntrySchema>;

export function parseAnalyzerSetupForm(form: FormData, stationIds: string[]) {
  const result: { stationId: string; entries: AnalyzerSetupEntry[] }[] = [];
  for (const stationId of stationIds) {
    const countRaw = form.get(`analyzer-${stationId}-count`);
    const count = z.coerce.number().int().min(1).max(10).parse(countRaw);
    const entries = Array.from({ length: count }, (_, index) =>
      analyzerEntrySchema.parse({
        id: form.get(`analyzer-${stationId}-${index}-id`) ?? "",
        manufacturerKey: form.get(`analyzer-${stationId}-${index}-manufacturer`) ?? "",
        manufacturerOther: form.get(`analyzer-${stationId}-${index}-manufacturer-other`) ?? "",
        modelKey: form.get(`analyzer-${stationId}-${index}-model`) ?? "",
        modelOther: form.get(`analyzer-${stationId}-${index}-model-other`) ?? "",
        serial: form.get(`analyzer-${stationId}-${index}-serial`) ?? "",
      }),
    );
    result.push({ stationId, entries });
  }
  return result;
}
