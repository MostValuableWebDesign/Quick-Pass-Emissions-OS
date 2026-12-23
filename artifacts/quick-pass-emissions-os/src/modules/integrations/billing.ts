import { createHash } from "node:crypto";
import { z } from "zod";
import { digest, type Login, type Tx } from "../identity/account";
import { requireAccess as check } from "../identity/boundary";
import {
  db,
  owner,
  target,
  validateSites,
  type Account,
  type Intent,
  type Target,
} from "../subscription/broker";
import { commit, currentOwner, remote } from "../subscription/provider";
import { type State, type Selection } from "../subscription/policy";
import {
  config,
  hosted,
  lines,
  match,
  processor,
  stripeMode,
  verify,
  type Snapshot,
} from "./stripe";
type Merchant = {
  business: string;
  account: string;
  customer: string;
  subscription: string | null;
  schedule: string | null;
};
const workspace = (a: Account) =>
  digest("qp-saas/" + a.business + "/" + a.customer);
async function binding(tx: Tx, b: string) {
  const [m] = await tx.$queryRaw<
    Merchant[]
  >`SELECT * FROM integration.merchant WHERE business=${b}`;
  if (m) check(m.account === config().account);
  return m;
}
async function operation(tx: Tx, b: string) {
  const [i] = await tx.$queryRaw<
    (Intent & { session: string | null })[]
  >`SELECT i.*,o.session FROM integration.operation o JOIN "SubscriptionIntent" i ON i.id=o.intent AND i.business=o.business WHERE i.business=${b}`;
  return i;
}
export async function observe(
  tx: Tx,
  b: string,
  channel: string,
  problem: string | null,
) {
  await tx.$executeRaw`INSERT INTO integration.signal(business,channel,success,problem)
 VALUES(${b},${channel},CASE WHEN ${problem}::text IS NULL THEN clock_timestamp() END,${problem})
 ON CONFLICT(business,channel) DO UPDATE SET success=coalesce(excluded.success,integration.signal.success),observed=clock_timestamp(),problem=excluded.problem`;
}
export async function intake({
  raw,
  signature,
}: {
  raw: Buffer;
  signature: string;
}) {
  const c = config();
  const { event, customer } = verify(raw, signature, c.signing, c.account);
  const hash = createHash("sha256").update(raw).digest("hex");
  return db(async (tx) => {
    const [a] = await tx.$queryRaw<
      { customer: string }[]
    >`SELECT a.customer FROM integration.merchant m JOIN "SubscriptionAccount" a USING(business) WHERE m.account=${c.account} AND m.customer=${customer}`;
    check(a);
    await tx.$executeRaw`INSERT INTO "SubscriptionInbox"(event,customer,digest) VALUES(${event},${a.customer},${hash}) ON CONFLICT DO NOTHING`;
    const [match] = await tx.$queryRaw<
      unknown[]
    >`SELECT 1 FROM "SubscriptionInbox" WHERE event=${event} AND customer=${a.customer} AND digest=${hash}`;
    check(match);
  });
}
function bound(a: Account, m: Merchant, s: Snapshot, id: string) {
  check(
    s.id === id &&
      s.metadata.workspace === workspace(a) &&
      s.customer === m.customer &&
      s.latest_invoice.customer === m.customer &&
      s.latest_invoice.parent.subscription_details.subscription === id,
  );
}
function sameSelection(a: Selection, b: Selection) {
  return (
    a.tier === b.tier &&
    a.interval === b.interval &&
    a.sites.join("/") === b.sites.join("/")
  );
}
export function status(s: Snapshot, prev: State) {
  const item = s.items.data[0],
    start = item.current_period_start * 1000,
    end = item.current_period_end * 1000;
  check(end > start);
  if (
    s.status === "unpaid" ||
    s.status === "canceled" ||
    s.status === "past_due"
  ) {
    // The unpaid period cannot extend the paid-through date or reset grace.
    check(prev.subscription === s.id);
    const terminal = s.status !== "past_due";
    return {
      status: terminal ? ("canceled" as const) : ("failed" as const),
      start: prev.start,
      end: Math.min(prev.end, terminal ? Date.now() : prev.end),
      free: !!prev.free,
    };
  }
  const free = s.status === "trialing";
  check(free || s.latest_invoice.status === "paid");
  return {
    status: s.cancel_at_period_end
      ? ("ending" as const)
      : free
        ? ("promo" as const)
        : ("paid" as const),
    start,
    end,
    free,
  };
}
// Webhooks and timers read the same canonical subscription, never event amounts.
export async function sync(tx: Tx, a: Account) {
  if (!stripeMode()) return;
  const b = a.business,
    m = await binding(tx, b),
    i = await operation(tx, b);
  if (!m) {
    check(!a.sub && !i);
    return;
  }
  check(a.sub === m.subscription);
  const api = await processor(),
    s = await remote(tx, a);
  let sub = m.subscription;
  if (i?.quote.change === "start") {
    check(i.session);
    const session = await api.session(i.session);
    check(
      session.id === i.session &&
        session.customer === m.customer &&
        session.client_reference_id === i.id &&
        session.metadata.workspace === workspace(a) &&
        session.metadata.order === i.id,
    );
    if (session.status === "expired") {
      await tx.$executeRaw`UPDATE "SubscriptionIntent" SET status='EXPIRED' WHERE id=${i.id}::uuid`;
      await tx.$executeRaw`DELETE FROM integration.operation WHERE business=${b}`;
      return;
    }
    if (session.status === "open") return;
    check(session.subscription);
    sub = session.subscription;
  }
  if (!sub) return;
  const data = await api.read(sub);
  bound(a, m, data, sub);
  const order = data.metadata.order;
  // A deferred order becomes current only after Stripe has applied its phase.
  const scheduling =
    i?.quote.change === "next" &&
    !!m.schedule &&
    data.schedule === m.schedule &&
    order === s.order;
  const waiting = !i && s.pending && order !== s.order;
  if (i && !scheduling) check(order === i.id);
  if (!i && !waiting) check(order === s.order);
  if (!i && data.schedule) check(data.schedule === m.schedule);
  const [chosen] = await tx.$queryRaw<
    Intent[]
  >`SELECT * FROM "SubscriptionIntent" WHERE id=${order}::uuid AND business=${b} AND status IN ('OPEN','COMPLETE')`;
  check(chosen);
  const current =
    chosen.action.kind === "choose" ? chosen.action.selection : s.current;
  if (waiting) {
    check(
      sameSelection(current, s.current) &&
        data.schedule &&
        data.schedule === m.schedule,
    );
  }
  match(data, lines(a.catalog, current, config().prices));
  const period = status(data, s);
  const due = period.status === "failed" || period.status === "canceled";
  const next: State = {
    ...s,
    ...period,
    current: due ? s.current : current,
    subscription: sub,
    anchor: new Date(period.start).getUTCDate(),
    dunningClosed: false,
    order: scheduling || waiting ? (i?.id ?? s.order) : order,
    pending:
      scheduling && i.action.kind === "choose"
        ? i.action.selection
        : waiting
          ? s.pending
          : null,
  };
  if (i) {
    const [authority] = await tx.$queryRaw<
      unknown[]
    >`SELECT 1 FROM "AccessMember" m JOIN "User" u ON u.id=m.subject
 JOIN "AccessIdentity" x ON x."userId"=u.id
 WHERE m."businessId"=${b} AND m.id=${i.actor} AND m.revision=${i.revision} AND m.state='ACTIVE' AND m.role='OWNER'
 AND u.active AND u.role IN ('ADMIN','OWNER') AND NOT x.platform AND x."verifiedEmail"=u.email AND x."confirmedAt" IS NOT NULL AND x."verifiedAt" IS NOT NULL
 AND NOT EXISTS(SELECT FROM "AccessAuthority" h WHERE h."memberId"=m.id AND h."expiresAt"<=clock_timestamp() AT TIME ZONE 'UTC') FOR SHARE`;
    check(authority);
    if (i.quote.change === "start" || i.quote.change === "upgrade") {
      check(
        data.latest_invoice.amount_paid === i.quote.nowCents &&
          (data.status === "active" ||
            (i.quote.promoDays > 0 && data.status === "trialing")),
      );
    }
    check(i.base === s.revision && i.status === "OPEN");
    await validateSites(tx, a, i.action);
    if (i.quote.change === "cancel")
      check(next.status === "ending" || next.status === "canceled");
    if (i.quote.change === "resume")
      check(next.status === "paid" || next.status === "promo");
  }
  const invoice = data.latest_invoice;
  const paid = invoice.status === "paid" && invoice.amount_paid > 0;
  const prior =
    paid &&
    (await tx.subscriptionCharge.findUnique({
      where: { invoice: invoice.id },
    }));
  if (prior)
    check(
      prior.customer === a.customer && prior.amount === invoice.amount_paid,
    );
  const amount = paid && !prior ? invoice.amount_paid : 0;
  if (
    !i &&
    !amount &&
    next.status === s.status &&
    next.start === s.start &&
    next.end === s.end &&
    next.order === s.order &&
    next.free === s.free &&
    !!next.pending === !!s.pending &&
    sameSelection(next.current, s.current)
  ) {
    await observe(
      tx,
      b,
      "STRIPE",
      due && next.status === "failed" ? "REVIEW" : null,
    );
    return;
  }
  await commit(
    tx,
    a,
    "stripe/" + sub + "/" + (s.revision + 1),
    next,
    amount,
    invoice.id,
  );
  await tx.$executeRaw`UPDATE integration.merchant SET subscription=${sub},schedule=${data.schedule} WHERE business=${b}`;
  if (i)
    await tx.$executeRaw`DELETE FROM integration.operation WHERE business=${b}`;
  await observe(tx, b, "STRIPE", next.status === "failed" ? "REVIEW" : null);
}
async function approved(tx: Tx, key: Login, t: Target, id: string) {
  const { a } = await owner(tx, key, t);
  const [i] = await tx.$queryRaw<
    Intent[]
  >`SELECT * FROM "SubscriptionIntent" WHERE id=${id}::uuid AND business=${a.business} AND actor=${t.member} AND revision=${t.revision} AND session_hash=${digest(key.sessionId)} AND nonce=${t.nonce} FOR UPDATE`;
  check(
    i &&
      i.status === "OPEN" &&
      i.expires > a.stamp &&
      i.base === a.projection.revision &&
      (!a.sub || !a.sub.startsWith("sub_fixture_")),
  );
  await currentOwner(tx, i);
  await validateSites(tx, a, i.action);
  return { a, i };
}
// Commit an uncertainty fence before making any remote mutation. Retrying
// the same intent reuses its Stripe keys. A new quote cannot race the first.
export async function execute(key: Login, t: Target, id: string) {
  check(stripeMode());
  const b = await db(async (tx) => {
    const { a } = await approved(tx, key, t, id);
    await tx.$executeRaw`INSERT INTO integration.operation(business,intent) VALUES(${a.business},${id}::uuid) ON CONFLICT DO NOTHING`;
    check((await operation(tx, a.business))?.id === id);
    return a.business;
  });
  try {
    return await db(async (tx) => {
      const { a, i } = await approved(tx, key, t, id);
      const op = await operation(tx, b);
      check(op?.id === id);
      const api = await processor(),
        space = workspace(a);
      let m = await binding(tx, b);
      if (!m) {
        check(!a.sub && i.quote.change === "start");
        const customer = await api.customer(space);
        await tx.$executeRaw`INSERT INTO integration.merchant(business,account,customer) VALUES(${b},${api.account},${customer})`;
        m = await binding(tx, b);
      }
      const q = i.quote;
      const items =
        i.action.kind === "choose"
          ? await api.prices(a.catalog, i.action.selection)
          : [];
      if (q.change === "start") {
        const session = op.session
          ? await api.session(op.session)
          : await api.checkout(m.customer, space, id, items, q.promoDays);
        check(
          session.customer === m.customer &&
            session.metadata.workspace === space &&
            session.metadata.order === id &&
            session.client_reference_id === id,
        );
        await tx.$executeRaw`UPDATE integration.operation SET session=${session.id} WHERE business=${b}`;
        return {
          business: b,
          redirect: session.status === "open" ? hosted(session.url) : null,
        };
      }
      check(
        m.subscription &&
          m.subscription === a.sub &&
          a.projection.end > Number(a.stamp),
      );
      const data = await api.read(m.subscription);
      bound(a, m, data, m.subscription);
      if (data.metadata.order !== id) {
        check(
          data.metadata.order === a.projection.order ||
            (q.change === "cancel" &&
              a.projection.pending &&
              data.schedule === m.schedule),
        );
        check(data.schedule === m.schedule || q.change === "next");
        const first = match(
          data,
          lines(a.catalog, a.projection.current, config().prices),
        );
        check(first.current_period_end * 1000 === a.projection.end);
        if (q.change === "next") {
          const schedule = await api.defer(data, space, id, items);
          await tx.$executeRaw`UPDATE integration.merchant SET schedule=${schedule} WHERE business=${b}`;
        } else
          await api.update(data, id, q.change, items, q.starts, q.nowCents);
      }
      return { business: b, redirect: null };
    });
  } catch {
    await db((tx) => observe(tx, b, "STRIPE", "REVIEW"));
    throw Error("Billing confirmation pending");
  }
}
export async function hostedPortal(key: Login, raw: unknown) {
  const t = target.extend({ code: z.string().min(6).max(64) }).parse(raw);
  return db(async (tx) => {
    const { a } = await owner(tx, key, t, t.code);
    const m = await binding(tx, a.business);
    check(m);
    return (await processor()).portal(m.customer, workspace(a));
  });
}
