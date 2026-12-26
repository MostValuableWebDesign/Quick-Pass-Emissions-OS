import { currentBusinessId } from "@/lib/tenancy/scope";
import { id } from "@/lib/validation";
import { randomUUID } from "node:crypto";
import { csvCell } from "./calculations";
import { audit, phase2, requireRule, type Tx } from "../phase2";

const APPROVED = "PAYROLL_VIN_COMMISSION_ADJUSTMENT_APPROVED";
const INCLUDED = "PAYROLL_VIN_COMMISSION_ADJUSTMENT_INCLUDED";
const REVERSED = "PAYROLL_VIN_COMMISSION_ADJUSTMENT_REVERSED";
const CORRECTION_REVIEWED =
  "PAYROLL_VIN_COMMISSION_ADJUSTMENT_CORRECTION_REVIEWED";
const CORRECTION_INCLUDED =
  "PAYROLL_VIN_COMMISSION_ADJUSTMENT_CORRECTION_INCLUDED";
const MAX_EXPORT_ROWS = 100;
const MAX_ADJUSTMENT_CENTS = 2_000_000_000;

type Details = Record<string, unknown>;

type PayrollRunSummary = {
  payrollDraftId: string;
  payrollPeriodId: string;
  label: string;
  startDate: string;
  endDate: string;
};

type ApprovalData = {
  draftId: string;
  periodId: string;
  startDate: string;
  endDate: string;
  employeeId: string;
  employeeName: string;
  originalCommissionCents: number;
  revisedEstimateCents: number;
  differenceFromOriginalCents: number;
  differenceCents: number;
  reason: string;
};

type ReversalData = {
  adjustmentId: string;
  reason: string;
  amountCents: number;
  includedBeforeReversal: boolean;
  priorPayrollRun: PayrollRunSummary | null;
};

function details(value: unknown): Details | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Details)
    : null;
}

function stringField(value: unknown, field: string) {
  const current = details(value)?.[field];
  return typeof current === "string" && current.trim() ? current : null;
}

function integerField(value: unknown, field: string) {
  const current = details(value)?.[field];
  return Number.isSafeInteger(current) ? (current as number) : null;
}

function approvalData(value: unknown): ApprovalData | null {
  const parsed = details(value);
  if (!parsed) return null;
  const draftId = stringField(value, "draftId");
  const periodId = stringField(value, "periodId");
  const startDate = stringField(value, "startDate");
  const endDate = stringField(value, "endDate");
  const employeeId = stringField(value, "employeeId");
  const employeeName = stringField(value, "employeeName");
  const reason = stringField(value, "reason");
  const originalCommissionCents = integerField(
    value,
    "originalCommissionCents",
  );
  const revisedEstimateCents = integerField(value, "revisedEstimateCents");
  const differenceFromOriginalCents = integerField(
    value,
    "differenceFromOriginalCents",
  );
  const differenceCents = integerField(value, "differenceCents");
  if (
    !draftId ||
    !periodId ||
    !startDate ||
    !endDate ||
    !employeeId ||
    !employeeName ||
    !reason ||
    originalCommissionCents === null ||
    revisedEstimateCents === null ||
    differenceFromOriginalCents === null ||
    differenceCents === null
  )
    return null;
  return {
    draftId,
    periodId,
    startDate,
    endDate,
    employeeId,
    employeeName,
    originalCommissionCents,
    revisedEstimateCents,
    differenceFromOriginalCents,
    differenceCents,
    reason,
  };
}

function payrollRunSummary(value: unknown): PayrollRunSummary | null {
  const parsed = details(value);
  if (!parsed) return null;
  const payrollDraftId = stringField(value, "payrollDraftId");
  const payrollPeriodId = stringField(value, "payrollPeriodId");
  const label =
    stringField(value, "payrollPeriodLabel") ?? stringField(value, "label");
  const startDate =
    stringField(value, "payrollStartDate") ?? stringField(value, "startDate");
  const endDate =
    stringField(value, "payrollEndDate") ?? stringField(value, "endDate");
  if (!payrollDraftId || !payrollPeriodId || !label || !startDate || !endDate)
    return null;
  return { payrollDraftId, payrollPeriodId, label, startDate, endDate };
}

function reversalData(value: unknown): ReversalData | null {
  const adjustmentId = stringField(value, "adjustmentId");
  const reason = stringField(value, "reason");
  const amountCents = integerField(value, "amountCents");
  const includedBeforeReversal = details(value)?.includedBeforeReversal;
  if (
    !adjustmentId ||
    !reason ||
    amountCents === null ||
    typeof includedBeforeReversal !== "boolean"
  )
    return null;
  return {
    adjustmentId,
    reason,
    amountCents,
    includedBeforeReversal,
    priorPayrollRun: payrollRunSummary(details(value)?.priorPayrollRun),
  };
}

function actionDetails(value: unknown, field: string) {
  return stringField(value, field);
}

function requiredReason(input: string, label: string) {
  const reason = input.trim();
  requireRule(
    reason.length > 0 && reason.length <= 1000,
    `Enter a ${label} between 1 and 1,000 characters.`,
  );
  return reason;
}

function moneyFromCents(cents: number) {
  const sign = cents < 0 ? "-" : "";
  const absolute = Math.abs(cents);
  return `${sign}${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, "0")}`;
}

function csvValue(value: string) {
  return /^-?\d+\.\d{2}$/.test(value) ? value : csvCell(value);
}

async function allEvents(tx: Tx, businessId: string, lineIds?: string[]) {
  return tx.auditLog.findMany({
    where: {
      businessId,
      action: {
        in: [
          APPROVED,
          INCLUDED,
          REVERSED,
          CORRECTION_REVIEWED,
          CORRECTION_INCLUDED,
        ],
      },
      ...(lineIds ? { entityId: { in: lineIds } } : {}),
    },
    include: { actor: { select: { name: true } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 2000,
  });
}

async function runChoices(
  tx: Tx,
  businessId: string,
  employeeId: string,
  afterDate: string,
) {
  const drafts = await tx.payrollDraft.findMany({
    where: {
      businessId,
      status: "APPROVED",
      period: { businessId, status: "APPROVED" },
      lines: { some: { businessId, employeeId } },
    },
    select: {
      id: true,
      period: {
        select: { id: true, label: true, startDate: true, endDate: true },
      },
    },
    orderBy: { createdAt: "asc" },
    take: 200,
  });
  return drafts
    .filter((draft) => draft.period.startDate > afterDate)
    .map((draft) => ({
      payrollDraftId: draft.id,
      payrollPeriodId: draft.period.id,
      label: draft.period.label,
      startDate: draft.period.startDate,
      endDate: draft.period.endDate,
    }));
}

async function requirePayrollRun(
  tx: Tx,
  businessId: string,
  employeeId: string,
  payrollDraftId: string,
  afterDate: string,
) {
  const draft = await tx.payrollDraft.findFirst({
    where: {
      id: payrollDraftId,
      businessId,
      status: "APPROVED",
      period: {
        businessId,
        status: "APPROVED",
        startDate: { gt: afterDate },
      },
      lines: { some: { businessId, employeeId } },
    },
    select: {
      id: true,
      period: {
        select: { id: true, label: true, startDate: true, endDate: true },
      },
    },
  });
  requireRule(
    draft,
    "Choose an approved payroll run for this employee after the original pay period.",
  );
  return {
    payrollDraftId: draft.id,
    payrollPeriodId: draft.period.id,
    label: draft.period.label,
    startDate: draft.period.startDate,
    endDate: draft.period.endDate,
  };
}

export type AwaitingPayrollEntry = {
  id: string;
  originalAdjustmentId: string;
  kind: "APPROVED_ADJUSTMENT" | "REVERSAL_CORRECTION";
  employeeId: string;
  employeeName: string;
  originalPeriodLabel: string;
  originalStartDate: string;
  originalEndDate: string;
  amountCents: number;
  reason: string;
  eligiblePayrollRuns: PayrollRunSummary[];
};

export type ApprovedVinCommissionAdjustment = {
  id: string;
  periodId: string;
  periodLabel: string;
  startDate: string;
  endDate: string;
  employeeId: string;
  employeeName: string;
  originalCommissionCents: number;
  revisedEstimateCents: number;
  differenceFromOriginalCents: number;
  differenceCents: number;
  reason: string;
  approvedBy: string;
  approvedAt: string;
  status:
    | "AWAITING_PAYROLL_ENTRY"
    | "INCLUDED_IN_PAYROLL"
    | "REVERSED_BEFORE_PAYROLL";
  includedInPayroll:
    | (PayrollRunSummary & {
        recordedAt: string;
        recordedBy: string;
      })
    | null;
  reversal: {
    id: string;
    amountCents: number;
    reason: string;
    reversedAt: string;
    reversedBy: string;
    status:
      | "REVERSED_BEFORE_PAYROLL"
      | "CORRECTION_REVIEW_REQUIRED"
      | "CORRECTION_AWAITING_PAYROLL_ENTRY"
      | "CORRECTION_INCLUDED_IN_PAYROLL";
    reviewedAt: string | null;
    reviewedBy: string | null;
    reviewReason: string | null;
    includedInPayroll:
      | (PayrollRunSummary & {
          recordedAt: string;
          recordedBy: string;
        })
      | null;
  } | null;
};

export async function vinCommissionAdjustmentLedger(actorId: string) {
  return phase2(actorId, ["OWNER"], async (tx) => {
    const businessId = await currentBusinessId();
    const events = await allEvents(tx, businessId);
    const approvals = events.filter((event) => event.action === APPROVED);
    const lineIds = [...new Set(approvals.map((event) => event.entityId))];
    const related = await allEvents(tx, businessId, lineIds);
    const included = related.filter((event) => event.action === INCLUDED);
    const reversals = related.filter((event) => event.action === REVERSED);
    const reviews = related.filter(
      (event) => event.action === CORRECTION_REVIEWED,
    );
    const correctionInclusions = related.filter(
      (event) => event.action === CORRECTION_INCLUDED,
    );
    const approved: ApprovedVinCommissionAdjustment[] = [];
    const awaitingPayrollEntry: AwaitingPayrollEntry[] = [];

    for (const event of approvals) {
      const data = approvalData(event.details);
      if (!data) continue;
      const inclusionEvent = included.find(
        (candidate) =>
          actionDetails(candidate.details, "adjustmentId") === event.id,
      );
      const inclusionRun = inclusionEvent
        ? payrollRunSummary(inclusionEvent.details)
        : null;
      const reversalEvent = reversals.find(
        (candidate) =>
          actionDetails(candidate.details, "adjustmentId") === event.id,
      );
      const reversal = reversalEvent
        ? reversalData(reversalEvent.details)
        : null;
      const reviewEvent = reversalEvent
        ? reviews.find(
            (candidate) =>
              actionDetails(candidate.details, "reversalId") ===
              reversalEvent.id,
          )
        : undefined;
      const correctionInclusion = reversalEvent
        ? correctionInclusions.find(
            (candidate) =>
              actionDetails(candidate.details, "reversalId") ===
              reversalEvent.id,
          )
        : undefined;
      const correctionRun = correctionInclusion
        ? payrollRunSummary(correctionInclusion.details)
        : null;
      const approvalStatus =
        reversalEvent && !inclusionEvent
          ? "REVERSED_BEFORE_PAYROLL"
          : inclusionEvent
            ? "INCLUDED_IN_PAYROLL"
            : "AWAITING_PAYROLL_ENTRY";
      let reversalStatus: ApprovedVinCommissionAdjustment["reversal"] extends infer R
        ? R extends { status: infer S }
          ? S
          : never
        : never;
      if (reversal && !reversal.includedBeforeReversal) {
        reversalStatus = "REVERSED_BEFORE_PAYROLL";
      } else if (correctionInclusion) {
        reversalStatus = "CORRECTION_INCLUDED_IN_PAYROLL";
      } else if (reviewEvent) {
        reversalStatus = "CORRECTION_AWAITING_PAYROLL_ENTRY";
      } else if (reversal) {
        reversalStatus = "CORRECTION_REVIEW_REQUIRED";
      }

      const reversalView =
        reversal && reversalEvent
          ? {
              id: reversalEvent.id,
              amountCents: reversal.amountCents,
              reason: reversal.reason,
              reversedAt: reversalEvent.createdAt.toISOString(),
              reversedBy: reversalEvent.actor?.name || "Owner",
              status: reversalStatus!,
              reviewedAt: reviewEvent?.createdAt.toISOString() ?? null,
              reviewedBy: reviewEvent?.actor?.name ?? null,
              reviewReason: stringField(reviewEvent?.details, "reason") ?? null,
              includedInPayroll:
                correctionInclusion && correctionRun
                  ? {
                      ...correctionRun,
                      recordedAt: correctionInclusion.createdAt.toISOString(),
                      recordedBy: correctionInclusion.actor?.name || "Owner",
                    }
                  : null,
            }
          : null;

      approved.push({
        id: event.id,
        periodId: data.periodId,
        periodLabel: `${data.startDate}–${data.endDate}`,
        startDate: data.startDate,
        endDate: data.endDate,
        employeeId: data.employeeId,
        employeeName: data.employeeName,
        originalCommissionCents: data.originalCommissionCents,
        revisedEstimateCents: data.revisedEstimateCents,
        differenceFromOriginalCents: data.differenceFromOriginalCents,
        differenceCents: data.differenceCents,
        reason: data.reason,
        approvedBy: event.actor?.name || "Owner",
        approvedAt: event.createdAt.toISOString(),
        status: approvalStatus,
        includedInPayroll:
          inclusionEvent && inclusionRun
            ? {
                ...inclusionRun,
                recordedAt: inclusionEvent.createdAt.toISOString(),
                recordedBy: inclusionEvent.actor?.name || "Owner",
              }
            : null,
        reversal: reversalView,
      });

      if (approvalStatus === "AWAITING_PAYROLL_ENTRY") {
        awaitingPayrollEntry.push({
          id: event.id,
          originalAdjustmentId: event.id,
          kind: "APPROVED_ADJUSTMENT",
          employeeId: data.employeeId,
          employeeName: data.employeeName,
          originalPeriodLabel: `${data.startDate}–${data.endDate}`,
          originalStartDate: data.startDate,
          originalEndDate: data.endDate,
          amountCents: data.differenceCents,
          reason: data.reason,
          eligiblePayrollRuns: await runChoices(
            tx,
            businessId,
            data.employeeId,
            data.endDate,
          ),
        });
      }
      if (
        reversal &&
        reversal.includedBeforeReversal &&
        reviewEvent &&
        !correctionInclusion &&
        reversal.priorPayrollRun
      ) {
        awaitingPayrollEntry.push({
          id: reversalEvent!.id,
          originalAdjustmentId: event.id,
          kind: "REVERSAL_CORRECTION",
          employeeId: data.employeeId,
          employeeName: data.employeeName,
          originalPeriodLabel: `${data.startDate}–${data.endDate}`,
          originalStartDate: data.startDate,
          originalEndDate: data.endDate,
          amountCents: reversal.amountCents,
          reason: reversal.reason,
          eligiblePayrollRuns: await runChoices(
            tx,
            businessId,
            data.employeeId,
            reversal.priorPayrollRun.endDate,
          ),
        });
      }
    }
    return {
      approved: approved.sort(
        (a, b) =>
          b.approvedAt.localeCompare(a.approvedAt) ||
          a.employeeName.localeCompare(b.employeeName),
      ),
      awaitingPayrollEntry: awaitingPayrollEntry.sort(
        (a, b) =>
          a.originalStartDate.localeCompare(b.originalStartDate) ||
          a.employeeName.localeCompare(b.employeeName),
      ),
    };
  });
}

export async function recordVinCommissionAdjustmentInPayroll(
  actorId: string,
  input: { adjustmentId: string; payrollDraftId: string },
) {
  const adjustmentId = id.parse(input.adjustmentId);
  const payrollDraftId = id.parse(input.payrollDraftId);
  return phase2(actorId, ["OWNER"], async (tx) => {
    const businessId = await currentBusinessId();
    const approval = await tx.auditLog.findFirst({
      where: { id: adjustmentId, businessId, action: APPROVED },
      select: { id: true, entityId: true, details: true },
    });
    const data = approvalData(approval?.details);
    requireRule(data && approval, "Approved commission adjustment not found.");
    const events = await allEvents(tx, businessId, [approval.entityId]);
    const existing = events.find(
      (event) =>
        event.action === INCLUDED &&
        actionDetails(event.details, "adjustmentId") === adjustmentId,
    );
    if (existing) {
      const existingRun = stringField(existing.details, "payrollDraftId");
      requireRule(
        existingRun === payrollDraftId,
        "This adjustment is already recorded in a different payroll run.",
      );
      return { included: true as const, duplicate: true as const };
    }
    requireRule(
      !events.some(
        (event) =>
          event.action === REVERSED &&
          actionDetails(event.details, "adjustmentId") === adjustmentId,
      ),
      "This adjustment was reversed and cannot be entered into payroll.",
    );
    const run = await requirePayrollRun(
      tx,
      businessId,
      data.employeeId,
      payrollDraftId,
      data.endDate,
    );
    await audit(tx, actorId, INCLUDED, approval.entityId, {
      adjustmentId,
      ...run,
      payrollPeriodLabel: run.label,
      payrollStartDate: run.startDate,
      payrollEndDate: run.endDate,
      employeeId: data.employeeId,
      employeeName: data.employeeName,
      amountCents: data.differenceCents,
      status: "INCLUDED_IN_PAYROLL",
    });
    return { included: true as const, duplicate: false as const };
  });
}

export async function reverseVinCommissionAdjustment(
  actorId: string,
  input: { adjustmentId: string; reason: string },
) {
  const adjustmentId = id.parse(input.adjustmentId);
  const reason = requiredReason(input.reason, "reversal reason");
  return phase2(actorId, ["OWNER"], async (tx) => {
    const businessId = await currentBusinessId();
    const approval = await tx.auditLog.findFirst({
      where: { id: adjustmentId, businessId, action: APPROVED },
      select: { id: true, entityId: true, details: true },
    });
    const data = approvalData(approval?.details);
    requireRule(data && approval, "Approved commission adjustment not found.");
    const events = await allEvents(tx, businessId, [approval.entityId]);
    const prior = events.find(
      (event) =>
        event.action === REVERSED &&
        actionDetails(event.details, "adjustmentId") === adjustmentId,
    );
    if (prior)
      return {
        reversed: true as const,
        duplicate: true as const,
        reversalId: prior.id,
      };
    const inclusion = events.find(
      (event) =>
        event.action === INCLUDED &&
        actionDetails(event.details, "adjustmentId") === adjustmentId,
    );
    const priorPayrollRun = inclusion
      ? payrollRunSummary(inclusion.details)
      : null;
    requireRule(
      !inclusion || priorPayrollRun,
      "The existing payroll-entry audit is incomplete. Stop and review it before reversing this adjustment.",
    );
    const includedBeforeReversal = Boolean(inclusion);
    const amountCents = -data.differenceCents;
    requireRule(
      Number.isSafeInteger(amountCents) &&
        Math.abs(amountCents) <= MAX_ADJUSTMENT_CENTS,
      "This reversal amount is outside the supported range.",
    );
    const reversalId = randomUUID();
    await tx.auditLog.create({
      data: {
        id: reversalId,
        businessId,
        actorId,
        action: REVERSED,
        entityId: approval.entityId,
        details: {
          adjustmentId,
          amountCents,
          reason,
          includedBeforeReversal,
          priorPayrollRun,
          status: includedBeforeReversal
            ? "CORRECTION_REVIEW_REQUIRED"
            : "REVERSED_BEFORE_PAYROLL",
        },
      },
    });
    return {
      reversed: true as const,
      duplicate: false as const,
      reversalId,
      reviewRequired: includedBeforeReversal,
    };
  });
}

export async function reviewVinCommissionAdjustmentCorrection(
  actorId: string,
  input: { reversalId: string; reason: string },
) {
  const reversalId = id.parse(input.reversalId);
  const reason = requiredReason(input.reason, "correction review reason");
  return phase2(actorId, ["OWNER"], async (tx) => {
    const businessId = await currentBusinessId();
    const reversal = await tx.auditLog.findFirst({
      where: { id: reversalId, businessId, action: REVERSED },
      select: { id: true, entityId: true, details: true },
    });
    const data = reversalData(reversal?.details);
    requireRule(
      reversal && data?.includedBeforeReversal,
      "Only a reversal of an adjustment already included in payroll needs future-run review.",
    );
    const events = await allEvents(tx, businessId, [reversal.entityId]);
    const existing = events.find(
      (event) =>
        event.action === CORRECTION_REVIEWED &&
        actionDetails(event.details, "reversalId") === reversalId,
    );
    if (existing) return { reviewed: true as const, duplicate: true as const };
    await audit(tx, actorId, CORRECTION_REVIEWED, reversal.entityId, {
      adjustmentId: data.adjustmentId,
      reversalId,
      reason,
      status: "CORRECTION_AWAITING_PAYROLL_ENTRY",
    });
    return { reviewed: true as const, duplicate: false as const };
  });
}

export async function recordVinCommissionCorrectionInPayroll(
  actorId: string,
  input: { reversalId: string; payrollDraftId: string },
) {
  const reversalId = id.parse(input.reversalId);
  const payrollDraftId = id.parse(input.payrollDraftId);
  return phase2(actorId, ["OWNER"], async (tx) => {
    const businessId = await currentBusinessId();
    const reversal = await tx.auditLog.findFirst({
      where: { id: reversalId, businessId, action: REVERSED },
      select: { id: true, entityId: true, details: true },
    });
    const data = reversalData(reversal?.details);
    requireRule(
      reversal && data?.includedBeforeReversal && data.priorPayrollRun,
      "Future payroll correction not found.",
    );
    const events = await allEvents(tx, businessId, [reversal.entityId]);
    const reviewed = events.find(
      (event) =>
        event.action === CORRECTION_REVIEWED &&
        actionDetails(event.details, "reversalId") === reversalId,
    );
    requireRule(
      reviewed,
      "An owner must review this correction before it can be included in a future payroll run.",
    );
    const existing = events.find(
      (event) =>
        event.action === CORRECTION_INCLUDED &&
        actionDetails(event.details, "reversalId") === reversalId,
    );
    if (existing) {
      const existingRun = stringField(existing.details, "payrollDraftId");
      requireRule(
        existingRun === payrollDraftId,
        "This correction is already recorded in a different payroll run.",
      );
      return { included: true as const, duplicate: true as const };
    }
    const approval = await tx.auditLog.findFirst({
      where: { id: data.adjustmentId, businessId, action: APPROVED },
      select: { details: true },
    });
    const approvalValues = approvalData(approval?.details);
    requireRule(approvalValues, "Original approved adjustment not found.");
    const run = await requirePayrollRun(
      tx,
      businessId,
      approvalValues.employeeId,
      payrollDraftId,
      data.priorPayrollRun.endDate,
    );
    await audit(tx, actorId, CORRECTION_INCLUDED, reversal.entityId, {
      adjustmentId: data.adjustmentId,
      reversalId,
      ...run,
      payrollPeriodLabel: run.label,
      payrollStartDate: run.startDate,
      payrollEndDate: run.endDate,
      employeeId: approvalValues.employeeId,
      employeeName: approvalValues.employeeName,
      amountCents: data.amountCents,
      status: "CORRECTION_INCLUDED_IN_PAYROLL",
    });
    return { included: true as const, duplicate: false as const };
  });
}

export async function exportAwaitingVinCommissionAdjustments(
  actorId: string,
  selectedIds: string[],
) {
  requireRule(
    selectedIds.length > 0 && selectedIds.length <= MAX_EXPORT_ROWS,
    `Select between 1 and ${MAX_EXPORT_ROWS} payroll entries to export.`,
  );
  const ids = selectedIds.map((selectedId) => id.parse(selectedId));
  requireRule(
    new Set(ids).size === ids.length,
    "Remove duplicate entries from the export selection.",
  );
  const ledger = await vinCommissionAdjustmentLedger(actorId);
  const entries = ids.map((entryId) =>
    ledger.awaitingPayrollEntry.find((entry) => entry.id === entryId),
  );
  requireRule(
    entries.every((entry) => entry !== undefined),
    "Refresh the payroll adjustment list; one or more selected entries are no longer awaiting payroll entry.",
  );
  const selected = entries as AwaitingPayrollEntry[];
  const rows = [
    [
      "Entry type",
      "Adjustment ID",
      "Original adjustment ID",
      "Employee",
      "Employee ID",
      "Original pay period",
      "Amount (USD)",
      "Reason",
      "Status",
    ],
    ...selected.map((entry) => [
      entry.kind,
      entry.id,
      entry.originalAdjustmentId,
      entry.employeeName,
      entry.employeeId,
      entry.originalPeriodLabel,
      moneyFromCents(entry.amountCents),
      entry.reason,
      "AWAITING_PAYROLL_ENTRY",
    ]),
  ];
  const totals = new Map<string, { employeeName: string; cents: number }>();
  for (const entry of selected)
    totals.set(entry.employeeId, {
      employeeName: entry.employeeName,
      cents: (totals.get(entry.employeeId)?.cents ?? 0) + entry.amountCents,
    });
  for (const [employeeId, total] of [...totals].sort(([, a], [, b]) =>
    a.employeeName.localeCompare(b.employeeName),
  )) {
    rows.push([
      "EMPLOYEE_TOTAL",
      "",
      "",
      total.employeeName,
      employeeId,
      "",
      moneyFromCents(total.cents),
      "",
      "TOTAL_SELECTED",
    ]);
  }
  return {
    csv:
      "\ufeff" +
      rows.map((row) => row.map(csvValue).join(",")).join("\r\n") +
      "\r\n",
    exportedIds: selected.map((entry) => entry.id),
  };
}
