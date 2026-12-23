import { scoped } from "@/lib/service-db";
import { billingEnabled, signingKey } from "./boundary";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { digest, type Login, type Tx } from "@/modules/identity/account";
import { event } from "@/modules/identity/scope";
import { principal, transaction } from "@/modules/onboarding/access";
import { requireAccess as check } from "@/modules/identity/boundary";
import {
  access,
  action,
  catalog,
  priceChange,
  type State,
  type Catalog,
  type Quote,
  type Action,
} from "./policy";

export type Account = {
  business: string;
  draft: string;
  customer: string;
  virtual?: boolean;
  original_trial: bigint;
  stamp: bigint;
  deadline: bigint;
  promo: number;
  catalog: Catalog;
  projection: State;
  sub: string | null;
};
export type Intent = {
  id: string;
  business: string;
  actor: string;
  revision: number;
  session_hash: string;
  base: number;
  quote: Quote;
  action: Action;
  status: string;
  expires: bigint;
};
export function isolated() {
  check(billingEnabled());
}
// Reuse the Phase 6 database and pin checks before touching any fixture.
export function db<T>(work: (tx: Tx) => Promise<T>) {
  isolated();
  return transaction(async (tx) => {
    await requireBillingPolicies(tx);
    return work(tx);
  }, scoped("payer"));
}
export async function requireBillingPolicies(tx: Tx) {
  isolated();
  const [row] = await tx.$queryRaw<{ ok: boolean }[]>`SELECT
 EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='Station' AND policyname='subscription_station')
 AND EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='GcafWork' AND policyname='subscription_work')
 AND EXISTS(SELECT 1 FROM public."SubscriptionLegacy" WHERE business='quick-pass' AND entitlement='INTERNAL') AS ok`;
  check(row?.ok);
}
export async function lock(tx: Tx, b: string) {
  const [a] = await tx.$queryRaw<
    Account[]
  >`SELECT * FROM public."SubscriptionAccount" WHERE business=${b} FOR UPDATE`;
  check(a && b !== "quick-pass" && b.startsWith("trial-"));
  if (process.env.QP_SUBSCRIPTIONS !== "stripe-test") {
    const [bound] = await tx.$queryRaw<
      unknown[]
    >`SELECT 1 FROM integration.merchant WHERE business=${b} UNION ALL SELECT 1 FROM integration.operation WHERE business=${b}`;
    check(!bound);
  }
  const [d] = await tx.$queryRaw<
    { business: string }[]
  >`SELECT business FROM "EnrollmentDraft"
  WHERE id=${a.draft}::uuid AND business=${b} AND mode='TRIAL' AND state IN ('ACTIVE','EXPIRED') FOR UPDATE`;
  check(d);
  await tx.$queryRaw`SELECT id FROM "Business" WHERE id=${b} FOR UPDATE`;
  a.catalog = catalog.parse(a.catalog);
  a.virtual = a.stamp !== 0n;
  if (!a.virtual) a.stamp = BigInt(Date.now());
  return a;
}

export async function verifiedSites(tx: Tx, business: string, draft: string) {
  return tx.$queryRaw<
    {
      id: string;
      name: string;
      slot: number;
      active: boolean;
      paused: boolean;
    }[]
  >`
 SELECT s.id,s.name,c.slot,s.active,p.site IS NOT NULL AS paused FROM "Station" s JOIN "EnrollmentClaim" c
 ON c.fingerprint=s."stationHash" AND c.draft=${draft}::uuid AND c.state='BOUND'
 LEFT JOIN public."SubscriptionPause" p ON p.site=s.id AND p.business=s."businessId"
 WHERE s."businessId"=${business} AND s."registeredNumber" ORDER BY c.slot`;
}

// Operator-only initialization after successful Phase 6 activation. There is
// no caller-supplied customer ID, no charge and no new application workspace.
export function attach(draft: string, book: Catalog, promo = 0) {
  return db((tx) => bindTrial(tx, draft, book, promo));
}
export async function bindTrial(
  tx: Tx,
  draft: string,
  book: Catalog,
  promo: number,
) {
  await requireBillingPolicies(tx);
  const checked = catalog.parse(book);
  const d = await tx.enrollmentDraft.findUniqueOrThrow({
    where: { id: draft },
  });
  check(
    d.mode === "TRIAL" &&
      d.state === "ACTIVE" &&
      d.expires &&
      d.activated &&
      d.business.startsWith("trial-"),
  );
  const b = d.business;
  const [primary] = await verifiedSites(tx, b, draft);
  check(primary?.slot === 0 && primary.active);
  const initial: State = {
    revision: 0,
    status: "trial",
    current: {
      tier: "Professional",
      interval: "monthly",
      sites: [primary.id],
    },
    start: d.activated.getTime(),
    end: d.expires.getTime(),
    anchor: d.activated.getUTCDate(),
    pending: null,
    subscription: null,
    order: null,
    invoice: null,
  };
  const customer = "cus_fixture_" + randomUUID();
  const inserted = await tx.$executeRaw`INSERT INTO public."SubscriptionAccount"
 (business,draft,customer,original_trial,stamp,deadline,promo,catalog,projection)
 VALUES(${b},${draft}::uuid,${customer},${initial.end},${process.env.NODE_ENV === "test" && process.env.QP_BILLING_CLOCK === "fixed" ? BigInt(Date.now()) : 0n},${initial.end},${promo},${JSON.stringify(checked)}::jsonb,${JSON.stringify(initial)}::jsonb) ON CONFLICT(business) DO NOTHING`;
  if (inserted) {
    await tx.$executeRaw`INSERT INTO public."SubscriptionRemote"(customer,snapshot) VALUES(${customer},${JSON.stringify(initial)}::jsonb)`;
    await tx.$executeRaw`INSERT INTO public."SubscriptionHistory"(business,revision,state) VALUES(${b},0,${JSON.stringify(initial)}::jsonb)`;
  }
  return (await lock(tx, b)).business;
}

export const target = z.strictObject({
  member: z.string().min(1),
  nonce: z.uuid(),
  revision: z.int().positive(),
});
export type Target = z.infer<typeof target>;
export async function owner(tx: Tx, key: Login, t: Target, code?: string) {
  const { login } = await principal(tx, key);
  check(login.nonce === t.nonce);
  const member = await tx.accessMember.findFirstOrThrow({
    where: {
      id: t.member,
      subject: key.subject,
      role: "OWNER",
      state: "ACTIVE",
      revision: t.revision,
    },
  });
  const a = await lock(tx, member.businessId);
  const [valid] = await tx.$queryRaw<
    { ok: boolean }[]
  >`SELECT true AS ok FROM "AccessMember" m
  WHERE id=${member.id} AND state='ACTIVE' AND role='OWNER' AND revision=${t.revision}
  AND EXISTS(SELECT FROM "Business" b WHERE b.id=m."businessId" AND b."ownershipVerifiedAt" IS NOT NULL) AND NOT EXISTS(SELECT FROM "AccessAuthority" h WHERE h."memberId"=m.id AND h."expiresAt"<=clock_timestamp() AT TIME ZONE 'UTC') FOR SHARE`;
  check(valid?.ok);
  if (code !== undefined) {
    check(code.length >= 6 && code.length <= 64);
    await principal(tx, key, code);
  }
  return { a, member };
}

const desired = target.extend({ action });
function signature(a: Account, t: Target, change: Action, at: number) {
  return createHmac("sha256", signingKey())
    .update(
      JSON.stringify([
        "quote",
        a.business,
        t.nonce,
        t.member,
        t.revision,
        a.projection.revision,
        change,
        at,
      ]),
    )
    .digest("hex");
}
function quote(a: Account, change: Action, at: number) {
  return priceChange(a.catalog, a.projection, change, at, a.promo);
}
export async function validateSites(tx: Tx, a: Account, change: Action) {
  if (change.kind !== "choose") return;
  const sites = await verifiedSites(tx, a.business, a.draft);
  for (const id of change.selection.sites)
    check(sites.some((s) => s.id === id && (s.active || s.paused)));
}
export async function preview(key: Login, raw: unknown) {
  const t = desired.parse(raw);
  return db(async (tx) => {
    const { a } = await owner(tx, key, t);
    await validateSites(tx, a, t.action);
    const at = Number(a.stamp);
    return {
      revision: a.projection.revision,
      at,
      proof: signature(a, t, t.action, at),
      quote: quote(a, t.action, at),
    };
  });
}

const order = desired.extend({
  request: z.uuid(),
  code: z.string().min(6).max(64),
  confirm: z.literal(true),
  offer: z.strictObject({
    at: z.int(),
    proof: z.string().length(64),
    revision: z.int(),
    quote: z.record(z.string(), z.union([z.string(), z.number()])),
  }),
});
export async function reserve(key: Login, raw: unknown) {
  const v = order.parse(raw);
  return db(async (tx) => {
    const { a, member } = await owner(tx, key, v);
    const b = a.business;
    const [prior] = await tx.$queryRaw<
      (Intent & { same: boolean })[]
    >`SELECT *,action=${JSON.stringify(v.action)}::jsonb AND quote=${JSON.stringify(v.offer.quote)}::jsonb AS same FROM public."SubscriptionIntent" WHERE business=${b} AND request=${v.request}::uuid`;
    if (prior) {
      check(
        prior.same &&
          prior.actor === member.id &&
          prior.revision === member.revision &&
          prior.session_hash === digest(key.sessionId) &&
          prior.base === v.offer.revision,
      );
      return prior.id;
    }
    await validateSites(tx, a, v.action);
    const at = v.offer.at;
    check(
      at <= Number(a.stamp) &&
        Number(a.stamp) - at < 300000 &&
        signature(a, v, v.action, at) === v.offer.proof,
    );
    const q = quote(a, v.action, at);
    check(q.change === "start" || Number(a.stamp) < a.projection.end);
    const [valid] = await tx.$queryRaw<
      { ok: boolean }[]
    >`SELECT ${JSON.stringify(v.offer.quote)}::jsonb=${JSON.stringify(q)}::jsonb AS ok`;
    check(valid.ok && v.offer.revision === a.projection.revision);
    // Never supersede an uncertain remote outcome on local timeout.
    const [remote] = await tx.$queryRaw<
      { version: number }[]
    >`SELECT (snapshot->>'revision')::int AS version FROM public."SubscriptionRemote" WHERE customer=${a.customer}`;
    check(remote.version === a.projection.revision);
    const [inFlight] = await tx.$queryRaw<
      unknown[]
    >`SELECT 1 FROM integration.operation WHERE business=${b}`;
    check(!inFlight);
    await tx.$executeRaw`UPDATE public."SubscriptionIntent" SET status='EXPIRED' WHERE business=${b} AND status='OPEN' AND expires<=${a.stamp}`;
    const [busy] = await tx.$queryRaw<
      unknown[]
    >`SELECT 1 FROM public."SubscriptionIntent" WHERE business=${b} AND status='OPEN'`;
    check(!busy);
    await principal(tx, key, v.code);
    const id = randomUUID();
    await tx.$executeRaw`INSERT INTO public."SubscriptionIntent"(id,business,actor,revision,session_hash,nonce,request,base,action,quote,expires,status)
 VALUES(${id}::uuid,${b},${member.id},${member.revision},${digest(key.sessionId)},${v.nonce},${v.request}::uuid,${v.offer.revision},${JSON.stringify(v.action)}::jsonb,${JSON.stringify(q)}::jsonb,${a.stamp + 1800000n},'OPEN')`;
    await event(tx, member, "BILLING_APPROVE", id);
    return id;
  });
}

// A one-use local surrogate for a hosted, customer-scoped portal URL.
export async function portal(key: Login, raw: unknown) {
  const t = target.extend({ code: z.string().min(6).max(64) }).parse(raw);
  return db(async (tx) => {
    const { a, member } = await owner(tx, key, t, t.code);
    const token = randomBytes(32).toString("hex");
    await tx.$executeRaw`INSERT INTO public."SubscriptionPortal"(digest,business,actor,revision,session_hash,valid_until)
 VALUES(${digest(token)},${a.business},${t.member},${t.revision},${digest(key.sessionId)},clock_timestamp()+interval '5 minutes')`;
    await event(tx, member, "BILLING_PORTAL");
    return token;
  });
}
export async function visit(key: Login, raw: unknown) {
  const t = target
    .extend({
      token: z.string().length(64),
      method: z.enum(["decline", "ready"]).optional(),
    })
    .parse(raw);
  return db(async (tx) => {
    const { a } = await owner(tx, key, t);
    check(
      (await tx.$executeRaw`UPDATE public."SubscriptionPortal" SET used=clock_timestamp()
 WHERE digest=${digest(t.token)} AND business=${a.business} AND actor=${t.member} AND revision=${t.revision}
 AND session_hash=${digest(key.sessionId)} AND valid_until>clock_timestamp() AND used IS NULL`) ===
        1,
    );
    if (t.method) {
      await tx.subscriptionRemote.update({
        where: { customer: a.customer },
        data: { method: t.method },
      });
      await tx.accessEvent.create({
        data: {
          actorId: t.member,
          businessId: a.business,
          revision: t.revision,
          action: "SYNTHETIC_METHOD_CHANGED",
        },
      });
    }
    await tx.$queryRaw`SELECT set_config('qp.payer',${a.business},true)`;
    await tx.$executeRawUnsafe("SET LOCAL ROLE qp_subscription");
    const rows = await tx.$queryRaw<
      Pick<Account, "projection" | "business">[]
    >`SELECT business,projection FROM public."SubscriptionAccount"`;
    check(rows.length === 1 && rows[0].business === a.business);
    return {
      subscription: rows[0].projection,
      access: access(a.catalog, a.projection, Number(a.stamp)),
    };
  });
}
