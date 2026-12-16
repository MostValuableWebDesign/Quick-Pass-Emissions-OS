import Link from "next/link";
import {
  approveAutomaticCollectionMailAction,
  cancelAutomaticCollectionMailAction,
} from "@/app/collections-actions";
import { ActionForm } from "@/components/action-form";
import { BillingTabs, Pager, parsePage } from "@/components/billing-workspace";
import { PageHeader } from "@/components/shared";
import { currentUser } from "@/lib/access";
import { hasBusinessWideAccess } from "@/lib/tenancy/scope";
import {
  collectionApprovalAppUrlReady,
  collectionApprovalQueue,
  collectionSender,
} from "@/modules/collections/mail";

export default async function CollectionApprovalsPage({
  searchParams,
}: {
  searchParams: Promise<{ mail?: string; page?: string }>;
}) {
  if (!(await hasBusinessWideAccess())) return null;
  const user = await currentUser();
  const params = await searchParams;
  const approvals = await collectionApprovalQueue(
    user.id,
    new Date(),
    typeof params.mail === "string" ? params.mail : undefined,
    parsePage(params.page),
  );
  const senderReady = !!collectionSender();
  return (
    <>
      <PageHeader
        title="Collection email approvals"
        description="Review the exact message before Quick Pass sends it to a dealership."
      />
      <BillingTabs current="collections" />
      <div className="collection-actions">
        <Link href="/invoices/collections">Back to Collections</Link>
      </div>
      {!senderReady && approvals.items.length > 0 && (
        <p className="notice">
          The collection email sender is not configured. These messages remain unsent, and approval
          is disabled until the sender is ready.
        </p>
      )}
      {senderReady && !collectionApprovalAppUrlReady() && approvals.items.length > 0 && (
        <p className="notice">
          Email approval notices need the public app URL configured. You can still review and
          approve messages here.
        </p>
      )}
      {!approvals.items.length && (
        <p className="notice">No automatic collection emails are waiting for approval.</p>
      )}
      <div className="collection-rows">
        {approvals.items.map((approval) => (
          <section
            className="collection-row"
            id={`approval-${approval.id}`}
            key={approval.id}
            aria-label={`Approval for ${approval.dealershipName}`}
          >
            <h2>{approval.dealershipName}</h2>
            <p>
              <strong>To</strong> {approval.recipient ?? "Billing email needs review"}
            </p>
            <p>
              <strong>Subject</strong> {approval.subject}
            </p>
            <p>
              <strong>Attachments</strong>{" "}
              {approval.attachments.length ? approval.attachments.join(", ") : "None"}
            </p>
            <p className="muted">
              Created {approval.createdAt.toLocaleString("en-US", { timeZone: "America/New_York" })}{" "}
              Eastern. Opening this page does not send anything.
            </p>
            {approval.approvalNoticeAt ? (
              <p className="muted">The approval notice was accepted by the email provider.</p>
            ) : approval.approvalNoticeFailure ? (
              <p className="notice">{approval.approvalNoticeFailure}</p>
            ) : approval.approvalNoticeAttempts > 0 ? (
              <p className="muted">The app will retry sending the approval notice.</p>
            ) : (
              <p className="muted">The approval notice is waiting for the next scheduled check.</p>
            )}
            {!approval.valid && (
              <p className="notice">
                The balance, recipient, or reminder stage has changed. This message cannot be sent
                from this preview. Cancel it, then wait for the next scheduled check to prepare a
                current message.
              </p>
            )}
            <pre className="collection-preview">{approval.text}</pre>
            <div className="collection-actions">
              <ActionForm
                key={`${approval.id}:${approval.fingerprint}`}
                action={approveAutomaticCollectionMailAction}
                submit="Approve and send"
                disabled={!approval.valid || !senderReady}
                confirmOnSubmit={`Approve and send this email to ${approval.recipient ?? "the dealership"}?`}
                confirmEyebrow="Automatic collection email"
                confirmTitle="Approve and send"
                confirmConfirmLabel="Approve and send"
                confirmCancelLabel="Keep reviewing"
              >
                <input type="hidden" name="mailId" value={approval.id} />
                <input type="hidden" name="fingerprint" value={approval.fingerprint} />
              </ActionForm>
              <ActionForm
                action={cancelAutomaticCollectionMailAction}
                submit="Cancel email"
                confirmOnSubmit={`Cancel the automatic email for ${approval.dealershipName}?`}
                confirmEyebrow="Automatic collection email"
                confirmTitle="Cancel this email"
                confirmConfirmLabel="Cancel email"
                confirmCancelLabel="Keep it waiting"
              >
                <input type="hidden" name="mailId" value={approval.id} />
              </ActionForm>
            </div>
          </section>
        ))}
      </div>
      {!params.mail && approvals.total > 0 && (
        <Pager
          noun="automatic emails waiting for approval"
          base="/invoices/collections/approvals"
          params={{}}
          pagination={{
            page: approvals.page,
            pageSize: approvals.pageSize,
            total: approvals.total,
            totalPages: approvals.totalPages,
          }}
        />
      )}
      {params.mail && !approvals.items.some(({ id }) => id === params.mail) && (
        <p className="notice">
          That email is no longer waiting for approval. It may have been canceled or already
          approved.
        </p>
      )}
    </>
  );
}
