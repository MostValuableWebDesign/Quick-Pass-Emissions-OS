import { RecordLink } from "./record-link";
import { PayrollDateFilter } from "./payroll-date-filter";
import { PayrollPagination } from "./payroll-pagination";
import { formatMoney } from "@/modules/payroll/calculations";
import { businessDate } from "@/lib/time";
import { payrollWeekToDate, type employeePayOverview } from "@/modules/payroll/overview";
import { PayrollAttendance } from "./payroll-attendance";
import type { CalMode } from "./performance-calendar-utils";
import { isPayrollEligibleRole } from "@/modules/payroll/eligibility";

type Overview = Awaited<ReturnType<typeof employeePayOverview>>;
const money = (n: number | null) => (n === null ? "Unavailable" : formatMoney(n));

export function PayrollSummary({
  data,
  href,
  canDownload,
  initialMode,
  showCommissions = true,
  paydayWeekday,
}: {
  data: Overview;
  href: (key: string, page: number) => string;
  canDownload: boolean;
  initialMode?: CalMode;
  showCommissions?: boolean;
  paydayWeekday: number | null;
}) {
  const today = businessDate();
  const rangeStart = payrollWeekToDate(today).start;
  const visibleEmployees = data.employees.filter(
    (employee) =>
      employee.active &&
      !employee.payrollExcluded &&
      isPayrollEligibleRole(employee.jobRole),
  );
  const paydayName =
    paydayWeekday === null
      ? null
      : ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][
          paydayWeekday - 1
        ];
  return (
    <section className="card space-top" aria-label="Employee pay overview">
      <div className="card-heading">
        <h2>Employee pay overview</h2>
        {canDownload && (
          <button
            className="button button-primary payroll-pdf-download"
            type="submit"
            form="payroll-date-filter"
            formAction="/payroll/pdf"
            aria-label="Download payroll PDF for the selected dates"
          >
            Download PDF
          </button>
        )}
      </div>
      <PayrollDateFilter
        formId="payroll-date-filter"
        key={`${data.selection.start}:${data.selection.end}`}
        start={data.selection.start}
        end={data.selection.end}
        rangeStart={rangeStart}
        today={today}
        initialMode={initialMode}
      />
      <p className="card-body muted">
        Pay week: {data.week.start} — {data.week.end}
        {" · "}Scheduled payday:{" "}
        {data.payday ? `${paydayName ?? "Not set"} · ${data.payday}` : "Not configured"}
      </p>
      <PayrollPagination
        label="Employees"
        paging={data.employeesPaging}
        href={(page) => href("employeesPage", page)}
        showSummary={false}
      />
      <div className="table-scroll">
        <table aria-label="Employee pay summary">
          <thead>
            <tr>
              <th>Employee</th>
              <th>Days · selected dates</th>
              <th>Base earned · selected dates</th>
              {showCommissions && <th>Commission · selected dates</th>}
              <th>
                {paydayName ? `${paydayName} payout · pay week` : "Scheduled payout · pay week"}
              </th>
            </tr>
          </thead>
          <tbody>
            {visibleEmployees.map((employee) => (
              <tr key={employee.id}>
                <td>
                  <RecordLink href={`/employees/${employee.id}`}>{employee.name}</RecordLink>
                  {!employee.active && <small>Inactive</small>}
                </td>
                <td>
                  {employee.presence.selected.present} worked · {employee.presence.selected.absent}{" "}
                  absent
                  <small>{employee.presence.selected.closed} closed (Sunday)</small>
                </td>
                <td>
                  <strong>{money(employee.presence.selected.base)}</strong>
                  <small>{money(employee.base.daily)} per paid day</small>
                </td>
                {showCommissions && (
                  <td>
                    {money(employee.presence.selected.commission)}
                    <small>
                      {employee.rate?.eligible
                        ? "$1.00 / shop car above 50 per day"
                        : employee.rate
                          ? "Not eligible"
                          : "Rate unavailable"}
                    </small>
                  </td>
                )}
                <td>
                  <strong>
                    {money(
                      showCommissions
                        ? employee.presence.weekly.total
                        : employee.presence.weekly.base,
                    )}
                  </strong>
                  <small>
                    Base {money(employee.presence.weekly.base)}
                    {showCommissions &&
                      ` + commission ${money(employee.presence.weekly.commission)}`}
                  </small>
                  <small>
                    {data.week.end > businessDate()
                      ? "Week in progress · recorded totals"
                      : employee.presence.weekly.complete
                        ? "Complete"
                        : "Partial · confirm missing days or pay data"}
                  </small>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {visibleEmployees.map((employee) => (
        <PayrollAttendance
          key={employee.id}
          employeeId={employee.id}
          name={employee.name}
          days={employee.presence.days}
          showCommissions={showCommissions}
        />
      ))}
      {!visibleEmployees.length && (
        <p className="card-body muted">
          {data.excludedPayrollEmployees
            ? "All active employees are excluded from payroll."
            : "No active employees to display."}
        </p>
      )}
    </section>
  );
}
