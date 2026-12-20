import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";
import { addDays, businessDate } from "@/lib/time";
import { dashboardInput, payrollDashboard } from "./dashboard";
import { readDashboard } from "../station/dashboard-service";
import {
  calendarDays,
  COMMISSION_RATE_CENTS,
  COMMISSION_THRESHOLD,
} from "../station/dashboard-calculations";
import { baseRateSummary } from "./calculations";
import { presenceDay, presenceTotals } from "./presence-calculations";
import type { DashboardData, DashboardEmployee } from "../station/dashboard-types";

export function lastPayWeek(today: string) {
  const weekday = Temporal.PlainDate.from(today).dayOfWeek;
  const monday = addDays(today, 1 - weekday);
  return { start: addDays(monday, -7), end: addDays(monday, -1) };
}

export function payrollWeekToDate(today: string) {
  const weekday = Temporal.PlainDate.from(today).dayOfWeek;
  return { start: addDays(today, 1 - weekday), end: today };
}

export const payOverviewInput = z
  .preprocess((input) => {
    const value = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
    return {
      ...(!value.start && !value.end && !value.date ? { date: businessDate() } : {}),
      ...value,
      weekStart: 1,
    };
  }, dashboardInput)
  .transform((input) => {
    const start = input.start ?? input.date;
    const end = input.end ?? start;
    return { ...input, date: end, start, end };
  })
  .refine((input) => input.end >= input.start, "End date must be on or after start date.")
  .refine((input) => input.end <= businessDate(), "Choose today or an earlier date.")
  .refine(
    (input) => Temporal.PlainDate.from(input.start).until(input.end).days <= 366,
    "Choose a range of at most 367 days.",
  );

type Days = NonNullable<DashboardEmployee["commissionDays"]>;
export function recordedCommission(days: Days) {
  const worked = days.filter((day) => (day.tests ?? 0) > 0);
  const known = worked.filter((day) => day.cents !== null);
  const missingDays = worked.length - known.length;
  const total =
    known.length || !missingDays ? known.reduce((sum, day) => sum + day.cents!, 0) : null;
  return {
    total,
    average: worked.length && total !== null ? Math.round(total / worked.length) : total,
    recordedDays: worked.length,
    missingDays,
  };
}

const nameKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
/** Short roster names can match a full contact name, but never choose an ambiguous match. */
export function performanceEmployee(name: string, rows: DashboardEmployee[]) {
  const key = nameKey(name);
  const exact = rows.filter((row) => nameKey(row.name) === key);
  if (exact.length) return exact.length === 1 ? exact[0] : undefined;
  const first = key.split(" ")[0];
  const matches = rows.filter((row) => nameKey(row.name).split(" ")[0] === first);
  return matches.length === 1 ? matches[0] : undefined;
}

export function applyPerformancePay(
  data: Awaited<ReturnType<typeof payrollDashboard>>,
  source: DashboardData | null,
  weekSource: DashboardData | null = source,
  paydayWeekday: number | null = 1,
) {
  const start = data.filter.start ?? data.filter.date;
  const end = data.filter.end ?? start;
  const range = start !== end;
  const matches = data.employees.map((employee) =>
    employee.active && source ? performanceEmployee(employee.name, source.employees) : undefined,
  );
  const weekMatches = data.employees.map((employee) =>
    employee.active && weekSource
      ? performanceEmployee(employee.name, weekSource.employees)
      : undefined,
  );
  return {
    ...data,
    selection: { start, end, range },
    syncedAt: source?.syncedAt ?? null,
    payday:
      paydayWeekday === null
        ? null
        : addDays(
            data.week.end,
            (paydayWeekday - Temporal.PlainDate.from(data.week.end).dayOfWeek + 7) % 7,
          ),
    employees: data.employees.map((employee, index) => {
      const candidate = matches[index];
      const row =
        candidate && matches.filter((match) => match?.id === candidate.id).length === 1
          ? candidate
          : undefined;
      const profile = source?.payPlan.profiles.find(
        (profile) =>
          row &&
          (profile.id === row.id ||
            (row.inspector !== null && profile.inspector === row.inspector)),
      );
      const days = row?.commissionDays;
      const selected = days?.filter((day) => day.date >= start && day.date <= end);
      const weekCandidate = weekMatches[index];
      const weekRow =
        weekCandidate && weekMatches.filter((match) => match?.id === weekCandidate.id).length === 1
          ? weekCandidate
          : undefined;
      const weekly = weekRow?.commissionDays?.filter(
        (day) => day.date >= data.week.start && day.date <= data.week.end,
      );
      const selectedSummary = selected ? recordedCommission(selected) : null;
      const weekSummary = weekly ? recordedCommission(weekly) : null;
      const average = range ? selectedSummary : weekSummary;
      const legacy = range ? employee.rangeCommission : employee.commission;
      let base = employee.base;
      if (profile && base.daily === null && base.weekly === null) {
        const daily =
          profile.mondayCents ??
          (profile.hourlyCents === null
            ? null
            : Math.round((profile.hourlyCents * profile.standardMinutes) / 60));
        base = {
          daily,
          weekly: profile.mondayCents ?? (daily === null ? null : daily * profile.shiftsPerWeek),
        };
      }
      const dailyPresence = calendarDays(
        start < data.week.start ? start : data.week.start,
        end > data.week.end ? end : data.week.end,
      )
        .filter((date) => date <= businessDate())
        .map((date) => {
          const evidence = (date >= start && date <= end ? row : weekRow)?.commissionDays?.find(
            (day) => day.date === date,
          );
          const arrangement = employee.payHistory?.find((p) => p.effectiveDate <= date);
          // Daily equivalents are authorized by the owner for presence-based overview pay.
          // Historical approved payroll and the underlying arrangements are not rewritten.
          let dailyBase = employee.payHistory ? null : base.daily;
          if (arrangement) {
            try {
              dailyBase = baseRateSummary(arrangement).daily;
            } catch {
              dailyBase = null;
            }
          }
          if (
            dailyBase === null &&
            !employee.payHistory?.length &&
            profile?.hourlyCents !== null &&
            profile?.hourlyCents !== undefined
          )
            dailyBase = Math.round((profile.hourlyCents * profile.standardMinutes) / 60);
          const correction = data.presenceCorrections?.find(
            (c) => c.employeeId === employee.id && c.date === date,
          );
          return presenceDay(
            date,
            evidence,
            dailyBase,
            profile ? profile.commissionEligible : (employee.policy?.eligible ?? null),
            correction,
          );
        });
      const selectedPresence = dailyPresence.filter((day) => day.date >= start && day.date <= end);
      const weeklyPresence = dailyPresence.filter(
        (day) => day.date >= data.week.start && day.date <= data.week.end,
      );
      return {
        ...employee,
        base,
        presence: {
          days: selectedPresence,
          selected: presenceTotals(selectedPresence),
          weekly: presenceTotals(weeklyPresence),
        },
        commission: {
          daily: selectedSummary
            ? range
              ? selectedSummary.total
              : (selected?.[0]?.cents ?? null)
            : range
              ? legacy.weekly
              : legacy.daily,
          weekly: weekSummary ? weekSummary.total : employee.commission.weekly,
          average: average ? average.average : legacy.average,
          recordedDays: average ? average.recordedDays : legacy.approvedDays,
          missingDays: average ? average.missingDays : legacy.pendingDays + legacy.missingPolicies,
        },
        rate: profile
          ? {
              eligible: profile.commissionEligible,
              rateCents: COMMISSION_RATE_CENTS,
              threshold: COMMISSION_THRESHOLD,
              attribution: "SHOP_WIDE_APPROVED_DAILY",
            }
          : employee.policy,
      };
    }),
  };
}

export async function employeePayOverview(
  actorId: string,
  input: unknown,
  paydayWeekday: number | null = 1,
) {
  const filter = payOverviewInput.parse(input);
  const data = await payrollDashboard(actorId, filter, {
    activeEmployeesOnly: true,
    excludePayrollExcluded: true,
    payrollEligibleOnly: true,
  });
  const today = businessDate();
  const weekEnd = data.week.end > today ? today : data.week.end;
  const unionStart = filter.start < data.week.start ? filter.start : data.week.start;
  const unionEnd = filter.end > weekEnd ? filter.end : weekEnd;
  if (Temporal.PlainDate.from(unionStart).until(unionEnd).days <= 366) {
    const source = await readDashboard(
      actorId,
      { start: unionStart, end: unionEnd, trendDays: 7 },
      new Date(),
      undefined,
      true,
    );
    return applyPerformancePay(data, source, source, paydayWeekday);
  }
  const [source, weekSource] = await Promise.all([
    readDashboard(
      actorId,
      { start: filter.start, end: filter.end, trendDays: 7 },
      new Date(),
      undefined,
      true,
    ),
    readDashboard(
      actorId,
      { start: data.week.start, end: weekEnd, trendDays: 7 },
      new Date(),
      undefined,
      true,
    ),
  ]);
  return applyPerformancePay(data, source, weekSource, paydayWeekday);
}
