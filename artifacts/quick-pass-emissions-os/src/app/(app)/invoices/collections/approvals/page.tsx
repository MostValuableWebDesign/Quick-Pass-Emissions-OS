import Link from "next/link";
import {
  approveAutomaticCollectionMailAction,
  cancelAutomaticCollectionMailAction,
  retryCollectionApprovalNoticeAction,
} from "@/app/collections-actions";
import { ActionForm } from "@/components/action-form";
import { BillingTabs, Pager, parsePage } from "@/components/billing-workspace";
import { PageHeader } from "@/components/shared";
import { currentUser } from "@/lib/access";
import { currentScope, hasBusinessWideAccess } from "@/lib/tenancy/scope";
import { QUICK_PASS_BUSINESS_ID } from "@/modules/setup/branding";
import {
  collectionApprovalAppUrlReady,
  collectionApprovalNoticeFailureText,
  collectionApprovalNoticeInProgress,
  collectionApprovalNoticeNeedsReview,
  collectionApprovalQueue,
  collectionSenderReady,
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
  const [senderReady, scope] = await Promise.all([collectionSenderReady(), currentScope()]);
  const isQuickPass = scope.businessId === QUICK_PASS_BUSINESS_ID;
  return (
    <>
      <PageHeader
        title="Collection email approvals"
        description={
          isQuickPass
            ? "Review the exact message before Quick Pass sends it to a dealership. Quick Pass can also approve by replying YES or NO to the email sent to qpemissions@gmail.com."
            : "Review the exact message before Quick Pass sends it to a dealership."
        }
      />
      <BillingTabs current="collections" />
      <div className="collection-actions">
        <Link href="/invoices/collections">Back to Collections</Link>
      </div>
      {!senderReady && approvals.items.length > 0 && (
        <p className="notice">
          {isQuickPass
            ? "Connect Gmail as qpemissions@gmail.com in the project that runs the hourly job. Approval notices and dealership emails remain unsent until it is ready."
            : "The collection email sender is not configured. These messages remain unsent, and approval is disabled until the sender is ready."}
        </p>
      )}
      {!isQuickPass &&
        senderReady &&
        !collectionApprovalAppUrlReady() &&
        approvals.items.length > 0 && (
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
            {approval.paymentLinkRequired &&
            !approval.paymentLinkReady ? null : approval.approvalNoticeAt ? (
              <p className="muted">
                {isQuickPass
                  ? "The approval email was accepted for qpemissions@gmail.com. Reply YES or NO to that email; replies are checked hourly."
                  : "The approval notice was accepted by the email provider."}
              </p>
            ) : approval.approvalNoticeFailure ? (
              <>
                <p
                  className={
                    collectionApprovalNoticeInProgress(approval.approvalNoticeFailure)
                      ? "muted"
                      : "notice"
                  }
                >
                  {collectionApprovalNoticeFailureText(approval.approvalNoticeFailure)}
                </p>
                {isQuickPass &&
                  collectionApprovalNoticeNeedsReview(approval.approvalNoticeFailure) && (
                    <ActionForm
                      action={retryCollectionApprovalNoticeAction}
                      submit="Check Sent and retry notice"
                      confirmOnSubmit="Check Gmail Sent first. Quick Pass will search for the exact approval notice and send the same notice only if no matching message exists."
                      confirmEyebrow="Approval email"
                      confirmTitle="Confirm safe retry"
                      confirmConfirmLabel="Check and retry"
                      confirmCancelLabel="Cancel"
                    >
                      <input type="hidden" name="mailId" value={approval.id} />
                    </ActionForm>
                  )}
              </>
            ) : approval.approvalNoticeAttempts > 0 ? (
              <p className="muted">The app will retry sending the approval notice.</p>
            ) : (
              <p className="muted">The approval notice is waiting for the next scheduled check.</p>
            )}
            {approval.paymentLinkRequired && !approval.paymentLinkReady && (
              <p className="notice">
                Approval is blocked because this message has no active secure payment link. Add
                or activate a payment link on the invoice. Quick Pass will prepare a fresh
                approval request after a link is available. No dealership email will be sent until
                the link is available and approved.
              </p>
            )}
            {!approval.valid &&
              !(approval.paymentLinkRequired && !approval.paymentLinkReady) && (
                <p className="notice">
                  The balance, recipient, or reminder stage has changed. This message cannot be sent
                  from this preview. Cancel it, then wait for the next scheduled check to prepare a
                  current message.
                </p>
              )}
            <pre className="collection-preview">{approval.text}</pre>
            <div className="collection-actions">
              {isQuickPass ? (
                <p className="muted">
                  {approval.paymentLinkRequired && !approval.paymentLinkReady
                    ? "A YES reply cannot approve this message until an active payment link is available."
                    : "Approval must come from a YES reply to the email sent to qpemissions@gmail.com."}{" "}
                  Use Cancel email to cancel only this message; an eligible
                  reminder may be prepared again at the next hourly check.
                </p>
              ) : (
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
              )}
              <ActionForm
                action={cancelAutomaticCollectionMailAction}
                submit="Cancel email"
                confirmOnSubmit={
                  isQuickPass
                    ? `Cancel this approval for ${approval.dealershipName}? If the reminder is still eligible, the next hourly check may prepare a fresh approval.`
                    : `Cancel the automatic email for ${approval.dealershipName}?`
                }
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
