import { PayrollAdjustments } from "@/components/payroll-adjustments";
import { currentUser } from "@/lib/access";
import { payrollOverview } from "@/modules/payroll/service";
import { payrollDashboard } from "@/modules/payroll/dashboard";
import {
  employeePayOverview,
  payOverviewInput,
} from "@/modules/payroll/overview";
import { PayrollSummary } from "@/components/payroll-summary";
import { PageHeader } from "@/components/shared";
import { PayrollPaySetup } from "@/components/payroll-pay-setup";
import {
  readDashboard,
  resolveDashboardQuery,
} from "@/modules/station/dashboard-service";
import { businessFeaturePolicy } from "@/modules/business-features/policy";
import { db } from "@/lib/db";
import { hasBusinessWideAccess } from "@/lib/tenancy/scope";
import { pendingVinCommissionAdjustments } from "@/modules/payroll/vin-commission-adjustments";
import { vinCommissionAdjustmentLedger } from "@/modules/payroll/vin-commission-adjustment-ledger";
import { PayrollVinCommissionAdjustments } from "@/components/payroll-vin-commission-adjustments";
import Link from "next/link";

export default async function Payroll({
  searchParams,
}: {
  searchParams: Promise<{
    page?: string;
    status?: string;
    periodId?: string;
    date?: string;
    start?: string;
    end?: string;
    mode?: string;
    weekStart?: string;
    employeesPage?: string;
    historyPage?: string;
    periodsPage?: string;
  }>;
}) {
  const actor = await currentUser();
  const featurePolicy = await businessFeaturePolicy(db);
  if (!featurePolicy.features.payrollTracking) {
    const [vinAdjustments, adjustmentLedger] =
      actor.role === "OWNER"
        ? await Promise.all([
            pendingVinCommissionAdjustments(actor.id),
            vinCommissionAdjustmentLedger(actor.id),
          ])
        : [[], null];
    const periods = (await hasBusinessWideAccess())
      ? await db.payrollPeriod.findMany({
          orderBy: [{ endDate: "desc" }, { id: "desc" }],
          take: 30,
          select: {
            id: true,
            label: true,
            startDate: true,
            endDate: true,
            status: true,
          },
        })
      : [];
    return (
      <>
        <PageHeader
          title="Payroll tracking is off"
          description="Optional pay tools are disabled for this business. No payroll reminders or calculations will run."
        />
        <section className="card card-body">
          <p>Existing payroll records are preserved.</p>
          {actor.role === "OWNER" && (
            <Link href="/settings">Open Business Features</Link>
          )}
          {actor.role === "OWNER" && (
            <PayrollVinCommissionAdjustments
              items={vinAdjustments}
              approvedAdjustments={adjustmentLedger?.approved ?? []}
              awaitingPayrollEntry={
                adjustmentLedger?.awaitingPayrollEntry ?? []
              }
            />
          )}
          {periods.length > 0 && (
            <ul>
              {periods.map((period) => (
                <li key={period.id}>
                  <Link href={`/payroll/${period.id}`}>
                    {period.label} · {period.startDate}–{period.endDate} ·{" "}
                    {period.status}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </>
    );
  }
  const params = await searchParams;
  const data = await payrollOverview(actor.id, params);
  const [vinAdjustments, adjustmentLedger] =
    actor.role === "OWNER"
      ? await Promise.all([
          pendingVinCommissionAdjustments(actor.id),
          vinCommissionAdjustmentLedger(actor.id),
        ])
      : [[], null];
  const parsed = payOverviewInput.safeParse(params);
  const dashboardData = await employeePayOverview(
    actor.id,
    parsed.success ? parsed.data : {},
    featurePolicy.paydayWeekday,
  );
  const dashboard = featurePolicy.features.commissions
    ? dashboardData
    : {
        ...dashboardData,
        employees: dashboardData.employees.map((employee) => ({
          ...employee,
          commission: {
            ...employee.commission,
            daily: 0,
            weekly: 0,
            average: 0,
            recordedDays: 0,
            missingDays: 0,
          },
          rate: null,
          presence: {
            ...employee.presence,
            days: employee.presence.days.map((day) => ({
              ...day,
              commission: 0,
              total: day.base,
            })),
            selected: {
              ...employee.presence.selected,
              commission: 0,
              total: employee.presence.selected.base,
            },
            weekly: {
              ...employee.presence.weekly,
              commission: 0,
              total: employee.presence.weekly.base,
            },
          },
        })),
      };
  const adjustmentData =
    actor.role === "OWNER"
      ? await payrollDashboard(actor.id, parsed.success ? parsed.data : {}, {
          activeEmployeesOnly: true,
          payrollEligibleOnly: true,
        })
      : null;
  const adjustmentDashboard =
    adjustmentData && !featurePolicy.features.commissions
      ? {
          ...adjustmentData,
          employees: adjustmentData.employees.map((employee) => ({
            ...employee,
            policy: null,
          })),
        }
      : adjustmentData;
  const paySetup =
    actor.role === "OWNER"
      ? await readDashboard(actor.id, resolveDashboardQuery({}))
      : null;
  const href = (key: string, page: number) => {
    const query = new URLSearchParams(
      Object.entries(params).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
    query.set(key, String(page));
    return `/payroll?${query}`;
  };

  return (
    <>
      <PageHeader
        title={
          featurePolicy.features.commissions
            ? "Payroll & commissions"
            : "Payroll tracking"
        }
        description={
          featurePolicy.features.commissions
            ? "Employee daily and weekly pay and calculated commissions."
            : "Employee pay summaries and configured payroll records."
        }
      >
        {paySetup && <PayrollPaySetup initial={paySetup} />}
      </PageHeader>
      {data.employees.some((employee) => employee.demo) && (
        <div className="notice warning">
          DEMONSTRATION WORKSPACE · Illustrative payroll and stock records.
          These are not actual business records.
        </div>
      )}
      <p className="notice">
        New payroll drafts and weekly reports include active employees with the
        Inspector role only. Managers and other roles are excluded. Existing
        approved payroll history is unchanged.
      </p>
      {!parsed.success && (
        <p className="notice warning">
          Choose a valid date or range ending today or earlier. Showing today.
        </p>
      )}
      {actor.role === "OWNER" && (
        <PayrollVinCommissionAdjustments
          items={vinAdjustments}
          approvedAdjustments={adjustmentLedger?.approved ?? []}
          awaitingPayrollEntry={adjustmentLedger?.awaitingPayrollEntry ?? []}
        />
      )}
      <PayrollSummary
        data={dashboard}
        href={href}
        canDownload={actor.role === "OWNER"}
        initialMode={
          params.mode === "range" || params.mode === "single"
            ? params.mode
            : undefined
        }
        showCommissions={featurePolicy.features.commissions}
        paydayWeekday={featurePolicy.paydayWeekday}
      />
      {actor.role === "OWNER" && (
        <PayrollAdjustments
          key={`${adjustmentDashboard!.employeesPaging.page}:${adjustmentDashboard!.filter.date}`}
          data={adjustmentDashboard!}
          showCommissions={featurePolicy.features.commissions}
          query={new URLSearchParams(
            Object.entries(params).filter(
              (entry): entry is [string, string] =>
                typeof entry[1] === "string",
            ),
          ).toString()}
        />
      )}
    </>
  );
}
