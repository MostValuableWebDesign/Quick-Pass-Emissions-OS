import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const overviewMock = vi.hoisted(() => ({ employeePayOverview: vi.fn() }));
vi.mock("../src/modules/payroll/overview", () => overviewMock);

const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith("_test"))
    throw new Error("Test database must end in _test.");
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

(enabled ? describe : describe.skip)("weekly payroll report PostgreSQL", () => {
  let db: PrismaClient;
  let reports: typeof import("../src/modules/payroll/weekly-report");
  let ownerId: string;
  let managerId: string;

  beforeAll(async () => {
    db = (await import("../src/lib/db")).db;
    reports = await import("../src/modules/payroll/weekly-report");
  });

  beforeEach(async () => {
    await db.$executeRawUnsafe(
      'TRUNCATE "PayrollWeeklyReportDelivery","PayrollWeeklyReport","AuditLog","User" CASCADE',
    );
    ownerId = (
      await db.user.create({
        data: { name: "Payroll owner", email: `${randomUUID()}@example.test`, role: "OWNER" },
      })
    ).id;
    managerId = (
      await db.user.create({
        data: { name: "Payroll manager", email: `${randomUUID()}@example.test`, role: "ADMIN" },
      })
    ).id;
    overviewMock.employeePayOverview.mockReset().mockResolvedValue({
      employeesPaging: { page: 1, pageSize: 15, total: 1, totalPages: 1 },
      employees: [
        {
          id: "employee-1",
          name: "Fixture employee",
          presence: {
            selected: {
              present: 1,
              absent: 0,
              unconfirmed: 5,
              base: 1500,
              commission: 100,
              total: 1600,
              complete: false,
            },
            days: [
              {
                date: "2026-11-30",
                status: "PRESENT",
                source: "Testing activity",
                tests: 1,
                shopCars: 51,
                base: 1500,
                commission: 100,
                total: 1600,
              },
            ],
          },
        },
      ],
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("saves an immutable owner-only report once for the completed week without sending email", async () => {
    const now = new Date("2026-12-07T12:00:00.000Z");
    const first = await reports.generateLatestPayrollReport(ownerId, now);
    const second = await reports.generateLatestPayrollReport(ownerId, now);
    expect(second.id).toBe(first.id);
    expect(first).toMatchObject({
      weekStart: "2026-11-30",
      weekEnd: "2026-12-06",
      source: "MANUAL",
      generatedBy: ownerId,
    });
    expect(overviewMock.employeePayOverview).toHaveBeenCalledTimes(1);
    expect(await db.payrollWeeklyReport.count()).toBe(1);
    expect(await db.payrollWeeklyReportDelivery.count()).toBe(0);
    await expect(reports.weeklyPayrollReports(managerId)).rejects.toThrow("permission");
    await expect(reports.generateLatestPayrollReport(managerId, now)).rejects.toThrow("permission");
  });

  it("creates the Sunday snapshot after the Eastern cutoff without scheduling an email", async () => {
    const result = await reports.generateScheduledPayrollReport(
      new Date("2026-12-06T23:30:00.000Z"),
    );
    expect(result).toMatchObject({
      generated: true,
      weekStart: "2026-11-30",
    });
    expect(await db.payrollWeeklyReportDelivery.count()).toBe(0);
  });

  it("sends only after an owner requests it and safely retries the same PDF", async () => {
    const now = new Date("2026-12-07T12:00:00.000Z");
    const report = await reports.generateLatestPayrollReport(ownerId, now);
    vi.stubEnv("RESEND_API_KEY", "private-fixture-key");
    vi.stubEnv("OWNER_SUMMARY_FROM_EMAIL", "reports@example.test");
    vi.stubEnv("OWNER_SUMMARY_APP_URL", "https://app.example.test");
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response("retry", { status: 503 }))
      .mockResolvedValueOnce(Response.json({ id: "provider-accepted" }));
    vi.stubGlobal("fetch", fetch);

    expect(await db.payrollWeeklyReportDelivery.count()).toBe(0);
    expect(await reports.requestWeeklyPayrollReportEmail(ownerId, report.id, now)).toBe("failed");
    expect(await db.payrollWeeklyReportDelivery.count()).toBe(1);
    expect(await reports.requestWeeklyPayrollReportEmail(ownerId, report.id, now)).toBe("accepted");
    expect(await reports.requestWeeklyPayrollReportEmail(ownerId, report.id, now)).toBe(
      "already-sent",
    );
    expect(fetch).toHaveBeenCalledTimes(2);
    const [first, second] = fetch.mock.calls.map((call) => call[1]);
    expect(first.headers["Idempotency-Key"]).toBe(second.headers["Idempotency-Key"]);
    expect(JSON.parse(second.body).attachments[0].filename).toBe(
      "Quick-Pass-Payroll-2026-11-30.pdf",
    );
    expect(await db.payrollWeeklyReportDelivery.findFirst()).toMatchObject({
      status: "ACCEPTED",
      providerId: "provider-accepted",
    });
  });
});
