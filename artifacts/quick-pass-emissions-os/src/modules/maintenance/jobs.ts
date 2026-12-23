import { currentBusinessId } from "@/lib/tenancy/scope";
import type { Tx } from "../phase3";
import { emissionsMaintenanceWhere } from "@/lib/product-scope";

// Reconcile overdue notifications for existing manual and historical tickets.
export async function reconcileMaintenanceOverdue(tx: Tx, now: Date) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183504)`;
  const managers = await tx.user.findMany({
    where: { active: true, role: { in: ["OWNER", "ADMIN"] } },
  });
  const late = await tx.maintenanceTicket.findMany({
    where: {
      ...emissionsMaintenanceWhere,
      status: { notIn: ["COMPLETED", "CANCELLED"] },
      dueAt: { lt: now },
    },
    include: { assigned: { include: { user: true } } },
  });
  const liveKeys: string[] = [];
  const automationPolicy = await tx.reminderPolicy.findFirst({
    where: { kind: "MAINTENANCE" },
    orderBy: { revision: "desc" },
  });
  for (const ticket of late) {
    if (automationPolicy?.active) continue; // Phase 5 replaces, rather than duplicates, these alerts.
    const recipients = new Set(managers.map((u) => u.id));
    for (const userId of recipients) {
      const key = `maintenance:${ticket.id}:${userId}`;
      liveKeys.push(key);
      await tx.notification.upsert({
        where: {
          businessId_key: { businessId: await currentBusinessId(), key },
        },
        create: {
          key,
          userId,
          maintenanceId: ticket.id,
          title: `Maintenance overdue: ${ticket.title}`,
        },
        update: { resolvedAt: null },
      });
    }
  }
  await tx.notification.updateMany({
    where: {
      key: { startsWith: "maintenance:", notIn: liveKeys },
      resolvedAt: null,
    },
    data: { resolvedAt: now },
  });
}
