import Link from "next/link";
import type { ReactNode } from "react";
import { TIMEZONE } from "@/lib/time";
import { Badge, fmtInstant, jobTone } from "@/components/phase5";
import { RetryForm } from "@/components/phase5-forms";
import {
  activityPageSize,
  activityStatus,
  automationName,
  runDescription,
  type ActivityFilter,
  type automationActivity,
} from "@/modules/automation/activity";

type Feed = Awaited<ReturnType<typeof automationActivity>>;
type Event = Feed["events"][number];

const activityDate = new Intl.DateTimeFormat("en-US", {
  timeZone: TIMEZONE,
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

const filters: { value: ActivityFilter; label: string }[] = [
  { value: "all", label: "All activity" },
  { value: "runs", label: "Runs" },
  { value: "jobs", label: "Jobs" },
  { value: "deliveries", label: "Deliveries" },
];

const activityBookmarks = [
  "hourly-run-history",
  "scheduled-run-history",
  "job-history",
  "delivery-history",
];

function ActivityEvent({ event }: { event: Event }) {
  const { record, source, at } = event;
  const label =
    source === "runs" ? "Run" : source === "jobs" ? "Job" : "Delivery";
  const name =
    event.source === "deliveries"
      ? automationName(
          event.record.summaryId
            ? "SUMMARY"
            : (event.record.reminder?.kind ?? "REMINDERS"),
        )
      : automationName(event.record.kind);
  const description =
    event.source === "runs"
      ? runDescription(event.record.kind, record.status)
      : event.source === "jobs"
        ? `${name} job · ${activityStatus(record.status)}`
        : event.record.summaryId
          ? `Archived report delivery · ${activityStatus(record.status)}`
          : `In-app reminder delivery · ${activityStatus(record.status)}`;
  return (
    <li className="activity-event">
      <div className="activity-event-time">
        <time dateTime={at.toISOString()}>{activityDate.format(at)}</time>
        <span className="muted">{label}</span>
      </div>
      <div className="activity-event-content">
        <strong>{name}</strong>
        <p>{description}</p>
        {event.source === "runs" && event.record.detail && (
          <p className="muted">{event.record.detail}</p>
        )}
        {event.source === "deliveries" && (
          <p className="muted">
            Recipient: {event.record.user.name || event.record.userId}
            {event.record.reminder?.title
              ? ` · ${event.record.reminder.title}`
              : ""}
          </p>
        )}
        {event.source !== "runs" && event.record.failure && (
          <p className="error-text">{event.record.failure}</p>
        )}
        {event.source !== "deliveries" && (
          <details className="activity-event-details">
            <summary>View {label.toLowerCase()} details</summary>
            <dl>
              <div>
                <dt>Due</dt>
                <dd>{fmtInstant(event.record.dueAt)}</dd>
              </div>
              {event.source === "runs" ? (
                <>
                  <div>
                    <dt>Started</dt>
                    <dd>{fmtInstant(event.record.startedAt)}</dd>
                  </div>
                  <div>
                    <dt>Completed</dt>
                    <dd>{fmtInstant(event.record.completedAt)}</dd>
                  </div>
                  {event.record.completedAt && (
                    <div>
                      <dt>Duration</dt>
                      <dd>
                        {Math.round(
                          (event.record.completedAt.getTime() -
                            event.record.startedAt.getTime()) /
                            1000,
                        )}{" "}
                        seconds
                      </dd>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div>
                    <dt>Created</dt>
                    <dd>{fmtInstant(event.record.createdAt)}</dd>
                  </div>
                  <div>
                    <dt>Occurrence</dt>
                    <dd>{event.record.occurrenceDate ?? "None"}</dd>
                  </div>
                  <div>
                    <dt>Attempts</dt>
                    <dd>{event.record.attempts}</dd>
                  </div>
                  <div>
                    <dt>Next attempt</dt>
                    <dd>
                      {event.record.status === "FAILED"
                        ? "Owner authorization required"
                        : fmtInstant(event.record.nextAttemptAt)}
                    </dd>
                  </div>
                  {event.record.status === "FAILED" && (
                    <div>
                      <dt>Recorded next attempt</dt>
                      <dd>{fmtInstant(event.record.nextAttemptAt)}</dd>
                    </div>
                  )}
                  <div>
                    <dt>Completed</dt>
                    <dd>{fmtInstant(event.record.completedAt)}</dd>
                  </div>
                </>
              )}
            </dl>
            {event.source === "jobs" &&
              event.record.status === "FAILED" &&
              event.record.kind !== "SUMMARY" && (
                <RetryForm id={event.record.id} />
              )}
          </details>
        )}
      </div>
      <div className="activity-event-status">
        <Badge
          tone={record.status === "SUCCESS" ? "green" : jobTone(record.status)}
        >
          {activityStatus(record.status)}
        </Badge>
      </div>
    </li>
  );
}

export function AutomationActivity({
  feed,
  deliveryPage,
  children,
}: {
  feed: Feed;
  deliveryPage?: string;
  children?: ReactNode;
}) {
  const href = (filter: ActivityFilter, page = 1) => {
    const params = new URLSearchParams({ activity: filter });
    if (page > 1) params.set("activityPage", String(page));
    if (deliveryPage) params.set("deliveryPage", deliveryPage);
    return `/automation?${params}#automation-activity`;
  };
  return (
    <section
      className="schedule-section automation-activity-panel"
      id="automation-activity"
      aria-labelledby="automation-activity-heading"
    >
      <div className="schedule-section-title">
        <h2 id="automation-activity-heading">Automation activity</h2>
        <Link href="/summaries">Archived operations reports</Link>
      </div>
      <div className="activity-panel-body">
        {activityBookmarks.map((id) => (
          <span
            key={id}
            id={id}
            className="activity-bookmark"
            aria-hidden="true"
          />
        ))}
        <nav className="activity-filters" aria-label="Activity filters">
          {filters.map(({ value, label }) => (
            <Link
              key={value}
              href={href(value)}
              aria-current={feed.filter === value ? "page" : undefined}
            >
              {label}
            </Link>
          ))}
        </nav>
        <p className="muted activity-help">
          Runs record scheduler checks, jobs record queued work, and deliveries
          record individual report or reminder delivery. Failed jobs require
          owner authorization to retry.
        </p>
        {feed.events.length ? (
          <ol className="activity-list" aria-label="Automation activity feed">
            {feed.events.map((event) => (
              <ActivityEvent
                key={`${event.source}:${event.record.id}`}
                event={event}
              />
            ))}
          </ol>
        ) : (
          <p>No activity recorded for this filter.</p>
        )}
        {feed.total > 0 && (
          <nav className="activity-pagination" aria-label="Activity pages">
            {feed.page > 1 && (
              <Link href={href(feed.filter, feed.page - 1)}>
                Newer activity
              </Link>
            )}
            <span>
              {(feed.page - 1) * activityPageSize + 1}–
              {Math.min(feed.page * activityPageSize, feed.total)} of{" "}
              {feed.total} · Page {feed.page} of {feed.pages}
            </span>
            {feed.page < feed.pages && (
              <Link href={href(feed.filter, feed.page + 1)}>
                Older activity
              </Link>
            )}
          </nav>
        )}
      </div>
      {children && <div className="activity-diagnostics">{children}</div>}
    </section>
  );
}
