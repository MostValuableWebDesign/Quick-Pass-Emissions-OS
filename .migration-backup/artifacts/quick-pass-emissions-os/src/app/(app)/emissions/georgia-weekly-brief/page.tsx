import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { currentBusinessId } from "@/lib/tenancy/scope";
import { currentUser } from "@/lib/access";
import { Empty, PageHeader } from "@/components/shared";
import { isBriefOperator, publishedBrief } from "@/modules/georgia-brief/service";
import {
  briefPath,
  briefPriorities,
  briefTopics,
  briefStatusPath,
  monday,
  publicDate,
} from "@/modules/georgia-brief/rules";
import styles from "./brief.module.css";

export const metadata = { title: "Georgia Weekly Brief" };

export default async function GeorgiaWeeklyBrief({
  searchParams,
}: {
  searchParams: Promise<{ week?: string | string[] }>;
}) {
  const actor = await currentUser();
  const { week } = await searchParams;
  if (week !== undefined && !monday.safeParse(week).success) notFound();
  const delivery = await db.workspaceJobSchedule.findUnique({
    where: { businessId_kind: { businessId: await currentBusinessId(), kind: "BRIEF_DELIVERY" } },
    select: { deliveredWeek: true, enabled: true },
  });
  const result = await publishedBrief(
    typeof week === "string" ? week : undefined,
    new Date(),
    delivery ?? undefined,
  );
  if (!result || (week && !result.issue)) notFound();
  const { issue, archive, currentStatus } = result;
  return (
    <>
      <PageHeader
        eyebrow="Emissions"
        title="Georgia Weekly Brief"
        description="A five-minute update for Georgia emissions station owners and managers."
      >
        {isBriefOperator(actor.id) && (
          <Link className="button button-outline" href={briefStatusPath}>
            Weekly brief status
          </Link>
        )}
      </PageHeader>
      {currentStatus && (
        <p role="status" className={`notice ${currentStatus === "incomplete" ? "warning" : ""}`}>
          {currentStatus === "incomplete"
            ? "This week’s official source check is incomplete. It will retry on the next scheduled run."
            : currentStatus === "running"
              ? "This week’s official sources are being checked."
              : "This week’s brief is waiting for its scheduled check."}
          {issue && " The last published issue is shown below."}
        </p>
      )}
      {(result.deliveryPending || delivery?.enabled === false) && (
        <p role="status" className="notice">
          {delivery?.enabled === false
            ? "Weekly Brief delivery is paused for this workspace."
            : "This week’s issue has been verified and is waiting for this workspace’s delivery schedule."}
        </p>
      )}
      {!issue ? (
        <Empty
          title="No published issues yet"
          text="The first issue will appear after the scheduled source checks are verified."
        />
      ) : (
        <div className={styles.layout}>
          <section className={styles.feed} aria-labelledby="brief-issue">
            <header className={`card card-body ${styles.card}`}>
              <h2 id="brief-issue">Week of {publicDate(issue.week)}</h2>
              <p className={`muted ${styles.meta}`}>
                <span>
                  Coverage {publicDate(issue.coverageStart)} – {publicDate(issue.coverageEnd)}
                </span>
                {issue.publishedAt && (
                  <span>
                    Published{" "}
                    <time dateTime={issue.publishedAt.toISOString()}>
                      {publicDate(issue.publishedAt)}
                    </time>
                  </span>
                )}
              </p>
            </header>
            {issue.items.length === 0 && (
              <p className="notice">No significant changes identified this week.</p>
            )}
            {issue.items.map((item) => (
              <article className={`card card-body ${styles.card}`} key={item.id}>
                <div className={styles.tags}>
                  <span className={`badge ${item.topic === "KIOSK" ? "amber" : "neutral"}`}>
                    {briefTopics[item.topic]}
                  </span>
                  {item.priority !== "INFORMATION" && (
                    <span
                      className={`badge ${item.priority === "DEADLINE" ? "danger" : "neutral"}`}
                    >
                      {briefPriorities[item.priority]}
                    </span>
                  )}
                </div>
                <h3>{item.headline}</h3>
                <p>{item.summary}</p>
                <dl className={styles.facts}>
                  <div>
                    <dt>Who it affects</dt>
                    <dd>{item.audience}</dd>
                  </div>
                  <div>
                    <dt>Effective date</dt>
                    <dd>
                      {item.effectiveDate ? (
                        <time dateTime={item.effectiveDate}>{publicDate(item.effectiveDate)}</time>
                      ) : (
                        "Effective date not announced"
                      )}
                    </dd>
                  </div>
                  {item.sourceDate && (
                    <div>
                      <dt>Source published or updated</dt>
                      <dd>
                        <time dateTime={item.sourceDate}>{publicDate(item.sourceDate)}</time>
                      </dd>
                    </div>
                  )}
                  {item.deadline && (
                    <div>
                      <dt>Deadline</dt>
                      <dd>
                        <time dateTime={item.deadline}>{publicDate(item.deadline)}</time>
                      </dd>
                    </div>
                  )}
                  {item.eventDate && (
                    <div>
                      <dt>Event date</dt>
                      <dd>
                        <time dateTime={item.eventDate}>{publicDate(item.eventDate)}</time>
                      </dd>
                    </div>
                  )}
                  {item.action && (
                    <div>
                      <dt>What to do</dt>
                      <dd>{item.action}</dd>
                    </div>
                  )}
                </dl>
                <a className={styles.link} href={item.sourceUrl}>
                  Official source<span className="sr-only"> for {item.headline}</span>
                </a>
              </article>
            ))}
          </section>
          <nav className={`card card-body ${styles.archive}`} aria-labelledby="brief-archive">
            <h2 id="brief-archive">Weekly archive</h2>
            <ol>
              {archive.map((entry) => (
                <li key={entry.week}>
                  <Link
                    className={styles.link}
                    href={
                      entry.week === archive[0].week ? briefPath : `${briefPath}?week=${entry.week}`
                    }
                    aria-current={entry.week === issue.week ? "page" : undefined}
                  >
                    Week of {publicDate(entry.week)}
                    {entry.week === archive[0].week ? " · Latest" : ""}
                  </Link>
                </li>
              ))}
            </ol>
          </nav>
        </div>
      )}
    </>
  );
}
