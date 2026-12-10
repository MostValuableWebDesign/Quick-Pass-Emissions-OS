import { requireRole } from "@/lib/require-role";
import { timestampLabel } from "@/modules/schedules/calendar";
import { scheduleOverview } from "@/modules/schedules/overview";
import { SchedulesBoard } from "./schedules-board";
import { automationSettings } from "@/modules/automation/service";
import { Empty, PageHeader } from "@/components/shared";
import { Badge, fmtInstant, jobTone } from "@/components/phase5";
import { ForecastForm, RetryForm } from "@/components/phase5-forms";
export default async function Automation() {
  const user = await requireRole(["OWNER"]);
  const [s, scheduleData] = await Promise.all([
    automationSettings(user.id),
    scheduleOverview(user.id),
  ]);
  const latest = <T extends { revision: number }>(rows: T[], by: (r: T) => string, key: string) =>
    rows.filter((r) => by(r) === key).sort((a, b) => b.revision - a.revision)[0];
  return (
    <>
      <PageHeader
        title="Schedules"
        description="Summary schedules, forecast windows, and durable job history."
      />
      <section className="card card-body" aria-label="Deployment timing">
        <h2>Hourly runner</h2>
        <p>
          {scheduleData.hourlyRecentlyVerified
            ? "Recent hourly runner activity verified."
            : "Automatic execution unverified."}
          {scheduleData.lastHourlySuccess &&
            ` Last successful hourly run: ${timestampLabel(scheduleData.lastHourlySuccess)}.`}
        </p>
        <p>
          Saving a schedule in Emissions OS does not configure Replit. Automated reminders and
          business summaries use the hourly runner. Staffing and other minute-specific jobs use
          their existing triggers.
        </p>
      </section>
      <SchedulesBoard data={scheduleData} />
      <details className="space-top">
        <summary>Scheduled run history</summary>
        {!scheduleData.history.length ? (
          <p>No runs recorded yet.</p>
        ) : (
          <section className="card card-body">
            {scheduleData.history.map((run) => (
              <div key={run.id} className="list-row">
                <div>
                  <strong>{run.kind.replaceAll("_", " ").toLowerCase()}</strong>
                  <p>
                    {run.detail ?? run.status} · {fmtInstant(run.startedAt)}
                  </p>
                </div>
                <div>
                  {run.status}
                  {run.completedAt
                    ? ` · ${Math.round((run.completedAt.getTime() - run.startedAt.getTime()) / 1000)}s`
                    : ""}
                </div>
              </div>
            ))}
          </section>
        )}
      </details>
      <h2 className="space-top">Inventory forecast policies</h2>
      <section className="two-columns space-top">
        {[{ id: "certificates", name: "Certificates" }].map((c) => {
          const cur = latest(s.forecasts, (r) => r.key, c.id);
          return (
            <div className="card card-body" key={c.id}>
              <h3>{c.name}</h3>
              <p className="muted">
                {cur ? `Revision ${cur.revision}.` : "Not configured. Revision 0."}
              </p>
              <ForecastForm k={c.id} name={c.name} current={cur} />
            </div>
          );
        })}
      </section>
      <section className="card space-top">
        <div className="card-heading">
          <div>
            <h2>Job history</h2>
            <p>Latest 100 jobs. Failed jobs stay failed until you authorize a retry.</p>
          </div>
        </div>
        {s.jobs.length === 0 ? (
          <Empty title="No jobs yet" text="Jobs are created by active schedules." />
        ) : (
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Automation jobs">
            <table>
              <caption className="sr-only">Automation jobs</caption>
              <thead>
                <tr>
                  {[
                    "Kind",
                    "Occurrence",
                    "Due",
                    "Status",
                    "Attempts",
                    "Next attempt",
                    "Failure",
                    "Action",
                  ].map((h) => (
                    <th scope="col" key={h}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {s.jobs.map((j) => (
                  <tr key={j.id}>
                    <td>{j.kind}</td>
                    <td>{j.occurrenceDate ?? "None"}</td>
                    <td>{fmtInstant(j.dueAt)}</td>
                    <td>
                      <Badge tone={jobTone(j.status)}>{j.status.toLowerCase()}</Badge>
                    </td>
                    <td>{j.attempts}</td>
                    <td>{fmtInstant(j.nextAttemptAt)}</td>
                    <td>{j.failure ?? ""}</td>
                    <td>{j.status === "FAILED" ? <RetryForm id={j.id} /> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="card space-top">
        <div className="card-heading">
          <div>
            <h2>Delivery history</h2>
            <p>
              Latest 100 in-app deliveries, including revoked entries. Rolled-back delivery failures
              appear in job history above.
            </p>
          </div>
        </div>
        {s.deliveries.length === 0 ? (
          <Empty
            title="No deliveries yet"
            text="Deliveries are recorded when summaries or reminders are created."
          />
        ) : (
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Deliveries">
            <table>
              <caption className="sr-only">Deliveries</caption>
              <thead>
                <tr>
                  {["Delivered", "Recipient", "Type", "Status", "Failure"].map((h) => (
                    <th scope="col" key={h}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {s.deliveries.map((d) => (
                  <tr key={d.id}>
                    <td>{fmtInstant(d.deliveredAt)}</td>
                    <td>{s.recipients.find((u) => u.id === d.userId)?.name ?? d.userId}</td>
                    <td>{d.summaryId ? "Summary" : "Reminder"}</td>
                    <td>
                      <Badge tone={jobTone(d.status)}>{d.status.toLowerCase()}</Badge>
                    </td>
                    <td>{d.failure ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
