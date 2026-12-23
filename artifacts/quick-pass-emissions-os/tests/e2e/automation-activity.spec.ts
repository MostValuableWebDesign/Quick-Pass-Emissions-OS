import { expect, test } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { assertOwnedDatabase } from "../../scripts/e2e-safety.mjs";
import { login, save } from "./workflow-helpers";

test("combined activity preserves chronology, filters, pagination and owner retry", async ({
  page,
}) => {
  assertOwnedDatabase(process.env);
  const db = new PrismaClient();
  let runIds: string[] = [];
  let otherBusinessId: string | undefined;
  let failedJobId: string | undefined;
  try {
    const fixture = JSON.parse(
      await readFile(
        path.join(process.env.E2E_PRIVATE_DIR!, "workflow.json"),
        "utf8",
      ),
    );
    const owner = await db.user.findUniqueOrThrow({
      where: { email: fixture.accounts["owner@example.test"] },
    });
    const businessId = owner.businessId!;
    const now = Date.now();
    const before = (minutes: number) => new Date(now - minutes * 60_000);
    const runs = await db.workspaceJobRun.createManyAndReturn({
      data: Array.from({ length: 25 }, (_, index) => ({
        businessId,
        kind: index === 0 ? "HOURLY_AUTOMATION" : "CERTIFICATES",
        dueAt: before(index + 3),
        startedAt: before(index + 3),
        completedAt: before(index + 3),
        status: "SUCCESS",
        detail: `Synthetic run ${index + 1}`,
      })),
      select: { id: true },
    });
    runIds = runs.map((run) => run.id);
    const failed = await db.automationJob.create({
      data: {
        businessId,
        key: "activity-terminal-failure",
        kind: "REMINDERS",
        createdAt: before(1),
        dueAt: before(1),
        nextAttemptAt: before(1),
        status: "FAILED",
        attempts: 4,
        failure: "Synthetic activity failure",
      },
    });
    failedJobId = failed.id;
    const older = await db.automationJob.create({
      data: {
        businessId,
        key: "activity-older-job",
        kind: "REMINDERS",
        createdAt: before(40),
        dueAt: before(40),
        nextAttemptAt: before(40),
        status: "SUCCESS",
        attempts: 1,
        completedAt: before(40),
      },
    });
    const reminder = await db.actionReminder.create({
      data: {
        businessId,
        key: "activity-reminder",
        kind: "CERTIFICATION",
        sourceId: "fixture",
        fingerprint: "fixture",
        stage: "ADVANCE",
        policyId: "fixture",
        userId: owner.id,
        title: "Synthetic certification notice",
        href: "/certification-renewals",
        dueDate: "2026-12-31",
      },
    });
    await db.automationDelivery.create({
      data: {
        businessId,
        key: "activity-delivery",
        userId: owner.id,
        reminderId: reminder.id,
        status: "DELIVERED",
        deliveredAt: before(2),
      },
    });

    const otherBusiness = await db.business.create({
      data: {
        name: "Other activity workspace",
        slug: "other-activity-workspace",
      },
    });
    otherBusinessId = otherBusiness.id;
    await db.workspaceJobRun.create({
      data: {
        businessId: otherBusiness.id,
        kind: "OWNER_EMAIL",
        dueAt: new Date(now),
        startedAt: new Date(now),
        completedAt: new Date(now),
        status: "FAILED",
        detail: "Private activity from another workspace",
      },
    });

    await login(page, "owner@example.test");
    await page.setViewportSize({ width: 1440, height: 950 });
    await page.goto("/automation");
    const section = page.locator("#automation-activity");
    await expect(section).toHaveCount(1);
    await expect(section).toBeVisible();
    for (const old of [
      "Scheduled run history",
      "Job history",
      "Delivery history",
    ]) {
      await expect(page.getByText(old, { exact: true })).toHaveCount(0);
    }
    const feed = section.getByRole("list", {
      name: "Automation activity feed",
    });
    const filters = section.getByRole("navigation", {
      name: "Activity filters",
    });
    await expect(
      filters.getByRole("link", { name: "All activity" }),
    ).toHaveAttribute("aria-current", "page");
    await expect(feed.getByText("Synthetic activity failure")).toBeVisible();
    await expect(
      feed.getByText(/Synthetic certification notice/),
    ).toBeVisible();
    await expect(
      feed.getByText("Hourly runner checked for work"),
    ).toBeVisible();
    await expect(feed.getByRole("listitem")).toHaveCount(10);
    await expect(
      feed.getByText("Private activity from another workspace"),
    ).toHaveCount(0);
    const timestamps = await feed
      .locator("time")
      .evaluateAll((times) =>
        times.map((time) => (time as HTMLTimeElement).dateTime),
      );
    expect(timestamps).toEqual([...timestamps].sort().reverse());

    const captures = path.resolve(
      "../../generated-artifacts/automation-activity",
    );
    await mkdir(captures, { recursive: true });
    await section.screenshot({ path: path.join(captures, "desktop.png") });
    await section.getByRole("link", { name: "Older activity" }).click();
    await expect(
      feed.getByText("Synthetic run 10", { exact: true }),
    ).toBeVisible();
    await section.getByRole("link", { name: "Older activity" }).click();
    await expect(
      feed.getByText("Synthetic run 25", { exact: true }),
    ).toBeVisible();
    const olderJob = feed.getByText(
      "Maintenance, certification & station authorization alerts job · Completed",
    );
    const additionalPage = await section
      .getByRole("link", { name: "Older activity" })
      .isVisible();
    if (additionalPage)
      await section.getByRole("link", { name: "Older activity" }).click();
    await expect(olderJob).toBeVisible();
    if (additionalPage) {
      await section.getByRole("link", { name: "Newer activity" }).click();
      await expect(
        feed.getByText("Synthetic run 25", { exact: true }),
      ).toBeVisible();
    }
    await section.getByRole("link", { name: "Newer activity" }).click();
    await expect(
      feed.getByText("Synthetic run 10", { exact: true }),
    ).toBeVisible();
    await section.getByRole("link", { name: "Newer activity" }).click();
    await expect(feed.getByText("Synthetic activity failure")).toBeVisible();

    await filters.getByRole("link", { name: "Runs", exact: true }).click();
    await expect(feed.getByText("Synthetic activity failure")).toHaveCount(0);
    await expect(
      feed.getByText("Hourly runner checked for work"),
    ).toBeVisible();
    await filters
      .getByRole("link", { name: "Deliveries", exact: true })
      .click();
    await expect(
      feed.getByText(/Synthetic certification notice/),
    ).toBeVisible();
    await expect(feed.getByText("Hourly runner checked for work")).toHaveCount(
      0,
    );
    await filters.getByRole("link", { name: "Jobs", exact: true }).click();
    const failedRow = feed
      .getByRole("listitem")
      .filter({ hasText: "Synthetic activity failure" });
    await failedRow.getByText("View job details").click();
    await expect(failedRow.getByText("4", { exact: true })).toBeVisible();
    await expect(
      failedRow.getByText("Owner authorization required"),
    ).toBeVisible();
    await save(failedRow.locator("form"), "Authorize retry", true);
    await expect
      .poll(
        async () =>
          (
            await db.automationJob.findUniqueOrThrow({
              where: { id: failed.id },
            })
          ).status,
      )
      .toBe("PENDING");
    await expect(feed.getByText("Synthetic activity failure")).toHaveCount(0);
    expect(
      (await db.automationJob.findUniqueOrThrow({ where: { id: older.id } }))
        .status,
    ).toBe("SUCCESS");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/automation?history=hourly#hourly-run-history");
    await expect(section).toBeVisible();
    await expect(
      filters.getByRole("link", { name: "Runs", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    await filters.getByRole("link", { name: "All activity" }).click();
    await expect(page).toHaveURL(/activity=all#automation-activity$/);
    await expect(
      filters.getByRole("link", { name: "All activity" }),
    ).toHaveAttribute("aria-current", "page");
    await expect(
      feed.getByText(/Synthetic certification notice/),
    ).toBeVisible();
    await expect(
      feed.getByText("Hourly runner checked for work"),
    ).toBeVisible();
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      )
      .toBe(true);
    await section.screenshot({ path: path.join(captures, "mobile.png") });
    await login(page, "manager@example.test");
    await page.goto("/automation?activity=all#automation-activity");
    await expect(page).toHaveURL(/\/dashboard$/);
  } finally {
    // The full browser suite shares its disposable database across tests.
    try {
      await db.automationDelivery.deleteMany({
        where: { key: "activity-delivery" },
      });
      await db.actionReminder.deleteMany({
        where: { key: "activity-reminder" },
      });
      if (failedJobId)
        await db.auditLog.deleteMany({
          where: {
            entityId: failedJobId,
            action: "AUTOMATION_RETRY_AUTHORIZED",
          },
        });
      await db.automationJob.deleteMany({
        where: {
          key: { in: ["activity-terminal-failure", "activity-older-job"] },
        },
      });
      await db.workspaceJobRun.deleteMany({ where: { id: { in: runIds } } });
      if (otherBusinessId) {
        await db.workspaceJobRun.deleteMany({
          where: { businessId: otherBusinessId },
        });
        await db.business.delete({ where: { id: otherBusinessId } });
      }
    } finally {
      await db.$disconnect();
    }
  }
});
