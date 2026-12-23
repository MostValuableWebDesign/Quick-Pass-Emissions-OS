import { currentOperation } from "@/lib/tenancy/operation";
import { INVOICE_DUE_DAYS_AFTER_ISSUE } from "../finance/invoice-math";
import { effective } from "./contract";

// Only an authenticated membership transaction supplies editions. Existing
// contracts keep their rates/tax until explicitly superseded for that partner.
export function billingAt(day: string, dealerId?: string) {
  const config = currentOperation()?.configuration;
  if (!config) return null;
  const business = effective(config.rows, "billing", null, day);
  const contract = dealerId
    ? effective(config.rows, "dealer", null, day, dealerId)
    : null;
  const profile = effective(config.rows, "profile", null, day);
  return {
    business,
    contract,
    profile,
    managed: config.businessId === "quick-pass",
  };
}
export function invoiceTerms(
  day: string,
  dealer: {
    id: string;
    termsDays: number | null;
    defaultRateCents: number | null;
    taxBps: number | null;
    termsReference: string | null;
  },
) {
  const c = billingAt(day, dealer.id);
  const defaults =
    dealer.termsReference?.startsWith("Workspace default · ") === true;
  const override = c?.contract ?? (defaults ? c?.business : null);
  // Preserve the 15-day issue policy on the managed account, including legacy
  // contracts, until its owner has specifically chosen a new dated rule.
  const termsDays =
    override?.value.termsDays ??
    (c?.managed ? c.business?.value.termsDays : c ? dealer.termsDays : null) ??
    INVOICE_DUE_DAYS_AFTER_ISSUE;
  return {
    termsDays,
    taxBps: override?.value.taxBps ?? dealer.taxBps,
    unitCents: override?.value.unitCents ?? dealer.defaultRateCents,
    evidence: c
      ? {
          issueOffsetDays: termsDays,
          businessPolicy: c.business?.row.id ?? null,
          contractPolicy: c.contract?.row.id ?? null,
          issuerRevision: c.profile?.row.id ?? null,
          issuer: c.profile?.value ?? null,
        }
      : undefined,
  };
}
