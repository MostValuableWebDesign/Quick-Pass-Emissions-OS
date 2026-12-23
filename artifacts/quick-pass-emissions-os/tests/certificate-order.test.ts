import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { Role } from "@prisma/client";
import Overview from "../src/app/(app)/overview/page";
import { browserSuite } from "../scripts/e2e-suites.mjs";
import { assertCompleteReport } from "../scripts/e2e-safety.mjs";
import {
  CertificateOrderLink,
  CERTIFICATE_ORDER_URL,
} from "../src/components/certificate-order-link";

vi.mock("next/link", () => ({
  default: (props: ComponentProps<"a">) => createElement("a", props),
}));
vi.mock("@/lib/require-role", () => ({
  requireRole: async () => ({ id: "fixture-owner", role: "OWNER" }),
}));
const redirects = vi.hoisted(() => ({ redirect: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: redirects.redirect }));

describe("manual certificate portal navigation", () => {
  it("redirects the owner-only exceptions landing into Dashboard Needs attention", async () => {
    await Overview();
    expect(redirects.redirect).toHaveBeenCalledWith("/dashboard#attention-heading");
  });
  it("keeps the dedicated four-role browser suite and its completion gate aligned", () => {
    expect(browserSuite({ E2E_CERTIFICATES_ONLY: "1" })).toEqual({
      "certificate-order.spec.ts": 4,
    });
    const report = { stats: { expected: 4, unexpected: 0, skipped: 0, flaky: 0 }, errors: [] };
    expect(() => assertCompleteReport(report, 4)).not.toThrow();
    expect(() => assertCompleteReport(report, 9)).toThrow();
    expect(() =>
      assertCompleteReport({ ...report, stats: { ...report.stats, skipped: 1 } }, 4),
    ).toThrow();
  });
  for (const role of ["OWNER", "ADMIN", "BOOKKEEPER", "EMPLOYEE"] as Role[]) {
    it(`retains inventory and management-alert boundaries for ${role}`, () => {
      const render = (alert: boolean) =>
        renderToStaticMarkup(createElement(CertificateOrderLink, { role, alert }));
      expect(render(false).includes("Order Certificates")).toBe(
        role === "OWNER" || role === "ADMIN",
      );
      expect(render(true).includes("Order Certificates")).toBe(
        role === "OWNER" || role === "ADMIN",
      );
    });
  }
  it("opens the manual portal without an internal purchase-record link", () => {
    const html = renderToStaticMarkup(
      createElement(CertificateOrderLink, { role: "OWNER", alert: true }),
    );
    expect(CERTIFICATE_ORDER_URL).toBe("https://gadashboard.com/Purchasing/Purchasing.aspx");
    expect(html).toContain('href="/certificates#portal"');
    expect(html).toContain("You control sign-in and ordering");
    expect(html).not.toContain('href="/certificates#purchase-history"');
    expect(html).not.toMatch(/<form|<iframe|<script|onclick=|formaction=/i);
  });
  it("removes internal bookkeeping panels and retains historical summaries", () => {
    const component = readFileSync("src/components/certificate-order-link.tsx", "utf8");
    expect(component).not.toMatch(/onClick|window\.open|fetch\(|use server|process\.env|password/i);
    const inventory = readFileSync("src/app/(app)/certificates/page.tsx", "utf8");
    for (const action of [
      "createPurchaseRequest",
      "reviewPurchaseRequest",
      "recordCertificateOrder",
      "receiveCertificatePurchase",
    ])
      expect(inventory).not.toContain(action);
    expect(inventory).not.toContain('id="purchase-history"');
    expect(inventory).not.toContain('id="purchase-request"');
    expect(inventory).not.toContain('id="records"');
    expect(inventory).toContain("CertificateInsights");
    const insights = readFileSync("src/components/certificate-insights.tsx", "utf8");
    expect(insights).toContain("CertificatePortalBrowser");
    const dashboard = readFileSync("src/app/(app)/dashboard/page.tsx", "utf8");
    expect(dashboard).toContain("<CertificateOrderLink role={data.role} compact />");
    expect(dashboard).toContain("Quick actions");
    const overview = readFileSync("src/app/(app)/overview/page.tsx", "utf8");
    expect(overview).toContain('redirect("/dashboard#attention-heading")');
    expect(readFileSync("src/app/(app)/summaries/page.tsx", "utf8")).toContain("/summaries");
  });
});
