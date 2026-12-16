import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  collectionEventAction,
  pauseInvoiceCollectionsAction,
  retryCollectionsAction,
  saveCollectionAccountAction,
  sendCollectionsAction,
} from "@/app/collections-actions";
import { ActionForm } from "@/components/action-form";
import { BillingTabs } from "@/components/billing-workspace";
import { PageHeader } from "@/components/shared";
import { currentUser } from "@/lib/access";
import { currentScope, hasBusinessWideAccess } from "@/lib/tenancy/scope";
import { collectionDetail, stagesIn } from "@/modules/collections/accounts";
import {
  collectionSenderReady,
  communicationStatus,
  previewCollectionMail,
} from "@/modules/collections/mail";
import { stageLabels, stageNames, standingLabels } from "@/modules/collections/rules";
import { invoiceMoney } from "@/modules/finance/invoice-email";
import { QUICK_PASS_BUSINESS_ID } from "@/modules/setup/branding";

const activityLabels: Record<string, string> = {
  NOTE: "Collection note",
  CALL: "Phone call",
  PROMISE: "Promise to pay",
  CLEAR_PROMISE: "Promise cleared",
  CREDIT_HOLD: "Credit hold",
  INVOICE_REMINDERS: "Invoice reminders",
  ACCOUNT_SETTINGS: "Account settings",
  STANDING: "Account standing",
};

export default async function CollectionsAccount({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ preview?: string; invoice?: string }>;
}) {
  if (!(await hasBusinessWideAccess())) return null;
  const user = await currentUser();
  const { id } = await params;
  const query = await searchParams;
  const data = await collectionDetail(user.id, id);
  if (!data) notFound();
  const [senderReady, scope] = await Promise.all([collectionSenderReady(), currentScope()]);
  const isQuickPass = scope.businessId === QUICK_PASS_BUSINESS_ID;
  const stage = stageNames.find((stage) => stage === query.preview);
  const showPreview = !!stage || query.preview === "statement";
  const selected = data.invoices.find(
    (invoice) => invoice.id === query.invoice && invoice.state === "SENT",
  );
  const preview =
    showPreview && (!query.invoice || selected)
      ? await previewCollectionMail(user.id, id, stage, selected?.id)
      : null;
  const account = data.dealer.collectionAccount;
  const money = invoiceMoney;
  const limit = account?.creditLimitCents;
  const utilized = limit ? Number((BigInt(data.outstanding) * 100n) / BigInt(limit)) : null;
  const home = `/invoices/collections/${id}`;
  const times = new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: data.policy.timeZone,
  });
  const timeline = [
    ...data.events.map((entry) => ({
      id: entry.id,
      date: entry.createdAt,
      label: activityLabels[entry.kind] ?? entry.kind,
      who: entry.actorName ?? "Automated system",
      detail: entry.detail,
      retry: false,
      reviewRetry: false,
    })),
    ...data.mail.map((entry) => ({
      id: entry.id,
      date: entry.acceptedAt ?? entry.createdAt,
      label:
        entry.kind === "STATEMENT"
          ? "Account statement"
          : entry.kind === "AUTO"
            ? "Automated reminder"
            : "Manual reminder",
      who: entry.actorName ?? "Automated system",
      detail: [
        communicationStatus(entry),
        entry.failure,
        ...stagesIn(entry.stages).map((stage) => stageLabels[stage.name]),
        ...(Array.isArray(entry.invoiceSummary)
          ? entry.invoiceSummary.flatMap((item) =>
              !!item &&
              typeof item === "object" &&
              "number" in item &&
              "remainingCents" in item &&
              typeof item.number === "string" &&
              typeof item.remainingCents === "number"
                ? [`${item.number} · ${money(item.remainingCents)} remaining at send`]
                : [],
            )
          : []),
      ]
        .filter(Boolean)
        .join(" · "),
      retry: entry.state === "RETRY",
      reviewRetry:
        isQuickPass && entry.state === "REVIEW" && (entry.failure?.includes("Gmail") ?? false),
    })),
    ...data.payments.map((entry) => ({
      id: entry.id,
      date: entry.createdAt,
      label: entry.amountCents < 0 ? "Payment reversal" : "Payment received",
      who: entry.stripeInvoiceId ? "Stripe" : (entry.actorName ?? "Recorded by staff"),
      detail: `${entry.date} · ${entry.invoice.number} · ${money(entry.amountCents)}`,
      retry: false,
      reviewRetry: false,
    })),
    ...data.overrides.map((entry) => ({
      id: entry.id,
      date: entry.createdAt,
      label: "Credit override",
      who: entry.actor?.name ?? "Authorized user",
      detail: String((entry.details as { reason?: string })?.reason ?? ""),
      retry: false,
      reviewRetry: false,
    })),
  ].sort((a, b) => b.date.getTime() - a.date.getTime());
  return (
    <>
      <PageHeader title={data.dealer.name} description="Collections account" />
      <BillingTabs current="collections" />
      <div className="collection-actions">
        <Link href="/invoices/collections">All collections accounts</Link>
        <Link href={`/dealerships/${id}`}>Dealership record</Link>
        <Link href={`${home}?preview=statement#communication-preview`}>Preview statement</Link>
        <Link href={`/api/collections/${id}/statement`}>Download statement PDF</Link>
      </div>
      <div className="collection-cards">
        <div className="collection-card">
          <span>Outstanding</span>
          <strong>{money(data.outstanding)}</strong>
        </div>
        <div className="collection-card">
          <span>Overdue</span>
          <strong>{money(data.overdue)}</strong>
        </div>
        <div className="collection-card">
          <span>Account standing</span>
          <strong className="collection-standing" data-standing={data.standing}>
            {standingLabels[data.standing]}
          </strong>
        </div>
        <div className="collection-card">
          <span>Available credit</span>
          <strong>{limit ? money(Math.max(0, limit - data.outstanding)) : "Unlimited"}</strong>
          {limit && (
            <span>
              {money(limit)} limit · {utilized}% used
              {utilized! >= data.policy.warnPercent ? " · Review credit" : ""}
            </span>
          )}
        </div>
      </div>
      {account?.promisedDate && (
        <p className="notice">
          Payment promised by {account.promisedDate}
          {account.pauseUntilPromise ? " · Automated reminders paused until that date" : ""}.
        </p>
      )}
      <section aria-label="Outstanding invoices" className="collection-section">
        <h2>Outstanding invoices</h2>
        {!data.invoices.length && (
          <p className="notice">This dealership has no outstanding invoices.</p>
        )}
        <div className="collection-rows">
          {data.invoices.map((invoice) => (
            <details key={invoice.id} className="collection-row">
              <summary>
                <strong>{invoice.number}</strong> · {money(invoice.remainingCents)} due ·{" "}
                {invoice.days ? `${invoice.days} days overdue` : `Due ${invoice.dueDate}`}
                {invoice.paidCents > 0 ? " · Partially paid" : ""}
              </summary>
              <dl className="collection-row-grid">
                <div>
                  <dt>Original</dt>
                  <dd>{money(invoice.totalCents)}</dd>
                </div>
                <div>
                  <dt>Received</dt>
                  <dd>{money(invoice.paidCents)}</dd>
                </div>
                <div>
                  <dt>Sent</dt>
                  <dd>{invoice.state === "SENT" ? "Yes" : "Awaiting invoice delivery"}</dd>
                </div>
                <div>
                  <dt>Automatic reminder</dt>
                  <dd>{invoice.paused ? "Paused for invoice" : "Uses account policy"}</dd>
                </div>
              </dl>
              <div className="collection-actions">
                <Link href={`/invoices/${invoice.id}`}>View invoice and record payment</Link>
                {invoice.state === "SENT" && (
                  <Link
                    href={`${home}?preview=${invoice.days ? "FIRST" : "UPCOMING"}&invoice=${invoice.id}#communication-preview`}
                  >
                    Preview reminder
                  </Link>
                )}
              </div>
              <ActionForm
                action={pauseInvoiceCollectionsAction}
                submit={invoice.paused ? "Resume invoice reminders" : "Pause invoice reminders"}
              >
                <input type="hidden" name="invoiceId" value={invoice.id} />
                <input type="hidden" name="pause" value={String(!invoice.paused)} />
              </ActionForm>
            </details>
          ))}
        </div>
      </section>
      <section className="collection-section" id="communication-preview">
        <h2>Reminders and statements</h2>
        <form method="get" action={`${home}#communication-preview`} className="collection-toolbar">
          <label className="field">
            <span>Message</span>
            <select name="preview" defaultValue={stage ?? "statement"}>
              <option value="statement">Account statement</option>
              {stageNames.map((name) => (
                <option key={name} value={name}>
                  {stageLabels[name]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Invoices</span>
            <select name="invoice" defaultValue={selected?.id ?? ""}>
              <option value="">All outstanding sent invoices</option>
              {data.invoices
                .filter((invoice) => invoice.state === "SENT")
                .map((invoice) => (
                  <option key={invoice.id} value={invoice.id}>
                    {invoice.number}
                  </option>
                ))}
            </select>
          </label>
          <button type="submit" className="button button-outline">
            Preview email
          </button>
        </form>
        {preview && (
          <div className="collection-row">
            <p>
              <strong>To</strong> {preview.recipient ?? "Billing email required"}
            </p>
            <p>
              <strong>Subject</strong> {preview.subject}
            </p>
            <pre className="collection-preview">{preview.text}</pre>
            {!senderReady && (
              <p className="notice">
                {isQuickPass
                  ? "Connect Gmail as qpemissions@gmail.com in the project that runs the hourly job."
                  : "Collections email sender setup is required."}
              </p>
            )}
            {!preview.count && (
              <p className="notice">
                There are no outstanding sent invoices that match this message.
              </p>
            )}
            <ActionForm
              key={preview.fingerprint}
              action={sendCollectionsAction}
              submit="Send email"
              disabled={!preview.recipient || !preview.count || !senderReady}
              confirmOnSubmit={`Send this message to ${preview.recipient ?? "the billing recipient"}?`}
              confirmEyebrow="Collections email"
              confirmTitle="Confirm email"
              confirmConfirmLabel="Send email"
              confirmCancelLabel="Keep preview"
            >
              <input type="hidden" name="dealershipId" value={id} />
              <input type="hidden" name="stage" value={stage ?? ""} />
              <input type="hidden" name="invoiceId" value={selected?.id ?? ""} />
              <input type="hidden" name="request" value={randomUUID()} />
              <input type="hidden" name="fingerprint" value={preview.fingerprint} />
            </ActionForm>
          </div>
        )}
      </section>
      <details className="collection-row">
        <summary>
          <strong>Credit and reminder settings</strong>
        </summary>
        <ActionForm
          action={saveCollectionAccountAction}
          submit="Save account settings"
          confirmOnSubmit="Apply these credit and reminder changes to this dealership?"
          confirmEyebrow="Dealership collections"
          confirmTitle="Confirm account settings"
          confirmConfirmLabel="Apply changes"
          confirmCancelLabel="Keep editing"
        >
          <input type="hidden" name="dealershipId" value={id} />
          <input type="hidden" name="version" value={account?.version ?? 0} />
          <label className="field">
            <span>Credit limit in dollars (blank for unlimited)</span>
            <input
              name="creditLimit"
              inputMode="decimal"
              defaultValue={limit ? (limit / 100).toFixed(2) : ""}
            />
          </label>
          <label>
            <input type="checkbox" name="paused" value="true" defaultChecked={account?.paused} />{" "}
            Pause all automated reminders for this dealership
          </label>
          <label>
            <input
              type="checkbox"
              name="manualHold"
              value="true"
              defaultChecked={account?.manualHold}
            />{" "}
            Place a manual credit hold
          </label>
          {account?.standing === "HOLD" && !account.manualHold && (
            <label>
              <input type="checkbox" name="clearRetainedHold" value="true" /> Clear a retained
              automatic hold after conditions are resolved
            </label>
          )}
          <label className="field">
            <span>Reason required to place or remove a hold</span>
            <input name="reason" maxLength={500} />
          </label>
        </ActionForm>
      </details>
      <details className="collection-row">
        <summary>
          <strong>Add note, log call, or record promise to pay</strong>
        </summary>
        <ActionForm action={collectionEventAction} submit="Save collections activity">
          <input type="hidden" name="dealershipId" value={id} />
          <label className="field">
            <span>Activity</span>
            <select name="kind">
              <option value="NOTE">Collection note</option>
              <option value="CALL">Phone call</option>
              <option value="PROMISE">Promise to pay</option>
              {account?.promisedDate && <option value="CLEAR_PROMISE">Clear promise</option>}
            </select>
          </label>
          <label className="field">
            <span>Internal note</span>
            <textarea name="detail" maxLength={2000} rows={3} />
          </label>
          <label className="field">
            <span>Promised payment date</span>
            <input type="date" name="promisedDate" min={data.today} />
          </label>
          <label>
            <input type="checkbox" name="pause" value="true" /> Pause automated reminders until the
            promised date
          </label>
        </ActionForm>
      </details>
      <section aria-label="Collections activity" className="collection-section">
        <h2>Collections activity</h2>
        {!timeline.length && <p className="notice">No collections activity has been recorded.</p>}
        {timeline.map((item) => (
          <div className="collection-row" key={item.id}>
            <strong>{item.label}</strong>
            <p className="muted">
              {times.format(item.date)} · {item.who}
            </p>
            <p>{item.detail}</p>
            {item.retry && (
              <ActionForm
                action={retryCollectionsAction}
                submit="Retry same email request"
                confirmOnSubmit="Retry the same saved email request?"
                confirmEyebrow="Collections email"
                confirmTitle="Confirm retry"
                confirmConfirmLabel="Retry email"
                confirmCancelLabel="Cancel"
              >
                <input type="hidden" name="mailId" value={item.id} />
              </ActionForm>
            )}
            {item.reviewRetry && (
              <ActionForm
                action={retryCollectionsAction}
                submit="I checked Sent — retry same email"
                confirmOnSubmit="Check Gmail Sent first. If the matching dealership email is absent, Quick Pass will search Sent again and retry the same saved message only if no match exists."
                confirmEyebrow="Collections email"
                confirmTitle="Confirm Gmail Sent check"
                confirmConfirmLabel="Check and retry"
                confirmCancelLabel="Cancel"
              >
                <input type="hidden" name="mailId" value={item.id} />
                <input type="hidden" name="confirmGmailSentEmpty" value="true" />
              </ActionForm>
            )}
          </div>
        ))}
      </section>
    </>
  );
}
