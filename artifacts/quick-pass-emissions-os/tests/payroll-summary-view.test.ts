import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PayrollSummary } from "../src/components/payroll-summary";

vi.mock("../src/components/record-link", () => ({
  RecordLink: ({ href, children }: { href: string; children: ReactNode }) =>
    createElement("a", { href }, children),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

type Dashboard = Parameters<typeof PayrollSummary>[0]["data"];
function fixture(): Dashboard {
  const paging = { total: 1, totalPages: 1, page: 1, pageSize: 15 };
  return {
    filter: {
      date: "2026-10-12",
      start: "2026-10-12",
      end: "2026-10-12",
      weekStart: 1,
      employeesPage: 1,
      historyPage: 1,
      periodsPage: 1,
    },
    week: { start: "2026-10-12", end: "2026-10-18" },
    selection: { start: "2026-10-12", end: "2026-10-12", range: false },
    syncedAt: null,
    payday: "2026-10-19",
    presenceCorrections: [],
    employeesPaging: paging,
    historyPaging: paging,
    periodsPaging: paging,
    excludedPayrollEmployees: 0,
    employees: [
      {
        id: "employee-fixture",
        name: "Sample employee",
        jobRole: "Inspector",
        active: true,
        payrollExcluded: false,
        payHistory: [],
        presence: {
          days: [],
          selected: {
            present: 1,
            absent: 0,
            closed: 0,
            base: 23000,
            commission: 4500,
            total: 27500,
            complete: true,
          },
          weekly: {
            present: 2,
            absent: 1,
            closed: 1,
            base: 46000,
            commission: 9000,
            total: 55000,
            complete: false,
          },
        },
        arrangement: {
          id: "pay-fixture",
          createdAt: new Date("2026-10-12T12:00:00Z"),
          effectiveDate: "2026-10-01",
          createdBy: "owner-fixture",
          businessId: "quick-pass",
          employeeId: "employee-fixture",
          kind: "WEEKLY",
          amountCents: 115000,
          scheduledDaysPerWeek: 5,
          scheduledMinutesPerDay: 600,
          reason: "Fixture",
        },
        policy: null,
        rate: {
          eligible: true,
          rateCents: 100,
          threshold: 50,
          attribution: "SHOP_WIDE_APPROVED_DAILY",
        },
        rangeCommission: {
          daily: 4500,
          weekly: 4500,
          average: 4500,
          approvedDays: 1,
          pendingDays: 0,
          missingPolicies: 0,
        },
        approvedPayroll: {
          id: "line-fixture",
          totalCents: 119500,
          employeeId: "employee-fixture",
          draftId: "draft-fixture",
          businessId: "quick-pass",
          employeeName: "Sample employee",
          baseCents: 115000,
          commissionCents: 4500,
          snapshot: {},
          draft: {
            period: {
              id: "period-fixture",
              label: "Previously approved payroll",
              startDate: "2026-10-05",
              endDate: "2026-10-11",
            },
          },
        },
        base: { daily: 23000, weekly: 115000 },
        commission: {
          daily: 4500,
          weekly: 9000,
          average: 4500,
          recordedDays: 2,
          missingDays: 1,
        },
      },
    ],
    history: [],
    periods: [],
  };
}

const render = (data: Dashboard, canDownload = true) =>
  renderToStaticMarkup(
    createElement(PayrollSummary, {
      data,
      href: (key, page) => `/payroll?${key}=${page}`,
      canDownload,
      paydayWeekday: 1,
    }),
  );

describe("informational employee pay overview", () => {
  it("shows employee pay and commission without approval or configuration controls", () => {
    const html = render(fixture());
    expect(html).toContain("Sample employee");
    expect(html).toContain("$230.00");
    expect(html).toContain("$45.00");
    expect(html).toContain("$90.00");
    expect(html).toContain("$550.00");
    expect(html).toContain("1 worked");
    expect(html).not.toMatch(/unconfirmed/i);
    expect(html).toContain("2026-10-19");
    expect(html).toContain('name="start"');
    expect(html).toContain('name="mode" value="single"');
    expect(html).toContain("Download PDF");
    expect(html).toContain('formAction="/payroll/pdf"');
    expect(html).toContain('form="payroll-date-filter"');
    expect(html).toContain('class="card-heading"><h2>Employee pay overview</h2><button');
    expect(html).not.toContain("3 employees · Page 1 of 1 · 15 per page");
    expect(html).not.toContain("15 per page");
    expect(html.indexOf('class="payroll-calendar-selection"')).toBeGreaterThan(
      html.indexOf('class="payroll-calendar"'),
    );
    expect(html).not.toContain("payroll-calendar-download");
    expect(html).not.toContain("Any employee testing activity");
    expect(html).not.toContain("Approved historical totals and exports remain unchanged.");
    expect(html).not.toContain("Fixture</small>");
    expect(html).toContain("$1.00 / shop car above 50 per day");
    expect(html).not.toMatch(/approv|configur|authoriz|Adjust pay|percentage|Latest.*payroll/i);
    expect(html).not.toContain("<select");
    expect(html).toContain("Daily attendance");
    expect(html.match(/<th>/g)).toHaveLength(5);
  });

  it("keeps missing amounts unavailable instead of inventing zero pay", () => {
    const data = fixture();
    data.employees[0].base = { daily: null, weekly: null };
    data.employees[0].presence.selected = {
      present: 0,
      absent: 0,
      closed: 0,
      base: null,
      commission: null,
      total: null,
      complete: false,
    };
    data.employees[0].presence.weekly = { ...data.employees[0].presence.selected };
    data.employees[0].commission = {
      daily: null,
      weekly: null,
      average: null,
      recordedDays: 0,
      missingDays: 1,
    };
    const html = render(data);
    expect(html).toContain("Unavailable");
    expect(html).not.toContain("$0.00");
    expect(html).not.toMatch(/approv|configur|authoriz/i);
    expect(html).not.toContain("Across 0 recorded days");
  });

  it("shows a neutral empty state", () => {
    const data = fixture();
    data.employees = [];
    expect(render(data)).toContain("No active employees to display.");
    expect(render(data)).not.toMatch(/configur|authoriz/i);
  });
  it("only offers the payroll PDF to the owner", () => {
    expect(render(fixture(), false)).not.toContain("Download PDF");
  });
  it("keeps employee page navigation while hiding the count summary", () => {
    const data = fixture();
    data.employeesPaging = { total: 20, totalPages: 2, page: 1, pageSize: 15 };
    const html = render(data);
    expect(html).toContain("Next employees");
    expect(html).not.toContain("15 per page");
    expect(html).not.toContain("Page 1 of 2");
  });
  it("omits inactive employees from the overview without changing their stored record", () => {
    const data = fixture();
    data.employees.push({
      ...data.employees[0],
      id: "inactive-clinton",
      name: "Clinton",
      active: false,
    });
    const html = render(data);
    expect(html).toContain("Sample employee");
    expect(html).not.toContain("inactive-clinton");
    expect(html).not.toContain(">Clinton</a>");
  });

  it("omits payroll-excluded employees from every overview date without rewriting their records", () => {
    const data = fixture();
    data.employees[0].payrollExcluded = true;
    data.excludedPayrollEmployees = 1;
    const html = render(data);
    expect(html).not.toContain("Sample employee");
    expect(html).not.toContain("1 employee is excluded from payroll.");
    expect(html).toContain("All active employees are excluded from payroll.");
    expect(html).not.toContain("Daily attendance");
  });
});
