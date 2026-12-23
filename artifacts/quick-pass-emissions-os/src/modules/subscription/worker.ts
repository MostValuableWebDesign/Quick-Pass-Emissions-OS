// One bounded pass. Run from the isolated operator process. No startup hooks,
// implicit customer activity, or automated service registration.
import { stripeMode } from "../integrations/stripe";
import { observe } from "../integrations/billing";
import { db, lock } from "./broker";
import { renew, endDunning } from "./provider";
import { notifyProcessor } from "./service";
import { processEvent, reconcile } from "./webhook";

export async function tick(after = "") {
  const batch = await db(async (tx) => ({
    inbox: await tx.subscriptionInbox.findMany({
      where: { handled: null },
      orderBy: [{ received: "asc" }, { event: "asc" }],
      take: 50,
      select: { event: true },
    }),
    accounts: await tx.subscriptionAccount.findMany({
      where: { business: { gt: after } },
      orderBy: { business: "asc" },
      take: 25,
      select: { business: true },
    }),
  }));
  let failed = 0,
    changed = 0;
  for (const { event } of batch.inbox) {
    try {
      if (await processEvent(event)) changed++;
    } catch {
      failed++;
    }
  }
  for (const { business } of batch.accounts) {
    try {
      if (await reconcile(business)) changed++;
      if (stripeMode()) continue;
      const a = await db((tx) => lock(tx, business));
      const s = a.projection;
      if (!s.subscription || s.status === "canceled" || Number(a.stamp) < s.end)
        continue;
      if (s.status === "failed" && a.stamp < a.deadline) continue;
      const receipt =
        s.status === "failed"
          ? await endDunning(business, s.subscription, s.end)
          : await renew(business, s.subscription, s.end);
      await notifyProcessor(receipt);
      changed++;
    } catch {
      if (stripeMode())
        await db((tx) => observe(tx, business, "STRIPE", "RETRY"));
      failed++;
    }
  }
  return {
    failed,
    changed,
    events: batch.inbox.length,
    checked: batch.accounts.length,
    next: batch.accounts.length === 25 ? batch.accounts.at(-1)!.business : null,
  };
}
