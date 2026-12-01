import { z } from "zod";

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
