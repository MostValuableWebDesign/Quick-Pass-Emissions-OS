// Synthetic processor only. These commits are separate from the client order
// and the webhook consumer. A dropped response cannot roll them back.
import { randomUUID } from "node:crypto";
import type { Login, Tx } from "@/modules/identity/account";
import { requireAccess as check } from "@/modules/identity/boundary";
import { digest } from "@/modules/identity/account";
import {
  db,
  owner,
  type Target,
  lock,
  validateSites,
  type Account,
  type Intent,
} from "./broker";
import { cutoff, day, nextPeriod, total, type State } from "./policy";

export async function remote(tx: Tx, a: Account) {
  const [r] = await tx.$queryRaw<
    { snapshot: State }[]
  >`SELECT snapshot FROM public."SubscriptionRemote" WHERE customer=${a.customer} FOR UPDATE`;
  check(r);
  return r.snapshot;
}
function receipt(a: Account, s: State) {
  check(s.subscription);
  return {
    customer: a.customer,
    subscription: s.subscription,
    status: s.status,
    end: s.end,
    revision: s.revision,
  };
}
async function prior(tx: Tx, a: Account, op: string) {
  const [r] = await tx.$queryRaw<
    { snapshot: State }[]
  >`SELECT snapshot FROM public."SubscriptionResult" WHERE customer=${a.customer} AND operation=${op}`;
  return r && receipt(a, r.snapshot);
}
export async function commit(
  tx: Tx,
  a: Account,
  op: string,
  s: State,
  amount: number,
  invoice?: string,
) {
  check(
    process.env.QP_SUBSCRIPTIONS === "synthetic" ||
      (op.startsWith("stripe/") && (!amount || invoice)),
  );
  s.revision++;
  s.invoice = amount ? (invoice ?? "in_fixture_" + randomUUID()) : null;
  const snapshot = JSON.stringify(s);
  await tx.$executeRaw`INSERT INTO public."SubscriptionResult"(customer,operation,amount,snapshot)
 VALUES(${a.customer},${op},${amount},${snapshot}::jsonb)`;
  if (amount)
    await tx.$executeRaw`INSERT INTO public."SubscriptionCharge"(invoice,customer,operation,amount,currency)
 VALUES(${s.invoice},${a.customer},${op},${amount},'usd')`;
  await tx.$executeRaw`UPDATE public."SubscriptionRemote" SET snapshot=${snapshot}::jsonb, sub=${s.subscription} WHERE customer=${a.customer}`;
  return receipt(a, s);
}
export async function currentOwner(tx: Tx, i: Intent) {
  const [valid] = await tx.$queryRaw<
    { ok: boolean }[]
  >`SELECT true AS ok FROM "AccessMember" m
 JOIN "User" u ON u.id=m.subject JOIN "AccessIdentity" x ON x."userId"=u.id
 JOIN "Session" s ON s."userId"=u.id JOIN "AccessLogin" l ON l."sessionId"=s.id
 JOIN "Business" b ON b.id=m."businessId"
 WHERE m.id=${i.actor} AND m."businessId"=${i.business} AND m.role='OWNER' AND m.state='ACTIVE' AND m.revision=${i.revision}
 AND b."ownershipVerifiedAt" IS NOT NULL AND u.active AND u.role IN ('ADMIN','OWNER') AND NOT x.platform
 AND x."verifiedEmail"=u.email AND x."confirmedAt" IS NOT NULL AND x."verifiedAt" IS NOT NULL
 AND encode(sha256(convert_to(s.id,'UTF8')),'hex')=${i.session_hash}
 AND l.nonce=(SELECT nonce FROM public."SubscriptionIntent" WHERE id=${i.id}::uuid)
 AND s."expiresAt">clock_timestamp() AT TIME ZONE 'UTC' AND s."createdAt">(clock_timestamp() AT TIME ZONE 'UTC')-interval '12 hours'
 AND NOT EXISTS(SELECT FROM "AccessAuthority" h WHERE h."memberId"=m.id AND h."expiresAt"<=clock_timestamp() AT TIME ZONE 'UTC')
 FOR SHARE`;
  check(valid?.ok);
}
type Confirmation = { key: Login; target: Target };
export function settle(
  id: string,
  approved = true,
  confirmation?: Confirmation,
) {
  return db(async (tx) => {
    const [ref] = await tx.$queryRaw<
      { business: string }[]
    >`SELECT business FROM public."SubscriptionIntent" WHERE id=${id}::uuid`;
    check(ref);
    if (confirmation) {
      const { key, target } = confirmation;
      const { a } = await owner(tx, key, target);
      check(a.business === ref.business);
      const [same] = await tx.$queryRaw<
        unknown[]
      >`SELECT 1 FROM "SubscriptionIntent" WHERE id=${id}::uuid AND actor=${target.member} AND revision=${target.revision} AND session_hash=${digest(key.sessionId)} AND nonce=${target.nonce}`;
      check(same);
    } else check(process.env.NODE_ENV === "test");
    const a = await lock(tx, ref.business);
    const replay = await prior(tx, a, id);
    if (replay) return replay;
    const [i] = await tx.$queryRaw<
      Intent[]
    >`SELECT * FROM public."SubscriptionIntent" WHERE id=${id}::uuid FOR UPDATE`;
    const s = await remote(tx, a);
    const now = Number(a.stamp);
    check(i.status === "OPEN" && i.expires > a.stamp && i.base === s.revision);
    await currentOwner(tx, i);
    await validateSites(tx, a, i.action);
    const q = i.quote;
    // A fresh approval is required when the quoted period rolls over.
    check(q.change === "start" || now < s.end);
    const processor = await tx.subscriptionRemote.findUniqueOrThrow({
      where: { customer: a.customer },
    });
    if (!approved || (q.nowCents > 0 && processor.method === "decline")) {
      await tx.$executeRaw`UPDATE public."SubscriptionIntent" SET status='DECLINED' WHERE id=${id}::uuid`;
      return null;
    }
    switch (q.change) {
      case "start":
        check(
          i.action.kind === "choose" &&
            (s.status === "trial" || s.status === "canceled"),
        );
        s.subscription = "sub_fixture_" + randomUUID();
        s.current = i.action.selection;
        s.start = now;
        s.anchor = new Date(now).getUTCDate();
        s.end = q.promoDays
          ? now + q.promoDays * day
          : nextPeriod(now, s.current.interval);
        s.free = !!q.promoDays;
        s.dunningClosed = false;
        s.status = q.promoDays ? "promo" : "paid";
        s.pending = null;
        break;
      case "upgrade":
      case "next":
        check(i.action.kind === "choose" && s.status === "paid");
        if (q.change === "upgrade") s.current = i.action.selection;
        else s.pending = i.action.selection;
        break;
      case "cancel":
        s.status = "ending";
        s.pending = null;
        break;
      case "resume":
        // The period and its original consent, including a free promo, don't reset.
        s.status = s.free ? "promo" : "paid";
        break;
    }
    s.order = id;
    return commit(tx, a, id, s, q.nowCents);
  });
}

// The fixture owns a per-account clock. No changing wall time or legacy dates.
export function advance(b: string, now: number) {
  return db(async (tx) => {
    const a = await lock(tx, b);
    check(process.env.NODE_ENV === "test" && BigInt(now) >= a.stamp);
    await tx.$executeRaw`UPDATE public."SubscriptionAccount" SET stamp=${BigInt(now)} WHERE business=${b}`;
    if (BigInt(now) >= a.deadline) {
      await tx.$executeRaw`UPDATE "EnrollmentDraft" SET expires=clock_timestamp() WHERE business=${b} AND expires>clock_timestamp()`;
    }
  });
}

export function renew(
  b: string,
  subscription: string,
  due: number,
  approve?: boolean,
  confirmation?: Confirmation & { code: string },
) {
  return db(async (tx) => {
    const a = await lock(tx, b);
    if (confirmation) {
      const auth = await owner(
        tx,
        confirmation.key,
        confirmation.target,
        confirmation.code,
      );
      check(
        auth.a.business === b &&
          a.projection.status === "failed" &&
          a.sub === subscription &&
          a.projection.end === due,
      );
    }
    if (approve !== undefined) check(process.env.NODE_ENV === "test");
    const processor = await tx.subscriptionRemote.findUniqueOrThrow({
      where: { customer: a.customer },
    });
    const approved = approve ?? processor.method === "ready";
    const op = [subscription, due, approved ? "paid" : "failed"].join("/");
    const replay = await prior(tx, a, op);
    if (replay) return replay;
    const s = await remote(tx, a);
    check(
      s.subscription === subscription &&
        Number(a.stamp) >= due &&
        s.end === due &&
        s.status !== "canceled",
    );
    if (s.status === "ending") {
      s.status = "canceled";
      return commit(tx, a, op, s, 0);
    }
    if (!approved) {
      s.status = "failed";
      return commit(tx, a, op, s, 0);
    }
    const next = s.pending ?? s.current;
    await validateSites(tx, a, { kind: "choose", selection: next });
    if (s.status === "promo" || (s.status === "failed" && s.free))
      s.anchor = new Date(due).getUTCDate();
    s.free = false;
    s.current = next;
    s.pending = null;
    s.start = due;
    s.end = nextPeriod(due, s.current.interval, s.anchor);
    check(s.end > Number(a.stamp));
    s.status = "paid";
    return commit(tx, a, op, s, total(a.catalog, s.current).cents);
  });
}

// Only a terminal processor decision can close a delinquent subscription.
// Preserve its original deadline so retries cannot extend the export window.
export function endDunning(b: string, subscription: string, due: number) {
  return db(async (tx) => {
    const a = await lock(tx, b);
    const op = [subscription, due, "terminal"].join("/");
    const replay = await prior(tx, a, op);
    if (replay) return replay;
    const s = await remote(tx, a);
    check(
      s.subscription === subscription && s.end === due && s.status === "failed",
    );
    const deadline = cutoff(a.catalog, s);
    check(Number(a.stamp) >= deadline);
    s.dunningClosed = true;
    s.status = "canceled";
    s.pending = null;
    return commit(tx, a, op, s, 0);
  });
}
