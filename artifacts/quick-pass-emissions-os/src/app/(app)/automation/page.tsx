import type { ReactNode } from "react";
import Link from "next/link";
import { CircleCheck, CircleHelp } from "lucide-react";
import { requireRole } from "@/lib/require-role";
import { timestampLabel } from "@/modules/schedules/calendar";
import { scheduleOverview } from "@/modules/schedules/overview";
import { SchedulesBoard } from "./schedules-board";
import { automationSettings } from "@/modules/automation/service";
import { Empty, PageHeader } from "@/components/shared";
import { Badge, fmtInstant, jobTone } from "@/components/phase5";
import { ForecastForm, RetryForm } from "@/components/phase5-forms";
import "./schedules.css";

function ScheduleDetails({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="schedule-details">
      <summary>{title}</summary>
      <div className="schedule-details-body">{children}</div>
    </details>
  );
}

export default async function Automation() {
  const user = await requireRole(["OWNER"]);
  const [s, scheduleData] = await Promise.all([
    automationSettings(user.id),
    scheduleOverview(user.id),
  ]);
  const certificateForecast = s.forecasts
    .filter(({ key }) => key === "certificates")
    .sort((a, b) => b.revision - a.revision)[0];
  return (
    <>
      <PageHeader
        title="Schedules"
        eyebrow={false}
        className="schedule-page-heading"
        description="Manage when Emissions OS runs reminders, reports, and other scheduled work."
      />
      <section
        className="schedule-runner"
        aria-label="Hourly runner status"
        data-verified={scheduleData.hourlyRecentlyVerified || undefined}
      >
        <div>
          {scheduleData.hourlyRecentlyVerified ? (
            <CircleCheck size={18} aria-hidden="true" />
          ) : (
            <CircleHelp size={18} aria-hidden="true" />
          )}
          <strong>
            {scheduleData.hourlyRecentlyVerified
              ? "Hourly runner verified"
              : "Automatic execution unverified"}
          </strong>
        </div>
        <p>
          {scheduleData.lastHourlySuccess ? (
            <>
              Last successful check{" "}
              <time dateTime={scheduleData.lastHourlySuccess.toISOString()}>
                {timestampLabel(scheduleData.lastHourlySuccess)}
              </time>
              .
            </>
          ) : (
            "No successful hourly check has been recorded."
          )}
          {!scheduleData.hourlyRecentlyVerified &&
            scheduleData.lastHourlySuccess &&
            " No recent activity verified."}
        </p>
        {!scheduleData.hourlyRecentlyVerified && (
          <Link href="https://github.com/MostValuableWebDesign/Quick-Pass-Emissions-OS/blob/main/artifacts/quick-pass-emissions-os/JOB_SCHEDULES.md#hourly-replit-setup">
            Runner setup instructions
          </Link>
        )}
      </section>
      <SchedulesBoard data={scheduleData} />
      <ScheduleDetails title="Inventory forecast policies">
        <ForecastForm k="certificates" name="Certificates" current={certificateForecast} />
      </ScheduleDetails>
      <ScheduleDetails title="Scheduled run history">
        {!scheduleData.history.length ? (
          <p>No runs recorded yet.</p>
        ) : (
          <div>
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
          </div>
        )}
      </ScheduleDetails>
      <ScheduleDetails title="Job history">
        <p className="muted">Failed jobs stay failed until you authorize a retry.</p>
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
      </ScheduleDetails>
      <ScheduleDetails title="Delivery history">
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
      </ScheduleDetails>
    </>
  );
}
