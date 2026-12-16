import Link from "next/link";
import { saveCollectionPolicyAction } from "@/app/collections-actions";
import { ActionForm } from "@/components/action-form";
import { BillingTabs } from "@/components/billing-workspace";
import { PageHeader } from "@/components/shared";
import { currentUser } from "@/lib/access";
import { hasBusinessWideAccess } from "@/lib/tenancy/scope";
import { currentScope } from "@/lib/tenancy/scope";
import { eligibleRecipients, readCollections } from "@/modules/collections/accounts";
import { collectionPolicy } from "@/modules/collections/ledger";
import { collectionApprovalAppUrlReady, collectionSenderReady } from "@/modules/collections/mail";
import { localHour, notificationKinds, stageLabels } from "@/modules/collections/rules";
import { QUICK_PASS_BUSINESS_ID } from "@/modules/setup/branding";

const notificationLabels = {
  OVERDUE: "Newly overdue invoices",
  DELINQUENT: "Dealership becomes delinquent",
  HOLD: "Credit hold placed",
  PROMISE: "Promised payment missed",
  EMAIL_FAILED: "Failed email or email needs review",
  LIMIT: "Balance exceeds credit limit",
  LARGE_BALANCE: "Large overdue balance",
};

export default async function CollectionsPolicy() {
  if (!(await hasBusinessWideAccess())) return null;
  const user = await currentUser();
  const [{ row, policy }, recipients] = await readCollections(user.id, (tx) =>
    Promise.all([collectionPolicy(tx), eligibleRecipients(tx)]),
  );
  const [scope, senderReady] = await Promise.all([currentScope(), collectionSenderReady()]);
  const isQuickPass = scope.businessId === QUICK_PASS_BUSINESS_ID;
  return (
    <>
      <PageHeader
        title="Collections policy"
        description="Set business-wide defaults for dealership reminders, credit and internal notifications."
      />
      <BillingTabs current="collections" />
      <Link href="/invoices/collections">Back to Collections</Link>
      {!senderReady && (
        <p className="notice">
          {isQuickPass
            ? "Connect Gmail as qpemissions@gmail.com in the project that runs the hourly job. Quick Pass uses it for approval notices and dealership collection emails."
            : "The collections sender is not configured. Ask the deployment operator to complete Resend email setup."}
        </p>
      )}
      {row?.enabled && !isQuickPass && senderReady && !collectionApprovalAppUrlReady() && (
        <p className="notice">
          Configure the public HTTPS app address to receive approval notices. Eligible messages
          remain unsent in the approval queue until an authorized person reviews them.
        </p>
      )}
      <ActionForm
        action={saveCollectionPolicyAction}
        submit="Save collections policy"
        confirmOnSubmit="Apply these business-wide collections settings? Enabled email and credit rules take effect after saving."
        confirmEyebrow="Collections policy"
        confirmTitle="Confirm policy changes"
        confirmConfirmLabel="Save policy"
        confirmCancelLabel="Keep editing"
      >
        <input type="hidden" name="version" value={row?.version ?? 0} />
        <details className="collection-row" open>
          <summary>
            <strong>Automated reminders</strong>
          </summary>
          <div className="form-grid">
            <label>
              <input type="checkbox" name="enabled" value="true" defaultChecked={row?.enabled} />{" "}
              Enable automated collections email
            </label>
            <p className="muted">
              {isQuickPass
                ? "Approval notices and approved dealership emails are sent from qpemissions@gmail.com. Reply exactly YES or NO to the approval email; the hourly run checks the reply before sending."
                : "Each eligible email waits for an active owner or business-wide manager to review the exact message in Quick Pass and choose Approve and send or Cancel email."}
            </p>
            <label className="field">
              <span>Earliest delivery hour</span>
              <select name="hour" defaultValue={policy.hour}>
                {Array.from({ length: 24 }, (_, hour) => (
                  <option key={hour} value={hour}>
                    {localHour(hour)}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Business time zone</span>
              <input
                name="timeZone"
                list="collections-zones"
                defaultValue={policy.timeZone}
                required
              />
              <datalist id="collections-zones">
                {[
                  "America/New_York",
                  "America/Chicago",
                  "America/Denver",
                  "America/Los_Angeles",
                  "America/Anchorage",
                  "Pacific/Honolulu",
                  "UTC",
                ].map((zone) => (
                  <option value={zone} key={zone} />
                ))}
              </datalist>
            </label>
            <p className="muted">
              Checks run hourly when Hourly automation is On. After a missed window, only the latest
              eligible unsent stage is considered. Stages due before activation stay quiet.
            </p>
          </div>
        </details>
        <details className="collection-row">
          <summary>
            <strong>Reminder templates</strong>
          </summary>
          {policy.stages.map((stage) => (
            <fieldset key={stage.name} className="form-grid">
              <legend>{stageLabels[stage.name]}</legend>
              <label>
                <input
                  type="checkbox"
                  name={`${stage.name}-enabled`}
                  value="true"
                  defaultChecked={stage.enabled}
                />{" "}
                Enable stage
              </label>
              <label className="field">
                <span>Days relative to due date</span>
                <input
                  type="number"
                  name={`${stage.name}-days`}
                  defaultValue={stage.days}
                  min={-90}
                  max={365}
                  readOnly={stage.name === "DUE"}
                  required
                />
              </label>
              <label className="field">
                <span>Customer wording</span>
                <textarea
                  name={`${stage.name}-wording`}
                  rows={3}
                  maxLength={2000}
                  defaultValue={stage.wording}
                  required
                />
              </label>
              <details>
                <summary>Preview saved wording</summary>
                <p className="collection-preview">{stage.wording}</p>
                <p className="muted">
                  Every message includes invoice dates, payments, remaining balances, and business
                  contact details. Preview the full email on a dealership’s collections account.
                </p>
              </details>
            </fieldset>
          ))}
        </details>
        <details className="collection-row">
          <summary>
            <strong>Consolidated statements</strong>
          </summary>
          <label>
            <input
              type="checkbox"
              name="consolidate"
              value="true"
              defaultChecked={policy.consolidate}
            />{" "}
            Group scheduled reminders into one email per dealership when any eligible invoice
            reaches a new stage
          </label>
        </details>
        <details className="collection-row">
          <summary>
            <strong>Account standing thresholds</strong>
          </summary>
          <div className="form-grid">
            <p className="muted">
              Past Due begins the day after the due date. The remaining balance determines standing.
            </p>
            <label className="field">
              <span>Delinquent after days overdue</span>
              <input
                name="delinquentDays"
                type="number"
                min={2}
                max={365}
                defaultValue={policy.delinquentDays}
                required
              />
            </label>
            <label className="field">
              <span>Automatic credit hold after days overdue (when enabled)</span>
              <input
                name="holdDays"
                type="number"
                min={2}
                max={730}
                defaultValue={policy.holdDays}
                required
              />
            </label>
            <label className="field">
              <span>Optional outstanding balance for automatic hold, in dollars</span>
              <input
                name="holdBalance"
                inputMode="decimal"
                defaultValue={
                  policy.holdBalanceCents ? (policy.holdBalanceCents / 100).toFixed(2) : ""
                }
              />
            </label>
          </div>
        </details>
        <details className="collection-row">
          <summary>
            <strong>Credit restrictions</strong>
          </summary>
          <div className="form-grid">
            <label>
              <input
                name="automaticHold"
                type="checkbox"
                value="true"
                defaultChecked={policy.automaticHold}
              />{" "}
              Apply automatic credit holds based on the thresholds above
            </label>
            <label>
              <input
                name="requireApproval"
                type="checkbox"
                value="true"
                defaultChecked={policy.requireApproval}
              />{" "}
              Require a documented credit override for delinquent accounts
            </label>
            <label>
              <input
                name="restoreAutomaticHold"
                type="checkbox"
                value="true"
                defaultChecked={policy.restoreAutomaticHold}
              />{" "}
              Restore credit automatically when automatic hold conditions clear
            </label>
            <p className="muted">
              Manual holds require an authorized user to remove them. Existing invoice payments and
              inspection records remain accessible.
            </p>
          </div>
        </details>
        <details className="collection-row">
          <summary>
            <strong>Credit limits</strong>
          </summary>
          <div className="form-grid">
            <label>
              <input
                name="enforceLimit"
                type="checkbox"
                value="true"
                defaultChecked={policy.enforceLimit}
              />{" "}
              Block new credit when the projected balance exceeds the dealership’s limit
            </label>
            <label className="field">
              <span>Warn at this percentage of the dealership limit</span>
              <input
                name="warnPercent"
                type="number"
                min={1}
                max={100}
                defaultValue={policy.warnPercent}
                required
              />
            </label>
          </div>
        </details>
        <details className="collection-row">
          <summary>
            <strong>Internal notifications</strong>
          </summary>
          <div className="form-grid">
            <fieldset>
              <legend>In-app notifications</legend>
              {notificationKinds.map((kind) => (
                <div key={kind}>
                  <label>
                    <input
                      type="checkbox"
                      name="notices"
                      value={kind}
                      defaultChecked={policy.notices.includes(kind)}
                    />{" "}
                    {notificationLabels[kind]}
                  </label>
                </div>
              ))}
            </fieldset>
            <fieldset>
              <legend>Recipients with business-wide billing access</legend>
              {recipients.map((user) => (
                <div key={user.id}>
                  <label>
                    <input
                      type="checkbox"
                      name="recipients"
                      value={user.id}
                      defaultChecked={policy.recipients.includes(user.id)}
                    />{" "}
                    {user.name}
                  </label>
                </div>
              ))}
            </fieldset>
            <label className="field">
              <span>Large overdue balance in dollars</span>
              <input
                name="largeBalance"
                inputMode="decimal"
                defaultValue={(policy.largeBalanceCents / 100).toFixed(2)}
                required
              />
            </label>
            <label>
              <input name="weekly" type="checkbox" value="true" defaultChecked={policy.weekly} />{" "}
              Send a weekly collections summary to the notification bell
            </label>
            <label className="field">
              <span>Weekly summary day</span>
              <select name="weeklyDay" defaultValue={policy.weeklyDay}>
                {["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].map(
                  (day, i) => (
                    <option key={day} value={i + 1}>
                      {day}
                    </option>
                  ),
                )}
              </select>
            </label>
          </div>
        </details>
        <details className="collection-row">
          <summary>
            <strong>Payment instructions</strong>
          </summary>
          <label className="field">
            <span>Instructions included in collections email</span>
            <textarea
              name="paymentInstructions"
              defaultValue={policy.paymentInstructions}
              maxLength={2500}
              rows={4}
            />
          </label>
        </details>
      </ActionForm>
    </>
  );
}
