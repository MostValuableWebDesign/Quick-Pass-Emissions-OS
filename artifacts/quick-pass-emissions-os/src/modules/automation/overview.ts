import { addDays, businessDate } from "@/lib/time";
import { receivable } from "../finance/rules";
import { type Tx } from "../phase2";
import { forecasts } from "./forecasts";
import {
  emissionsTaskWhere,
  emissionsMaintenanceWhere,
  emissionsDowntimeWhere,
} from "@/lib/product-scope";
import {
  readCertificateInsightsFrom,
  type CertificateInsightsData,
} from "../certificates/order-history";
import { certificateActionableAlert } from "../certificates/actionable-alert";
import { certificateBalanceIsCurrent, certificatesLow } from "../certificates/portal-types";
import { currentScope } from "@/lib/tenancy/scope";
import { businessFeaturePolicy } from "@/modules/business-features/policy";
export async function overview(
  tx: Tx,
  now = new Date(),
  knownCertificate?: CertificateInsightsData,
) {
  const today = businessDate(now);
  // Payroll drafts and invoices are business-wide; Managers without the grant skip them.
  const scope = await currentScope();
  const businessWide = scope.businessWideAccess;
  const featurePolicy = await businessFeaturePolicy(tx, now);
  // Certificates belong to the certificate station; members without it see no certificate
  // inventory, forecast or alert.
  const certificateAccess = scope.certificateAccess;
  const [tasks, maintenance, downtime, employees, payroll, invoices, rawInventory, certificate] =
    await Promise.all([
      tx.taskInstance.findMany({
        where: {
          ...emissionsTaskWhere,
          OR: [
            { status: { notIn: ["COMPLETED", "CANCELLED"] }, dueAt: { lt: now } },
            { status: "COMPLETED", reviewRequired: true, reviewedAt: null },
          ],
        },
        include: { template: { select: { workspaceKey: true } } },
        orderBy: [{ dueAt: "asc" }, { id: "asc" }],
      }),
      tx.maintenanceTicket.findMany({
        where: { ...emissionsMaintenanceWhere, status: { notIn: ["COMPLETED", "CANCELLED"] } },
        orderBy: [{ dueAt: "asc" }, { id: "asc" }],
      }),
      tx.downtimeEvent.findMany({
        where: { ...emissionsDowntimeWhere, endedAt: null },
        orderBy: { id: "asc" },
      }),
      tx.employee.findMany({
        where: { user: { active: true }, certificationExpires: { not: null } },
        select: { id: true, certificationExpires: true, user: { select: { name: true } } },
        orderBy: { id: "asc" },
      }),
      businessWide
        ? tx.payrollDraft.findMany({
            where: { status: "DRAFT" },
            select: { id: true, periodId: true },
            orderBy: { id: "asc" },
          })
        : Promise.resolve([]),
      businessWide && featurePolicy.features.dealershipBilling
        ? tx.dealerInvoice.findMany({
            where: { approvedAt: { not: null }, voidDate: null, issueDate: { lte: today } },
            include: { payments: true },
            orderBy: { id: "asc" },
          })
        : Promise.resolve([]),
      forecasts(tx, today),
      knownCertificate ?? readCertificateInsightsFrom(tx, now),
    ]);
  const certificateCurrent = certificateBalanceIsCurrent(certificate.portal, now);
  const inventory = rawInventory
    .filter((item) => certificateAccess || item.key !== "certificates")
    .map((item) =>
      item.key === "certificates"
        ? {
            ...item,
            connected: certificate.portal.connected,
            balance: certificate.portal.balance,
            threshold: certificate.portal.threshold,
            low:
              certificateCurrent &&
              certificatesLow(certificate.portal.balance, certificate.portal.threshold),
            state: !certificate.portal.connected
              ? "GCAF_NOT_CONNECTED"
              : certificateCurrent
                ? "GCAF_CURRENT"
                : certificate.portal.balance === null
                  ? "UNKNOWN_STOCK"
                  : "STALE_STOCK",
            checkedAt: certificate.portal.checkedAt,
            station: certificate.portal.station,
            analyzer: certificate.portal.analyzer,
            forecastDaysRemaining: certificate.metrics.daysRemaining,
            averageDailyOrderRate: certificate.metrics.averageDailyRate,
            estimatedDaysRemaining: certificateCurrent ? certificate.metrics.daysRemaining : null,
            depletionDate: certificateCurrent ? certificate.metrics.depletionDate : null,
            averageDailyUsage: null,
            limits:
              "Balance from the last successful GCAF check. Depletion uses saved analyzer order intervals as a planning proxy, not verified consumption. Stale balances do not support current reorder or runout alerts.",
          }
        : item,
    );
  const certPolicy = await tx.reminderPolicy.findFirst({
    where: { kind: "CERTIFICATION" },
    orderBy: { revision: "desc" },
  });
  const maintenancePolicy = await tx.reminderPolicy.findFirst({
    where: { kind: "MAINTENANCE" },
    orderBy: { revision: "desc" },
  });
  const certificateAlert = certificateAccess
    ? certificateActionableAlert(certificate.portal, certificate.metrics, today, now)
    : null;
  const items = [
    ...tasks
      .filter(
        (t) =>
          t.template.workspaceKey !== "inventory:certificates" &&
          !t.template.workspaceKey?.startsWith("maintenance:"),
      )
      .map((t) => ({
        id: `task:${t.id}`,
        kind: t.status === "COMPLETED" ? "Pending responsibility review" : "Overdue responsibility",
        title: t.title,
        href: `/tasks/${t.id}`,
        date: t.dueAt.toISOString(),
        amountCents: null,
      })),
    ...maintenance
      .filter(
        (t) =>
          t.targetDate <= addDays(today, maintenancePolicy?.advanceDays ?? 0) ||
          t.status === "AWAITING_REVIEW",
      )
      .map((t) => ({
        id: `maintenance:${t.id}`,
        kind:
          t.status === "AWAITING_REVIEW"
            ? "Pending maintenance review"
            : t.dueAt < now
              ? "Overdue maintenance"
              : "Upcoming maintenance",
        title: t.title,
        href: `/maintenance/${t.id}`,
        date: t.targetDate,
        amountCents: null,
      })),
    ...downtime.map((d) => ({
      id: `downtime:${d.id}`,
      kind: "Unresolved downtime",
      title: d.reason,
      href: d.bayId ? "/carwash" : "/equipment",
      date: d.startedAt.toISOString(),
      amountCents: null,
    })),
    ...employees
      .filter((e) => e.certificationExpires! <= addDays(today, certPolicy?.advanceDays ?? 0))
      .map((e) => ({
        id: `certification:${e.id}`,
        kind: "Certification expiration",
        title: e.user.name,
        href: `/employees/${e.id}`,
        date: e.certificationExpires!,
        amountCents: null,
      })),
    ...inventory
      .filter(
        (i) =>
          i.key !== "certificates" &&
          (i.low || ["UNKNOWN_STOCK", "INSUFFICIENT_HISTORY", "UNCONFIGURED"].includes(i.state)),
      )
      .map((i) => ({
        id: `inventory:${i.key}`,
        kind: "Inventory warning",
        title: `${i.name}: ${i.state}${i.low ? " / low recorded stock" : ""}`,
        href: i.key === "certificates" ? "/certificates" : "/chemicals",
        date: today,
        amountCents: null,
      })),
    ...(certificateAlert
      ? [
          {
            id: certificateAlert.id,
            kind: "Certificate stock",
            title: certificateAlert.title,
            href: "/certificates#portal",
            date: today,
            amountCents: null,
          },
        ]
      : []),
    ...payroll.map((d) => ({
      id: `payroll-review:${d.periodId}`,
      kind: "Payroll awaiting review",
      title: "Gross draft awaiting independent review",
      href: `/payroll/${d.periodId}`,
      date: today,
      amountCents: null,
    })),
    ...invoices.flatMap((i) => {
      const r = receivable(i, i.payments, today);
      return r.remainingCents > 0
        ? [
            {
              id: `invoice:${i.id}`,
              kind: "Dealership receivable",
              title: i.number,
              href: `/invoices/${i.id}`,
              date: i.dueDate,
              amountCents: r.remainingCents,
            },
          ]
        : [];
    }),
  ];
  return {
    generatedAt: now.toISOString(),
    today,
    items,
    inventory,
    certificate,
    limits:
      "Live exception state at generation, not complete books. Upcoming windows use the owner's reminder policies; without a policy only due/expired records appear. Financial amounts are recorded receivables, not bank balances.",
  };
}
