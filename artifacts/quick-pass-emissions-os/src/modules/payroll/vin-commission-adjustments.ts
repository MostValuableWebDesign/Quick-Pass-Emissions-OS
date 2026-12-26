import { currentBusinessId } from "@/lib/tenancy/scope";
import { readDashboard } from "@/modules/station/dashboard-service";
import { digest } from "@/modules/station/report";
import {
  normalizeInspection,
  type RawInspection,
} from "@/modules/station/history/rules";
import { unseal } from "@/modules/station/history/crypto";
import { id } from "@/lib/validation";
import { audit, phase2, requireRule, type Tx } from "../phase2";
import { performanceEmployee } from "./overview";

const ADJUSTMENT_ACTION = "PAYROLL_VIN_COMMISSION_ADJUSTMENT_APPROVED";
const MAX_ADJUSTMENT_CENTS = 2_000_000_000;

type VerifiedVinEvidence = {
  rowId: string;
  windowId: string;
  inspector: string;
  businessDate: string;
  vinHash: string;
  verifiedAt: string;
};

type ReviewEvidence = { raw: RawInspection; ambiguous: boolean };

async function verifiedEvidenceForPeriod(
  tx: Tx,
  businessId: string,
  period: { startDate: string; endDate: string },
  reviewedAt: Date,
): Promise<VerifiedVinEvidence[]> {
  const rows = await tx.inspectionHistoryRow.findMany({
    where: {
      businessId,
      status: "IMPORTED",
      verifiedVinHash: { not: null },
      verifiedVinAt: { gt: reviewedAt },
      window: {
        businessId,
        startDate: { lte: period.endDate },
        endDate: { gte: period.startDate },
        superseded: false,
        reportPayload: { not: null },
        job: { source: "GA_DASHBOARD", mode: { in: ["PORTAL", "REFRESH"] } },
      },
    },
    select: {
      id: true,
      rowNumber: true,
      payload: true,
      verifiedVinHash: true,
      verifiedVinAt: true,
      window: {
        select: {
          id: true,
          stationHash: true,
          job: { select: { source: true } },
        },
      },
    },
  });
  const evidence: VerifiedVinEvidence[] = [];
  for (const row of rows) {
    if (!row.verifiedVinHash || !row.verifiedVinAt) continue;
    try {
      const staged = unseal<ReviewEvidence>(
        row.payload,
        `window:${row.window.id}:${row.rowNumber}`,
      );
      if (staged.ambiguous) continue;
      const normalized = normalizeInspection(
        staged.raw,
        row.window.stationHash,
        row.window.job.source,
      );
      if (
        normalized.businessDate < period.startDate ||
        normalized.businessDate > period.endDate ||
        !normalized.inspector.trim()
      )
        continue;
      evidence.push({
        rowId: row.id,
        windowId: row.window.id,
        inspector: normalized.inspector,
        businessDate: normalized.businessDate,
        vinHash: row.verifiedVinHash,
        verifiedAt: row.verifiedVinAt.toISOString(),
      });
    } catch {
      // A row that cannot be tied back to its saved original report is not adjustment evidence.
    }
  }
  return evidence.sort(
    (a, b) =>
      a.rowId.localeCompare(b.rowId) ||
      a.verifiedAt.localeCompare(b.verifiedAt),
  );
}

function evidenceFingerprint(rows: VerifiedVinEvidence[]) {
  return digest(
    JSON.stringify(
      rows.map((row) => [
        row.rowId,
        row.windowId,
        row.inspector,
        row.businessDate,
        row.vinHash,
        row.verifiedAt,
      ]),
    ),
  );
}

function normalizedName(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function sameEmployeeName(
  sourceName: string,
  profileName: string,
  payrollNames: string[],
) {
  const source = normalizedName(sourceName);
  const profile = normalizedName(profileName);
  if (!source || !profile) return false;
  if (source === profile) return true;
  const sourceFirst = source.split(" ")[0];
  const profileFirst = profile.split(" ")[0];
  return (
    sourceFirst === profileFirst &&
    payrollNames.filter(
      (name) => normalizedName(name).split(" ")[0] === sourceFirst,
    ).length === 1
  );
}

function adjustmentRows(details: unknown) {
  if (!details || typeof details !== "object" || Array.isArray(details))
    return null;
  const record = details as Record<string, unknown>;
  return typeof record.sourceDigest === "string" &&
    Number.isSafeInteger(record.differenceCents)
    ? {
        sourceDigest: record.sourceDigest,
        differenceCents: record.differenceCents as number,
      }
    : null;
}

export type PendingVinCommissionAdjustment = {
  payrollLineId: string;
  draftId: string;
  periodId: string;
  periodLabel: string;
  startDate: string;
  endDate: string;
  employeeId: string;
  employeeName: string;
  originalCommissionCents: number;
  previouslyApprovedAdjustmentsCents: number;
  revisedEstimateCents: number | null;
  differenceFromOriginalCents: number | null;
  pendingAdjustmentCents: number | null;
  sourceDigest: string;
  evidenceDigest: string;
  reviewedVinRows: number;
  unavailableReason: string | null;
};

export type ApprovedVinCommissionAdjustment = {
  id: string;
  periodId: string;
  periodLabel: string;
  startDate: string;
  endDate: string;
  employeeName: string;
  originalCommissionCents: number;
  revisedEstimateCents: number;
  differenceFromOriginalCents: number;
  differenceCents: number;
  reason: string;
  approvedBy: string;
  approvedAt: string;
};

export async function pendingVinCommissionAdjustments(actorId: string) {
  const contexts = await phase2(actorId, ["OWNER"], async (tx) => {
    const businessId = await currentBusinessId();
    const drafts = await tx.payrollDraft.findMany({
      where: {
        businessId,
        status: "APPROVED",
        reviewedAt: { not: null },
        period: { businessId, status: "APPROVED" },
      },
      include: {
        period: true,
        lines: {
          select: {
            id: true,
            employeeId: true,
            employeeName: true,
            commissionCents: true,
          },
        },
      },
      orderBy: [{ reviewedAt: "desc" }, { id: "desc" }],
      take: 50,
    });
    const result = [];
    for (const draft of drafts) {
      if (!draft.reviewedAt) continue;
      const evidence = await verifiedEvidenceForPeriod(
        tx,
        businessId,
        draft.period,
        draft.reviewedAt,
      );
      if (!evidence.length) continue;
      const ledger = await tx.auditLog.findMany({
        where: {
          businessId,
          action: ADJUSTMENT_ACTION,
          entityId: { in: draft.lines.map((line) => line.id) },
        },
        select: { entityId: true, details: true },
      });
      result.push({
        draft: {
          id: draft.id,
          reviewedAt: draft.reviewedAt,
          period: {
            id: draft.period.id,
            label: draft.period.label,
            startDate: draft.period.startDate,
            endDate: draft.period.endDate,
          },
        },
        lines: draft.lines,
        evidence,
        evidenceDigest: evidenceFingerprint(evidence),
        adjustments: ledger.flatMap((entry) => {
          const parsed = adjustmentRows(entry.details);
          return parsed ? [{ payrollLineId: entry.entityId, ...parsed }] : [];
        }),
      });
    }
    return result;
  });

  const dashboardCache = new Map<
    string,
    Awaited<ReturnType<typeof readDashboard>> | null
  >();
  const proposals: PendingVinCommissionAdjustment[] = [];
  for (const context of contexts) {
    const period = context.draft.period;
    let dashboard = dashboardCache.get(period.id);
    if (dashboard === undefined) {
      try {
        dashboard = await readDashboard(actorId, {
          start: period.startDate,
          end: period.endDate,
          trendDays: "custom",
        });
      } catch {
        dashboard = null;
      }
      dashboardCache.set(period.id, dashboard);
    }
    for (const line of context.lines) {
      const profile = dashboard?.payPlan.profiles.find(
        (candidate) => candidate.id === line.employeeId,
      );
      const profileName =
        profile?.inspector ||
        profile?.name ||
        (!dashboard ? line.employeeName : "");
      const employee =
        profile && dashboard
          ? performanceEmployee(profileName, dashboard.employees)
          : undefined;
      const affectedRows = context.evidence.filter((row) =>
        sameEmployeeName(
          row.inspector,
          profileName,
          context.lines.map((candidate) => candidate.employeeName),
        ),
      );
      if (!affectedRows.length) continue;
      const incomplete =
        !dashboard ||
        !profile ||
        !employee ||
        employee.commissionCents === null ||
        dashboard.missingDates.length > 0 ||
        (dashboard.knownIncompleteDates?.length ?? 0) > 0 ||
        (dashboard.vinReviewIssues?.length ?? 0) > 0;
      const revisedEstimateCents =
        incomplete || !employee ? null : employee.commissionCents;
      const priorAdjustments = context.adjustments
        .filter((adjustment) => adjustment.payrollLineId === line.id)
        .reduce((sum, adjustment) => sum + adjustment.differenceCents, 0);
      const pendingAdjustmentCents =
        revisedEstimateCents === null
          ? null
          : revisedEstimateCents - (line.commissionCents + priorAdjustments);
      if (pendingAdjustmentCents === 0) continue;
      const employeeName = line.employeeName;
      const sourceDigest = digest(
        JSON.stringify({
          payrollLineId: line.id,
          draftId: context.draft.id,
          reviewedAt: context.draft.reviewedAt.toISOString(),
          evidenceDigest: context.evidenceDigest,
          payPlanRevision: dashboard?.payPlan.revision ?? null,
          syncedAt: dashboard?.syncedAt ?? null,
          revisedEstimateCents,
        }),
      );
      if (
        context.adjustments.some(
          (adjustment) =>
            adjustment.payrollLineId === line.id &&
            adjustment.sourceDigest === sourceDigest,
        )
      )
        continue;
      proposals.push({
        payrollLineId: line.id,
        draftId: context.draft.id,
        periodId: period.id,
        periodLabel: period.label,
        startDate: period.startDate,
        endDate: period.endDate,
        employeeId: line.employeeId,
        employeeName,
        originalCommissionCents: line.commissionCents,
        previouslyApprovedAdjustmentsCents: priorAdjustments,
        revisedEstimateCents,
        differenceFromOriginalCents:
          revisedEstimateCents === null
            ? null
            : revisedEstimateCents - line.commissionCents,
        pendingAdjustmentCents,
        sourceDigest,
        evidenceDigest: context.evidenceDigest,
        reviewedVinRows: affectedRows.length,
        unavailableReason: incomplete
          ? "The revised estimate is incomplete. Confirm station coverage, saved VIN reviews, and the employee pay-plan mapping before approval."
          : null,
      });
    }
  }
  return proposals.sort(
    (a, b) =>
      b.endDate.localeCompare(a.endDate) ||
      a.employeeName.localeCompare(b.employeeName),
  );
}

export async function approvedVinCommissionAdjustments(actorId: string) {
  return phase2(actorId, ["OWNER"], async (tx) => {
    const businessId = await currentBusinessId();
    const events = await tx.auditLog.findMany({
      where: { businessId, action: ADJUSTMENT_ACTION },
      include: { actor: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    return events.flatMap((event) => {
      if (!event.details || typeof event.details !== "object") return [];
      const details = event.details as Record<string, unknown>;
      const numeric = [
        details.originalCommissionCents,
        details.revisedEstimateCents,
        details.differenceFromOriginalCents,
        details.differenceCents,
      ];
      if (
        typeof details.periodId !== "string" ||
        typeof details.startDate !== "string" ||
        typeof details.endDate !== "string" ||
        typeof details.employeeName !== "string" ||
        typeof details.reason !== "string" ||
        numeric.some((value) => !Number.isSafeInteger(value))
      )
        return [];
      return [
        {
          id: event.id,
          periodId: details.periodId,
          periodLabel: `${details.startDate}–${details.endDate}`,
          startDate: details.startDate,
          endDate: details.endDate,
          employeeName: details.employeeName,
          originalCommissionCents: details.originalCommissionCents as number,
          revisedEstimateCents: details.revisedEstimateCents as number,
          differenceFromOriginalCents:
            details.differenceFromOriginalCents as number,
          differenceCents: details.differenceCents as number,
          reason: details.reason,
          approvedBy: event.actor?.name || "Owner",
          approvedAt: event.createdAt.toISOString(),
        },
      ];
    });
  });
}

export async function approveVinCommissionAdjustment(
  actorId: string,
  input: { payrollLineId: string; sourceDigest: string; reason: string },
) {
  const payrollLineId = id.parse(input.payrollLineId);
  requireRule(
    /^[a-f0-9]{64}$/.test(input.sourceDigest),
    "Refresh this adjustment.",
  );
  const reason = input.reason.trim();
  requireRule(
    reason.length > 0 && reason.length <= 1000,
    "Enter an adjustment reason between 1 and 1,000 characters.",
  );

  return phase2(actorId, ["OWNER"], async (tx) => {
    const businessId = await currentBusinessId();
    const approvedEvents = await tx.auditLog.findMany({
      where: {
        businessId,
        action: ADJUSTMENT_ACTION,
        entityId: payrollLineId,
      },
      orderBy: { createdAt: "asc" },
      select: { id: true, details: true, createdAt: true, actorId: true },
    });
    const duplicate = approvedEvents.find(
      (event) =>
        adjustmentRows(event.details)?.sourceDigest === input.sourceDigest,
    );
    if (duplicate)
      return {
        approved: true as const,
        duplicate: true as const,
        adjustment: duplicate.details,
      };
    return null;
  }).then(async (existing) => {
    if (existing) return existing;
    const proposal = (await pendingVinCommissionAdjustments(actorId)).find(
      (item) =>
        item.payrollLineId === payrollLineId &&
        item.sourceDigest === input.sourceDigest,
    );
    requireRule(
      proposal &&
        proposal.revisedEstimateCents !== null &&
        proposal.pendingAdjustmentCents !== null &&
        proposal.pendingAdjustmentCents !== 0 &&
        !proposal.unavailableReason,
      "This adjustment changed or is not supported by a complete estimate. Refresh and review it again.",
    );
    const revisedEstimateCents = proposal!.revisedEstimateCents!;
    const pendingAdjustmentCents = proposal!.pendingAdjustmentCents!;

    return phase2(actorId, ["OWNER"], async (tx) => {
      // Serialize against verified VIN and pay-plan writers while refreshing
      // the dashboard snapshot used for this owner approval.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183507)`;
      const businessId = await currentBusinessId();
      const approvedEvents = await tx.auditLog.findMany({
        where: {
          businessId,
          action: ADJUSTMENT_ACTION,
          entityId: payrollLineId,
        },
        orderBy: { createdAt: "asc" },
        select: { id: true, details: true, createdAt: true, actorId: true },
      });
      const duplicate = approvedEvents.find(
        (event) =>
          adjustmentRows(event.details)?.sourceDigest === input.sourceDigest,
      );
      if (duplicate)
        return {
          approved: true as const,
          duplicate: true as const,
          adjustment: duplicate.details,
        };
      const line = await tx.payrollLine.findFirst({
        where: { id: payrollLineId, businessId },
        include: { draft: { include: { period: true } } },
      });
      requireRule(
        line?.draft.status === "APPROVED" &&
          line.draft.reviewedAt &&
          line.draft.period.status === "APPROVED",
        "Only an approved payroll line can receive a separate commission adjustment.",
      );
      requireRule(
        line.commissionCents === proposal.originalCommissionCents,
        "The approved payroll snapshot changed. Refresh before approving.",
      );
      const evidence = await verifiedEvidenceForPeriod(
        tx,
        businessId,
        line.draft.period,
        line.draft.reviewedAt,
      );
      requireRule(
        evidence.length > 0 &&
          evidenceFingerprint(evidence) === proposal.evidenceDigest,
        "VIN-review evidence changed. Refresh and review the estimate again.",
      );
      const dashboard = await readDashboard(actorId, {
        start: line.draft.period.startDate,
        end: line.draft.period.endDate,
        trendDays: "custom",
      });
      const profile = dashboard.payPlan.profiles.find(
        (candidate) => candidate.id === line.employeeId,
      );
      const employee = profile
        ? performanceEmployee(
            profile.inspector || profile.name,
            dashboard.employees,
          )
        : undefined;
      requireRule(
        profile && employee && employee.commissionCents !== null,
        "The current employee pay-plan estimate is unavailable. Refresh before approving.",
      );
      const freshDigest = digest(
        JSON.stringify({
          payrollLineId: line.id,
          draftId: line.draftId,
          reviewedAt: line.draft.reviewedAt.toISOString(),
          evidenceDigest: proposal.evidenceDigest,
          payPlanRevision: dashboard.payPlan.revision,
          syncedAt: dashboard.syncedAt,
          revisedEstimateCents: employee.commissionCents,
        }),
      );
      requireRule(
        employee.commissionCents === revisedEstimateCents &&
          freshDigest === input.sourceDigest,
        "The live commission estimate changed. Refresh and review the adjustment again.",
      );
      const previouslyApprovedAdjustmentsCents = approvedEvents.reduce(
        (sum, event) =>
          sum + (adjustmentRows(event.details)?.differenceCents ?? 0),
        0,
      );
      const differenceCents =
        revisedEstimateCents -
        (line.commissionCents + previouslyApprovedAdjustmentsCents);
      requireRule(
        differenceCents === pendingAdjustmentCents &&
          Number.isSafeInteger(differenceCents) &&
          Math.abs(differenceCents) <= MAX_ADJUSTMENT_CENTS,
        "The approved adjustment amount changed. Refresh before approving.",
      );
      const adjustment = {
        sourceDigest: input.sourceDigest,
        draftId: line.draftId,
        periodId: line.draft.periodId,
        startDate: line.draft.period.startDate,
        endDate: line.draft.period.endDate,
        employeeId: line.employeeId,
        employeeName: line.employeeName,
        originalCommissionCents: line.commissionCents,
        previouslyApprovedAdjustmentsCents,
        revisedEstimateCents,
        differenceFromOriginalCents:
          revisedEstimateCents - line.commissionCents,
        differenceCents,
        verifiedVinRows: proposal.reviewedVinRows,
        reason,
      };
      await audit(tx, actorId, ADJUSTMENT_ACTION, payrollLineId, adjustment);
      return { approved: true as const, duplicate: false as const, adjustment };
    });
  });
}
