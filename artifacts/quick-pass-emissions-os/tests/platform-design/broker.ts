import { z } from "zod";
import type { Login, Tx } from "@/modules/identity/account";
import { principal } from "@/modules/onboarding/access";
import { proof, decision } from "@/modules/onboarding/contract";
import { adjudicate } from "@/modules/onboarding/wizard";
import { resolve } from "@/modules/identity/scope";
import { db, lock } from "@/modules/subscription/broker";
import {
  audit,
  catalog,
  tier,
  type Catalog,
} from "@/modules/subscription/policy";
import { check, requireTrial } from "../identity-design/principal";
import {
  snapshot,
  monitoring,
  type Probe,
  type Signals,
  type Contract,
} from "./metrics";

export const pages = [
  "Overview",
  "Customers",
  "Onboarding & Station Verification",
  "Subscriptions",
  "Plans & Pricing",
  "Platform Activity",
  "Integration Health",
  "Support",
  "Security & Audit",
] as const;
const [
  overview,
  customers,
  claims,
  subscriptions,
  pricing,
  activity,
  health,
  support,
  security,
] = pages;
type Page = (typeof pages)[number];
export const rights = {
  Director: pages,
  Trust: [customers, claims],
  Revenue: [overview, subscriptions, pricing],
  Operations: [activity, health],
  Support: [support],
  Audit: [activity, security],
} satisfies Record<string, readonly Page[]>;
export type Duty = keyof typeof rights;
export type Release = {
  version: number;
  effective: Date;
  terms: Catalog;
  days: number;
  promo: number;
};
export const initial: Release = {
  version: 1,
  effective: new Date(0),
  terms: audit,
  days: 14,
  promo: 0,
};
export function effective(releases: Release[], at: Date) {
  const r = releases
    .filter((x) => x.effective <= at)
    .sort((a, b) => b.version - a.version)[0];
  check(r);
  return r;
}

function drill<T>(work: (tx: Tx) => Promise<T>) {
  requireTrial();
  check(process.env.RUN_PLATFORM_TRIAL === "1");
  return db(work);
}
async function operator(tx: Tx, key: Login, page: Page, code?: string) {
  const { login, home } = await principal(tx, key, code, true);
  check(
    home === "control" &&
      !login.memberId &&
      login.verifiedAt.getTime() > Date.now() - 900000,
  );
  const [grant] = await tx.$queryRaw<
    { duty: Duty }[]
  >`SELECT duty FROM platform_trial.operator o
 WHERE subject=${key.subject} AND active AND NOT EXISTS (SELECT FROM "AccessMember" m WHERE m.subject=o.subject) FOR SHARE`;
  check(grant && (rights[grant.duty] as readonly Page[]).includes(page));
  return grant.duty;
}
async function record(
  tx: Tx,
  key: Login,
  action: string,
  target: string,
  reason: string,
) {
  await tx.$executeRaw`INSERT INTO platform_trial.event(actor,action,target,reason) VALUES (${key.subject},${action},${target},${reason})`;
}
export async function reporting(tx: Tx) {
  await tx.$executeRaw`SET LOCAL ROLE qp_platform`;
}

type Directory = {
  id: string;
  name: string;
  owners: string[];
  held: boolean;
  revision: number;
  limited: Date | null;
  expires: Date;
  state: string;
};
type Claim = {
  id: string;
  name: string;
  label: string;
  state: string;
  stage: string;
  expires: Date;
  attested: boolean;
};
type Event = {
  seq: bigint;
  at: Date;
  action: string;
  actor: string;
  target: string;
  reason: string;
};
type Ticket = { id: string; expires: Date; closed: Date | null };
export function read(key: Login, requested: unknown, probe?: Probe) {
  const page = z.enum(pages).parse(requested);
  return drill(async (tx) => {
    const duty = await operator(tx, key, page);
    await record(tx, key, "OPEN", page, duty);
    const frame = { duty, nav: rights[duty] as readonly Page[] };
    if (page === support) {
      const tickets = await tx.$queryRaw<
        Ticket[]
      >`SELECT id,expires,closed FROM platform_trial.ticket WHERE agent=${key.subject} ORDER BY expires DESC LIMIT 50`;
      return { ...frame, page, tickets } as const;
    }
    await reporting(tx);
    if (page === security || page === activity) {
      const events = await tx.$queryRaw<
        Event[]
      >`SELECT * FROM platform_trial.event WHERE ${page === security} OR action<>'OPEN' ORDER BY seq DESC LIMIT 50`;
      return { ...frame, page, events } as const;
    }
    if (page === pricing) {
      const plans = await tx.$queryRaw<
        Release[]
      >`SELECT * FROM platform_trial.release ORDER BY version DESC`;
      return { ...frame, page, plans } as const;
    }
    if (page === claims) {
      const requests = await tx.$queryRaw<
        Claim[]
      >`SELECT * FROM platform_trial.claims ORDER BY expires LIMIT 50`;
      return { ...frame, page, requests } as const;
    }
    if (page === health) {
      const [s] = await tx.$queryRaw<
        Signals[]
      >`SELECT * FROM platform_trial.signals`;
      return {
        ...frame,
        page,
        services: monitoring(s, s.drift, probe),
      } as const;
    }
    const contracts = await tx.$queryRaw<
      Contract[]
    >`SELECT * FROM platform_trial.contracts ORDER BY activated`;
    if (page === customers) {
      const directory = await tx.$queryRaw<
        Directory[]
      >`SELECT * FROM platform_trial.directory ORDER BY name`;
      return {
        ...frame,
        page,
        accounts: directory.map((d) => {
          const c = contracts.find((x) => x.business === d.id);
          return {
            ...d,
            status: c?.status ?? "unlinked",
            locations: c?.locations ?? 0,
            seats: c?.seats ?? 0,
            tier: c?.tier,
          };
        }),
      } as const;
    }
    if (page === subscriptions)
      return {
        ...frame,
        page,
        agreements: contracts.map((c) => ({
          business: c.business,
          version: c.book.version,
          plan: c.tier,
          status: c.status,
          cadence: c.cadence,
          seats: c.seats,
          locations: c.locations,
          matched: c.matched,
        })),
      } as const;
    const summary = snapshot(contracts);
    const [signals] = await tx.$queryRaw<
      Signals[]
    >`SELECT * FROM platform_trial.signals`;
    const services = monitoring(signals, summary.review, probe);

    return {
      ...frame,
      page,
      summary,
      services,
      pending: signals.pending,
      setup: signals.setup,
    } as const;
  });
}
export type View = Awaited<ReturnType<typeof read>>;

const change = z.strictObject({
  business: z.string().regex(/^trial-[a-f0-9-]{36}$/),
  revision: z.int().nonnegative(),
  action: z.enum(["SUSPEND", "REINSTATE", "LIMIT_PERFORMANCE"]),
  reason: z.enum(["OWNER_REQUEST", "INCIDENT", "RESOLVED"]),
  code: proof,
});
export function control(key: Login, raw: unknown) {
  const v = change.parse(raw);
  return drill(async (tx) => {
    await operator(tx, key, customers, v.code);
    const a = await lock(tx, v.business);
    await tx.$executeRaw`INSERT INTO platform_trial.control(business) VALUES(${v.business}) ON CONFLICT DO NOTHING`;
    const [row] = await tx.$queryRaw<
      { suspended: boolean; revision: number; limited: boolean }[]
    >`SELECT suspended,revision,pause_performance_until>clock_timestamp() AS limited
  FROM platform_trial.control WHERE business=${v.business} FOR UPDATE`;
    check(row.revision === v.revision);
    if (v.action === "LIMIT_PERFORMANCE") {
      check(
        !row.suspended &&
          !row.limited &&
          v.reason === "INCIDENT" &&
          a.catalog.plans[a.projection.current.tier].advanced,
      );
      await tx.$executeRaw`UPDATE platform_trial.control SET revision=revision+1,pause_performance_until=clock_timestamp()+interval '1 hour' WHERE business=${v.business}`;
    } else {
      const hold = v.action === "SUSPEND";
      check(row.suspended !== hold && (v.reason === "RESOLVED") !== hold);
      await tx.$executeRaw`UPDATE platform_trial.control SET revision=revision+1,suspended=${hold} WHERE business=${v.business}`;
    }
    await record(tx, key, v.action, v.business, v.reason);
  });
}
export async function review(key: Login, raw: unknown) {
  const v = decision.parse(raw);
  await drill((tx) => operator(tx, key, claims));
  await adjudicate(key, v);
}

const revision = z.strictObject({
  prior: z.int().positive(),
  plan: tier,
  effective: z.date(),
  code: proof,
  days: z.int().min(1).max(90),
  promo: z.int().min(0).max(90),
  grace: z.int().min(0).max(30),
  monthly: z.int(),
  annual: z.int(),
  extraMonthly: z.int(),
  extraAnnual: z.int(),
  included: z.int(),
  advanced: z.boolean(),
});
export function publish(key: Login, raw: unknown) {
  const v = revision.parse(raw);
  return drill(async (tx) => {
    await operator(tx, key, pricing, v.code);
    await tx.$executeRaw`LOCK TABLE platform_trial.release IN SHARE ROW EXCLUSIVE MODE`;
    const [r] = await tx.$queryRaw<
      Release[]
    >`SELECT * FROM platform_trial.release ORDER BY version DESC LIMIT 1`;
    check(
      r.version === v.prior &&
        v.effective > r.effective &&
        +v.effective > Date.now() + 60000,
    );
    const version = r.version + 1;
    const book = r.terms;
    book.version = "preview-" + version;
    book.graceDays = v.grace;
    const { monthly, annual, extraMonthly, extraAnnual, included, advanced } =
      v;
    Object.assign(book.plans[v.plan], {
      monthly,
      annual,
      extraMonthly,
      extraAnnual,
      included,
      advanced,
    });
    await tx.$executeRaw`INSERT INTO platform_trial.release VALUES(${version},${v.effective},${JSON.stringify(catalog.parse(book))}::jsonb,${v.days},${v.promo})`;
    await record(tx, key, "PUBLISH", book.version, v.plan);
  });
}

// Customer-side consent uses the selected, signed OWNER workspace. Neither
// a business id nor a requested data set is accepted from support.
export function consent(key: Login, raw: unknown) {
  const v = z
    .strictObject({
      nonce: z.uuid(),
      agent: z.uuid(),
      code: proof,
      scope: z.literal("SETUP_CHECKLIST"),
    })
    .parse(raw);
  return drill(async (tx) => {
    const { login: l } = await principal(tx, key, v.code);
    check(l.nonce === v.nonce && l.memberId && l.revision && l.stationId);
    const { m } = await resolve(
      tx,
      key.subject,
      l.memberId,
      l.stationId,
      l.revision,
    );
    check(m.role === "OWNER" && m.businessId.startsWith("trial-"));
    const expired = await tx.$queryRaw<
      { id: string }[]
    >`UPDATE platform_trial.ticket SET closed=clock_timestamp()
    WHERE agent=${v.agent} AND business=${m.businessId} AND closed IS NULL AND expires<=clock_timestamp() RETURNING id`;
    for (const old of expired)
      await record(tx, key, "EXPIRED", old.id, "SETUP_CHECKLIST");
    const [ticket] = await tx.$queryRaw<
      { id: string }[]
    >`INSERT INTO platform_trial.ticket(business,member,revision,site,agent,expires)
   SELECT ${m.businessId},${m.id},${m.revision},${l.stationId},subject,clock_timestamp()+interval '15 minutes'
   FROM platform_trial.operator WHERE subject=${v.agent} AND active AND duty IN ('Support','Director') RETURNING id`;
    check(ticket);
    await record(tx, key, "CONSENT", ticket.id, v.scope);
    return ticket.id;
  });
}
export function diagnose(key: Login, raw: unknown) {
  const v = z.strictObject({ id: z.uuid(), code: proof }).parse(raw);
  return drill(async (tx) => {
    await operator(tx, key, support, v.code);
    const [t] = await tx.$queryRaw<
      {
        member: string;
        subject: string;
        site: string;
        revision: number;
        business: string;
      }[]
    >`
   SELECT t.member,t.site,t.business,t.revision,m.subject FROM platform_trial.ticket t JOIN public."AccessMember" m ON m.id=t.member
   WHERE t.id=${v.id}::uuid AND t.agent=${key.subject} AND t.closed IS NULL AND m.role='OWNER' FOR UPDATE OF t`;
    check(t);
    const { m } = await resolve(tx, t.subject, t.member, t.site, t.revision);
    check(m.role === "OWNER" && m.businessId === t.business);
    const [result] = await tx.$queryRaw<
      { missing: string[] }[]
    >`SELECT ARRAY(SELECT area FROM unnest(ARRAY['staff','payroll','billing','certificates']) area
   WHERE NOT public.qp_setup_ready(business,area)) AS missing FROM platform_trial.ticket
   WHERE id=${v.id}::uuid AND expires>clock_timestamp()`;
    check(result);
    await record(tx, key, "DIAGNOSE", v.id, "SETUP_CHECKLIST");
    return result.missing;
  });
}
export function close(key: Login, raw: unknown, owner = false) {
  const v = z.strictObject({ id: z.uuid(), code: proof }).parse(raw);
  return drill(async (tx) => {
    if (owner) await principal(tx, key, v.code);
    else await operator(tx, key, support, v.code);
    check(
      (await tx.$executeRaw`UPDATE platform_trial.ticket t SET closed=clock_timestamp()
   WHERE t.id=${v.id}::uuid AND closed IS NULL AND CASE WHEN ${owner}
    THEN EXISTS(SELECT FROM public."AccessMember" m WHERE m.id=t.member AND m.subject=${key.subject})
    ELSE t.agent=${key.subject} END`) === 1,
    );
    await record(tx, key, owner ? "REVOKE" : "CLOSE", v.id, "SETUP_CHECKLIST");
  });
}
