import { allowed, effective, type Edition, type Grant } from "./contract";

// Never convert a plan change into a zero commission. Match the existing
// requirement to split periods at compensation changes before generating pay.
export function periodCommission(
  rows: Edition[],
  period: { startDate: string; endDate: string },
  initial: boolean,
  decisions: Grant[],
) {
  for (const row of rows) {
    if (
      row.section !== "features" ||
      row.effectiveDate <= period.startDate ||
      row.effectiveDate > period.endDate
    )
      continue;
    if (
      effective(rows, "features", null, row.effectiveDate)?.value
        .commissions !== initial
    )
      throw Error("Split the pay period at the commission policy change.");
  }
  if (
    initial &&
    decisions.some((g) => g.kind === "feature") &&
    !allowed(decisions, "feature", "commissions")
  )
    throw Error(
      "A required commission feature is unavailable. Verify access before calculating pay.",
    );
  return initial;
}
