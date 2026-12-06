import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  BUSINESS_CREATION_GUARD_SQL,
  BUSINESS_CREATION_TRIGGER_SQL,
  GUARD_FUNCTION_SQL,
  GUARD_TRIGGERS_SQL,
} from "../src/lib/tenancy/guard";
import { BUSINESS_WIDE_MODELS, CERTIFICATE_MODELS } from "../src/lib/tenancy/extension";
import {
  allNavItems,
  isBusinessWidePath,
  isCertificatePath,
  navForRole,
} from "../src/lib/navigation";

const migration = readFileSync(
  path.join(__dirname, "../prisma/migrations/202612070001_workspace_hardening/migration.sql"),
  "utf8",
);

describe("workspace hardening guard", () => {
  it("installs the same guard SQL from the migration and the backfill", () => {
    for (const sql of [
      GUARD_FUNCTION_SQL,
      GUARD_TRIGGERS_SQL,
      BUSINESS_CREATION_GUARD_SQL,
      BUSINESS_CREATION_TRIGGER_SQL,
    ])
      expect(migration).toContain(sql);
  });

  it("keeps existing managers' access when the column is added", () => {
    expect(migration).toContain(`"businessWideAccess" BOOLEAN NOT NULL DEFAULT true`);
  });

  it("assigns unowned rows only while exactly one business exists", () => {
    expect(GUARD_FUNCTION_SQL).toContain("CASE WHEN count(*) = 1 THEN min(id) END");
    expect(GUARD_FUNCTION_SQL).toContain("Records cannot move between businesses");
    expect(GUARD_FUNCTION_SQL).toContain("Cross-business reference refused");
  });
});

describe("business-wide records", () => {
  it("covers invoices, payroll, finance and marketing models", () => {
    for (const model of [
      "DealerInvoice",
      "DealerPayment",
      "PayrollDraft",
      "PayArrangement",
      "FinanceEntry",
      "MarketingCampaign",
    ])
      expect(BUSINESS_WIDE_MODELS.has(model)).toBe(true);
    // Station operations stay available to every manager.
    for (const model of ["StationAuthorization", "CertificateStock", "TaskInstance"])
      expect(BUSINESS_WIDE_MODELS.has(model)).toBe(false);
  });

  it("hides business-wide menu entries only for managers without the grant", () => {
    const restricted = allNavItems("ADMIN").filter((i) => isBusinessWidePath(i.href));
    expect(restricted.length).toBeGreaterThan(0);
    const hidden = navForRole("ADMIN", { businessWide: false }).flatMap((s) =>
      s.items.flatMap((i) => [i, ...(i.children ?? [])]),
    );
    expect(hidden.some((i) => isBusinessWidePath(i.href))).toBe(false);
    expect(hidden.some((i) => i.href === "/dashboard")).toBe(true);
    expect(navForRole("ADMIN")).toEqual(navForRole("ADMIN", { businessWide: true }));
  });
});

describe("certificate records", () => {
  it("stay separate from the business-wide grant", () => {
    for (const model of CERTIFICATE_MODELS) expect(BUSINESS_WIDE_MODELS.has(model)).toBe(false);
    expect(CERTIFICATE_MODELS.has("CertificateStock")).toBe(true);
    expect(CERTIFICATE_MODELS.has("CertificatePurchase")).toBe(true);
  });

  it("hides the Certificates menu entry only without the certificate station", () => {
    const flat = (options: Parameters<typeof navForRole>[1]) =>
      navForRole("ADMIN", options).flatMap((s) =>
        s.items.flatMap((i) => [i, ...(i.children ?? [])]),
      );
    expect(flat({ businessWide: false }).some((i) => isCertificatePath(i.href))).toBe(true);
    const hidden = flat({ businessWide: false, certificates: false });
    expect(hidden.some((i) => isCertificatePath(i.href))).toBe(false);
    expect(hidden.some((i) => i.href === "/dashboard")).toBe(true);
  });
});
