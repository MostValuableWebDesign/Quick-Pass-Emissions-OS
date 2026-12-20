import type { PrismaClient } from "@prisma/client";
import { hashPassword } from "better-auth/crypto";
import { randomUUID } from "node:crypto";
import { businessDate, dueInstant, addDays } from "../src/lib/time";

// Synthetic accounts and work records, only in the runner-owned disposable DB.
export async function workflowBrowserFixtures(
  db: PrismaClient,
  password: string,
) {
  await db.businessSetting.upsert({
    where: { id: "business" },
    create: {
      id: "business",
      configured: true,
      operatingDays: [1, 2, 3, 4, 5, 6, 7],
    },
    update: {},
  });
  const users = [];
  for (const [role, name] of [
    ["WORKER", "Demo Al"],
    ["PEER", "Demo John"],
    ["PREPARER", "Preparation Manager"],
  ]) {
    const email = `workflow-${randomUUID()}@example.test`;
    const user = await db.user.create({
      data: {
        name,
        email,
        role: role === "PREPARER" ? "ADMIN" : "EMPLOYEE",
        emailVerified: true,
        employee: {
          create: {
            demo: true,
            ...(role === "WORKER"
              ? { certificationExpires: addDays(businessDate(), -1) }
              : {}),
          },
        },
      },
      include: { employee: true },
    });
    if (role === "PREPARER")
      await db.account.create({
        data: {
          id: randomUUID(),
          userId: user.id,
          accountId: user.id,
          providerId: "credential",
          password: await hashPassword(password),
        },
      });
    users.push({ role, email });
    if (role === "PEER") {
      const date = businessDate();
      const template = await db.taskTemplate.create({
        data: {
          title: "Inspect emissions analyzer",
          frequency: "ONCE",
          startDate: date,
          dueTime: "09:00",
          employeeId: user.employee!.id,
        },
      });
      await db.taskInstance.create({
        data: {
          templateId: template.id,
          occurrenceDate: date,
          title: template.title,
          description: "Synthetic completed duty",
          employeeId: user.employee!.id,
          dueAt: dueInstant(date, "09:00"),
          priority: "NORMAL",
          reviewRequired: false,
          escalationHours: 0,
          status: "COMPLETED",
          completedAt: new Date(),
        },
      });
    }
  }
  await db.automationJob.create({
    data: {
      key: "workflow-terminal-failure",
      kind: "REMINDERS",
      status: "FAILED",
      attempts: 4,
      failure: "Synthetic terminal failure for owner retry",
      dueAt: new Date(),
      nextAttemptAt: new Date(),
    },
  });
  return users;
}

export async function archivedOperationsBrowserFixtures(
  db: PrismaClient,
  owner: { id: string },
) {
  const generatedAt = dueInstant("2026-12-09", "19:00");
  for (const frequency of ["DAILY", "WEEKLY"]) {
    const periodStart = frequency === "DAILY" ? "2026-12-08" : "2026-12-02";
    const schedule = await db.summarySchedule.create({
      data: {
        key: frequency.toLowerCase(),
        frequency,
        revision: 1,
        active: false,
        weekday: 1,
        time: "19:00",
        openDaysOnly: false,
        nextDate: "2026-12-09",
        createdBy: owner.id,
        recipients: [owner.id],
      },
    });
    const job = await db.automationJob.create({
      data: {
        key: `archived-${frequency}`,
        kind: "SUMMARY",
        scheduleId: schedule.id,
        status: "SUCCESS",
        dueAt: generatedAt,
        nextAttemptAt: generatedAt,
        completedAt: generatedAt,
      },
    });
    const archive = await db.savedSummary.create({
      data: {
        jobId: job.id,
        scheduleId: schedule.id,
        generatedAt,
        periodStart,
        periodEnd: "2026-12-08",
        payload: {
          label: "Historical snapshot",
          generatedAt: generatedAt.toISOString(),
          today: "2026-12-09",
          items: [],
          inventory: [],
          reports: [],
          schedule: {
            frequency,
            time: schedule.time,
            weekday: schedule.weekday,
            revision: 1,
            openDaysOnly: false,
          },
          reportingBoundaries: {
            start: dueInstant(periodStart, "00:00").toISOString(),
            endExclusive: dueInstant("2026-12-09", "00:00").toISOString(),
          },
        },
      },
    });
    await db.automationDelivery.create({
      data: {
        key: `archive:${archive.id}`,
        userId: owner.id,
        summaryId: archive.id,
      },
    });
  }
}
