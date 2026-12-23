import { businessDate, addDays } from "@/lib/time";
import { automation } from "../automation/transaction";
import { report } from "../finance/service";
import { sumCents } from "../finance/rules";
import { commissionCents, presencePeriodAmounts } from "../payroll/calculations";
import { employeeTestActivity } from "../payroll/test-activity";
import { currentRecords, stationConfig } from "../station/service";
import { BusinessError, type Tx } from "../phase2";
import type { Role } from "@prisma/client";
import { readCertificateInsightsFrom } from "../certificates/order-history";
import { certificateActionableAlert } from "../certificates/actionable-alert";
import { overview } from "../automation/overview";
import { currentScope } from "@/lib/tenancy/scope";
import { businessFeaturePolicy } from "@/modules/business-features/policy";
import { readStationEmissionsProgram } from "@/modules/station/emissions-program";
import { filingDeadline, renewalDateStatus, renewalWarningDays } from "@/modules/renewals/rules";

export type AttentionItem = {
  id: string;
  title: string;
  detail: string;
  href: string;
  severity: "critical" | "urgent" | "soon";
  date: string;
};
const urgency = { critical: 0, urgent: 1, soon: 2 };
export function sortAttention(items: AttentionItem[]) {
  return items.sort(
    (a, b) =>
      urgency[a.severity] - urgency[b.severity] ||
      a.date.localeCompare(b.date) ||
      a.id.localeCompare(b.id),
  );
}
const money = (n: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n / 100);

/** Read only. Share mutation locks and recheck the actor before reading business records. */
export async function businessDashboard(actorId: string, now = new Date()) {
  return automation(actorId, ["OWNER", "ADMIN"], (tx, actor) =>
    dashboardSnapshot(tx, actor.role, now, { includeRenewalTracker: true }),
  );
}

/** Shared read for the Dashboard and owner email. Tracker alerts are in-app only. */
export async function dashboardSnapshot(
  tx: Tx,
  role: Role,
  now: Date,
  options: { includeRenewalTracker?: boolean } = {},
) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183507)`;
  const today = businessDate(now);
  // Managers without the business-wide grant never read invoice, finance or payroll records;
  // the Dashboard leaves those panels out for them.
  const scope = await currentScope();
  const businessWide = scope.businessWideAccess;
  const renewalStationHash =
    options.includeRenewalTracker === true ? scope.activeStationHash : null;
  const featurePolicy = await businessFeaturePolicy(tx, now);
  const enabled = featurePolicy.features;
  const loadStaffRecords =
    enabled.employeeManagement ||
    enabled.payrollTracking ||
    enabled.commissions ||
    enabled.inspectorCertification;
  // Certificates follow the certificate station, not the business-wide grant.
  const certificateAccess = scope.certificateAccess;
  let hash: string | null = null;
  try {
    hash = (await stationConfig()).hash;
  } catch (error) {
    if (!(error instanceof BusinessError)) throw error;
  }
  const [
    finance,
    employees,
    counts,
    policies,
    arrangements,
    periods,
    reminder,
    certificate,
    stationAuthorization,
    stationProgram,
  ] = await Promise.all([
    businessWide && enabled.dealershipBilling ? report(tx, today, today) : Promise.resolve(null),
    loadStaffRecords
      ? tx.employee.findMany({
          select: {
            id: true,
            demo: true,
            certificationExpires: true,
            certificationRenewalProgress: true,
            renewalApplicationSubmittedOn: true,
            certificationRenewalOwner: { select: { name: true } },
            user: { select: { name: true, active: true, role: true } },
          },
        })
      : Promise.resolve([]),
    businessWide ? tx.dailyEmission.findMany({ where: { date: today } }) : Promise.resolve([]),
    businessWide && (enabled.payrollTracking || enabled.commissions)
      ? tx.commissionPolicy.findMany({
          where: { effectiveDate: { lte: today } },
          orderBy: { effectiveDate: "desc" },
        })
      : Promise.resolve([]),
    businessWide && enabled.payrollTracking
      ? tx.payArrangement.findMany({
          where: { effectiveDate: { lte: today } },
          orderBy: { effectiveDate: "desc" },
        })
      : Promise.resolve([]),
    // Aggregate weekly/period hours cannot establish hours worked today.
    businessWide && enabled.payrollTracking
      ? tx.payrollPeriod.findMany({
          where: { startDate: today, endDate: today, status: { not: "CANCELLED" } },
          include: {
            inputs: true,
            drafts: { where: { status: "APPROVED" }, include: { lines: true } },
          },
        })
      : Promise.resolve([]),
    tx.reminderPolicy.findFirst({
      where: { kind: "CERTIFICATION" },
      orderBy: { revision: "desc" },
    }),
    readCertificateInsightsFrom(tx, now),
    renewalStationHash
      ? tx.stationAuthorization.findUnique({
          where: { stationHash: renewalStationHash },
          include: { renewalOwner: { select: { name: true } } },
        })
      : Promise.resolve(null),
    renewalStationHash
      ? readStationEmissionsProgram(tx, renewalStationHash)
      : Promise.resolve(null),
  ]);
  const records = hash ? await currentRecords(tx, hash, today, today) : [];
  const importedToday = hash
    ? await tx.stationImport.findFirst({
        where: {
          stationHash: hash,
          status: "IMPORTED",
          startDate: { lte: today },
          endDate: { gte: today },
        },
        select: { id: true },
      })
    : null;
  const rules = hash
    ? await tx.stationRule.findMany({
        where: { stationHash: hash, effectiveDate: { lte: today } },
        orderBy: { effectiveDate: "desc" },
      })
    : [];
  const retail = records.filter((r) => r.state === "CONFIRMED" && r.disposition === "RETAIL");
  const prices = retail.map((r) => rules.find((p) => p.outcome === r.source.outcome)?.priceCents);
  const priced = prices.filter((p): p is number => p !== undefined);
  const roster = enabled.payrollTracking
    ? employees.filter(
        (e) =>
          e.user.role === "EMPLOYEE" &&
          (e.user.active ||
            counts.some((c) => c.employeeId === e.id) ||
            periods.some(
              (p) =>
                p.inputs.some((i) => i.employeeId === e.id) ||
                p.drafts.some((d) => d.lines.some((l) => l.employeeId === e.id)),
            )),
      )
    : [];
  const activity = await employeeTestActivity(tx, counts);
  const pay = roster.map((employee) => {
    const count = counts.find((c) => c.employeeId === employee.id);
    const worked = count ? (activity.get(count.id) ?? 0) > 0 : false;
    const policy = policies.find((p) => p.employeeId === employee.id);
    const arrangement = arrangements.find((a) => a.employeeId === employee.id) ?? null;
    const singleDay = periods.length === 1 ? periods[0] : null;
    const snapshots = singleDay?.drafts.flatMap((d) =>
      d.lines.filter((l) => l.employeeId === employee.id),
    );
    const snapshot = snapshots?.length === 1 ? snapshots[0] : null;
    let commission: number | null = enabled.commissions
      ? (snapshot?.commissionCents ?? (!worked || policy?.eligible === false ? 0 : null))
      : 0;
    let calculationUnavailable = false;
    if (enabled.commissions && !snapshot && policy?.eligible && count?.approvedAt) {
      try {
        commission = commissionCents(count.count, policy.threshold, policy.rateCents, true, policy);
      } catch {
        calculationUnavailable = true;
      }
    }
    let base: number | null = snapshot?.baseCents ?? null;
    let baseCalculationUnavailable = false;
    if (!snapshot) {
      try {
        base = !worked ? 0 : presencePeriodAmounts(arrangement, 1, []).baseCents;
      } catch {
        baseCalculationUnavailable = true;
      }
    }
    return {
      id: employee.id,
      name: employee.user.name,
      baseCents: base,
      commissionCents: commission,
      missing: [
        ...(base === null
          ? [
              baseCalculationUnavailable
                ? "base-pay calculation exceeds supported range"
                : "approved daily base-pay inputs",
            ]
          : []),
        ...(commission === null
          ? [
              calculationUnavailable
                ? "commission calculation exceeds supported range"
                : !policy
                  ? "commission policy"
                  : "approved test count",
            ]
          : []),
      ],
    };
  });
  const completeBase = pay.length > 0 && pay.every((p) => p.baseCents !== null);
  const completeCommission =
    !enabled.commissions || (pay.length > 0 && pay.every((p) => p.commissionCents !== null));
  const baseCents = completeBase ? sumCents(pay.map((p) => p.baseCents!)) : null;
  const commissionTotal = enabled.commissions
    ? completeCommission
      ? sumCents(pay.map((p) => p.commissionCents!))
      : null
    : 0;
  const attention: AttentionItem[] = [];
  const certificateAlert = certificateAccess
    ? certificateActionableAlert(certificate.portal, certificate.metrics, today, now)
    : null;
  if (certificateAlert) attention.push(certificateAlert);
  // Display window only; this does not create or enable a reminder policy.
  const georgiaRenewals = stationProgram?.isGeorgia === true;
  const certificationDays = renewalWarningDays(georgiaRenewals, reminder?.advanceDays ?? null);
  for (const employee of enabled.inspectorCertification ? employees : []) {
    const expires = employee.certificationExpires;
    if (!employee.user.active || !expires) continue;
    const dateStatus = renewalDateStatus(expires, today, certificationDays, {
      isGeorgia: georgiaRenewals,
      applicationSubmittedOn: employee.renewalApplicationSubmittedOn,
    });
    if (
      dateStatus === "CURRENT" ||
      dateStatus === "APPLICATION_SUBMITTED" ||
      dateStatus === "MISSING" ||
      dateStatus === "NEEDS_REVIEW"
    )
      continue;
    if (!georgiaRenewals && expires > addDays(today, certificationDays)) continue;
    const expired = expires < today;
    const fileByDate = filingDeadline(expires, georgiaRenewals);
    const progress =
      employee.certificationRenewalProgress === "IN_PROGRESS"
        ? "Renewal in progress"
        : "Not started";
    const owner = employee.certificationRenewalOwner?.name
      ? `Renewal owner: ${employee.certificationRenewalOwner.name}`
      : "Renewal owner: unassigned";
    attention.push({
      id: `certification:${employee.id}`,
      title:
        georgiaRenewals && dateStatus === "FILING_DEADLINE_PASSED"
          ? `Filing deadline passed: ${employee.user.name} certification`
          : georgiaRenewals && dateStatus === "FILING_DEADLINE_APPROACHING"
            ? `Filing deadline approaching: ${employee.user.name} certification`
            : `${employee.user.name}: certification ${expired ? "expired" : "expiring"}`,
      detail: options.includeRenewalTracker
        ? [
            georgiaRenewals && fileByDate ? `File by ${fileByDate}` : null,
            `${expired ? "Expired" : "Expires"} ${expires}`,
            employee.renewalApplicationSubmittedOn
              ? `Complete application submitted ${employee.renewalApplicationSubmittedOn}`
              : progress,
            owner.trim(),
          ]
            .filter(Boolean)
            .join(" · ")
        : `${expired ? "Expired" : "Expires"} ${expires}`,
      href: options.includeRenewalTracker
        ? `/certification-renewals#employee-${employee.id}`
        : `/employees/${employee.id}`,
      severity:
        expired || (georgiaRenewals && expires <= today)
          ? "critical"
          : dateStatus === "FILING_DEADLINE_PASSED"
            ? "urgent"
            : "soon",
      date: fileByDate ?? expires,
    });
  }
  if (options.includeRenewalTracker && stationAuthorization?.expiresOn) {
    const expires = stationAuthorization.expiresOn;
    const dateStatus = renewalDateStatus(expires, today, certificationDays, {
      isGeorgia: georgiaRenewals,
      applicationSubmittedOn: stationAuthorization.renewalApplicationSubmittedOn,
    });
    if (
      dateStatus !== "CURRENT" &&
      dateStatus !== "APPLICATION_SUBMITTED" &&
      dateStatus !== "MISSING" &&
      dateStatus !== "NEEDS_REVIEW"
    ) {
      const expired = expires < today;
      const fileByDate = filingDeadline(expires, georgiaRenewals);
      const owner = stationAuthorization.renewalOwner?.name
        ? `Renewal owner: ${stationAuthorization.renewalOwner.name}`
        : "Renewal owner: unassigned";
      const progress =
        stationAuthorization.renewalProgress === "IN_PROGRESS"
          ? "Renewal in progress"
          : "Not started";
      attention.push({
        id: "certification:station-authorization",
        title:
          georgiaRenewals && dateStatus === "FILING_DEADLINE_PASSED"
            ? "Filing deadline passed: station authorization"
            : georgiaRenewals && dateStatus === "FILING_DEADLINE_APPROACHING"
              ? "Filing deadline approaching: station authorization"
              : `Station authorization: ${expired ? "expired" : "expiring"}`,
        detail: [
          georgiaRenewals && fileByDate ? `File by ${fileByDate}` : null,
          `${expired ? "Expired" : "Expires"} ${expires}`,
          stationAuthorization.renewalApplicationSubmittedOn
            ? `Complete application submitted ${stationAuthorization.renewalApplicationSubmittedOn}`
            : progress,
          owner.trim(),
        ]
          .filter(Boolean)
          .join(" · "),
        href: "/certification-renewals#station-authorization",
        severity:
          expired || (georgiaRenewals && expires <= today)
            ? "critical"
            : dateStatus === "FILING_DEADLINE_PASSED"
              ? "urgent"
              : "soon",
        date: fileByDate ?? expires,
      });
    }
  }
  for (const invoice of (enabled.dealershipBilling ? (finance?.aging ?? []) : []).filter(
    (i) => i.days > 0,
  ))
    attention.push({
      id: `invoice:${invoice.id}`,
      title: `${invoice.dealership.name}: overdue invoice ${invoice.number}`,
      detail: `${money(invoice.remainingCents)} outstanding · due ${invoice.dueDate}`,
      href: `/invoices/${invoice.id}`,
      severity: "urgent",
      date: invoice.dueDate,
    });
  // Previously owner-only exception rules stay owner-only after consolidation.
  // Source-derived tasks point to that source, so a maintenance/inventory follow-up
  // cannot duplicate the underlying actionable issue.
  if (role === "OWNER") {
    const exceptions = await overview(tx, now, certificate);
    const existingSources = new Set(attention.map((item) => item.id));
    for (const item of exceptions.items) {
      if (
        [
          "Certificate stock",
          "Certification expiration",
          "Dealership receivable",
          "Inventory warning",
        ].includes(item.kind)
      )
        continue;
      if (existingSources.has(item.id)) continue;
      attention.push({
        id: item.id,
        title: `${item.kind}: ${item.title}`,
        detail: item.date
          ? `Due or recorded ${item.date.slice(0, 10)}`
          : "Review the source record.",
        href: item.href,
        severity: /overdue|downtime|review/i.test(item.kind) ? "urgent" : "soon",
        date: item.date.slice(0, 10),
      });
      existingSources.add(item.id);
    }
  }
  return {
    productScope: "EMISSIONS" as const,
    businessName: featurePolicy.businessName,
    features: enabled,
    featureStatus: featurePolicy.status,
    paydayWeekday: featurePolicy.paydayWeekday,
    today,
    role,
    /** False for Managers without business-wide access: revenue and pay are not loaded. */
    businessWide,
    demo: employees.some((e) => e.demo),
    tests: {
      performed: records.length || importedToday ? records.length : null,
      eligible: records.filter((r) => r.state === "CONFIRMED" && r.eligible === true).length,
      awaitingReview: records.filter((r) => r.state !== "CONFIRMED" || r.eligible === null).length,
      approvedEmployeeCounts: enabled.employeeManagement
        ? sumCents(counts.filter((c) => c.approvedAt).map((c) => c.count))
        : 0,
    },
    revenue: {
      received: finance?.totals.dealerReceipts ?? 0,
      billed: finance?.totals.billed ?? 0,
      retailEstimate: priced.length ? sumCents(priced) : null,
      unpricedRetail: retail.length - priced.length,
      otherEstimates: finance?.totals.estimatedRevenue ?? 0,
      verifiedManual: finance?.totals.verifiedRevenue ?? 0,
      unverifiedManual: finance?.totals.manualRevenue ?? 0,
    },
    pay: enabled.payrollTracking
      ? {
          baseCents,
          commissionCents: commissionTotal,
          knownBaseCents: sumCents(pay.flatMap((p) => (p.baseCents === null ? [] : [p.baseCents]))),
          knownCommissionCents: sumCents(
            pay.flatMap((p) => (p.commissionCents === null ? [] : [p.commissionCents])),
          ),
          grossCents:
            baseCents !== null && commissionTotal !== null
              ? sumCents([baseCents, commissionTotal])
              : null,
          missing: pay.filter((p) => p.missing.length),
          employees: pay.length,
        }
      : {
          baseCents: null,
          commissionCents: null,
          knownBaseCents: 0,
          knownCommissionCents: 0,
          grossCents: null,
          missing: [],
          employees: 0,
        },
    attention: sortAttention(attention),
    /** Null for members without the certificate station: the Dashboard leaves the panel out. */
    certificate: certificateAccess
      ? { portal: certificate.portal, metrics: certificate.metrics }
      : null,
    certificationDays,
    unknownInventory: 0, // Missing GCAF stock is represented by its single verify-stock action.
  };
}
