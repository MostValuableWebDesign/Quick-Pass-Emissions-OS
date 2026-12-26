import { PrismaClient } from "@prisma/client";
import { hashPassword } from "better-auth/crypto";
import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { addDays, businessDate } from "../../src/lib/time";
import { digest } from "../../src/modules/station/report";
import { assertOwnedDatabase } from "../../scripts/e2e-safety.mjs";

test("owner reviews and records VIN commission adjustments on desktop and mobile", async ({
  browser,
  page,
}) => {
  assertOwnedDatabase(process.env);
  const db = new PrismaClient();
  const evidenceDir = path.resolve(
    process.env.E2E_EVIDENCE_DIR ??
      path.join(process.cwd(), "review/vin-adjustments-evidence"),
  );
  await mkdir(evidenceDir, { recursive: true });

  let foreignBusinessId: string | undefined;
  let foreignOwnerId: string | undefined;
  let foreignAccountId: string | undefined;
  let foreignContext:
    Awaited<ReturnType<typeof browser.newContext>> | undefined;
  let adminContext: Awaited<ReturnType<typeof browser.newContext>> | undefined;

  try {
    const owner = await db.user.findFirstOrThrow({
      where: { name: "Regression Owner", role: "OWNER" },
      select: { id: true },
    });
    const employee = await db.employee.create({
      data: {
        jobRole: "Inspector",
        business: { connect: { id: "quick-pass" } },
        user: {
          create: {
            businessId: "quick-pass",
            name: "QA VIN Adjustment Inspector",
            email: `${randomUUID()}@example.test`,
            role: "EMPLOYEE",
          },
        },
      },
      include: { user: true },
    });

    const createRun = async (
      startDate: string,
      endDate: string,
      label: string,
      commissionCents: number,
    ) => {
      const period = await db.payrollPeriod.create({
        data: {
          startDate,
          endDate,
          label,
          status: "APPROVED",
          createdBy: owner.id,
        },
      });
      const draft = await db.payrollDraft.create({
        data: {
          periodId: period.id,
          revision: 1,
          status: "APPROVED",
          preparedBy: owner.id,
          reviewedBy: owner.id,
          reviewedAt: new Date(),
          totalCents: 20000 + commissionCents,
          lines: {
            create: {
              employeeId: employee.id,
              employeeName: employee.user.name,
              baseCents: 20000,
              commissionCents,
              totalCents: 20000 + commissionCents,
              snapshot: { synthetic: true, commissionCents },
            },
          },
        },
      });
      const line = await db.payrollLine.findFirstOrThrow({
        where: { draftId: draft.id, employeeId: employee.id },
      });
      return { period, draft, line };
    };

    const today = businessDate();
    const firstPeriod = {
      start: addDays(today, -28),
      end: addDays(today, -22),
    };
    const secondPeriod = {
      start: addDays(today, -21),
      end: addDays(today, -15),
    };
    const first = await createRun(
      firstPeriod.start,
      firstPeriod.end,
      "QA original payroll period one",
      5000,
    );
    const second = await createRun(
      secondPeriod.start,
      secondPeriod.end,
      "QA original payroll period two",
      5000,
    );
    const laterRun = await createRun(
      addDays(today, -14),
      addDays(today, -8),
      "QA later payroll run",
      5000,
    );
    const correctionRun = await createRun(
      addDays(today, -7),
      addDays(today, -1),
      "QA future correction run",
      5000,
    );

    const createApproval = async (
      run: Awaited<ReturnType<typeof createRun>>,
      differenceCents: number,
      reason: string,
    ) =>
      db.auditLog.create({
        data: {
          actorId: owner.id,
          action: "PAYROLL_VIN_COMMISSION_ADJUSTMENT_APPROVED",
          entityId: run.line.id,
          details: {
            sourceDigest: digest(randomUUID()),
            draftId: run.draft.id,
            periodId: run.period.id,
            startDate: run.period.startDate,
            endDate: run.period.endDate,
            employeeId: employee.id,
            employeeName: employee.user.name,
            originalCommissionCents: 5000,
            previouslyApprovedAdjustmentsCents: 0,
            revisedEstimateCents: 5000 + differenceCents,
            differenceFromOriginalCents: differenceCents,
            differenceCents,
            verifiedVinRows: 1,
            reason,
          },
        },
      });
    const beforePayrollApproval = await createApproval(
      first,
      1000,
      "Synthetic verified-VIN increase before payroll entry",
    );
    const afterPayrollApproval = await createApproval(
      second,
      250,
      "Synthetic verified-VIN increase after payroll entry",
    );
    const sourceDraftIds = [
      first.draft.id,
      second.draft.id,
      laterRun.draft.id,
      correctionRun.draft.id,
    ];
    const payrollSnapshot = () =>
      db.payrollDraft.findMany({
        where: { id: { in: sourceDraftIds } },
        include: { period: true, lines: true },
        orderBy: { id: "asc" },
      });
    const beforeSnapshot = await payrollSnapshot();

    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/payroll");
    const panel = page.locator(
      'section[aria-labelledby="vin-commission-adjustments-title"]',
    );
    await expect(
      panel.getByRole("heading", { name: "VIN commission adjustments" }),
    ).toBeVisible();
    await expect(
      panel.getByRole("heading", { name: "Adjustments awaiting approval" }),
    ).toBeVisible();
    const entries = panel.getByRole("table", {
      name: "Approved adjustments awaiting payroll entry",
    });
    await expect(entries.getByRole("row")).toHaveCount(3);
    await expect(entries).toContainText("QA VIN Adjustment Inspector");
    await expect(entries).toContainText("$10.00");
    await expect(entries).toContainText("$2.50");
    await expect(
      panel.getByText(/This app cannot independently confirm payment/),
    ).toBeVisible();
    await panel.screenshot({
      path: path.join(evidenceDir, "vin-adjustments-desktop.jpg"),
      type: "jpeg",
      quality: 76,
    });

    const downloadText = async () => {
      const [response] = await Promise.all([
        page.waitForResponse(
          (candidate) =>
            candidate
              .url()
              .endsWith("/api/payroll/vin-commission-adjustments/export") &&
            candidate.request().method() === "POST",
        ),
        panel.getByRole("button", { name: /Export selected CSV/ }).click(),
      ]);
      if (response.status() !== 200)
        throw new Error(
          `CSV export returned ${response.status()} for ${JSON.stringify(
            response.request().postDataJSON(),
          )}: ${await response.text()}`,
        );
      await expect(panel.getByRole("status")).toContainText("CSV exported");
      return response.text();
    };

    for (const adjustmentId of [
      beforePayrollApproval.id,
      afterPayrollApproval.id,
    ]) {
      await entries
        .getByRole("row")
        .filter({ hasText: adjustmentId })
        .getByRole("checkbox")
        .check();
    }
    await expect(
      panel.getByRole("button", { name: "Export selected CSV (2)" }),
    ).toBeEnabled();
    const firstCsv = await downloadText();
    const repeatedCsv = await downloadText();
    expect(repeatedCsv).toBe(firstCsv);
    expect(firstCsv).toContain(beforePayrollApproval.id);
    expect(firstCsv).toContain(afterPayrollApproval.id);
    expect(firstCsv).toContain("EMPLOYEE_TOTAL");
    expect(firstCsv).toContain("12.50");
    await expect(entries.getByRole("row")).toHaveCount(3);
    for (const adjustmentId of [
      beforePayrollApproval.id,
      afterPayrollApproval.id,
    ]) {
      await entries
        .getByRole("row")
        .filter({ hasText: adjustmentId })
        .getByRole("checkbox")
        .uncheck();
    }

    const postJson = async (payload: Record<string, string>) =>
      page.evaluate(async (body) => {
        const response = await fetch(
          "/api/payroll/vin-commission-adjustments",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          },
        );
        return {
          status: response.status,
          body: await response.json(),
        };
      }, payload);

    const firstEntry = entries
      .getByRole("row")
      .filter({ hasText: beforePayrollApproval.id });
    await firstEntry
      .getByLabel("Reversal reason")
      .fill("Correction recorded before any payroll entry");
    await firstEntry.getByRole("button", { name: "Reverse approval" }).click();
    await expect(
      panel.getByRole("heading", { name: "Reversed before payroll entry" }),
    ).toBeVisible();
    await expect(panel).toContainText(
      "Correction recorded before any payroll entry",
    );
    const duplicatePreEntryReversal = await postJson({
      action: "REVERSE",
      adjustmentId: beforePayrollApproval.id,
      reason: "Duplicate reversal request",
    });
    expect(duplicatePreEntryReversal).toMatchObject({
      status: 200,
      body: { duplicate: true },
    });

    const secondEntry = entries
      .getByRole("row")
      .filter({ hasText: afterPayrollApproval.id });
    const laterRunSelect = secondEntry.getByRole("combobox", {
      name: /Payroll run for QA VIN Adjustment Inspector/,
    });
    await laterRunSelect.selectOption(laterRun.draft.id);
    await secondEntry
      .getByRole("button", { name: "Record included in payroll" })
      .click();
    const includedTable = panel.getByRole("table", {
      name: "Adjustments already included in payroll",
    });
    const includedRow = includedTable.getByRole("row").filter({
      hasText: "Synthetic verified-VIN increase after payroll entry",
    });
    await expect(includedRow).toContainText("QA later payroll run");
    await expect(includedRow).toContainText("Included in payroll");
    const duplicateInclusion = await postJson({
      action: "INCLUDE",
      adjustmentId: afterPayrollApproval.id,
      payrollDraftId: laterRun.draft.id,
    });
    expect(duplicateInclusion).toMatchObject({
      status: 200,
      body: { duplicate: true },
    });

    await includedRow
      .getByLabel("Reversal reason")
      .fill("Correction recorded after payroll entry");
    await includedRow.getByRole("button", { name: "Reverse approval" }).click();
    await expect(includedRow).toContainText("Correction awaiting review");
    const duplicatePostEntryReversal = await postJson({
      action: "REVERSE",
      adjustmentId: afterPayrollApproval.id,
      reason: "Duplicate post-entry reversal",
    });
    expect(duplicatePostEntryReversal).toMatchObject({
      status: 200,
      body: { duplicate: true },
    });

    const correctionReview = includedRow.getByRole("form", {
      name: /Review payroll correction/,
    });
    await correctionReview
      .getByLabel("Review reason")
      .fill("Owner reviewed this future-payroll correction");
    await correctionReview
      .getByRole("button", { name: "Confirm correction reviewed" })
      .click();
    const correctionId = await db.auditLog
      .findFirstOrThrow({
        where: {
          action: "PAYROLL_VIN_COMMISSION_ADJUSTMENT_REVERSED",
          entityId: second.line.id,
        },
        select: { id: true },
      })
      .then((event) => event.id);
    const correctionEntry = entries
      .getByRole("row")
      .filter({ hasText: correctionId });
    await expect(correctionEntry).toContainText("-$2.50");

    await page.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth + 1,
        ),
      )
      .toBe(true);
    await panel.screenshot({
      path: path.join(evidenceDir, "vin-adjustments-mobile.jpg"),
      type: "jpeg",
      quality: 76,
    });
    await correctionEntry.getByRole("checkbox").check();
    const correctionCsv = await downloadText();
    expect(correctionCsv).toContain(correctionId);
    expect(correctionCsv).toContain(afterPayrollApproval.id);
    expect(correctionCsv).toContain("-2.50");
    const duplicateReview = await postJson({
      action: "REVIEW_CORRECTION",
      reversalId: correctionId,
      reason: "Duplicate review request",
    });
    expect(duplicateReview).toMatchObject({
      status: 200,
      body: { duplicate: true },
    });
    await correctionEntry
      .getByRole("combobox", {
        name: /Payroll run for QA VIN Adjustment Inspector/,
      })
      .selectOption(correctionRun.draft.id);
    await correctionEntry
      .getByRole("button", { name: "Record included in payroll" })
      .click();
    await expect(includedRow).toContainText("Correction included in payroll");
    const duplicateCorrectionInclusion = await postJson({
      action: "INCLUDE_CORRECTION",
      reversalId: correctionId,
      payrollDraftId: correctionRun.draft.id,
    });
    expect(duplicateCorrectionInclusion).toMatchObject({
      status: 200,
      body: { duplicate: true },
    });

    expect(await payrollSnapshot()).toEqual(beforeSnapshot);

    adminContext = await browser.newContext({
      baseURL: process.env.E2E_BASE_URL,
      storageState: path.join(process.env.E2E_PRIVATE_DIR!, "ADMIN.json"),
    });
    const adminPage = await adminContext.newPage();
    await adminPage.setViewportSize({ width: 1440, height: 900 });
    await adminPage.goto("/payroll");
    await expect(
      adminPage.locator(
        'section[aria-labelledby="vin-commission-adjustments-title"]',
      ),
    ).toHaveCount(0);
    await adminPage.screenshot({
      path: path.join(evidenceDir, "vin-adjustments-manager-denied.jpg"),
      type: "jpeg",
      quality: 76,
      fullPage: true,
    });
    const managerDenied = await adminPage.evaluate(async (adjustmentId) => {
      const [exportResponse, reverseResponse] = await Promise.all([
        fetch("/api/payroll/vin-commission-adjustments/export", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ adjustmentIds: [adjustmentId] }),
        }),
        fetch("/api/payroll/vin-commission-adjustments", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "REVERSE",
            adjustmentId,
            reason: "Synthetic unauthorized attempt",
          }),
        }),
      ]);
      return [exportResponse.status, reverseResponse.status];
    }, afterPayrollApproval.id);
    expect(managerDenied).toEqual([403, 403]);

    const foreignBusiness = await db.business.create({
      data: {
        name: "Synthetic foreign payroll workspace",
        slug: `vin-payroll-${randomUUID()}`,
        ownershipVerifiedAt: new Date(),
      },
    });
    foreignBusinessId = foreignBusiness.id;
    const foreignEmail = `${randomUUID()}@example.test`;
    const foreignPassword = randomUUID();
    const foreignOwner = await db.user.create({
      data: {
        businessId: foreignBusiness.id,
        name: "Synthetic foreign owner",
        email: foreignEmail,
        role: "OWNER",
        emailVerified: true,
      },
    });
    foreignOwnerId = foreignOwner.id;
    const foreignAccount = await db.account.create({
      data: {
        id: randomUUID(),
        userId: foreignOwner.id,
        accountId: foreignOwner.id,
        providerId: "credential",
        password: await hashPassword(foreignPassword),
      },
    });
    foreignAccountId = foreignAccount.id;
    foreignContext = await browser.newContext({
      baseURL: process.env.E2E_BASE_URL,
    });
    const signIn = await foreignContext.request.post("/api/sign-in", {
      form: { email: foreignEmail, password: foreignPassword },
      headers: { Origin: process.env.E2E_BASE_URL! },
      maxRedirects: 0,
    });
    expect(signIn.status()).toBe(303);
    const foreignPage = await foreignContext.newPage();
    await foreignPage.goto("/payroll");
    await expect(foreignPage).toHaveURL(/\/payroll$/);
    const foreignDenied = await foreignPage.evaluate(async (adjustmentId) => {
      const [exportResponse, reverseResponse] = await Promise.all([
        fetch("/api/payroll/vin-commission-adjustments/export", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ adjustmentIds: [adjustmentId] }),
        }),
        fetch("/api/payroll/vin-commission-adjustments", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "REVERSE",
            adjustmentId,
            reason: "Synthetic cross-business attempt",
          }),
        }),
      ]);
      return {
        exportStatus: exportResponse.status,
        exportBody: await exportResponse.text(),
        reverseStatus: reverseResponse.status,
      };
    }, afterPayrollApproval.id);
    expect(foreignDenied.exportStatus).toBe(403);
    expect(foreignDenied.reverseStatus).toBe(403);
    expect(foreignDenied.exportBody).not.toContain(
      "QA VIN Adjustment Inspector",
    );
  } finally {
    await foreignContext?.close();
    await adminContext?.close();
    if (foreignAccountId)
      await db.account
        .delete({ where: { id: foreignAccountId } })
        .catch(() => {});
    if (foreignOwnerId)
      await db.user.delete({ where: { id: foreignOwnerId } }).catch(() => {});
    if (foreignBusinessId)
      await db.business
        .delete({ where: { id: foreignBusinessId } })
        .catch(() => {});
    await db.$disconnect();
  }
});
