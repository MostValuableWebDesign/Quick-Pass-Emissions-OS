import { systemDb } from "../src/lib/system-db";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { weeklyPayrollReportPayloadSchema } from "../src/modules/payroll/weekly-report-schema";

const overviewMock = vi.hoisted(() => ({ employeePayOverview: vi.fn() }));
vi.mock("../src/modules/payroll/overview", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/modules/payroll/overview")>();
  return { ...actual, employeePayOverview: overviewMock.employeePayOverview };
});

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
    await systemDb.account.create({
      data: {
        id: randomUUID(),
        accountId: ownerId,
        providerId: "credential",
        userId: ownerId,
        password: "test-password-hash",
      },
    });
    managerId = (
      await db.user.create({
        data: { name: "Payroll manager", email: `${randomUUID()}@example.test`, role: "ADMIN" },
      })
    ).id;
    vi.stubEnv("RESEND_API_KEY", "private-fixture-key");
    vi.stubEnv("OWNER_SUMMARY_FROM_EMAIL", "reports@example.test");
    vi.stubEnv("OWNER_SUMMARY_APP_URL", "https://app.example.test");
    const payee = await db.user.create({
      data: {
        name: "Fixture employee",
        email: `${randomUUID()}@example.test`,
        role: "EMPLOYEE",
        employee: { create: {} },
      },
      include: { employee: true },
    });
    await db.payArrangement.create({
      data: {
        employeeId: payee.employee!.id,
        effectiveDate: "2026-01-01",
        kind: "HOURLY",
        amountCents: 1500,
        reason: "Synthetic weekly pay fixture",
        createdBy: ownerId,
      },
    });
    overviewMock.employeePayOverview.mockReset().mockResolvedValue({
      employeesPaging: { page: 1, pageSize: 15, total: 2, totalPages: 1 },
      employees: [
        {
          id: "employee-1",
          name: "Fixture employee",
          jobRole: "Inspector",
          presence: {
            selected: {
              present: 1,
              absent: 5,
              closed: 1,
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
        {
          id: "manager-1",
          name: "Fixture manager",
          jobRole: "Manager",
          presence: {
            selected: {
              present: 1,
              absent: 5,
              closed: 1,
              base: 4000,
              commission: 0,
              total: 4000,
              complete: true,
            },
            days: [],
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
    expect(first.payload).toMatchObject({
      employeeCount: 1,
      employees: [{ id: "employee-1", name: "Fixture employee" }],
    });
    expect(overviewMock.employeePayOverview).toHaveBeenCalledTimes(1);
    expect(await db.payrollWeeklyReport.count()).toBe(1);
    expect(await db.payrollWeeklyReportDelivery.count()).toBe(0);
    await expect(reports.weeklyPayrollReports(managerId)).rejects.toThrow("permission");
    await expect(reports.generateLatestPayrollReport(managerId, now)).rejects.toThrow("permission");
  });

  it("adds a corrected version without changing or automatically emailing the original", async () => {
    const now = new Date("2026-12-06T11:30:00.000Z");
    const original = await reports.generateLatestPayrollReport(ownerId, now);
    const legacyPayload = weeklyPayrollReportPayloadSchema.parse(
      JSON.parse(JSON.stringify(original.payload)),
    );
    legacyPayload.employees.push({
      id: "manager-1",
      name: "Fixture manager",
      totals: {
        presentDays: 1,
        absentDays: 5,
        unconfirmedDays: 0,
        closedDays: 1,
        testsTotal: 0,
        testsRecordedDays: 0,
        baseCents: 4000,
        commissionCents: 0,
        totalCents: 4000,
        complete: true,
      },
      days: [],
    });
    legacyPayload.employeeCount += 1;
    legacyPayload.recordedGrossCents += 4000;
    await db.payrollWeeklyReport.update({
      where: { id: original.id },
      data: { source: "SCHEDULED", payload: legacyPayload },
    });
    const savedOriginal = await db.payrollWeeklyReport.findUniqueOrThrow({
      where: { id: original.id },
    });

    const corrected = await reports.createCorrectedWeeklyPayrollReport(ownerId, original.id, now);
    expect(corrected).toMatchObject({
      weekStart: original.weekStart,
      weekEnd: original.weekEnd,
      revision: 2,
      source: "CORRECTED",
      correctedFromId: original.id,
    });
    expect(corrected.payload).toMatchObject({
      employeeCount: 1,
      employees: [{ id: "employee-1", name: "Fixture employee" }],
    });
    await expect(reports.weeklyPayrollReportForBanner(ownerId, now)).resolves.toMatchObject({
      id: corrected.id,
    });
    expect(await db.payrollWeeklyReport.findUniqueOrThrow({ where: { id: original.id } })).toEqual(
      savedOriginal,
    );
    expect(await db.payrollWeeklyReportDelivery.count()).toBe(0);

    const duplicateRequest = await reports.createCorrectedWeeklyPayrollReport(
      ownerId,
      original.id,
      now,
    );
    expect(duplicateRequest.id).toBe(corrected.id);
    await reports.generateScheduledPayrollReport(now);
    expect(await db.payrollWeeklyReportDelivery.count()).toBe(0);
    expect(await db.payrollWeeklyReport.count()).toBe(2);
    const history = await reports.weeklyPayrollReports(ownerId);
    expect(history.reports.map(({ revision }) => revision)).toEqual([2, 1]);
    await expect(
      reports.createCorrectedWeeklyPayrollReport(managerId, original.id, now),
    ).rejects.toThrow("permission");
  });

  it("manually generates Sunday's report for the week ending that same Sunday", async () => {
    const sundayBeforeCutoff = new Date("2026-12-06T10:00:00.000Z");
    await expect(
      reports.weeklyPayrollReportForBanner(ownerId, sundayBeforeCutoff),
    ).resolves.toEqual({
      id: null,
      weekStart: "2026-11-30",
      weekEnd: "2026-12-06",
    });
    const report = await reports.generateLatestPayrollReport(ownerId, sundayBeforeCutoff);
    expect(report).toMatchObject({
      weekStart: "2026-11-30",
      weekEnd: "2026-12-06",
      source: "MANUAL",
    });
    await expect(
      reports.weeklyPayrollReportForBanner(ownerId, sundayBeforeCutoff),
    ).resolves.toMatchObject({
      id: report.id,
      weekStart: "2026-11-30",
      weekEnd: "2026-12-06",
    });
  });

  it("queues one weekly email for each activated Owner after the Sunday report is generated", async () => {
    // A custom dispatcher from another fixture disables the default Sunday job.
    await db.workspaceJobSchedule.deleteMany({ where: { kind: "PAYROLL" } });
    const sundayAtCutoff = new Date("2026-12-06T11:30:00.000Z");
    const secondOwner = await db.user.create({
      data: {
        name: "Second payroll owner",
        email: `${randomUUID()}@example.test`,
        role: "OWNER",
      },
    });
    await systemDb.account.create({
      data: {
        id: randomUUID(),
        accountId: secondOwner.id,
        providerId: "credential",
        userId: secondOwner.id,
        password: "test-password-hash",
      },
    });
    const invitedOwner = await db.user.create({
      data: {
        name: "Invited payroll owner",
        email: `${randomUUID()}@example.test`,
        role: "OWNER",
      },
    });
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const result = await reports.generateScheduledPayrollReport(sundayAtCutoff);
    expect(result).toMatchObject({
      generated: true,
      weekStart: "2026-11-30",
      emailCount: 2,
    });
    const deliveries = await db.payrollWeeklyReportDelivery.findMany({
      orderBy: { toEmail: "asc" },
      select: { userId: true, toEmail: true, status: true },
    });
    expect(deliveries).toHaveLength(2);
    expect(deliveries.map(({ userId }) => userId).sort()).toEqual([ownerId, secondOwner.id].sort());
    expect(deliveries.every(({ status }) => status === "PENDING")).toBe(true);
    expect(deliveries.some(({ userId }) => userId === invitedOwner.id)).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    await reports.generateScheduledPayrollReport(sundayAtCutoff);
    expect(await db.payrollWeeklyReportDelivery.count()).toBe(2);
    if (!result.generated) throw new Error("Expected the weekly review to be generated.");
    await expect(reports.weeklyPayrollReportForBanner(ownerId, sundayAtCutoff)).resolves.toEqual({
      id: result.reportId,
      weekStart: "2026-11-30",
      weekEnd: "2026-12-06",
    });
    await expect(
      reports.weeklyPayrollReportForBanner(ownerId, new Date("2026-12-06T10:00:00.000Z")),
    ).resolves.toEqual({
      id: null,
      weekStart: "2026-11-30",
      weekEnd: "2026-12-06",
    });
    await expect(reports.weeklyPayrollReportForBanner(managerId, sundayAtCutoff)).rejects.toThrow(
      "permission",
    );
  });

  it("queues the scheduled report for activated Owners through a custom payroll schedule", async () => {
    const { saveWorkspaceSchedule } = await import("@/modules/schedules/workspace");
    const { dispatchWorkspaceJob } = await import("@/modules/schedules/dispatch-workspace");
    const when = new Date("2026-12-07T11:37Z");
    const schedule = await saveWorkspaceSchedule(
      ownerId,
      {
        kind: "PAYROLL",
        enabled: true,
        time: "06:37",
        weekdays: [1],
        intervalMinutes: 0,
        businessDay: 1,
        version: 0,
      },
      new Date("2026-12-07T11:00Z"),
    );
    try {
      expect(schedule.nextDueAt).toEqual(when);
      expect(await dispatchWorkspaceJob(schedule, new Date("2026-12-07T11:36Z"))).toBeNull();
      const [first, second] = await Promise.all([
        dispatchWorkspaceJob(schedule, when),
        dispatchWorkspaceJob(schedule, when),
      ]);
      expect([first, second].filter(Boolean)).toHaveLength(1);
      expect(await db.payrollWeeklyReport.findFirst()).toMatchObject({
        weekStart: "2026-11-30",
        weekEnd: "2026-12-06",
        source: "SCHEDULED",
      });
      expect(
        await db.payrollWeeklyReportDelivery.findMany({
          include: { report: { select: { weekStart: true, weekEnd: true } } },
        }),
      ).toMatchObject([
        {
          report: { weekStart: "2026-11-30", weekEnd: "2026-12-06" },
          userId: ownerId,
          status: "PENDING",
          toEmail: expect.stringMatching(/@example\.test$/),
        },
      ]);
    } finally {
      await db.workspaceJobSchedule.deleteMany({ where: { kind: "PAYROLL" } });
    }
  }, 20000);

  it("builds an owner-only PDF for selected dates without saving a weekly report", async () => {
    const result = await reports.createSelectedPayrollPdf(
      ownerId,
      { start: "2026-11-30", end: "2026-12-01" },
      new Date("2026-12-01T12:00:00.000Z"),
    );
    expect(result.payload.period).toEqual({ start: "2026-11-30", end: "2026-12-01" });
    expect(overviewMock.employeePayOverview).toHaveBeenCalledWith(
      ownerId,
      expect.objectContaining({
        start: "2026-11-30",
        end: "2026-12-01",
        date: "2026-12-01",
      }),
    );
    expect(await db.payrollWeeklyReport.count()).toBe(0);
    await expect(
      reports.createSelectedPayrollPdf(
        managerId,
        { start: "2026-11-30", end: "2026-12-01" },
        new Date("2026-12-01T12:00:00.000Z"),
      ),
    ).rejects.toThrow("permission");
  });

  it("recalculates saved PDF attendance without changing saved records or sending emails", async () => {
    const report = await reports.generateLatestPayrollReport(
      ownerId,
      new Date("2026-12-07T12:00:00Z"),
    );
    const legacy = JSON.parse(JSON.stringify(report.payload));
    delete legacy.attendanceRule;
    legacy.employees[0].days.push({
      date: "2026-12-01",
      status: "PRESENT",
      source: "Recorded presence",
      tests: null,
      shopCars: 95,
      baseCents: 1500,
      commissionCents: 4500,
      totalCents: 6000,
    });
    await db.payrollWeeklyReport.update({ where: { id: report.id }, data: { payload: legacy } });
    const saved = JSON.stringify(
      await db.payrollWeeklyReport.findUnique({ where: { id: report.id } }),
    );
    const updated = await reports.getWeeklyPayrollReport(ownerId, report.id);
    expect(updated.payload.employees[0].days[1]).toMatchObject({
      status: "ABSENT",
      tests: 0,
      baseCents: 0,
      commissionCents: 0,
      totalCents: 0,
    });
    expect(updated.payload.recordedGrossCents).toBe(1600);
    expect(
      JSON.stringify(await db.payrollWeeklyReport.findUnique({ where: { id: report.id } })),
    ).toBe(saved);
    expect(await db.payrollWeeklyReportDelivery.count()).toBe(0);
    await expect(reports.getWeeklyPayrollReport(managerId, report.id)).rejects.toThrow(
      "permission",
    );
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
