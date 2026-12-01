import { RecordLink } from "./record-link";
import { PayrollDateFilter } from "./payroll-date-filter";
import { PayrollPagination } from "./payroll-pagination";
import { formatMoney } from "@/modules/payroll/calculations";
import { businessDate } from "@/lib/time";
import type { employeePayOverview } from "@/modules/payroll/overview";
import { PayrollAttendance } from "./payroll-attendance";

type Overview = Awaited<ReturnType<typeof employeePayOverview>>;
const money = (n: number | null) => (n === null ? "Unavailable" : formatMoney(n));

export function PayrollSummary({
  data,
  href,
}: {
  data: Overview;
  href: (key: string, page: number) => string;
}) {
  const visibleEmployees = data.employees.filter(
    (employee) => employee.active && !employee.payrollExcluded,
  );
  return (
    <section className="card space-top" aria-label="Employee pay overview">
      <div className="card-heading">
        <h2>Employee pay overview</h2>
      </div>
      <PayrollDateFilter
        key={`${data.selection.start}:${data.selection.end}`}
        start={data.selection.start}
        end={data.selection.end}
        today={businessDate()}
      />
      <p className="card-body muted">
        {data.selection.range ? "Selected range" : "Selected day"}: {data.selection.start}
        {data.selection.range && ` — ${data.selection.end}`}
        {" · "}Pay week: {data.week.start} — {data.week.end}
        {" · "}Monday payout: {data.payday}
      </p>
      <p className="card-body muted">
        Any employee testing activity, including free retests, counts as one full paid day. Missing
        or zero employee test counts mean absent and unpaid. Totals are gross pay to prepare, not
        proof that wages were paid.
      </p>
      {data.excludedPayrollEmployees > 0 && (
        <p className="card-body muted">
          {data.excludedPayrollEmployees} employee
          {data.excludedPayrollEmployees === 1 ? " is" : "s are"} excluded from payroll. Approved
          historical totals and exports remain unchanged.
        </p>
      )}
      <PayrollPagination
        label="Employees"
        paging={data.employeesPaging}
        href={(page) => href("employeesPage", page)}
      />
      <div className="table-scroll">
        <table aria-label="Employee pay summary">
          <thead>
            <tr>
              <th>Employee</th>
              <th>Days · selected dates</th>
              <th>Base earned · selected dates</th>
              <th>Commission · selected dates</th>
              <th>Monday payout · pay week</th>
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
                <td>
                  <strong>{money(employee.presence.weekly.total)}</strong>
                  <small>
                    Base {money(employee.presence.weekly.base)} + commission{" "}
                    {money(employee.presence.weekly.commission)}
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
