import { createHash, randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addDays, dueInstant } from "../src/lib/time";
import { fixtureStation, reportFixture } from "./station-fixtures";
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith("_test"))
    throw new Error("Disposable _test database required.");
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}
(enabled ? describe : describe.skip)("Business dashboard isolated PostgreSQL", () => {
  let db: PrismaClient;
  let dashboard: typeof import("../src/modules/dashboard/service").businessDashboard;
  let dashboardSnapshot: typeof import("../src/modules/dashboard/service").dashboardSnapshot;
  let clearRentReminder: typeof import("../src/modules/dashboard/delfino-rent-reminder").clearDelfinoRentReminder;
  let readRentReminder: typeof import("../src/modules/dashboard/delfino-rent-reminder").readDelfinoRentReminder;
  let station: typeof import("../src/modules/station/service");
  let ownerOverview: typeof import("../src/modules/automation/service").ownerOverview;
  let certificatePortal: typeof import("../src/modules/certificates/portal");
  let certificateTypes: typeof import("../src/modules/certificates/portal-types");
  let owner: string, manager: string, staff: string, employee: string;
  const today = "2026-10-10",
    yesterday = addDays(today, -1),
    now = dueInstant(today, "12:00");
  beforeAll(async () => {
    db = (await import("../src/lib/db")).db;
    dashboard = (await import("../src/modules/dashboard/service")).businessDashboard;
    dashboardSnapshot = (await import("../src/modules/dashboard/service")).dashboardSnapshot;
    clearRentReminder = (await import("../src/modules/dashboard/delfino-rent-reminder"))
      .clearDelfinoRentReminder;
    readRentReminder = (await import("../src/modules/dashboard/delfino-rent-reminder"))
      .readDelfinoRentReminder;
    station = await import("../src/modules/station/service");
    ownerOverview = (await import("../src/modules/automation/service")).ownerOverview;
    certificatePortal = await import("../src/modules/certificates/portal");
    certificateTypes = await import("../src/modules/certificates/portal-types");
  });
  beforeEach(async () => {
    await db.$executeRawUnsafe(
      'TRUNCATE "AuditLog","StationReconciliation","StationRevision","StationRecord","StationImport","StationSetting","StationMapping","StationRule","PayrollPeriod","DailyEmission","FinanceEntry","BayRentalAgreement","SummarySchedule","ReminderPolicy","ForecastPolicy","AutomationJob","ActionReminder","User","CarwashBay","ChemicalItem","Dealership","CertificateSetting","CertificateStock","CertificateMovement","BusinessSetting","Closure" CASCADE',
    );
    process.env.GA_STATION_ID = fixtureStation;
    const user = async (role: "OWNER" | "ADMIN" | "EMPLOYEE") =>
      (
        await db.user.create({
          data: { name: `Fixture ${role}`, email: `${randomUUID()}@example.test`, role },
        })
      ).id;
    owner = await user("OWNER");
    manager = await user("ADMIN");
    await saveGcafBalance(130, new Date(now.getTime() - 20_000));
    staff = await user("EMPLOYEE");
    employee = (await db.employee.create({ data: { userId: staff } })).id;
  });
  async function saveGcafBalance(balance: number, checkedAt: Date) {
    const status = certificatePortal;
    const source = certificateTypes;
    await db.auditLog.create({
      data: {
        actorId: owner,
        action: status.CERTIFICATE_BALANCE_ACTION,
        entityId: status.CERTIFICATE_PORTAL_SCOPE,
        details: {
          balance,
          checkedAt: checkedAt.toISOString(),
          station: source.CERTIFICATE_STATION,
          analyzer: source.CERTIFICATE_ANALYZER,
        },
        createdAt: checkedAt,
      },
    });
    await db.auditLog.create({
      data: {
        actorId: owner,
        action: status.CERTIFICATE_THRESHOLD_ACTION,
        entityId: status.CERTIFICATE_PORTAL_SCOPE,
        details: { threshold: 86 },
        createdAt: checkedAt,
      },
    });
    await db.auditLog.create({
      data: {
        actorId: owner,
        action: status.CERTIFICATE_DAILY_START_ACTION,
        entityId: status.CERTIFICATE_PORTAL_SCOPE,
        details: {
          date: today,
          balance,
          checkedAt: checkedAt.toISOString(),
          station: source.CERTIFICATE_STATION,
          analyzer: source.CERTIFICATE_ANALYZER,
        },
        createdAt: checkedAt,
      },
    });
  }
  async function commission(count = 65, approved = true) {
    await db.commissionPolicy.create({
      data: {
        employeeId: employee,
        effectiveDate: yesterday,
        eligible: true,
        threshold: 50,
        rateCents: 100,
        volumeThreshold: 60,
        volumeIncreaseCents: 50,
        attribution: "PERSONAL_APPROVED_DAILY",
        reason: "Fixture",
        createdBy: owner,
      },
    });
    await db.dailyEmission.create({
      data: {
        employeeId: employee,
        date: today,
        count,
        sourceRef: randomUUID(),
        reason: "Fixture",
        createdBy: manager,
        approvedBy: approved ? owner : null,
        approvedAt: approved ? now : null,
      },
    });
  }
  async function invoice(
    name: string,
    dueDate = yesterday,
    issueDate = yesterday,
    approved = true,
  ) {
    const dealer = await db.dealership.create({
      data: { code: randomUUID(), name, billingAddress: "Fixture" },
    });
    return db.dealerInvoice.create({
      data: {
        number: randomUUID(),
        dealershipId: dealer.id,
        issueDate,
        dueDate,
        state: approved ? "APPROVED" : "DRAFT",
        subtotalCents: 10000,
        taxBps: 0,
        taxCents: 0,
        totalCents: 10000,
        snapshot: {},
        notes: "Fixture",
        createdBy: manager,
        approvedBy: approved ? owner : null,
        approvedAt: approved ? now : null,
      },
    });
  }
  async function rental() {
    const bay = await db.carwashBay.create({
      data: { identifier: randomUUID(), type: "SELF_SERVICE", slot: 1 },
    });
    const agreement = await db.bayRentalAgreement.create({
      data: {
        bayId: bay.id,
        tenant: "Fixture tenant",
        contact: "Fixture",
        reference: randomUUID(),
        startDate: addDays(today, -60),
        monthlyCents: 10000,
        dueDay: 1,
        responsibilities: "Fixture",
        authorizedBy: owner,
      },
    });
    return db.rentalCharge.create({
      data: {
        agreementId: agreement.id,
        month: today.slice(0, 7),
        dueDate: yesterday,
        amountCents: 10000,
        snapshot: {},
        createdBy: manager,
      },
    });
  }
  it("keeps missing inputs unknown, renders without station configuration, reads only, and rechecks management access", async () => {
    delete process.env.GA_STATION_ID;
    const before = {
      audits: await db.auditLog.count(),
      reminders: await db.actionReminder.count(),
    };
    const data = await dashboard(manager, now);
    expect(data).toMatchObject({
      today,
      role: "ADMIN",
      tests: { performed: null },
      pay: { grossCents: 0, baseCents: 0, commissionCents: 0 },
      attention: [],
    });
    expect(data.pay.missing).toEqual([]);
    expect({
      audits: await db.auditLog.count(),
      reminders: await db.actionReminder.count(),
    }).toEqual(before);
    await expect(dashboard(staff, now)).rejects.toThrow("permission");
    await db.user.update({ where: { id: manager }, data: { active: false } });
    await expect(dashboard(manager, now)).rejects.toThrow("permission");
    await db.user.update({ where: { id: owner }, data: { role: "EMPLOYEE" } });
    await expect(dashboard(owner, now)).rejects.toThrow("permission");
  });
  it("deduplicates today's imported tests, distinguishes eligibility review and prices only reviewed retail", async () => {
    await station.saveMapping(owner, {
      inspector: "Fixture Inspector",
      employeeId: employee,
      effectiveDate: yesterday,
      reason: "Fixture",
    });
    await station.saveRule(owner, {
      outcome: "Pass",
      effectiveDate: yesterday,
      eligible: true,
      priceCents: 2501,
      reason: "Fixture",
    });
    const body = reportFixture(today, [
      {
        vin: "1SYNTHETIC0000001",
        inspector: "Fixture Inspector",
        certificate: "SYN00001",
        result: "Pass",
        time: "09:00 AM",
      },
      {
        vin: "1SYNTHETIC0000002",
        inspector: "Fixture Inspector",
        certificate: "SYN00002",
        result: "Pass",
        time: "09:01 AM",
      },
    ]);
    await station.importReport(owner, { body, reason: "Fixture" });
    await station.importReport(owner, { body, reason: "Duplicate source" });
    const rows = await db.stationRecord.findMany({ orderBy: { id: "asc" } });
    await station.reviewRecord(owner, {
      recordId: rows[0].id,
      version: rows[0].version,
      disposition: "RETAIL",
      eligibility: "RULE",
      reattribute: true,
      reason: "Fixture",
    });
    const data = await dashboard(manager, now);
    expect(data.tests).toMatchObject({ performed: 2, eligible: 1, awaitingReview: 1 });
    expect(data.revenue.retailEstimate).toBe(2501);
    expect(data.pay.grossCents).toBe(0); // No payroll-attributed employee tests: unpaid.
    await db.stationRecord.update({ where: { id: rows[1].id }, data: { state: "SUPERSEDED" } });
    expect((await dashboard(owner, now)).tests.performed).toBe(1);
  });
  it("uses configured daily equivalents and approved commissions, excluding absent days", async () => {
    await commission();
    await db.payArrangement.create({
      data: {
        employeeId: employee,
        effectiveDate: yesterday,
        kind: "WEEKLY",
        amountCents: 80000,
        scheduledDaysPerWeek: 5,
        reason: "Fixture",
        createdBy: owner,
      },
    });
    let data = await dashboard(owner, now);
    expect(data.pay).toMatchObject({
      baseCents: 16000,
      commissionCents: 1750,
      knownCommissionCents: 1750,
      grossCents: 17750,
    });
    await db.dailyEmission.updateMany({ data: { approvedAt: null, approvedBy: null } });
    data = await dashboard(owner, now);
    expect(data.pay.commissionCents).toBeNull();
    expect(data.pay.knownCommissionCents).toBe(0);
    expect(data.pay.missing[0].missing).toContain("approved test count");
    await db.dailyEmission.updateMany({ data: { count: 0, approvedAt: now, approvedBy: owner } });
    expect((await dashboard(owner, now)).pay.commissionCents).toBe(0);
    await db.dailyEmission.updateMany({ data: { count: 100000 } });
    await db.commissionPolicy.updateMany({ data: { rateCents: 2000000000 } });
    expect((await dashboard(owner, now)).pay.missing[0].missing).toContain(
      "commission calculation exceeds supported range",
    );
  });
  it("uses standard daily equivalents rather than entered hours, preserving frozen daily snapshots", async () => {
    await commission();
    await db.payArrangement.create({
      data: {
        employeeId: employee,
        effectiveDate: yesterday,
        kind: "HOURLY",
        amountCents: 1200,
        scheduledMinutesPerDay: 60,
        reason: "Fixture",
        createdBy: owner,
      },
    });
    const period = await db.payrollPeriod.create({
      data: {
        startDate: today,
        endDate: today,
        label: "Fixture daily evidence",
        createdBy: manager,
      },
    });
    const input = await db.payrollInput.create({
      data: {
        periodId: period.id,
        employeeId: employee,
        minutes: 60,
        emissionsComplete: true,
        reason: "Fixture",
        createdBy: manager,
      },
    });
    expect((await dashboard(owner, now)).pay.baseCents).toBe(1200);
    await db.payrollInput.update({
      where: { id: input.id },
      data: { approvedBy: owner, approvedAt: now },
    });
    expect((await dashboard(owner, now)).pay).toMatchObject({
      baseCents: 1200,
      commissionCents: 1750,
      grossCents: 2950,
    });
    await db.payrollDraft.create({
      data: {
        periodId: period.id,
        revision: 1,
        status: "APPROVED",
        preparedBy: manager,
        reviewedBy: owner,
        totalCents: 2200,
        lines: {
          create: {
            employeeId: employee,
            employeeName: "Frozen fixture",
            baseCents: 1000,
            commissionCents: 1200,
            totalCents: 2200,
            snapshot: {},
          },
        },
      },
    });
    expect((await dashboard(owner, now)).pay).toMatchObject({
      baseCents: 1000,
      commissionCents: 1200,
      grossCents: 2200,
    });
    await db.payrollPeriod.update({ where: { id: period.id }, data: { startDate: yesterday } });
    expect((await dashboard(owner, now)).pay.baseCents).toBe(1200);
  });
  it("separates billing, receipts, reversals, manual evidence and estimates; hides paid, void, draft and not-yet-overdue balances", async () => {
    const overdue = await invoice("Overdue");
    const paid = await invoice("Paid");
    const dueToday = await invoice("Due today", today, today);
    await invoice("Draft", yesterday, yesterday, false);
    const voided = await invoice("Voided");
    await db.dealerInvoice.update({
      where: { id: voided.id },
      data: { voidDate: today, voidReason: "Fixture", state: "VOIDED" },
    });
    await db.dealerPayment.create({
      data: {
        invoiceId: paid.id,
        amountCents: 10000,
        date: today,
        reference: randomUUID(),
        evidence: "Fixture",
        createdBy: manager,
      },
    });
    const charge = await rental();
    const payment = await db.rentalPayment.create({
      data: {
        chargeId: charge.id,
        amountCents: 10000,
        date: today,
        reference: randomUUID(),
        reason: "Fixture",
        createdBy: manager,
      },
    });
    let data = await dashboard(manager, now);
    expect(data.revenue).toMatchObject({ received: 10000, billed: 10000, retailEstimate: null });
    expect(data.attention.map((i) => i.id)).toEqual([`invoice:${overdue.id}`]);
    await db.rentalPayment.create({
      data: {
        chargeId: charge.id,
        amountCents: -10000,
        date: today,
        reference: randomUUID(),
        reason: "Fixture reversal",
        createdBy: manager,
        reversesId: payment.id,
      },
    });
    await db.financeEntry.createMany({
      data: [
        {
          direction: "REVENUE",
          basis: "MANUAL",
          amountCents: 123,
          date: today,
          category: "OTHER",
          reference: randomUUID(),
          description: "Fixture",
          evidence: "Fixture",
          createdBy: manager,
          verifiedBy: owner,
          verifiedAt: now,
        },
        {
          direction: "REVENUE",
          basis: "ESTIMATE",
          amountCents: 456,
          date: today,
          category: "OTHER",
          reference: randomUUID(),
          description: "Fixture",
          evidence: "Fixture",
          createdBy: manager,
        },
      ],
    });
    data = await dashboard(manager, now);
    expect(data.revenue).toMatchObject({
      received: 10000,
      billed: dueToday.totalCents,
      verifiedManual: 123,
      otherEstimates: 456,
    });
    expect(data.attention.map((i) => i.id)).not.toContain(`rental:${charge.id}`);
    expect(await db.rentalCharge.count({ where: { id: charge.id } })).toBe(1);
    await db.dealerInvoice.update({
      where: { id: overdue.id },
      data: { voidDate: today, voidReason: "Fixture", state: "VOIDED" },
    });
    await db.rentalCharge.update({
      where: { id: charge.id },
      data: { voidedAt: now, voidReason: "Fixture" },
    });
    expect((await dashboard(owner, now)).attention).toHaveLength(0);
  });
  it("orders actionable stock and certification issues by urgency and removes resolved records without hiding other pages", async () => {
    await db.certificateSetting.create({
      data: { minimumOrder: 300, reorderPoint: 10, windowDays: 7, leadDays: 1 },
    });
    await db.certificateStock.create({
      data: { balance: 0, openingDate: yesterday, reconciledDate: today },
    });
    const chemical = await db.chemicalItem.create({
      data: { name: "Fixture chemical", unit: "ML", reorderPoint: 5, balance: 2 },
    });
    await db.chemicalItem.create({ data: { name: "Unknown stock", unit: "ML", reorderPoint: 5 } });
    await db.employee.update({
      where: { id: employee },
      data: { certificationExpires: yesterday },
    });
    const soonUser = await db.user.create({
      data: { name: "Soon", email: `${randomUUID()}@example.test`, role: "EMPLOYEE" },
    });
    const soon = await db.employee.create({
      data: { userId: soonUser.id, certificationExpires: addDays(today, 25) },
    });
    let data = await dashboard(owner, now);
    expect(data.attention.map((i) => i.id)).toEqual([
      `certification:${employee}`,
      `certification:${soon.id}`,
    ]);
    expect(data.certificate!.portal.balance).toBe(130); // GCAF overrides a local ledger count of zero.
    await db.certificateStock.updateMany({ data: { balance: 50 } });
    await db.chemicalItem.update({ where: { id: chemical.id }, data: { balance: 20 } });
    await db.employee.update({
      where: { id: employee },
      // Georgia's default warning begins at 60 days, so clear this one beyond the boundary.
      data: { certificationExpires: addDays(today, 61) },
    });
    await db.user.update({ where: { id: soonUser.id }, data: { active: false } });
    expect((await dashboard(owner, now)).attention).toHaveLength(0);
    for (let n = 0; n < 16; n++) await invoice(`Paged fixture ${n}`);
    data = await dashboard(owner, now);
    expect(data.attention).toHaveLength(16); // Page limits belong to rendering, not totals.
  });
  it("shows one current-station renewal alert in the Dashboard without adding it to owner emails", async () => {
    const stationHash = (await station.stationConfig()).hash;
    const otherHash = createHash("sha256").update("OTHER_STATION_FIXTURE").digest("hex");
    const current = await db.stationAuthorization.create({
      data: {
        stationHash,
        expiresOn: addDays(today, 25),
        renewalProgress: "IN_PROGRESS",
        renewalOwnerId: manager,
      },
    });
    await db.stationAuthorization.create({
      data: { stationHash: otherHash, expiresOn: yesterday },
    });

    const data = await dashboard(owner, now);
    const stationAlerts = data.attention.filter(
      (item) => item.id === "certification:station-authorization",
    );
    expect(stationAlerts).toHaveLength(1);
    expect(stationAlerts[0]).toMatchObject({
      href: "/certification-renewals#station-authorization",
      detail: expect.stringContaining("Renewal in progress"),
    });
    expect(stationAlerts[0].detail).toContain("Fixture ADMIN");
    expect(current.expiresOn).toBe(addDays(today, 25));

    const emailSnapshot = await db.$transaction((tx) => dashboardSnapshot(tx, "OWNER", now));
    expect(
      emailSnapshot.attention.some((item) => item.id === "certification:station-authorization"),
    ).toBe(false);

    await db.stationAuthorization.update({
      where: { id: current.id },
      data: { expiresOn: addDays(today, 60) },
    });
    const renewedWindow = (await dashboard(owner, now)).attention.find(
      (item) => item.id === "certification:station-authorization",
    );
    expect(renewedWindow).toMatchObject({
      title: "Filing deadline approaching: station authorization",
      date: addDays(today, 30),
    });
  });
  it("shares current, stale, unavailable, and recovered GCAF stock across Dashboard and operations", async () => {
    await db.certificateSetting.create({
      data: { minimumOrder: 300, reorderPoint: 10, windowDays: 7, leadDays: 1 },
    });
    await db.certificateStock.create({
      data: { balance: 12, openingDate: yesterday, reconciledDate: today },
    });
    let dashboardState = await dashboard(owner, now);
    let operationsState = await ownerOverview(owner, now);
    expect(dashboardState.certificate!.portal.balance).toBe(130);
    expect(operationsState.inventory.find((item) => item.key === "certificates")).toMatchObject({
      balance: 130,
      threshold: 86,
      state: "GCAF_CURRENT",
    });
    expect(dashboardState.attention.some((item) => item.id.startsWith("certificate-stock:"))).toBe(
      false,
    );

    await saveGcafBalance(86, now);
    dashboardState = await dashboard(owner, new Date(now.getTime() + 1000));
    operationsState = await ownerOverview(owner, new Date(now.getTime() + 1000));
    expect(
      dashboardState.attention.filter((item) => item.id.startsWith("certificate-stock:")),
    ).toMatchObject([{ title: "Reorder now" }]);
    expect(operationsState.inventory.find((item) => item.key === "certificates")).toMatchObject({
      balance: 86,
      state: "GCAF_CURRENT",
      low: true,
    });
    expect(operationsState.items.filter((item) => item.kind === "Certificate stock")).toHaveLength(
      1,
    );

    await db.auditLog.create({
      data: {
        actorId: owner,
        action: "CERTIFICATE_PORTAL_LOOKUP_FAILED",
        entityId: certificatePortal.CERTIFICATE_PORTAL_SCOPE,
        details: { message: "Synthetic refresh failure." },
        createdAt: new Date(now.getTime() + 2000),
      },
    });
    const afterFailure = new Date(now.getTime() + 3000);
    dashboardState = await dashboard(owner, afterFailure);
    operationsState = await ownerOverview(owner, afterFailure);
    expect(
      dashboardState.attention.find((item) => item.id.startsWith("certificate-stock:")),
    ).toMatchObject({
      title: "Reorder now",
      detail: expect.stringContaining("86 certificates remain"),
    });
    expect(operationsState.inventory.find((item) => item.key === "certificates")).toMatchObject({
      balance: 86,
      state: "GCAF_CURRENT",
      low: true,
    });

    await db.auditLog.deleteMany({
      where: {
        entityId: certificatePortal.CERTIFICATE_PORTAL_SCOPE,
        action: certificatePortal.CERTIFICATE_BALANCE_ACTION,
      },
    });
    dashboardState = await dashboard(owner, afterFailure);
    operationsState = await ownerOverview(owner, afterFailure);
    expect(
      dashboardState.attention.find((item) => item.id.startsWith("certificate-stock:")),
    ).toMatchObject({
      title: "Verify certificate stock",
      detail: expect.stringContaining("Stock unavailable"),
    });
    expect(operationsState.inventory.find((item) => item.key === "certificates")).toMatchObject({
      balance: null,
      state: "UNKNOWN_STOCK",
      low: false,
    });

    const recoveredAt = new Date(now.getTime() + 4000);
    await saveGcafBalance(0, recoveredAt);
    dashboardState = await dashboard(owner, new Date(now.getTime() + 5000));
    operationsState = await ownerOverview(owner, new Date(now.getTime() + 5000));
    expect(
      dashboardState.attention.find((item) => item.id.startsWith("certificate-stock:")),
    ).toMatchObject({
      title: "Reorder now",
      severity: "critical",
      detail: expect.stringContaining("0 certificates remain"),
    });
    expect(operationsState.inventory.find((item) => item.key === "certificates")).toMatchObject({
      balance: 0,
      state: "GCAF_CURRENT",
      low: true,
    });
  });
  it("moves actionable owner exceptions into attention without duplicated source tasks or new permissions", async () => {
    const equipment = await db.equipment.create({
      data: { code: "SYNTH-ATTENTION", name: "Synthetic analyzer", category: "ANALYZER" },
    });
    const maintenance = await db.maintenanceTicket.create({
      data: {
        equipmentId: equipment.id,
        title: "Synthetic service follow-up",
        description: "Synthetic emissions-only maintenance",
        priority: "NORMAL",
        targetDate: yesterday,
        dueAt: dueInstant(yesterday, "17:00"),
        reportedBy: owner,
      },
    });
    const period = await db.payrollPeriod.create({
      data: {
        label: "Synthetic draft awaiting review",
        startDate: yesterday,
        endDate: today,
        createdBy: manager,
      },
    });
    await db.payrollDraft.create({
      data: {
        periodId: period.id,
        revision: 1,
        status: "DRAFT",
        preparedBy: manager,
        totalCents: 1000,
      },
    });
    async function task(title: string, workspaceKey: string | null, sourceHref = "") {
      return db.taskTemplate.create({
        data: {
          title,
          employeeId: employee,
          frequency: "ONCE",
          startDate: yesterday,
          dueTime: "17:00",
          workspaceKey,
          instances: {
            create: {
              title,
              description: "Synthetic emissions responsibility",
              occurrenceDate: yesterday,
              dueAt: dueInstant(yesterday, "17:00"),
              employeeId: employee,
              priority: "NORMAL",
              reviewRequired: false,
              escalationHours: 0,
              sourceHref,
            },
          },
        },
        include: { instances: true },
      });
    }
    const manual = await task("Synthetic opening records", null);
    const duplicateMaintenance = await task(
      "Follow up: Synthetic service follow-up",
      `maintenance:${maintenance.id}`,
      `/maintenance/${maintenance.id}`,
    );
    const obsoleteReorder = await task(
      "Reorder: Certificates",
      "inventory:certificates",
      "/certificates",
    );
    const result = await dashboard(owner, now);
    expect(result.attention.map((item) => item.id)).toEqual(
      expect.arrayContaining([
        `maintenance:${maintenance.id}`,
        `payroll-review:${period.id}`,
        `task:${manual.instances[0].id}`,
      ]),
    );
    expect(
      result.attention.some((item) => item.id === `task:${duplicateMaintenance.instances[0].id}`),
    ).toBe(false);
    expect(
      result.attention.some((item) => item.id === `task:${obsoleteReorder.instances[0].id}`),
    ).toBe(false);
    expect(
      result.attention.filter((item) => item.href === `/maintenance/${maintenance.id}`),
    ).toHaveLength(1);
    const admin = await dashboard(manager, now);
    expect(
      admin.attention.some(
        (item) =>
          item.id.startsWith("task:") ||
          item.id.startsWith("maintenance:") ||
          item.id.startsWith("payroll-review:"),
      ),
    ).toBe(false);
    await db.maintenanceTicket.update({
      where: { id: maintenance.id },
      data: { status: "COMPLETED" },
    });
    await db.payrollDraft.updateMany({
      where: { periodId: period.id },
      data: { status: "APPROVED" },
    });
    await db.taskInstance.update({
      where: { id: manual.instances[0].id },
      data: { status: "COMPLETED" },
    });
    expect((await dashboard(owner, now)).attention).toHaveLength(0);
  });
  it("keeps each monthly Delfino rent reminder until cleared without recording a payment", async () => {
    const due = dueInstant("2026-12-01", "12:00");
    expect(await readRentReminder(owner, due)).toMatchObject({
      month: "2026-12",
      date: "2026-12-01",
      pendingCount: 1,
    });

    const paymentsBefore = await db.rentalPayment.count();
    await expect(clearRentReminder(staff, "2026-12", due)).rejects.toThrow("permission");
    await clearRentReminder(owner, "2026-12", due);
    await clearRentReminder(owner, "2026-12", due);

    expect(await readRentReminder(owner, due)).toMatchObject({
      month: null,
      date: null,
      pendingCount: 0,
    });
    expect(await db.rentalPayment.count()).toBe(paymentsBefore);
    expect(
      await db.auditLog.count({
        where: {
          action: "DELFINO_RENT_REMINDER_CLEARED",
          entityId: "delfino-rent:2026-12",
        },
      }),
    ).toBe(1);

    expect(await readRentReminder(owner, dueInstant("2027-01-01", "12:00"))).toMatchObject({
      month: "2027-01",
      date: "2027-01-01",
      pendingCount: 1,
    });
  });
});
