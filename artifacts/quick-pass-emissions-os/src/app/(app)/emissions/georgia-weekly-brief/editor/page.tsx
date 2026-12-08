import Link from "next/link";
import { notFound } from "next/navigation";
import { updateGeorgiaBrief } from "@/app/georgia-brief-actions";
import { ActionForm } from "@/components/action-form";
import { PageHeader } from "@/components/shared";
import { currentUser } from "@/lib/access";
import { editorialBrief, isBriefOperator } from "@/modules/georgia-brief/service";
import {
  briefPath,
  briefPriorities,
  briefTopics,
  editorialPath,
  monday,
  publicDate,
  type BriefItem,
  type SourceCheck,
} from "@/modules/georgia-brief/rules";
import styles from "../brief.module.css";

export const metadata = { title: "Georgia Weekly Brief editorial desk" };

const sourceStates: Record<SourceCheck["state"], string> = {
  BASELINE: "First successful check",
  CHANGED: "Changed since the previous issue",
  UNCHANGED: "No change detected on this page",
  MANUAL: "Manual review needed",
  FAILED: "Automatic check failed",
};

function DraftFields({ week, version, kind }: { week: string; version: number; kind: string }) {
  return (
    <>
      <input type="hidden" name="week" value={week} />
      <input type="hidden" name="version" value={version} />
      <input type="hidden" name="kind" value={kind} />
    </>
  );
}

function ItemEditor({ item, week, version }: { item?: BriefItem; week: string; version: number }) {
  return (
    <details className={`card card-body ${styles.card}`}>
      <summary>{item ? item.headline : "Add verified update"}</summary>
      <ActionForm
        action={updateGeorgiaBrief}
        submit={item ? "Save update" : "Add update"}
        className={styles.form}
      >
        <DraftFields week={week} version={version} kind="item" />
        {item && <input type="hidden" name="itemId" value={item.id} />}
        <label>
          Headline
          <input name="headline" defaultValue={item?.headline} maxLength={120} required />
        </label>
        <div className={styles.editPair}>
          <label>
            Topic
            <select name="topic" defaultValue={item?.topic}>
              {Object.entries(briefTopics).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Priority
            <select name="priority" defaultValue={item?.priority ?? "INFORMATION"}>
              {Object.entries(briefPriorities).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          What changed
          <textarea name="summary" defaultValue={item?.summary} maxLength={550} rows={3} required />
        </label>
        <label>
          Who it affects
          <input name="audience" defaultValue={item?.audience} maxLength={130} required />
        </label>
        <label>
          What to do (optional)
          <textarea name="action" defaultValue={item?.action} maxLength={260} rows={2} />
        </label>
        <label>
          Direct official source URL
          <input
            name="sourceUrl"
            type="url"
            defaultValue={item?.sourceUrl}
            maxLength={900}
            required
          />
        </label>
        <div className={styles.editPair}>
          <label>
            Source published or updated (if confirmed)
            <input name="sourceDate" type="date" defaultValue={item?.sourceDate} />
          </label>
          <label>
            Effective date (if confirmed)
            <input name="effectiveDate" type="date" defaultValue={item?.effectiveDate} />
          </label>
          <label>
            Deadline (if confirmed)
            <input name="deadline" type="date" defaultValue={item?.deadline} />
          </label>
        </div>
      </ActionForm>
      {item && (
        <ActionForm
          action={updateGeorgiaBrief}
          submit="Remove update"
          className={styles.form}
          submitClassName="button-outline"
        >
          <DraftFields week={week} version={version} kind="remove" />
          <input type="hidden" name="itemId" value={item.id} />
        </ActionForm>
      )}
    </details>
  );
}

export default async function GeorgiaBriefEditor({
  searchParams,
}: {
  searchParams: Promise<{ week?: string | string[] }>;
}) {
  const actor = await currentUser();
  if (!isBriefOperator(actor.id)) notFound();
  const { week } = await searchParams;
  if (week !== undefined && !monday.safeParse(week).success) notFound();
  const { issue, drafts } = await editorialBrief(typeof week === "string" ? week : undefined);
  const incomplete =
    !issue?.sourceChecks.length || issue.sourceChecks.some(({ reviewedAt }) => !reviewedAt);

  return (
    <>
      <PageHeader eyebrow="Emissions" title="Georgia Weekly Brief editorial desk">
        <Link className="button button-outline" href={briefPath}>
          Published brief
        </Link>
      </PageHeader>
      <div className={styles.feed}>
        <section className={`card card-body ${styles.card}`}>
          <h2>Weekly drafts</h2>
          {drafts.length > 0 && (
            <nav aria-label="Draft weeks" className={styles.meta}>
              {drafts.map((draft) => (
                <Link
                  key={draft.week}
                  className={styles.link}
                  href={`${editorialPath}?week=${draft.week}`}
                  aria-current={issue?.week === draft.week ? "page" : undefined}
                >
                  Week of {publicDate(draft.week)}
                </Link>
              ))}
            </nav>
          )}
          <ActionForm
            action={updateGeorgiaBrief}
            submit="Prepare current week"
            className={styles.form}
          >
            <input type="hidden" name="kind" value="prepare" />
          </ActionForm>
        </section>
        {issue && (
          <>
            <section className={`card card-body ${styles.card}`} aria-labelledby="source-review">
              <h2 id="source-review">Review official sources</h2>
              <p>
                Coverage {publicDate(issue.coverageStart)} – {publicDate(issue.coverageEnd)}. Check
                dated notices and linked documents for material updates in this period.
              </p>
              {issue.checkedAt && (
                <p className="muted">Last automatic check {publicDate(issue.checkedAt)}</p>
              )}
              {issue.leaseUntil && (
                <p className="notice">
                  A source check has started. If it was interrupted, recheck after a minute.
                </p>
              )}
              <ActionForm
                action={updateGeorgiaBrief}
                submit="Recheck sources"
                className={styles.form}
              >
                <input type="hidden" name="kind" value="prepare" />
                <input type="hidden" name="week" value={issue.week} />
              </ActionForm>
              <div className={styles.checks}>
                {issue.sourceChecks.map((source) => {
                  const manual = source.state === "MANUAL" || source.state === "FAILED";
                  return (
                    <section
                      key={source.id}
                      className={`card card-body ${styles.card}`}
                      aria-label={source.name}
                    >
                      <h3>
                        <a className={styles.link} href={source.url}>
                          {source.name}
                        </a>
                      </h3>
                      <p>
                        <span
                          className={`badge ${source.state === "FAILED" ? "danger" : "neutral"}`}
                        >
                          {sourceStates[source.state]}
                        </span>
                        {source.reviewedAt && (
                          <>
                            {" "}
                            <span className="badge green">
                              {manual ? "Verified manually" : "Reviewed"}
                            </span>
                          </>
                        )}
                      </p>
                      {source.diagnostic && <p className="muted">{source.diagnostic}</p>}
                      {source.evidence && <p>{source.evidence}</p>}
                      {source.noticeLinks.length > 0 && (
                        <div>
                          <p>Dated notices to verify</p>
                          <ul>
                            {source.noticeLinks.map(({ url, title, listedDate }) => (
                              <li key={`${url}:${listedDate}`}>
                                <a className={styles.link} href={url}>
                                  {title}
                                </a>{" "}
                                · {publicDate(listedDate)}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      <ActionForm
                        action={updateGeorgiaBrief}
                        submit={manual ? "Record manual verification" : "Mark reviewed"}
                        className={styles.form}
                        key={`${source.id}:${issue.version}`}
                      >
                        <DraftFields week={issue.week} version={issue.version} kind="review" />
                        <input type="hidden" name="sourceId" value={source.id} />
                        {manual ? (
                          <label>
                            How did you verify the official source?
                            <input
                              name="evidence"
                              defaultValue={source.evidence}
                              maxLength={250}
                              required
                            />
                          </label>
                        ) : (
                          <input type="hidden" name="evidence" value="" />
                        )}
                      </ActionForm>
                    </section>
                  );
                })}
              </div>
            </section>
            <section className={styles.feed} aria-labelledby="brief-updates">
              <h2 id="brief-updates">Updates in this issue</h2>
              {issue.items.map((item) => (
                <ItemEditor
                  item={item}
                  week={issue.week}
                  version={issue.version}
                  key={`${item.id}:${issue.version}`}
                />
              ))}
              <ItemEditor week={issue.week} version={issue.version} key={`new:${issue.version}`} />
            </section>
            <section className={`card card-body ${styles.card}`}>
              <h2>Publish issue</h2>
              {incomplete && <p className="notice">Complete every source review to publish.</p>}
              <ActionForm
                action={updateGeorgiaBrief}
                submit="Publish issue"
                className={styles.form}
                disabled={incomplete}
                confirmEyebrow="Georgia Weekly Brief"
                confirmTitle="Publish this issue?"
                confirmOnSubmit="Georgia station owners and managers will see this issue in their weekly brief."
                confirmConfirmLabel="Publish issue"
                confirmCancelLabel="Keep as draft"
              >
                <DraftFields week={issue.week} version={issue.version} kind="publish" />
                {!issue.items.length && (
                  <div>
                    <input id="brief-confirm-quiet" name="confirmQuiet" type="checkbox" required />{" "}
                    <label htmlFor="brief-confirm-quiet" style={{ display: "inline" }}>
                      I verified that there were no significant changes this week.
                    </label>
                  </div>
                )}
              </ActionForm>
            </section>
          </>
        )}
      </div>
    </>
  );
}
