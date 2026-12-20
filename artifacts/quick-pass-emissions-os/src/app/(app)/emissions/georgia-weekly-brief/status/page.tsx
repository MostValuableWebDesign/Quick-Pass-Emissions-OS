import Link from "next/link";
import { notFound } from "next/navigation";
import { retryGeorgiaBrief, saveBriefCollectionAction } from "@/app/georgia-brief-actions";
import { ActionForm } from "@/components/action-form";
import { PageHeader } from "@/components/shared";
import { currentUser } from "@/lib/access";
import { formatDate } from "@/lib/time";
import { briefDiagnostics, isBriefOperator } from "@/modules/georgia-brief/service";
import { briefPath, publicDate } from "@/modules/georgia-brief/rules";
import { cadenceLabel, dayNames } from "@/modules/schedules/calendar";
import styles from "../brief.module.css";

export const metadata = { title: "Georgia Weekly Brief status" };

export default async function GeorgiaBriefStatus() {
  const actor = await currentUser();
  if (!isBriefOperator(actor.id)) notFound();
  const { lastRun, publication, running, canRetry, collection } = await briefDiagnostics();
  return (
    <>
      <PageHeader eyebrow="Emissions" title="Georgia Weekly Brief status">
        <Link className="button button-outline" href={briefPath}>
          Published brief
        </Link>
      </PageHeader>
      <div className={styles.feed}>
        <section className="card card-body">
          <h2>Shared weekly publication</h2>
          <p>
            {cadenceLabel(collection.time, [collection.weekday])} ·{" "}
            {collection.enabled ? "Active" : "Paused"}
          </p>
          <details>
            <summary>Edit shared publication schedule</summary>
            <ActionForm action={saveBriefCollectionAction} submit="Save shared publication schedule">
              <input type="hidden" name="version" value={collection.version} />
              <label>
                Day{" "}
                <select name="weekday" defaultValue={collection.weekday}>
                  {dayNames.map((day, index) => (
                    <option key={day} value={index + 1}>
                      {day}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Time (Eastern){" "}
                <input type="time" name="time" required defaultValue={collection.time} />
              </label>
              <label>
                Status{" "}
                <select name="enabled" defaultValue={String(collection.enabled)}>
                  <option value="true">Active</option>
                  <option value="false">Paused</option>
                </select>
              </label>
            </ActionForm>
          </details>
        </section>

        <section className={`card card-body ${styles.card}`} aria-label="Run status">
          <dl className={styles.facts}>
            <div>
              <dt>Last attempted run</dt>
              <dd>
                {lastRun?.checkedAt
                  ? formatDate(lastRun.checkedAt) + " Eastern"
                  : "No attempt recorded"}
              </dd>
            </div>
            <div>
              <dt>Last successful publication</dt>
              <dd>
                {publication?.publishedAt
                  ? formatDate(publication.publishedAt) + " Eastern"
                  : "No issue published"}
              </dd>
            </div>
            <div>
              <dt>Latest run</dt>
              <dd>
                {running
                  ? "Checking official sources"
                  : lastRun?.publishedAt
                    ? "Published"
                    : lastRun
                      ? "Incomplete"
                      : "Waiting for the first check"}
              </dd>
            </div>
          </dl>
          {lastRun && (
            <p>
              Week of {publicDate(lastRun.week)} · Coverage {publicDate(lastRun.coverageStart)} –{" "}
              {publicDate(lastRun.coverageEnd)}
            </p>
          )}
          {canRetry && <ActionForm action={retryGeorgiaBrief} submit="Retry weekly check" />}
        </section>
        {!!lastRun?.sourceChecks.length && (
          <section className={styles.feed} aria-labelledby="source-status-heading">
            <h2 id="source-status-heading">Official source checks</h2>
            {lastRun.sourceChecks.map((source) => (
              <article key={source.id} className={`card card-body ${styles.card}`}>
                <h3>
                  <a href={source.checkedUrl ?? source.url}>{source.name}</a>
                </h3>
                <p>
                  <span className={`badge ${source.state === "FAILED" ? "danger" : "green"}`}>
                    {source.state === "FAILED" ? "Failed" : "Verified"}
                  </span>
                  {source.documentCount !== undefined && <> · {source.documentCount} checked</>}
                </p>
                {source.checkedUrl && source.checkedUrl !== source.url && (
                  <p>Checked the official alternate or redirected source.</p>
                )}
                {source.diagnostic && <p>{source.diagnostic}</p>}
              </article>
            ))}
          </section>
        )}
      </div>
    </>
  );
}
