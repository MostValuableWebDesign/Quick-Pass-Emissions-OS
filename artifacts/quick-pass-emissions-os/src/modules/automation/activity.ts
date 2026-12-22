import { Prisma } from "@prisma/client";
import { readAsActor } from "@/lib/read-as-actor";
import { currentScope } from "@/lib/tenancy/scope";

const sources = ["runs", "jobs", "deliveries"] as const;
type Source = (typeof sources)[number];
export type ActivityFilter = "all" | Source;
export const activityPageSize = 10;

export function activityFilter(value?: string): ActivityFilter {
  return sources.find((source) => source === value) ?? "all";
}

export function activityPage(value?: string) {
  const page = Number(value);
  return Number.isSafeInteger(page) && page > 0 ? page : 1;
}

type ActivityKey = { source: Source; id: string; at: Date };

export async function automationActivity(
  actorId: string,
  filter: ActivityFilter,
  requestedPage: number,
) {
  return readAsActor(actorId, ["OWNER"], async (tx) => {
    // These three models are business-scoped. Raw SQL is needed only for
    // globally ordering the keys before pagination; every branch explicitly
    // binds the verified workspace from the authenticated request.
    const { businessId } = await currentScope();
    const queries = {
      runs: Prisma.sql`SELECT 'runs' AS source, id, COALESCE("completedAt", "startedAt") AS at FROM "WorkspaceJobRun" WHERE "businessId" = ${businessId}`,
      jobs: Prisma.sql`SELECT 'jobs' AS source, id, COALESCE("completedAt", "createdAt") AS at FROM "AutomationJob" WHERE "businessId" = ${businessId}`,
      deliveries: Prisma.sql`SELECT 'deliveries' AS source, id, "deliveredAt" AS at FROM "AutomationDelivery" WHERE "businessId" = ${businessId}`,
    };
    const combined = Prisma.join(
      (filter === "all" ? sources : [filter]).map((source) => queries[source]),
      " UNION ALL ",
    );
    const [count] = await tx.$queryRaw<{ total: bigint }[]>`
      SELECT count(*) AS total FROM (${combined}) AS activity
    `;
    const total = Number(count.total);
    const pages = Math.max(1, Math.ceil(total / activityPageSize));
    const page = Math.min(pages, Math.max(1, requestedPage));
    const keys = await tx.$queryRaw<ActivityKey[]>`
      SELECT source, id, at FROM (${combined}) AS activity
      ORDER BY at DESC, source ASC, id DESC
      LIMIT ${activityPageSize} OFFSET ${(page - 1) * activityPageSize}
    `;
    const ids = (source: Source) =>
      keys.filter((key) => key.source === source).map((key) => key.id);
    const [runs, jobs, deliveries] = await Promise.all([
      tx.workspaceJobRun.findMany({ where: { id: { in: ids("runs") } } }),
      tx.automationJob.findMany({ where: { id: { in: ids("jobs") } } }),
      tx.automationDelivery.findMany({
        where: { id: { in: ids("deliveries") } },
        include: {
          user: { select: { name: true } },
          reminder: { select: { kind: true, title: true } },
        },
      }),
    ]);
    const byId = {
      runs: new Map(
        runs.map((record) => [record.id, { source: "runs" as const, record }]),
      ),
      jobs: new Map(
        jobs.map((record) => [record.id, { source: "jobs" as const, record }]),
      ),
      deliveries: new Map(
        deliveries.map((record) => [
          record.id,
          { source: "deliveries" as const, record },
        ]),
      ),
    };
    const events = keys.flatMap(({ source, id, at }) => {
      const event = byId[source].get(id);
      return event ? [{ ...event, at }] : [];
    });
    return { filter, page, pages, total, events };
  });
}

const names: Record<string, string> = {
  HOURLY_AUTOMATION: "Hourly runner",
  REMINDERS: "Maintenance, certification & station authorization alerts",
  MAINTENANCE: "Maintenance due-date reminders",
  CERTIFICATION: "Certification due-date reminders",
  DEALER: "Legacy dealership reminder",
  CERTIFICATES: "Certificate monitoring",
  CERTIFICATE_EMAIL: "Certificate email alerts",
  OWNER_EMAIL: "Daily owner email",
  PERSONAL: "Personal Notes summaries",
  SUMMARY: "Operations reports",
  PAYROLL: "Weekly payroll reports",
  PAYROLL_EMAIL: "Weekly payroll report email",
  INVOICES: "Dealership invoice drafts",
  INVOICE_APPROVAL: "Dealership invoice approval",
  OPERATIONS: "Recurring operations",
  STAFFING: "Low-volume staffing checks",
  BRIEF: "Georgia Weekly Brief",
  BRIEF_DELIVERY: "Georgia Weekly Brief",
};

export function automationName(kind: string) {
  return (
    names[kind] ??
    kind
      .toLowerCase()
      .replaceAll("_", " ")
      .replace(/^./, (letter) => letter.toUpperCase())
  );
}

export function activityStatus(status: string) {
  return status === "SUCCESS"
    ? "Completed"
    : status
        .toLowerCase()
        .replaceAll("_", " ")
        .replace(/^./, (letter) => letter.toUpperCase());
}

export function runDescription(kind: string, status: string) {
  const name = automationName(kind);
  if (status === "SUCCESS") {
    if (kind === "HOURLY_AUTOMATION") return "Hourly runner checked for work";
    if (kind === "CERTIFICATES") return "Certificate monitoring run completed";
    return `${name} run completed`;
  }
  if (status === "FAILED") return `${name} failed`;
  if (status === "RUNNING") return `${name} is running`;
  return `${name} · ${activityStatus(status)}`;
}
