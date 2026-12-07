import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, businessDate } from "../src/lib/time";
import { fixtureStation } from "./station-fixtures";

const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith("_test"))
    throw new Error("Test database must end in _test.");
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

(enabled ? describe : describe.skip)("Georgia renewal application lifecycle", () => {
  let db: typeof import("../src/lib/db").db;
  let renewals: typeof import("../src/modules/renewals/service");
  let automation: typeof import("../src/modules/automation/transaction");
  let reminders: typeof import("../src/modules/automation/reminders");
  let ownerId: string;
  let adminId: string;
  let employeeId: string;

  beforeAll(async () => {
    process.env.GA_STATION_ID = fixtureStation;
    db = (await import("../src/lib/db")).db;
    renewals = await import("../src/modules/renewals/service");
    automation = await import("../src/modules/automation/transaction");
    reminders = await import("../src/modules/automation/reminders");
  });

  afterAll(async () => {
    await db?.$disconnect();
  });

  it("clears filing alerts on owner submission and records the confirmed next cycle", async () => {
    const now = new Date();
    const today = businessDate(now);
    const currentExpiration = addDays(today, 20);
    await db.reminderPolicy.deleteMany({ where: { kind: "CERTIFICATION" } });
    await db.businessSetting.upsert({
      where: { id: "business" },
      create: { id: "business", features: { inspectorCertification: true } },
      update: { features: { inspectorCertification: true }, featureRevision: { increment: 1 } },
    });

    const owner = await db.user.create({
      data: {
        name: "Renewal Fixture Owner",
        email: `${randomUUID()}@example.test`,
        role: "OWNER",
      },
    });
    const admin = await db.user.create({
      data: {
        name: "Renewal Fixture Admin",
        email: `${randomUUID()}@example.test`,
        role: "ADMIN",
      },
    });
    const employeeUser = await db.user.create({
      data: {
        name: "Renewal Fixture Inspector",
        email: `${randomUUID()}@example.test`,
        role: "EMPLOYEE",
      },
    });
    ownerId = owner.id;
    adminId = admin.id;
    const employee = await db.employee.create({
      data: {
        userId: employeeUser.id,
        jobRole: "Inspector",
        certificationExpires: currentExpiration,
      },
    });
    employeeId = employee.id;

    await db.reminderPolicy.create({
      data: {
        kind: "CERTIFICATION",
        advanceDays: 15,
        escalationDays: 3,
        recipients: [adminId],
        escalationRecipients: [ownerId],
        active: true,
        revision: 1,
        createdBy: ownerId,
      },
    });
    await automation.automation(ownerId, ["OWNER"], async (tx) => {
      await reminders.reconcileReminders(tx, now, ["CERTIFICATION"]);
    });

    const initial = await db.actionReminder.findFirstOrThrow({
      where: { sourceId: employeeId, userId: adminId, resolvedAt: null },
    });
    expect(initial.dueDate).toBe(addDays(currentExpiration, -30));
    await expect(
      renewals.recordRenewalApplicationSubmission(
        adminId,
        { source: "INSPECTOR_CERTIFICATION", employeeId, submittedOn: today },
        now,
      ),
    ).rejects.toThrow(/permission/i);

    await renewals.recordRenewalApplicationSubmission(
      ownerId,
      { source: "INSPECTOR_CERTIFICATION", employeeId, submittedOn: today },
      now,
    );
    let record = await db.employee.findUniqueOrThrow({ where: { id: employeeId } });
    expect(record).toMatchObject({
      certificationExpires: currentExpiration,
      certificationRenewalProgress: "IN_PROGRESS",
      renewalApplicationSubmittedOn: today,
    });
    expect(
      await db.actionReminder.count({
        where: { sourceId: employeeId, userId: adminId, resolvedAt: null },
      }),
    ).toBe(0);
    const sources = await automation.automation(ownerId, ["OWNER"], async (tx) =>
      reminders.reminderSources(tx, today),
    );
    expect(sources.some((source) => source.id === employeeId)).toBe(false);

    const renewedExpiration = addDays(today, 120);
    await renewals.confirmCertificationRenewal(
      ownerId,
      { source: "INSPECTOR_CERTIFICATION", employeeId, expirationDate: renewedExpiration },
      now,
    );
    record = await db.employee.findUniqueOrThrow({ where: { id: employeeId } });
    expect(record).toMatchObject({
      certificationExpires: renewedExpiration,
      certificationRenewalProgress: "NOT_STARTED",
      renewalApplicationSubmittedOn: null,
    });
    const tracker = await renewals.readCertificationRenewals(ownerId, now);
    expect(tracker.isGeorgia).toBe(true);
    expect(tracker.items.find((item) => item.employeeId === employeeId)).toMatchObject({
      expirationDate: renewedExpiration,
      fileByDate: addDays(renewedExpiration, -30),
      dateStatus: "CURRENT",
      applicationSubmittedOn: null,
    });
    const history = await db.certificationRenewalHistory.findMany({
      where: { employeeId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    expect(history).toHaveLength(2);
    expect(
      history.some(
        (event) =>
          event.previousExpiration === currentExpiration &&
          event.newExpiration === renewedExpiration &&
          event.previousApplicationSubmittedOn === today &&
          event.newApplicationSubmittedOn === null,
      ),
    ).toBe(true);
    expect(
      history.some(
        (event) =>
          event.previousExpiration === currentExpiration &&
          event.newExpiration === currentExpiration &&
          event.previousApplicationSubmittedOn === null &&
          event.newApplicationSubmittedOn === today,
      ),
    ).toBe(true);
  });
});
