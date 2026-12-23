import { periodCommission } from "../configuration/compensation";
import { grants } from "../configuration/read";
import { currentOperation } from "@/lib/tenancy/operation";
import { requireOperationFeature as requireEnabledBusinessFeature } from "../operations/feature";
import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import { dateString, id, requiredInteger } from "../../lib/validation";
import { businessDate } from "../../lib/time";
import { employeeTestActivity } from "./test-activity";
import {
  audit,
  employeeExists,
  financeRoles,
  approvalRoles,
  phase2,
  requireRule,
  type Tx,
} from "../phase2";
import {
  MAX_CENTS,
  commissionBasisCount,
  commissionCents,
  presencePeriodAmounts,
  baseRateSummary,
  sumCents,
  csvCell,
  adjustedCents,
} from "./calculations";
import {
  businessFeaturePolicy,
} from "@/modules/business-features/policy";
import { isPayrollEligibleRole, payrollEligibleRoleWhere } from "./eligibility";
const integer = (max: number) => requiredInteger(0, max);
const reason = z.string().trim().min(1).max(2000);
const version = integer(2147483647);
const cents = integer(MAX_CENTS);
const optionalInteger = (min: number, max: number) =>
  z.preprocess(
    (v) => (v === "" || v === undefined ? null : v),
    requiredInteger(min, max).nullable(),
  );
export const arrangementInput = z.object({
  employeeId: id,
  effectiveDate: dateString,
  kind: z.enum(["FIXED", "HOURLY", "DAILY", "WEEKLY"]),
  amountCents: cents,
  scheduledDaysPerWeek: optionalInteger(1, 7),
  scheduledMinutesPerDay: optionalInteger(1, 1440),
  reason,
});
export const policyInput = z.object({
  employeeId: id,
  effectiveDate: dateString,
  eligible: z.boolean(),
  threshold: integer(100000),
  rateCents: cents,
  volumeThreshold: optionalInteger(0, 100000),
  volumeIncreaseCents: optionalInteger(0, MAX_CENTS),
  attribution: z.enum(["PERSONAL_APPROVED_DAILY", "SHOP_WIDE_APPROVED_DAILY"]),
  reason,
});
export const emissionInput = z.object({
  employeeId: id,
  date: dateString,
  count: integer(100000),
  sourceRef: z.string().trim().min(1).max(160),
  reason,
});
export const periodInput = z
  .object({ startDate: dateString, endDate: dateString, label: z.string().trim().min(1).max(160) })
  .refine((v) => {
    try {
      return (
        v.endDate >= v.startDate && Temporal.PlainDate.from(v.startDate).until(v.endDate).days < 366
      );
    } catch {
      return false;
    }
  }, "Choose a period of 1–366 days.");
export const payrollInput = z.object({
  periodId: id,
  employeeId: id,
  minutes: integer(60 * 24 * 366).default(0),
  paidDays: optionalInteger(0, 366),
  emissionsComplete: z.literal(true),
  reason,
  version,
});
const payrollExclusionInput = z.object({
  employeeId: id,
  excluded: z.enum(["true", "false"]).transform((value) => value === "true"),
  reason,
});
export async function setPayrollExclusion(actorId: string, input: unknown) {
  const data = payrollExclusionInput.parse(input);
  return phase2(actorId, ["OWNER"], async (tx) => {
    await requireEnabledBusinessFeature(tx, "payrollTracking");
    const employee = await tx.employee.findUnique({
      where: { id: data.employeeId },
      select: { payrollExcluded: true },
    });
    requireRule(employee, "Choose an existing employee.");
    requireRule(
      employee.payrollExcluded !== data.excluded,
      data.excluded
        ? "This employee is already excluded from payroll."
        : "This employee is already included in payroll.",
    );
    await tx.employee.update({
      where: { id: data.employeeId },
      data: { payrollExcluded: data.excluded },
    });
    await audit(tx, actorId, "PAYROLL_EXCLUSION_CHANGED", data.employeeId, {
      before: employee.payrollExcluded,
      after: data.excluded,
      reason: data.reason,
    });
  });
}
async function assertDatesOpen(tx: Tx, start: string, end: string) {
  const frozen = await tx.payrollPeriod.count({
    where: {
      startDate: { lte: end },
      endDate: { gte: start },
      OR: [{ status: "APPROVED" }, { drafts: { some: { status: "DRAFT" } } }],
    },
  });
  requireRule(
    !frozen,
    "This date is frozen by a payroll draft or approval. Return the draft before correcting its sources.",
  );
}
// Shared count correction path for explicit owner station reconciliation.
// The caller holds personnel -> Phase 2 -> finance -> station locks; no nested transaction.
export async function reconcileStationCount(
  tx: Tx,
  actorId: string,
  data: {
    employeeId: string;
    date: string;
    count: number;
    expectedVersion: number;
    sourceRef: string;
    reason: string;
  },
) {
  emissionInput.parse(data);
  await requireEnabledBusinessFeature(tx, "payrollTracking");
  const actor = await tx.user.findUnique({ where: { id: actorId } });
  requireRule(actor?.active && actor.role === "OWNER", "Owner access is required.");
  await assertDatesOpen(tx, data.date, data.date);
  const old = await tx.dailyEmission.findUnique({
    where: { employeeId_date: { employeeId: data.employeeId, date: data.date } },
  });
  requireRule(
    old ? old.version === data.expectedVersion : data.expectedVersion === 0,
    "Personal count changed. Refresh before replacing it.",
  );
  if (!old) {
    const row = await tx.dailyEmission.create({
      data: {
        employeeId: data.employeeId,
        date: data.date,
        count: data.count,
        sourceRef: data.sourceRef,
        reason: data.reason,
        createdBy: actorId,
      },
    });
    await audit(tx, actorId, "EMISSIONS_RECORDED", row.id, data);
    return row;
  }
  const row = await tx.dailyEmission.update({
    where: { id: old.id },
    data: {
      count: data.count,
      reason: data.reason,
      version: { increment: 1 },
      createdBy: actorId,
      approvedBy: null,
      approvedAt: null,
    },
  });
  await audit(tx, actorId, "EMISSIONS_CORRECTED", row.id, {
    before: {
      count: old.count,
      version: old.version,
      approvedBy: old.approvedBy,
      sourceRef: old.sourceRef,
    },
    after: data,
    sourceRefRetained: true,
    approval: "Independent approval required again.",
  });
  return row;
}
async function openPeriod(tx: Tx, periodId: string) {
  const period = await tx.payrollPeriod.findUnique({
    where: { id: periodId },
    include: { drafts: { where: { status: "DRAFT" } } },
  });
  requireRule(
    period && period.status === "OPEN" && !period.drafts.length,
    "This payroll period is frozen. Return the draft before editing.",
  );
  return period;
}
export async function saveWorkspaceCompensation(tx: Tx, arrangement: unknown, commission: unknown) {
  const op = currentOperation();
  requireRule(op && op.tx === tx && op.actor.role === "OWNER" && op.domain === "settings", "Owner settings approval required.");
  const pay = arrangementInput.parse(arrangement);
  const policy = policyInput.parse(commission);
  requireRule(pay.employeeId === policy.employeeId && pay.effectiveDate === policy.effectiveDate, "Inconsistent pay agreement.");
  await saveArrangementTx(tx, op.actor.id, pay);
  await savePolicyTx(tx, op.actor.id, policy);
}

async function saveArrangementTx(
  tx: Tx,
  actorId: string,
  data: z.infer<typeof arrangementInput>,
  adjustment?: { percent: string; direction: string },
) {
  await employeeExists(tx, data.employeeId);
  const next = await tx.payArrangement.findFirst({
    where: { employeeId: data.employeeId, effectiveDate: { gt: data.effectiveDate } },
    orderBy: { effectiveDate: "asc" },
  });
  await assertDatesOpen(tx, data.effectiveDate, next?.effectiveDate ?? "9999-12-31");
  requireRule(
    !(await tx.payArrangement.count({
      where: { employeeId: data.employeeId, effectiveDate: data.effectiveDate },
    })),
    "This effective date already has a pay arrangement. Create a new dated version.",
  );
  const before = await tx.payArrangement.findFirst({
    where: { employeeId: data.employeeId, effectiveDate: { lt: data.effectiveDate } },
    orderBy: { effectiveDate: "desc" },
  });
  const row = await tx.payArrangement.create({ data: { ...data, createdBy: actorId } });
  await audit(tx, actorId, "PAY_ARRANGEMENT_CREATED", row.id, {
    ...data,
    before: before ? { id: before.id, kind: before.kind, amountCents: before.amountCents } : null,
    ...(adjustment ?? {}),
  });
  return row;
}
export async function saveArrangement(actorId: string, input: unknown) {
  const data = arrangementInput.parse(input);
  return phase2(actorId, ["OWNER"], async (tx) => {
    await requireEnabledBusinessFeature(tx, "payrollTracking");
    return saveArrangementTx(tx, actorId, data);
  });
}
async function savePolicyTx(
  tx: Tx,
  actorId: string,
  data: z.infer<typeof policyInput>,
  adjustment?: { percent: string; direction: string },
) {
  await employeeExists(tx, data.employeeId);
  requireRule(
    (data.volumeThreshold === null) === (data.volumeIncreaseCents === null),
    "Enter both volume boost fields, or leave both blank.",
  );
  requireRule(
    data.volumeThreshold === null || data.volumeThreshold >= data.threshold,
    "Volume boost threshold must be at least the daily test threshold.",
  );
  const next = await tx.commissionPolicy.findFirst({
    where: { employeeId: data.employeeId, effectiveDate: { gt: data.effectiveDate } },
    orderBy: { effectiveDate: "asc" },
  });
  await assertDatesOpen(tx, data.effectiveDate, next?.effectiveDate ?? "9999-12-31");
  requireRule(
    !(await tx.commissionPolicy.count({
      where: { employeeId: data.employeeId, effectiveDate: data.effectiveDate },
    })),
    "This effective date already has a commission policy. Create a new dated version.",
  );
  const before = await tx.commissionPolicy.findFirst({
    where: { employeeId: data.employeeId, effectiveDate: { lt: data.effectiveDate } },
    orderBy: { effectiveDate: "desc" },
  });
  const row = await tx.commissionPolicy.create({ data: { ...data, createdBy: actorId } });
  await audit(tx, actorId, "COMMISSION_POLICY_CREATED", row.id, {
    ...data,
    before: before
      ? {
          id: before.id,
          rateCents: before.rateCents,
          threshold: before.threshold,
          eligible: before.eligible,
          volumeThreshold: before.volumeThreshold,
          volumeIncreaseCents: before.volumeIncreaseCents,
        }
      : null,
    ...(adjustment ?? {}),
  });
  return row;
}
export async function savePolicy(actorId: string, input: unknown) {
  const data = policyInput.parse(input);
  return phase2(actorId, ["OWNER"], async (tx) => {
    await requireEnabledBusinessFeature(tx, "payrollTracking");
    await requireEnabledBusinessFeature(tx, "commissions");
    return savePolicyTx(tx, actorId, data);
  });
}
export const adjustmentInput = z.object({
  employeeId: id,
  expectedId: id,
  effectiveDate: dateString,
  target: z.enum(["BASE", "COMMISSION"]),
  direction: z.enum(["INCREASE", "DECREASE"]),
  percent: z
    .string()
    .trim()
    .regex(/^\d{1,5}(\.\d{1,2})?$/, "Enter a positive percentage with at most two decimal places."),
  reason,
});
export async function adjustCompensation(actorId: string, input: unknown) {
  const data = adjustmentInput.parse(input);
  const [whole, fraction = ""] = data.percent.split(".");
  const points = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  requireRule(
    points >= 1 && points <= 1000000 && (data.direction !== "DECREASE" || points <= 10000),
    "Choose an increase up to 10,000% or a decrease up to 100%.",
  );
  return phase2(actorId, ["OWNER"], async (tx) => {
    await requireEnabledBusinessFeature(tx, "payrollTracking");
    if (data.target === "COMMISSION") await requireEnabledBusinessFeature(tx, "commissions");
    const where = { employeeId: data.employeeId, effectiveDate: { lte: data.effectiveDate } };
    const previous =
      data.target === "BASE"
        ? await tx.payArrangement.findFirst({ where, orderBy: { effectiveDate: "desc" } })
        : await tx.commissionPolicy.findFirst({ where, orderBy: { effectiveDate: "desc" } });
    requireRule(
      previous?.id === data.expectedId,
      "The effective compensation changed. Select the adjustment date in the pay overview, then review the current rate before adjusting.",
    );
    const metadata = { percent: data.percent, direction: data.direction };
    if (data.target === "BASE") {
      const old = arrangementInput.parse(previous);
      return saveArrangementTx(
        tx,
        actorId,
        {
          ...old,
          effectiveDate: data.effectiveDate,
          amountCents: adjustedCents(old.amountCents, points, data.direction),
          reason: data.reason,
        },
        metadata,
      );
    }
    const old = policyInput.parse(previous);
    return savePolicyTx(
      tx,
      actorId,
      {
        ...old,
        effectiveDate: data.effectiveDate,
        rateCents: adjustedCents(old.rateCents, points, data.direction),
        reason: data.reason,
      },
      metadata,
    );
  });
}
export async function importEmissions(actorId: string, input: unknown) {
  const rows = z.array(emissionInput).min(1).max(1000).parse(input);
  return phase2(actorId, financeRoles, async (tx) => {
    await requireEnabledBusinessFeature(tx, "payrollTracking");
    let inserted = 0,
      duplicates = 0;
    for (const data of rows) {
      requireRule(data.date <= businessDate(), "Choose a completed business date for test counts.");
      await employeeExists(tx, data.employeeId);
      const old = await tx.dailyEmission.findFirst({
        where: {
          OR: [{ sourceRef: data.sourceRef }, { employeeId: data.employeeId, date: data.date }],
        },
      });
      if (old) {
        requireRule(
          old.sourceRef === data.sourceRef &&
            old.employeeId === data.employeeId &&
            old.date === data.date &&
            old.count === data.count,
          "This import conflicts with an existing source reference or employee/date. Use a documented correction.",
        );
        duplicates++;
        continue;
      }
      await assertDatesOpen(tx, data.date, data.date);
      const row = await tx.dailyEmission.create({ data: { ...data, createdBy: actorId } });
      await audit(tx, actorId, "EMISSIONS_RECORDED", row.id, data);
      inserted++;
    }
    return { inserted, duplicates };
  });
}
export async function correctEmissions(actorId: string, input: unknown) {
  const data = z.object({ id, count: integer(100000), version, reason }).parse(input);
  return phase2(actorId, financeRoles, async (tx) => {
    await requireEnabledBusinessFeature(tx, "payrollTracking");
    const old = await tx.dailyEmission.findUnique({ where: { id: data.id } });
    requireRule(
      old && old.version === data.version,
      "This count changed. Refresh before correcting.",
    );
    await assertDatesOpen(tx, old.date, old.date);
    const row = await tx.dailyEmission.update({
      where: { id: old.id },
      data: {
        count: data.count,
        reason: data.reason,
        version: { increment: 1 },
        createdBy: actorId,
        approvedBy: null,
        approvedAt: null,
      },
    });
    await audit(tx, actorId, "EMISSIONS_CORRECTED", row.id, {
      before: { count: old.count, version: old.version, approvedBy: old.approvedBy },
      after: data,
    });
    return row;
  });
}
export async function approveEmissions(actorId: string, input: unknown) {
  const data = z.object({ id, version }).parse(input);
  return phase2(actorId, approvalRoles, async (tx) => {
    await requireEnabledBusinessFeature(tx, "payrollTracking");
    const row = await tx.dailyEmission.findUnique({ where: { id: data.id } });
    requireRule(
      row && !row.approvedAt && row.version === data.version,
      "This count changed or was already approved.",
    );
    const employee = await employeeExists(tx, row.employeeId);
    requireRule(
      row.createdBy !== actorId && employee.userId !== actorId,
      "You cannot approve your own entry or test counts.",
    );
    await assertDatesOpen(tx, row.date, row.date);
    await tx.dailyEmission.update({
      where: { id: row.id },
      data: { approvedBy: actorId, approvedAt: new Date(), version: { increment: 1 } },
    });
    await audit(tx, actorId, "EMISSIONS_APPROVED", row.id, {
      version: row.version,
      count: row.count,
      employeeId: row.employeeId,
      date: row.date,
    });
  });
}
export async function createPeriod(actorId: string, input: unknown) {
  const data = periodInput.parse(input);
  return phase2(actorId, financeRoles, async (tx) => {
    await requireEnabledBusinessFeature(tx, "payrollTracking");
    requireRule(
      !(await tx.payrollPeriod.count({
        where: {
          status: { not: "CANCELLED" },
          startDate: { lte: data.endDate },
          endDate: { gte: data.startDate },
        },
      })),
      "This period overlaps an existing period.",
    );
    const row = await tx.payrollPeriod.create({ data: { ...data, createdBy: actorId } });
    await audit(tx, actorId, "PAYROLL_PERIOD_CREATED", row.id, data);
    return row;
  });
}
export async function savePayrollInput(actorId: string, input: unknown) {
  const data = payrollInput.parse(input);
  return phase2(actorId, financeRoles, async (tx) => {
    await requireEnabledBusinessFeature(tx, "payrollTracking");
    const employee = await employeeExists(tx, data.employeeId);
    requireRule(!employee.payrollExcluded, "This employee is excluded from payroll.");
    requireRule(isPayrollEligibleRole(employee.jobRole), "Only inspectors are eligible for payroll.");
    const period = await openPeriod(tx, data.periodId);
    requireRule(
      period.endDate < businessDate(),
      "This period has not ended. Complete the business day before preparing payroll.",
    );
    const recordedWorkdays = await tx.dailyEmission.findMany({
      where: {
        employeeId: data.employeeId,
        date: { gte: period.startDate, lte: period.endDate },
      },
    });
    const activity = await employeeTestActivity(tx, recordedWorkdays);
    const paidDays = new Set(
      recordedWorkdays
        .filter((count) => (activity.get(count.id) ?? 0) > 0)
        .map((count) => count.date),
    ).size;
    const old = await tx.payrollInput.findUnique({
      where: { periodId_employeeId: { periodId: data.periodId, employeeId: data.employeeId } },
    });
    requireRule(
      old ? old.version === data.version : data.version === 0,
      "This payroll input changed. Refresh before editing.",
    );
    const values = {
      periodId: data.periodId,
      employeeId: data.employeeId,
      // Payroll no longer accepts hours or manually-entered paid days. Test activity is
      // authoritative; the count is refreshed again from approved sources at draft time.
      minutes: 0,
      paidDays,
      emissionsComplete: data.emissionsComplete,
      reason: data.reason,
    };
    const row = old
      ? await tx.payrollInput.update({
          where: { id: old.id },
          data: {
            ...values,
            version: { increment: 1 },
            createdBy: actorId,
            approvedBy: null,
            approvedAt: null,
          },
        })
      : await tx.payrollInput.create({ data: { ...values, version: 1, createdBy: actorId } });
    await audit(tx, actorId, "PAYROLL_INPUT_SAVED", row.id, {
      before: old
        ? {
            minutes: old.minutes,
            paidDays: old.paidDays,
            version: old.version,
            approvedBy: old.approvedBy,
          }
        : null,
      after: { ...data, minutes: 0, paidDays },
    });
    return row;
  });
}
export async function approvePayrollInput(actorId: string, input: unknown) {
  const data = z.object({ id, version }).parse(input);
  return phase2(actorId, approvalRoles, async (tx) => {
    await requireEnabledBusinessFeature(tx, "payrollTracking");
    const row = await tx.payrollInput.findUnique({ where: { id: data.id } });
    requireRule(
      row && !row.approvedAt && row.version === data.version,
      "This payroll input changed or was already approved.",
    );
    await openPeriod(tx, row.periodId);
    const employee = await employeeExists(tx, row.employeeId);
    requireRule(!employee.payrollExcluded, "This employee is excluded from payroll.");
    requireRule(isPayrollEligibleRole(employee.jobRole), "Only inspectors are eligible for payroll.");
    requireRule(
      row.createdBy !== actorId && employee.userId !== actorId,
      "You cannot approve your own payroll entry or compensation.",
    );
    await tx.payrollInput.update({
      where: { id: row.id },
      data: { approvedBy: actorId, approvedAt: new Date(), version: { increment: 1 } },
    });
    await audit(tx, actorId, "PAYROLL_INPUT_APPROVED", row.id, {
      version: row.version,
      employeeId: row.employeeId,
      periodId: row.periodId,
      minutes: row.minutes,
      paidDays: row.paidDays,
    });
  });
}
export async function generateDraft(actorId: string, periodId: string) {
  id.parse(periodId);
  return phase2(actorId, financeRoles, async (tx) => {
    const config = currentOperation()?.configuration;
    const selectedPeriod = config ? await openPeriod(tx, periodId) : undefined;
    const featurePolicy = await businessFeaturePolicy(
      tx,
      selectedPeriod ? new Date(selectedPeriod.startDate + "T12:00:00Z") : undefined,
    );
    requireRule(
      featurePolicy.features.payrollTracking,
      "Enable payroll tracking in Business Features first.",
    );
    const period = selectedPeriod ?? await openPeriod(tx, periodId);
    const commissionsEnabled = config
      ? periodCommission(config.rows, period, featurePolicy.features.commissions, await grants(tx, config.businessId))
      : featurePolicy.features.commissions;
    requireRule(period.endDate < businessDate(), "This payroll period has not ended.");
    const inputs = await tx.payrollInput.findMany({
      where: {
        periodId,
        employee: { is: { payrollExcluded: false, ...payrollEligibleRoleWhere } },
      },
      include: { employee: { include: { user: true } } },
      orderBy: { employeeId: "asc" },
    });
    requireRule(
      inputs.length > 0 && inputs.every((i) => i.approvedAt && i.emissionsComplete),
      "Please approve every payroll input and attest that test counts are complete.",
    );
    const roster = await tx.employee.findMany({
      where: {
        user: { active: true },
        payrollExcluded: false,
        ...payrollEligibleRoleWhere,
        payArrangements: { some: { effectiveDate: { lte: period.endDate } } },
      },
      select: { id: true },
    });
    requireRule(
      roster.every((e) => inputs.some((i) => i.employeeId === e.id)),
      "Please include every active employee with an effective pay arrangement in this period.",
    );
    const counts = await tx.dailyEmission.findMany({
      where: {
        date: { gte: period.startDate, lte: period.endDate },
        employee: { is: payrollEligibleRoleWhere },
      },
      orderBy: { date: "asc" },
      include: { employee: { select: { payrollExcluded: true, jobRole: true } } },
    });
    requireRule(
      counts
        .filter(
          (count) =>
            !count.employee.payrollExcluded && isPayrollEligibleRole(count.employee.jobRole),
        )
        .every((c) => inputs.some((i) => i.employeeId === c.employeeId)),
      "Please include a payroll input for every employee with recorded counts in this period.",
    );
    requireRule(
      counts.every((c) => c.approvedAt),
      "Please approve every recorded test count in this period.",
    );
    const activity = await employeeTestActivity(tx, counts);
    const lines = [];
    for (const input of inputs) {
      const arrangements = await tx.payArrangement.findMany({
        where: { employeeId: input.employeeId, effectiveDate: { lte: period.endDate } },
        orderBy: { effectiveDate: "desc" },
      });
      const arrangement = arrangements.find((a) => a.effectiveDate <= period.startDate);
      requireRule(
        arrangement,
        `Configure a pay arrangement for ${input.employee.user.name} before this period starts.`,
      );
      requireRule(
        !arrangements.some((a) => a.effectiveDate > period.startDate),
        "This period crosses a pay arrangement change. Use periods that do not cross rate changes.",
      );
      const policies = commissionsEnabled
        ? await tx.commissionPolicy.findMany({
            where: { employeeId: input.employeeId, effectiveDate: { lte: period.endDate } },
            orderBy: { effectiveDate: "desc" },
          })
        : [];
      if (commissionsEnabled)
        requireRule(
          policies.some((p) => p.effectiveDate <= period.startDate),
          "Configure explicit commission eligibility for every payroll employee before the period starts.",
        );
      const employeeCounts = counts.filter((c) => c.employeeId === input.employeeId);
      const workedDays = new Set(
        employeeCounts.filter((c) => (activity.get(c.id) ?? 0) > 0).map((c) => c.date),
      ).size;
      const dailyRate = baseRateSummary(arrangement).daily;
      requireRule(
        workedDays === 0 || dailyRate !== null,
        `Configure a daily pay equivalent for ${input.employee.user.name}. Hourly pay needs standard minutes per day, weekly pay needs scheduled days per week, and fixed-period pay cannot be prorated by test activity.`,
      );
      const daily = employeeCounts.map((c) => {
        const policy = commissionsEnabled
          ? policies.find((p) => p.effectiveDate <= c.date)
          : {
              id: "commissions-disabled",
              effectiveDate: c.date,
              eligible: false,
              threshold: 0,
              rateCents: 0,
              attribution: "SHOP_WIDE_APPROVED_DAILY" as const,
              volumeThreshold: null,
              volumeIncreaseCents: null,
            };
        if (commissionsEnabled)
          requireRule(policy, "Configure a commission policy for every test date.");
        const basis = commissionsEnabled
          ? (activity.get(c.id) ?? 0) > 0
            ? commissionBasisCount(policy!.attribution, c.count, c.date, counts)
            : 0
          : 0;
        if (commissionsEnabled)
          requireRule(basis !== null, "Shop-wide commission requires approved daily shop counts.");
        return {
          id: c.id,
          date: c.date,
          count: c.count,
          physicalTests: activity.get(c.id) ?? 0,
          commissionBasisCount: basis,
          sourceRef: c.sourceRef,
          version: c.version,
          approvedBy: c.approvedBy,
          approvedAt: c.approvedAt!.toISOString(),
          policy: {
            id: policy!.id,
            effectiveDate: policy!.effectiveDate,
            eligible: policy!.eligible,
            threshold: policy!.threshold,
            rateCents: policy!.rateCents,
            attribution: policy!.attribution,
            volumeThreshold: policy!.volumeThreshold,
            volumeIncreaseCents: policy!.volumeIncreaseCents,
          },
          cents: commissionCents(
            basis ?? 0,
            policy!.threshold,
            policy!.rateCents,
            commissionsEnabled && (activity.get(c.id) ?? 0) > 0 && policy!.eligible,
            policy!,
          ),
        };
      });
      const amounts = presencePeriodAmounts(
        arrangement,
        workedDays,
        daily.map((d) => d.cents),
      );
      requireRule(
        amounts.baseCents !== null &&
          amounts.commissionCents !== null &&
          amounts.totalCents !== null,
        "Payroll inputs are incomplete. Confirm test-count approval and configure a daily pay equivalent for each employee.",
      );
      lines.push({
        employeeId: input.employeeId,
        employeeName: input.employee.user.name,
        baseCents: amounts.baseCents,
        commissionCents: amounts.commissionCents,
        totalCents: amounts.totalCents,
        snapshot: {
          period: { startDate: period.startDate, endDate: period.endDate },
          arrangement: {
            id: arrangement.id,
            effectiveDate: arrangement.effectiveDate,
            kind: arrangement.kind,
            amountCents: arrangement.amountCents,
            scheduledDaysPerWeek: arrangement.scheduledDaysPerWeek,
            scheduledMinutesPerDay: arrangement.scheduledMinutesPerDay,
          },
          input: {
            id: input.id,
            version: input.version,
            minutes: 0,
            paidDays: workedDays,
            emissionsComplete: input.emissionsComplete,
            approvedBy: input.approvedBy,
            approvedAt: input.approvedAt!.toISOString(),
          },
          payrollRuleVersion: 2,
          attendance: { workedDays },
          daily,
          rounding:
            "Base uses the configured daily pay equivalent for each date with positive employee-attributed testing activity. Missing or zero tests mean absent and unpaid. Commission is calculated only on dates with positive employee testing activity.",
        },
      });
    }
    const revision = (await tx.payrollDraft.count({ where: { periodId } })) + 1;
    const draft = await tx.payrollDraft.create({
      data: {
        periodId,
        revision,
        preparedBy: actorId,
        totalCents: sumCents(lines.map((l) => l.totalCents)),
        lines: { create: lines },
      },
    });
    await audit(tx, actorId, "PAYROLL_DRAFT_GENERATED", draft.id, {
      revision,
      periodId,
      totalCents: draft.totalCents,
    });
    return draft;
  });
}
export async function reviewDraft(actorId: string, input: unknown) {
  const data = z.object({ id, decision: z.enum(["APPROVED", "RETURNED"]), reason }).parse(input);
  return phase2(actorId, approvalRoles, async (tx) => {
    await requireEnabledBusinessFeature(tx, "payrollTracking");
    const draft = await tx.payrollDraft.findUnique({
      where: { id: data.id },
      include: { lines: { include: { employee: true } } },
    });
    requireRule(draft?.status === "DRAFT", "This draft was already reviewed.");
    requireRule(draft.preparedBy !== actorId, "You cannot review a payroll draft you prepared.");
    requireRule(
      data.decision !== "APPROVED" || !draft.lines.some((line) => line.employee.payrollExcluded),
      "This draft includes an employee now excluded from payroll. Return it for corrections and generate a new draft.",
    );
    requireRule(
      data.decision !== "APPROVED" ||
        draft.lines.every((line) => isPayrollEligibleRole(line.employee.jobRole)),
      "This draft includes someone who is not an inspector. Return it for corrections and generate a new draft.",
    );
    requireRule(
      data.decision !== "APPROVED" ||
        draft.lines.every((line) => {
          const snapshot = line.snapshot;
          return (
            typeof snapshot === "object" &&
            snapshot !== null &&
            !Array.isArray(snapshot) &&
            "payrollRuleVersion" in snapshot &&
            snapshot.payrollRuleVersion === 2
          );
        }),
      "This draft uses the previous pay calculation. Return it for corrections and generate a new draft.",
    );
    requireRule(
      !draft.lines.some((l) => l.employee.userId === actorId),
      "You cannot review a payroll draft containing your own compensation.",
    );
    await tx.payrollDraft.update({
      where: { id: draft.id },
      data: {
        status: data.decision,
        reviewedBy: actorId,
        reviewedAt: new Date(),
        reviewReason: data.reason,
      },
    });
    if (data.decision === "APPROVED")
      await tx.payrollPeriod.update({
        where: { id: draft.periodId },
        data: { status: "APPROVED" },
      });
    await audit(tx, actorId, `PAYROLL_${data.decision}`, draft.id, {
      reason: data.reason,
      periodId: draft.periodId,
      totalCents: draft.totalCents,
    });
  });
}
export const countReviewInput = z.object({
  page: requiredInteger(1, 1000000000).default(1),
  status: z.enum(["ALL", "PENDING"]).default("ALL"),
  periodId: z.preprocess((v) => (v === "" ? undefined : v), id.optional()),
});
export async function payrollOverview(actorId: string, review: unknown = {}) {
  const filter = countReviewInput.parse(review);
  return phase2(actorId, financeRoles, async (tx) => {
    const period = filter.periodId
      ? await tx.payrollPeriod.findUnique({ where: { id: filter.periodId } })
      : null;
    requireRule(!filter.periodId || period, "Choose an existing payroll period.");
    const where = {
      ...(filter.status === "PENDING" ? { approvedAt: null } : {}),
      ...(period ? { date: { gte: period.startDate, lte: period.endDate } } : {}),
      employee: { is: payrollEligibleRoleWhere },
    };
    const total = await tx.dailyEmission.count({ where });
    const pageSize = 15;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    // Pending approvals disappear as they are reviewed; keep the current page reachable.
    const page = Math.min(filter.page, totalPages);
    return {
      countReview: { ...filter, page, pageSize, total, totalPages, period },
      employees: await tx.employee.findMany({
        select: {
          id: true,
          demo: true,
          jobRole: true,
          payrollExcluded: true,
          user: { select: { name: true, active: true } },
        },
        orderBy: { user: { name: "asc" } },
      }),
      periods: await tx.payrollPeriod.findMany({ orderBy: [{ startDate: "desc" }, { id: "asc" }] }),
      counts: await tx.dailyEmission.findMany({
        where,
        orderBy: [{ date: "desc" }, { id: "asc" }],
        take: pageSize,
        skip: (page - 1) * pageSize,
        include: { employee: { select: { user: { select: { name: true } } } } },
      }),
    };
  });
}
export async function payrollDetail(actorId: string, periodId: string) {
  return phase2(actorId, financeRoles, async (tx) => {
    const period = await tx.payrollPeriod.findUnique({
      where: { id: id.parse(periodId) },
      include: {
        inputs: {
          orderBy: [{ employee: { user: { name: "asc" } } }, { id: "asc" }],
          include: {
            employee: {
              select: { payrollExcluded: true, user: { select: { name: true } } },
            },
          },
        },
        drafts: {
          orderBy: { revision: "desc" },
          include: {
            lines: {
              orderBy: [{ employeeName: "asc" }, { id: "asc" }],
              include: { employee: { select: { payrollExcluded: true, jobRole: true } } },
            },
          },
        },
      },
    });
    if (!period) return null;
    const positiveCounts = await tx.dailyEmission.findMany({
      where: {
        date: { gte: period.startDate, lte: period.endDate },
        employee: { is: { payrollExcluded: false, ...payrollEligibleRoleWhere } },
      },
    });
    const activity = await employeeTestActivity(tx, positiveCounts);
    const workedDaysByEmployee = Object.fromEntries(
      [
        ...positiveCounts
          .filter((count) => (activity.get(count.id) ?? 0) > 0)
          .reduce((days, count) => {
            const dates = days.get(count.employeeId) ?? new Set<string>();
            dates.add(count.date);
            days.set(count.employeeId, dates);
            return days;
          }, new Map<string, Set<string>>()),
      ].map(([employeeId, dates]) => [employeeId, dates.size]),
    );
    const excludedPayrollHistoryRows =
      period.inputs.filter((input) => input.employee.payrollExcluded).length +
      period.drafts.reduce(
        (total, draft) =>
          total + draft.lines.filter((line) => line.employee.payrollExcluded).length,
        0,
      );
    return {
      ...period,
      workedDaysByEmployee,
      excludedPayrollHistoryRows,
      inputs: period.inputs.filter((input) => !input.employee.payrollExcluded),
      drafts: period.drafts.map((draft) => ({
        ...draft,
        lines: draft.lines.filter((line) => !line.employee.payrollExcluded),
      })),
    };
  });
}
export async function exportPayroll(actorId: string, draftId: string) {
  return phase2(actorId, financeRoles, async (tx) => {
    const draft = await tx.payrollDraft.findUnique({
      where: { id: id.parse(draftId) },
      include: { period: true, lines: { orderBy: { employeeId: "asc" } } },
    });
    requireRule(draft?.status === "APPROVED", "Only approved payroll drafts can be exported.");
    const rows: (string | number)[][] = [
      [
        "draft_id",
        "revision",
        "period_start",
        "period_end",
        "employee_id",
        "employee_name",
        "base_cents",
        "commission_cents",
        "gross_cents",
        "currency",
        "approved_by",
        "approved_at",
      ],
    ];
    for (const line of draft.lines)
      rows.push([
        draft.id,
        draft.revision,
        draft.period.startDate,
        draft.period.endDate,
        line.employeeId,
        line.employeeName,
        line.baseCents,
        line.commissionCents,
        line.totalCents,
        "USD",
        draft.reviewedBy!,
        draft.reviewedAt!.toISOString(),
      ]);
    await audit(tx, actorId, "PAYROLL_EXPORTED", draft.id, {
      revision: draft.revision,
      rows: draft.lines.length,
    });
    return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
  });
}

export async function cancelPeriod(actorId: string, input: unknown) {
  const data = z.object({ id, reason }).parse(input);
  return phase2(actorId, approvalRoles, async (tx) => {
    await requireEnabledBusinessFeature(tx, "payrollTracking");
    const period = await openPeriod(tx, data.id);
    await tx.payrollPeriod.update({
      where: { id: period.id },
      data: { status: "CANCELLED", cancelledReason: data.reason },
    });
    await audit(tx, actorId, "PAYROLL_PERIOD_CANCELLED", period.id, { reason: data.reason });
  });
}
