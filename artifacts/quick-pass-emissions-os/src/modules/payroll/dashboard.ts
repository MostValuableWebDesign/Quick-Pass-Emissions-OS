import { z } from "zod";
import { dateString, requiredInteger } from "../../lib/validation";
import { businessDate } from "../../lib/time";
import { phase2, financeRoles } from "../phase2";
import { weekBounds } from "../station/projections";
import { calendarDays } from "../station/dashboard-calculations";
import { PRESENCE_ACTION, presenceInput, presenceKey } from "./presence";
import type { PresenceCorrection } from "./presence";
import { payrollEligibleRoleWhere } from "./eligibility";
import {
  baseRateSummary,
  commissionBasisCount,
  commissionCents,
  exactCents,
  sumCents,
} from "./calculations";

export const PAYROLL_PAGE_SIZE = 15;
export const dashboardInput = z.object({
  date: dateString.default(() => businessDate()),
  start: dateString.optional(),
  end: dateString.optional(),
  weekStart: requiredInteger(1, 7).default(1),
  employeesPage: requiredInteger(1, 1000000000).default(1),
  historyPage: requiredInteger(1, 1000000000).default(1),
  periodsPage: requiredInteger(1, 1000000000).default(1),
});
export function pageInfo(total: number, requested: number) {
  const totalPages = Math.max(1, Math.ceil(total / PAYROLL_PAGE_SIZE));
  return { total, totalPages, page: Math.min(requested, totalPages), pageSize: PAYROLL_PAGE_SIZE };
}
/** Keep missing approvals/policies distinct from explicit, approved zero commission. */
export function commissionSummary(
  date: string,
  counts: { date: string; count: number; approvedAt: Date | null }[],
  policies: {
    effectiveDate: string;
    threshold: number;
    rateCents: number;
    eligible: boolean;
    attribution?: string;
    volumeThreshold?: number | null;
    volumeIncreaseCents?: number | null;
  }[],
  shopCounts: { date: string; count: number; approvedAt: Date | null }[] = [],
) {
  const ordered = [...policies].sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate));
  const approved = counts.filter((c) => c.approvedAt);
  const working = approved.filter((c) => c.count > 0);
  const amount = (c: (typeof counts)[number]) => {
    if (c.count <= 0) return 0;
    const p = ordered.find((p) => p.effectiveDate <= c.date);
    if (!p) return null;
    if (!p.eligible) return 0;
    try {
      const basis = commissionBasisCount(
        p.attribution ?? "PERSONAL_APPROVED_DAILY",
        c.count,
        c.date,
        shopCounts,
      );
      return basis === null
        ? null
        : commissionCents(basis, p.threshold, p.rateCents, p.eligible, p);
    } catch {
      return null;
    }
  };
  const values = working.map(amount);
  const missing = values.filter((v) => v === null).length;
  let weekly: number | null = null;
  if (!missing) {
    try {
      weekly = sumCents(values as number[]);
    } catch {
      /* Unavailable rather than a false balance. */
    }
  }
  const daily = approved.find((c) => c.date === date);
  return {
    daily: daily ? amount(daily) : null,
    weekly,
    average:
      weekly === null
        ? null
        : working.length
          ? exactCents(
              (BigInt(weekly) + BigInt(Math.floor(working.length / 2))) / BigInt(working.length),
            )
          : 0,
    approvedDays: working.length,
    pendingDays: counts.length - approved.length,
    missingPolicies: missing,
  };
}
const historyWhere = {
  OR: ["PAY_", "PAYROLL_", "COMMISSION_", "EMISSIONS_", "EMISSION_"].map((prefix) => ({
    action: { startsWith: prefix },
  })),
};
export async function payrollDashboard(
  actorId: string,
  input: unknown = {},
  options: {
    activeEmployeesOnly?: boolean;
    excludePayrollExcluded?: boolean;
    payrollEligibleOnly?: boolean;
  } = {},
) {
  const filter = dashboardInput.parse(input);
  const week = weekBounds(filter.date, filter.weekStart);
  const start = filter.start ?? filter.date;
  const end = filter.end ?? start;
  const windowStart = start < week.start ? start : week.start;
  const windowEnd = end > week.end ? end : week.end;
  const employeeWhere = {
    ...(options.activeEmployeesOnly ? { user: { active: true } } : {}),
    ...(options.excludePayrollExcluded ? { payrollExcluded: false } : {}),
    ...(options.payrollEligibleOnly ? payrollEligibleRoleWhere : {}),
  };
  return phase2(actorId, financeRoles, async (tx) => {
    const excludedPayrollEmployees = options.excludePayrollExcluded
      ? await tx.employee.count({
          where: {
            payrollExcluded: true,
            ...(options.payrollEligibleOnly ? payrollEligibleRoleWhere : {}),
            ...(options.activeEmployeesOnly ? { user: { active: true } } : {}),
          },
        })
      : 0;
    const employeesPaging = pageInfo(
      await tx.employee.count({ where: employeeWhere }),
      filter.employeesPage,
    );
    const historyPaging = pageInfo(
      await tx.auditLog.count({ where: historyWhere }),
      filter.historyPage,
    );
    const periodsPaging = pageInfo(await tx.payrollPeriod.count(), filter.periodsPage);
    const employees = await tx.employee.findMany({
      where: employeeWhere,
      orderBy: [{ user: { name: "asc" } }, { id: "asc" }],
      take: PAYROLL_PAGE_SIZE,
      skip: (employeesPaging.page - 1) * PAYROLL_PAGE_SIZE,
      include: {
        user: { select: { name: true, active: true } },
        payArrangements: {
          where: { effectiveDate: { lte: windowEnd } },
          orderBy: { effectiveDate: "desc" },
        },
        commissionPolicies: {
          where: { effectiveDate: { lte: windowEnd } },
          orderBy: { effectiveDate: "desc" },
        },
        emissions: {
          where: { date: { gte: windowStart, lte: windowEnd } },
          orderBy: { date: "asc" },
        },
        payrollLines: {
          where: { draft: { status: "APPROVED", period: { endDate: { lte: filter.date } } } },
          orderBy: [{ draft: { period: { endDate: "desc" } } }, { id: "asc" }],
          take: 1,
          include: {
            draft: {
              select: {
                period: { select: { id: true, label: true, startDate: true, endDate: true } },
              },
            },
          },
        },
      },
    });
    const shopCounts = await tx.dailyEmission.findMany({
      where: { date: { gte: windowStart, lte: windowEnd } },
      select: { date: true, count: true, approvedAt: true },
    });
    const presenceRecords = await tx.auditLog.findMany({
      where: {
        action: PRESENCE_ACTION,
        entityId: {
          in: employees.flatMap((e) =>
            calendarDays(windowStart, windowEnd).map((date) => presenceKey(e.id, date)),
          ),
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    const corrections = new Map<string, PresenceCorrection>();
    for (const record of presenceRecords) {
      if (corrections.has(record.entityId)) continue;
      const parsed = presenceInput.safeParse(record.details);
      if (parsed.success) corrections.set(record.entityId, { ...parsed.data, id: record.id });
    }
    return {
      filter,
      week,
      employeesPaging,
      excludedPayrollEmployees,
      historyPaging,
      periodsPaging,
      presenceCorrections: [...corrections.values()],
      employees: employees.map((e) => {
        const arrangement = e.payArrangements.find((p) => p.effectiveDate <= filter.date) ?? null;
        const policy = e.commissionPolicies.find((p) => p.effectiveDate <= filter.date) ?? null;
        let base: ReturnType<typeof baseRateSummary> = { daily: null, weekly: null };
        try {
          base = baseRateSummary(arrangement);
        } catch {
          /* Display unavailable for unsupported totals. */
        }
        return {
          id: e.id,
          name: e.user.name,
          jobRole: e.jobRole,
          active: e.user.active,
          payrollExcluded: e.payrollExcluded,
          arrangement,
          payHistory: e.payArrangements,
          policy,
          base,
          commission: commissionSummary(
            filter.date,
            e.emissions.filter((c) => c.date >= week.start && c.date <= week.end),
            e.commissionPolicies,
            shopCounts,
          ),
          rangeCommission: commissionSummary(
            filter.date,
            e.emissions.filter((c) => c.date >= start && c.date <= end),
            e.commissionPolicies,
            shopCounts,
          ),
          approvedPayroll: e.payrollLines[0] ?? null,
        };
      }),
      history: await tx.auditLog.findMany({
        where: historyWhere,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: PAYROLL_PAGE_SIZE,
        skip: (historyPaging.page - 1) * PAYROLL_PAGE_SIZE,
        include: { actor: { select: { name: true } } },
      }),
      periods: await tx.payrollPeriod.findMany({
        orderBy: [{ startDate: "desc" }, { id: "asc" }],
        take: PAYROLL_PAGE_SIZE,
        skip: (periodsPaging.page - 1) * PAYROLL_PAGE_SIZE,
      }),
    };
  });
}
