import Link from "next/link";
import { PayrollAdjustments } from "@/components/payroll-adjustments";
import { currentUser } from "@/lib/access";
import { payrollOverview } from "@/modules/payroll/service";
import { payrollDashboard } from "@/modules/payroll/dashboard";
import { employeePayOverview, payOverviewInput } from "@/modules/payroll/overview";
import { PayrollSummary } from "@/components/payroll-summary";
import { PageHeader } from "@/components/shared";
import { PayrollPaySetup } from "@/components/payroll-pay-setup";
import { readDashboard, resolveDashboardQuery } from "@/modules/station/dashboard-service";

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
    weekStart?: string;
    employeesPage?: string;
    historyPage?: string;
    periodsPage?: string;
  }>;
}) {
  const actor = await currentUser();
  const params = await searchParams;
  const data = await payrollOverview(actor.id, params);
  const parsed = payOverviewInput.safeParse(params);
  const dashboard = await employeePayOverview(actor.id, parsed.success ? parsed.data : {});
  const adjustmentDashboard =
    actor.role === "OWNER"
      ? await payrollDashboard(actor.id, parsed.success ? parsed.data : {}, {
          activeEmployeesOnly: true,
        })
      : null;
  const paySetup =
    actor.role === "OWNER" ? await readDashboard(actor.id, resolveDashboardQuery({})) : null;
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
        title="Payroll & commissions"
        description="Employee daily and weekly pay and calculated commissions."
      >
        {paySetup && <PayrollPaySetup initial={paySetup} />}
      </PageHeader>
      {data.employees.some((employee) => employee.demo) && (
        <div className="notice warning">
          DEMONSTRATION WORKSPACE · Illustrative payroll and stock records. These are not actual
          business records.
        </div>
      )}
      {!parsed.success && (
        <p className="notice warning">
          Choose a valid date or range ending today or earlier. Showing today.
        </p>
      )}
      <PayrollSummary data={dashboard} href={href} />
      {actor.role === "OWNER" && (
        <section className="card card-body space-top" aria-labelledby="weekly-payroll-report-title">
          <h2 id="weekly-payroll-report-title">Weekly payroll PDF</h2>
          <p className="muted">
            Download the Sunday employee presence and commission review, or send it to your owner
            account email.
          </p>
          <Link className="button" href="/payroll/reports">
            Open weekly reports
          </Link>
        </section>
      )}
      {actor.role === "OWNER" && (
        <PayrollAdjustments
          key={`${adjustmentDashboard!.employeesPaging.page}:${adjustmentDashboard!.filter.date}`}
          data={adjustmentDashboard!}
          query={new URLSearchParams(
            Object.entries(params).filter(
              (entry): entry is [string, string] => typeof entry[1] === "string",
            ),
          ).toString()}
        />
      )}
    </>
  );
}
