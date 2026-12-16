import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  invoices: vi.fn(),
  payments: vi.fn(),
}));
vi.mock("@/modules/collections/accounts", () => ({
  collectionBusinessDate: async () => "2026-12-15",
}));
vi.mock("@/lib/access", () => ({ currentUser: async () => ({ id: "fixture-owner" }) }));
vi.mock("@/modules/finance/service", () => ({
  invoiceOverview: mocks.invoices,
  paymentOverview: mocks.payments,
}));
vi.mock("@/modules/finance/invoice-builder", () => ({ billingDealershipOptions: async () => [] }));
vi.mock("@/components/record-link", () => ({
  RecordLink: ({ href, children }: { href: string; children: ReactNode }) =>
    createElement("a", { href }, children),
}));
vi.mock("@/components/phase3", () => ({
  DemoNotice: () => null,
  Money: ({ cents }: { cents: number }) => createElement("span", { "data-cents": cents }, cents),
}));
vi.mock("@/components/shared", () => ({
  PageHeader: ({ title, children }: { title: string; children?: ReactNode }) =>
    createElement("header", null, createElement("h1", null, title), children),
  Empty: ({ title, text }: { title: string; text: string }) =>
    createElement("div", null, title, text),
}));
vi.mock("@/components/action-form", () => ({
  Field: ({ label, children }: { label: string; children: ReactNode }) =>
    createElement("label", null, label, children),
}));
vi.mock("@/components/ui/button", () => ({
  Button: ({ children }: { children: ReactNode }) => createElement("button", null, children),
}));
import Invoices from "@/app/(app)/invoices/page";

describe("dealership billing views", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.invoices.mockResolvedValue({ invoices: [], demo: false });
    mocks.payments.mockResolvedValue({
      demo: false,
      payments: [
        {
          id: "payment",
          invoiceId: "invoice",
          invoice: {
            number: "INV-1",
            totalCents: 126000,
            payments: [{ amountCents: 123000 }],
            dealership: { name: "Fixture Motors" },
          },
          date: "2026-01-15",
          reference: "RECEIPT-1",
          amountCents: 10000,
          reversesId: null,
          reversal: { id: "reversal" },
        },
        {
          id: "reversal",
          invoiceId: "invoice",
          invoice: {
            number: "INV-1",
            totalCents: 126000,
            payments: [{ amountCents: 123000 }],
            dealership: { name: "Fixture Motors" },
          },
          date: "2026-01-16",
          reference: "REV-1",
          amountCents: 10000,
          reversesId: "payment",
          reversal: null,
        },
      ],
    });
  });

  it("opens searchable payment history and represents reversals separately", async () => {
    const page = await Invoices({
      searchParams: Promise.resolve({ view: "payments", q: "Fixture" }),
    });
    const html = renderToStaticMarkup(page);
    expect(mocks.payments).toHaveBeenCalledWith(
      "fixture-owner",
      "Fixture",
      expect.objectContaining({ page: 1 }),
    );
    expect(mocks.invoices).not.toHaveBeenCalled();
    expect(html).toContain("<h1>Payments</h1>");
    expect(html).toContain('name="view" value="payments"');
    expect(html).toContain('href="/invoices/invoice#payments"');
    expect(html).toContain("Reversed");
    expect(html).toContain("Reversal");
    expect(html).toContain('data-cents="-10000"');
    expect(html).toContain('data-cents="3000"');
    expect(html).toContain("Apply");
  });

  it("keeps the existing invoice view as the default", async () => {
    const html = renderToStaticMarkup(
      await Invoices({ searchParams: Promise.resolve({ q: "dealer" }) }),
    );
    expect(mocks.invoices).toHaveBeenCalledWith(
      "fixture-owner",
      "dealer",
      "active",
      expect.objectContaining({ page: 1 }),
    );
    expect(mocks.payments).not.toHaveBeenCalled();
    expect(html).toContain("<h1>Invoices</h1>");
    expect(html).not.toContain('name="view"');
    expect(html).not.toContain('<option value="VOIDED">');
  });

  it("keeps voided invoices in their own history view", async () => {
    const html = renderToStaticMarkup(
      await Invoices({ searchParams: Promise.resolve({ view: "voided", q: "Fixture" }) }),
    );
    expect(mocks.invoices).toHaveBeenCalledWith(
      "fixture-owner",
      "Fixture",
      "voided",
      expect.objectContaining({ page: 1 }),
    );
    expect(html).toContain("<h1>Voided invoices</h1>");
    expect(html).toContain('name="view" value="voided"');
    expect(html).not.toContain('name="status"');
  });

  it("shows the archived invoice view and preserves its search", async () => {
    const page = await Invoices({
      searchParams: Promise.resolve({ view: "archived", q: "Fixture" }),
    });
    const html = renderToStaticMarkup(page);
    expect(mocks.invoices).toHaveBeenCalledWith(
      "fixture-owner",
      "Fixture",
      "archived",
      expect.objectContaining({ page: 1 }),
    );
    expect(html).toContain("Archived invoices");
    expect(html).toContain('name="view" value="archived"');
    expect(html).toContain('href="/invoices?view=archived&amp;q=Fixture"');
  });

  it("does not offer a bulk update for existing invoice dates", async () => {
    const html = renderToStaticMarkup(await Invoices({ searchParams: Promise.resolve({}) }));
    expect(html).not.toContain("Update existing invoice due dates");
    expect(html).not.toContain("Recalculate due dates");
  });
});
