// Synthetic subscription protocol. It cannot accept Stripe or dealership events.
import { signingKey } from "./boundary";
import {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { z } from "zod";
import { BUSINESS_FEATURE_KEYS } from "@/modules/configuration/features";
import type { Tx } from "@/modules/identity/account";
import { requireAccess as check } from "@/modules/identity/boundary";
import { db, lock, verifiedSites, type Account } from "./broker";
import { cutoff, selection, type State } from "./policy";
import { sync } from "../integrations/billing";
import { remote } from "./provider";

const seconds = () => Math.floor(Date.now() / 1000);
const message = z.strictObject({
  id: z.string().startsWith("evt_fixture_").max(100),
  account: z.literal("acct_fixture_saas"),
  livemode: z.literal(false),
  customer: z.string().startsWith("cus_fixture_"),
  subscription: z.string().startsWith("sub_fixture_"),
  type: z.enum([
    "customer.subscription.updated",
    "customer.subscription.deleted",
    "invoice.paid",
    "invoice.payment_failed",
  ]),
});
function mac(t: number, raw: Buffer) {
  return createHmac("sha256", signingKey())
    .update(t + ".")
    .update(raw)
    .digest();
}
export function signedFixture(
  ref: { customer: string; subscription: string },
  patch: Record<string, unknown> = {},
  t = seconds(),
) {
  const raw = Buffer.from(
    JSON.stringify({
      id: "evt_fixture_" + randomUUID(),
      account: "acct_fixture_saas",
      livemode: false,
      customer: ref.customer,
      subscription: ref.subscription,
      type: "customer.subscription.updated",
      ...patch,
    }),
  );
  return { raw, signature: "t=" + t + ",v1=" + mac(t, raw).toString("hex") };
}

export async function accept({
  raw,
  signature,
}: ReturnType<typeof signedFixture>) {
  check(process.env.QP_SUBSCRIPTIONS === "synthetic");
  const parts = /^t=(\d{10}),v1=([0-9a-f]{64})$/.exec(signature);
  check(
    raw.length <= 65536 &&
      parts &&
      Math.abs(seconds() - Number(parts[1])) <= 300,
  );
  check(
    timingSafeEqual(mac(Number(parts[1]), raw), Buffer.from(parts[2], "hex")),
  );
  const m = message.parse(JSON.parse(raw.toString("utf8")));
  const hash = createHash("sha256").update(raw).digest("hex");
  // Match even superseded subscriptions using trusted historical receipts.
  // A signed message only wakes reconciliation. It never supplies permissions.
  return db(async (tx) => {
    const [bound] = await tx.$queryRaw<
      unknown[]
    >`SELECT 1 FROM public."SubscriptionResult" WHERE customer=${m.customer}
 AND snapshot->>'subscription'=${m.subscription} LIMIT 1`;
    check(bound);
    await tx.$executeRaw`INSERT INTO public."SubscriptionInbox"(event,customer,digest) VALUES(${m.id},${m.customer},${hash}) ON CONFLICT(event) DO NOTHING`;
    const [same] = await tx.$queryRaw<
      unknown[]
    >`SELECT 1 FROM public."SubscriptionInbox" WHERE event=${m.id} AND customer=${m.customer} AND digest=${hash}`;
    check(same);
    return m.id;
  });
}

async function publish(tx: Tx, a: Account, s: State, expiresAt: Date) {
  const businessId = a.business;
  const plan = a.catalog.plans[s.current.tier];
  const recent = await tx.configurationGrant.findMany({
    where: { businessId, kind: "feature" },
    orderBy: { revision: "desc" },
  });
  const changes = BUSINESS_FEATURE_KEYS.flatMap((binding) => {
    const prev = recent.find((item) => item.binding === binding);
    // Never use a payment to reverse an explicit operator restriction.
    if (
      prev &&
      prev.evidence !== a.draft &&
      !prev.evidence.startsWith("billing_fixture:")
    ) {
      check(!prev.enabled);
      return [];
    }
    return [
      {
        businessId,
        kind: "feature",
        binding,
        enabled: plan.features.includes(binding),
        expiresAt,
        revision: (prev?.revision ?? 0) + 1,
        evidence: "billing_fixture:" + s.revision,
      },
    ];
  });
  await tx.configurationGrant.createMany({ data: changes });
}

async function project(tx: Tx, b: string, interrupt?: () => void) {
  const a = await lock(tx, b);
  await sync(tx, a);
  const s = await remote(tx, a);
  if (s.revision <= a.projection.revision) return false;
  check(s.subscription && s.order && s.end > s.start);
  selection.parse(s.current);
  const [approved] = await tx.$queryRaw<
    unknown[]
  >`SELECT 1 FROM public."SubscriptionIntent"
 WHERE id=${s.order}::uuid AND business=${b} AND status IN ('OPEN','COMPLETE')`;
  check(approved);
  // Require a continuous sequence of provider snapshots, each backed by
  // immutable settlement evidence. No temporary access for missed versions.
  const [proof] = await tx.$queryRaw<
    { ok: boolean }[]
  >`SELECT count(DISTINCT (r.snapshot->>'revision')::int)=${s.revision - a.projection.revision}
 AND bool_or(r.snapshot=${JSON.stringify(s)}::jsonb) AND bool_and(
 CASE WHEN r.amount=0 THEN r.snapshot->>'invoice' IS NULL AND c.invoice IS NULL
 ELSE coalesce(c.invoice=r.snapshot->>'invoice' AND c.currency='usd' AND c.amount=r.amount,false) END
 ) AS ok FROM public."SubscriptionResult" r LEFT JOIN public."SubscriptionCharge" c USING(customer,operation)
 WHERE r.customer=${a.customer} AND (r.snapshot->>'revision')::int BETWEEN ${a.projection.revision + 1} AND ${s.revision}`;
  check(proof.ok);
  const deadline = cutoff(a.catalog, s);
  const remaining = Math.max(0, deadline - Number(a.stamp));
  const expiry = new Date(a.virtual ? Date.now() + remaining : deadline);
  const sites = await verifiedSites(tx, b, a.draft);
  if (remaining) {
    for (const id of s.current.sites)
      check(sites.some((x) => x.id === id && (x.active || x.paused)));
  }
  await tx.enrollmentDraft.update({
    where: { id: a.draft },
    data: {
      state: remaining ? "ACTIVE" : "EXPIRED",
      expires: expiry,
      version: { increment: 1 },
      plan: "billing_fixture:" + s.current.tier,
    },
  });
  if (remaining) {
    const restore = sites.filter((x) => x.paused && !x.active);
    if (restore.length)
      await tx.station.updateMany({
        where: { businessId: b, id: { in: restore.map((x) => x.id) } },
        data: { active: true },
      });
    await tx.$executeRaw`DELETE FROM public."SubscriptionPause" WHERE business=${b}`;
  }
  await publish(tx, a, s, expiry);
  await tx.$executeRaw`INSERT INTO public."SubscriptionHistory"(business,revision,state) VALUES(${b},${s.revision},${JSON.stringify(s)}::jsonb)`;
  await tx.$executeRaw`UPDATE public."SubscriptionAccount" SET deadline=${BigInt(deadline)},sub=${s.subscription},projection=${JSON.stringify(s)}::jsonb WHERE business=${b}`;
  await tx.$executeRaw`UPDATE public."SubscriptionIntent" SET status=CASE WHEN id=${s.order}::uuid THEN 'COMPLETE' ELSE 'EXPIRED' END WHERE business=${b} AND status='OPEN'`;
  interrupt?.();
  return true;
}
export function reconcile(b: string) {
  return db((tx) => project(tx, b));
}
export function processEvent(id: string, interrupt?: () => void) {
  return db(async (tx) => {
    const [entry] = await tx.$queryRaw<
      { business: string; handled: Date | null }[]
    >`SELECT business,handled FROM public."SubscriptionInbox" i
 JOIN public."SubscriptionAccount" a USING(customer) WHERE event=${id} FOR UPDATE OF i`;
    check(entry);
    if (entry.handled) return false;
    const changed = await project(tx, entry.business, interrupt);
    await tx.$executeRaw`UPDATE public."SubscriptionInbox" SET handled=clock_timestamp() WHERE event=${id}`;
    return changed;
  });
}
