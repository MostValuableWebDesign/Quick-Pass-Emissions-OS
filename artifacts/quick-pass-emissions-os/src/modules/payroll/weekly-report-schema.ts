import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import { sumCents } from "./calculations";

const cents = z.number().int().nonnegative().nullable();

export const weeklyPayrollReportPayloadSchema = z.object({
  version: z.literal(1),
  attendanceRule: z.enum(["LEGACY", "TEST_ACTIVITY"]).default("LEGACY"),
  generatedAt: z.string().datetime(),
  period: z.object({
    start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }),
  employeeCount: z.number().int().nonnegative(),
  recordedGrossCents: z.number().int().nonnegative(),
  incompleteEmployeeCount: z.number().int().nonnegative(),
  employees: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string(),
      totals: z.object({
        presentDays: z.number().int().nonnegative(),
        absentDays: z.number().int().nonnegative(),
        unconfirmedDays: z.number().int().nonnegative().default(0),
        closedDays: z.number().int().nonnegative().default(0),
        testsTotal: z.number().int().nonnegative(),
        testsRecordedDays: z.number().int().nonnegative(),
        baseCents: cents,
        commissionCents: cents,
        totalCents: cents,
        complete: z.boolean(),
      }),
      days: z.array(
        z.object({
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          status: z.enum(["PRESENT", "ABSENT", "UNCONFIRMED", "CLOSED"]),
          source: z.string(),
          tests: z.number().int().nonnegative().nullable(),
          shopCars: z.number().int().nonnegative().nullable(),
          baseCents: cents,
          commissionCents: cents,
          totalCents: cents,
        }),
      ),
    }),
  ),
});

export type WeeklyPayrollReportPayload = z.infer<typeof weeklyPayrollReportPayloadSchema>;

/** Recalculate downloads from the saved day's evidence, without rewriting approved payroll. */
export function currentWeeklyPayrollPayload(input: unknown): WeeklyPayrollReportPayload {
  const saved = weeklyPayrollReportPayloadSchema.parse(input);
  if (saved.attendanceRule === "TEST_ACTIVITY") return saved;
  const employees = saved.employees.map((employee) => {
    const days = employee.days.map((day) => {
      const tests = day.tests ?? 0;
      const status =
        tests > 0
          ? day.status === "ABSENT"
            ? ("ABSENT" as const)
            : ("PRESENT" as const)
          : Temporal.PlainDate.from(day.date).dayOfWeek === 7
            ? ("CLOSED" as const)
            : ("ABSENT" as const);
      return {
        ...day,
        tests,
        status,
        source:
          status === "PRESENT"
            ? "Testing activity"
            : status === "CLOSED"
              ? "Sunday"
              : day.source === "Recorded absence"
                ? day.source
                : "No employee tests",
        baseCents: status === "PRESENT" ? day.baseCents : 0,
        commissionCents: status === "PRESENT" ? day.commissionCents : 0,
        totalCents:
          status !== "PRESENT"
            ? 0
            : day.baseCents === null || day.commissionCents === null
              ? null
              : sumCents([day.baseCents, day.commissionCents]),
      };
    });
    const baseCents = sumCents(days.map((day) => day.baseCents ?? 0));
    const commissionCents = sumCents(days.map((day) => day.commissionCents ?? 0));
    return {
      ...employee,
      days,
      totals: {
        presentDays: days.filter((day) => day.status === "PRESENT").length,
        absentDays: days.filter((day) => day.status === "ABSENT").length,
        unconfirmedDays: 0,
        closedDays: days.filter((day) => day.status === "CLOSED").length,
        testsTotal: days.reduce((sum, day) => sum + day.tests, 0),
        testsRecordedDays: days.length,
        baseCents,
        commissionCents,
        totalCents: sumCents([baseCents, commissionCents]),
        complete: days.every((day) => day.totalCents !== null),
      },
    };
  });
  return {
    ...saved,
    attendanceRule: "TEST_ACTIVITY",
    employees,
    recordedGrossCents: sumCents(employees.map((employee) => employee.totals.totalCents)),
    incompleteEmployeeCount: employees.filter((employee) => !employee.totals.complete).length,
  };
}
