import { execute, hostedPortal } from "../integrations/billing";
import { stripeMode } from "../integrations/stripe";
import { health } from "../integrations/health";
import { ownerCases, consent, requestExtension } from "../platform/customer";
import { z } from "zod";
import { digest, type Login } from "../identity/account";
import { requireAccess as check } from "../identity/boundary";
import {
  db,
  owner,
  portal,
  preview,
  reserve,
  visit,
  target,
  verifiedSites,
  type Target,
  type Intent,
} from "./broker";
import { historyExport } from "./entitlements";
import { access, day, total, type State } from "./policy";
import { settle, renew } from "./provider";
import { accept, processEvent, reconcile, signedFixture } from "./webhook";

async function authorize(key: Login, t: Target) {
  return db(async (tx) => (await owner(tx, key, t)).a);
}
export async function overview(key: Login, t: Target) {
  return db(async (tx) => {
    const { a } = await owner(tx, key, t);
    const business = a.business;
    const sites = await verifiedSites(tx, business, a.draft);
    const [pending] = await tx.$queryRaw<
      (Intent & { nonce: string })[]
    >`SELECT * FROM "SubscriptionIntent" WHERE business=${business} AND status='OPEN'`;
    const processor = await tx.subscriptionRemote.findUniqueOrThrow({
      where: { customer: a.customer },
    });
    const sync =
      (processor.snapshot as State).revision !== a.projection.revision;
    const [uncertain] = await tx.$queryRaw<
      unknown[]
    >`SELECT 1 FROM integration.operation WHERE business=${business}`;
    const open = pending && !sync && pending.expires > a.stamp;
    const same =
      open &&
      pending.actor === t.member &&
      pending.session_hash === digest(key.sessionId) &&
      pending.revision === t.revision &&
      pending.nonce === t.nonce;
    const entries = await tx.$queryRaw<
      { recorded: Date; state: State; amount: number | null }[]
    >`
 SELECT h.recorded,h.state,c.amount FROM "SubscriptionHistory" h
 LEFT JOIN "SubscriptionCharge" c ON c.customer=${a.customer} AND c.invoice=h.state->>'invoice'
 WHERE h.business=${business} ORDER BY h.revision DESC`;
    const declined = await tx.subscriptionIntent.findMany({
      where: { business, status: "DECLINED" },
      select: { created: true },
    });
    const timeline = [
      ...entries.map(({ recorded, state, amount }) => ({
        date: recorded.toISOString(),
        status:
          state.pending && state.status === "paid" ? "scheduled" : state.status,
        tier:
          state.pending && state.status === "paid"
            ? state.pending.tier
            : state.current.tier,
        amount,
      })),
      ...declined.map(({ created }) => ({
        date: created.toISOString(),
        status: "declined",
        tier: "Checkout",
        amount: null,
      })),
    ].sort((l, r) => r.date.localeCompare(l.date));
    const s = a.projection;
    return {
      stripe: stripeMode(),
      connections: await health(tx, business),
      support: await ownerCases(tx, business),
      state: s,
      mode: access(a.catalog, s, Number(a.stamp)),
      book: a.catalog,
      deadline: Number(a.deadline),
      archiveUntil: Number(a.deadline) + a.catalog.archiveDays * day,
      locations: sites.map((site) => ({
        id: site.id,
        name: site.name,
        eligible: site.active || site.paused,
      })),
      originalTrial: Number(a.original_trial),
      method: processor.method,
      history: timeline,
      total: total(a.catalog, s.current).cents,
      blocking: (!!open || !!uncertain) && !same,
      sync,
      pending: same
        ? { id: pending.id, quote: pending.quote, action: pending.action }
        : null,
    };
  });
}
export type Overview = Awaited<ReturnType<typeof overview>>;
export async function notifyProcessor(
  receipt: Awaited<ReturnType<typeof settle>>,
) {
  if (!receipt) return "declined";
  const id = await accept(
    signedFixture(receipt, {
      type:
        receipt.status === "failed"
          ? "invoice.payment_failed"
          : "customer.subscription.updated",
    }),
  );
  await processEvent(id);
  return receipt.status;
}
const input = z.strictObject({
  operation: z.enum([
    "view",
    "support",
    "extension",
    "preview",
    "order",
    "finish",
    "portal",
    "visit",
    "recover",
    "sync",
    "archive",
  ]),
  payload: z.record(z.string(), z.unknown()),
});
export async function subscription(key: Login, raw: unknown) {
  const { operation, payload } = input.parse(raw);
  switch (operation) {
    case "extension":
      return requestExtension(key, payload);
    case "support":
      return consent(key, payload);
    case "view":
      return overview(key, target.parse(payload));
    case "preview":
      return preview(key, payload);
    case "order":
      return reserve(key, payload);
    case "finish": {
      const { id, ...t } = target.extend({ id: z.uuid() }).parse(payload);
      if (stripeMode()) {
        const result = await execute(key, t, id);
        if (result.redirect) return result.redirect;
        await reconcile(result.business);
        return "confirmed";
      }
      return notifyProcessor(await settle(id, true, { key, target: t }));
    }
    case "portal":
      if (stripeMode()) return hostedPortal(key, payload);
      return portal(key, payload);
    case "visit":
      check(!stripeMode());
      return visit(key, payload);
    case "recover": {
      check(!stripeMode());
      const { code, ...t } = target
        .extend({ code: z.string().min(6).max(64) })
        .parse(payload);
      const a = await authorize(key, t);
      check(a.sub && a.projection.status === "failed");
      return notifyProcessor(
        await renew(a.business, a.sub, a.projection.end, undefined, {
          key,
          target: t,
          code,
        }),
      );
    }
    case "sync":
      return reconcile((await authorize(key, target.parse(payload))).business);
    case "archive":
      return historyExport(key, payload);
  }
}
