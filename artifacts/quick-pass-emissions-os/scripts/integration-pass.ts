// Single operator-triggered pass in the same pinned drill as the services.
import { billingEnabled } from "@/modules/subscription/boundary";
import { tick } from "@/modules/subscription/worker";
import {
  dispatchMail,
  mailEnabled,
  prepareNotices,
} from "@/modules/integrations/mail";
import { transaction } from "@/modules/onboarding/access";
import { systemDb } from "@/lib/system-db";
async function main() {
  await transaction(async () => true);
  if (billingEnabled()) {
    const batch = await tick(process.env.QP_BILLING_AFTER ?? "");
    console.log("Subscription pass", {
      checked: batch.checked,
      changed: batch.changed,
      failed: batch.failed,
      events: batch.events,
      more: !!batch.next,
    });
    if (batch.failed) process.exitCode = 1;
  }
  if (mailEnabled()) {
    const prepared = await prepareNotices();
    const results: Record<string, number> = {};
    for (let n = 0; n < 25; n++) {
      const result = await dispatchMail();
      if (result === "IDLE") break;
      results[result] = (results[result] ?? 0) + 1;
    }
    console.log("Mail pass", prepared, results);
    if (
      prepared.blocked ||
      results.FAILED ||
      results.BOUNCED ||
      results.BLOCKED
    )
      process.exitCode = 1;
  }
}
main()
  .catch(() => {
    console.error("Isolated integration pass unavailable");
    process.exitCode = 1;
  })
  .finally(() => systemDb.$disconnect());
