import { currentBusinessId } from "@/lib/tenancy/scope";
import { db } from "../../lib/db";
import { reconcileMaintenanceOverdue } from "../maintenance/jobs";
import { runAutomation } from "../automation/jobs";
import { runPersonalSummaries } from "../personal/service";
import { approveDueDraftInvoices } from "../finance/jobs";
import { prepareMonthlyInvoiceDrafts } from "../finance/monthly-billing";
import { emissionsTaskWhere } from "@/lib/product-scope";
export async function runJobs(now = new Date(), options: { notificationsOnly?: boolean } = {}) {
  const run = await db.jobRun.create({ data: {} });
  try {
    const generated = await db.$transaction(
      async (tx) => {
        // Retain the existing lock order for overdue record reconciliation.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183501)`;
        const late = await tx.taskInstance.findMany({
          where: {
            ...emissionsTaskWhere,
            status: { notIn: ["COMPLETED", "CANCELLED"] },
            dueAt: { lt: now },
          },
          include: { employee: true },
        });
        const managers = await tx.user.findMany({
          where: { active: true, role: { in: ["OWNER", "ADMIN"] } },
        });
        for (const task of late) {
          const users = new Set(managers.map((u) => u.id));
          for (const userId of users)
            await tx.notification.upsert({
              where: {
                businessId_key: {
                  businessId: await currentBusinessId(),
                  key: `overdue:${task.id}:${userId}`,
                },
              },
              create: {
                key: `overdue:${task.id}:${userId}`,
                userId,
                taskId: task.id,
                title: `Overdue: ${task.title}`,
              },
              update: { resolvedAt: null },
            });
        }
        await tx.notification.updateMany({
          where: {
            resolvedAt: null,
            task: {
              OR: [{ status: { in: ["COMPLETED", "CANCELLED"] } }, { dueAt: { gte: now } }],
            },
          },
          data: { resolvedAt: now },
        });
        await reconcileMaintenanceOverdue(tx, now);
        await tx.jobRun.update({
          where: { id: run.id },
          data: { status: "SUCCESS", completedAt: now, generated: 0 },
        });
        return 0;
      },
      { timeout: 60000 },
    );
    if (options.notificationsOnly) return { generated, runId: run.id };
    const monthlyInvoices = await prepareMonthlyInvoiceDrafts(now);
    if (monthlyInvoices.failed) throw new Error("Monthly invoice preparation needs attention.");
    const invoiceApprovals = await approveDueDraftInvoices(now);
    const automation = await runAutomation(now);
    const personal = await runPersonalSummaries(now);
    return {
      generated,
      runId: run.id,
      monthlyInvoices,
      invoiceApprovals,
      automation,
      personal,
    };
  } catch (error) {
    await db.jobRun.update({
      where: { id: run.id },
      data: {
        status: "FAILED",
        completedAt: new Date(),
        message: "Job failed; inspect database connectivity and application logs.",
      },
    });
    throw error;
  }
}
