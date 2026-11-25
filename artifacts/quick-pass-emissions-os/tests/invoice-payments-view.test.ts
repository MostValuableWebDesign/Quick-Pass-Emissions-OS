import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  invoices: vi.fn(),
  payments: vi.fn(),
  dueDateCount: vi.fn(),
}));
vi.mock("@/lib/access", () => ({ currentUser: async () => ({ id: "fixture-owner" }) }));
vi.mock("@/modules/finance/service", () => ({
  invoiceOverview: mocks.invoices,
  paymentOverview: mocks.payments,
  sentInvoiceDueDateBackfillCount: mocks.dueDateCount,
}));
vi.mock("@/app/phase4-actions", () => ({
  recalculateSentInvoiceDueDates: vi.fn(),
}));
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
}));
vi.mock("@/components/action-form", () => ({
  Field: ({ label, children }: { label: string; children: ReactNode }) =>
    createElement("label", null, label, children),
  ActionForm: ({ submit }: { submit: string }) =>
    createElement("form", null, createElement("button", null, submit)),
}));
vi.mock("@/components/ui/button", () => ({
  Button: ({ children }: { children: ReactNode }) => createElement("button", null, children),
}));
import Invoices from "@/app/(app)/invoices/page";

describe("dealership billing views", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.invoices.mockResolvedValue({ invoices: [], demo: false });
    mocks.dueDateCount.mockResolvedValue(0);
    mocks.payments.mockResolvedValue({
      demo: false,
      payments: [
        {
          id: "payment",
          invoiceId: "invoice",
          invoice: { number: "INV-1", dealership: { name: "Fixture Motors" } },
          date: "2026-01-15",
          reference: "RECEIPT-1",
          amountCents: 10000,
          reversesId: null,
          reversal: { id: "reversal" },
        },
        {
          id: "reversal",
          invoiceId: "invoice",
          invoice: { number: "INV-1", dealership: { name: "Fixture Motors" } },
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
    expect(mocks.payments).toHaveBeenCalledWith("fixture-owner", "Fixture");
    expect(mocks.invoices).not.toHaveBeenCalled();
    expect(html).toContain("Dealership payments");
    expect(html).toContain('name="view" value="payments"');
    expect(html).toContain('href="/invoices/invoice"');
    expect(html).toContain("Reversed");
    expect(html).toContain("Reversal");
    expect(html).toContain('data-cents="-10000"');
    expect(html).toContain("Search payments");
  });

  it("keeps the existing invoice view as the default", async () => {
    const html = renderToStaticMarkup(
      await Invoices({ searchParams: Promise.resolve({ q: "dealer" }) }),
    );
    expect(mocks.invoices).toHaveBeenCalledWith("fixture-owner", "dealer", "active");
    expect(mocks.payments).not.toHaveBeenCalled();
    expect(html).toContain("Dealership invoices");
    expect(html).not.toContain('name="view"');
  });

  it("shows the archived invoice view and preserves its search", async () => {
    const page = await Invoices({
      searchParams: Promise.resolve({ view: "archived", q: "Fixture" }),
    });
    const html = renderToStaticMarkup(page);
    expect(mocks.invoices).toHaveBeenCalledWith("fixture-owner", "Fixture", "archived");
    expect(html).toContain("Archived invoices");
    expect(html).toContain('name="view" value="archived"');
    expect(html).toContain('href="/invoices?view=archived&amp;q=Fixture"');
  });

  it("offers recalculation only when sent invoice dates need correcting", async () => {
    mocks.dueDateCount.mockResolvedValue(1);
    const html = renderToStaticMarkup(
      await Invoices({ searchParams: Promise.resolve({}) }),
    );
    expect(html).toContain("Recalculate 1 due date");
    expect(html).toContain("Stripe voids the original invoice");
    expect(html).toContain("No email or payment is sent.");
  });
});
