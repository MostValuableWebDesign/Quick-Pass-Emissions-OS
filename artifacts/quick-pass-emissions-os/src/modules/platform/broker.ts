import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireAccess as check } from "@/modules/identity/boundary";
import { decision, proof } from "@/modules/onboarding/contract";
import { catalog, tier } from "@/modules/subscription/policy";
import { BUSINESS_FEATURE_KEYS } from "@/modules/configuration/features";
import { run, event, invite, address, duty } from "./accounts";
import { snapshot, type Contract } from "./metrics";
import { healthReport } from "./monitor";
import {
  rights,
  claims,
  security,
  activity,
  subscriptions,
  pricing,
  health,
  support,
  customers,
  type Page,
  type Release,
  type Duty,
} from "./policy";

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
  seq: string;
  at: Date;
  action: string;
  actor: string;
  target: string;
  reason: string;
};
type Ticket = { id: string; purpose: string; expires: Date; state: string };
type Proposal = {
  id: string;
  author: string;
  kind: string;
  payload: Record<string, unknown>;
  expires: Date;
};
type Person = {
  id: string;
  email: string;
  duty: Duty;
  active: boolean;
  revoked: Date | null;
};
const reference = z.string().regex(/^trial-[a-f0-9-]{36}$/);
export function read(token: string, requested?: Page) {
  return run(token, requested, undefined, async (tx, o) => {
    const nav: readonly Page[] = rights[o.duty];
    const page = requested ?? nav[0];
    const frame = { duty: o.duty, nav, subject: o.id };
    const load = async () => {
      if (page === support) {
        await tx.query("SELECT platform.expire_cases()");
        const tickets = (
          await tx.query<Ticket>(
            "SELECT * FROM platform.assigned ORDER BY created DESC LIMIT 50",
          )
        ).rows;
        return { ...frame, page, tickets } as const;
      }
      if (page === security || page === activity) {
        const events = (
          await tx.query<Event>(
            page === security
              ? "SELECT * FROM platform.event ORDER BY at DESC LIMIT 50"
              : "SELECT * FROM platform.activity ORDER BY at DESC LIMIT 50",
          )
        ).rows;
        const staff =
          page === security
            ? (
                await tx.query<Person>(
                  "SELECT * FROM platform.roster ORDER BY email",
                )
              ).rows
            : [];
        const pending =
          page === security && o.duty === "Director"
            ? (
                await tx.query<Proposal>(
                  "SELECT * FROM platform.proposal WHERE decided IS NULL AND expires>clock_timestamp() ORDER BY expires",
                )
              ).rows
            : [];
        return { ...frame, page, events, staff, pending } as const;
      }
      if (page === pricing) {
        const plans = (
          await tx.query<Release>(
            "SELECT * FROM platform.release ORDER BY version DESC",
          )
        ).rows;
        return { ...frame, page, plans } as const;
      }
      if (page === claims) {
        const requests = (
          await tx.query<Claim>(
            "SELECT * FROM platform.claims ORDER BY state='VERIFIED' DESC,expires LIMIT 50",
          )
        ).rows;
        const drafts = (
          await tx.query<{
            id: string;
            name: string | null;
            completed: number;
            mode: string;
          }>(
            "SELECT id,name,completed,mode FROM platform.enrollment ORDER BY created LIMIT 50",
          )
        ).rows;
        return { ...frame, page, requests, drafts } as const;
      }
      if (page === health)
        return { ...frame, page, ...(await healthReport(tx)) } as const;
      const contracts = (
        await tx.query<
          Contract & {
            deadline: string;
            request: { days: number; reason: string } | null;
          }
        >("SELECT * FROM platform.contracts ORDER BY activated")
      ).rows;
      if (page === customers) {
        const directory = (
          await tx.query<Directory>(
            "SELECT * FROM platform.directory ORDER BY name",
          )
        ).rows;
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
              advanced: c?.book.plans[c.tier].advanced,
            };
          }),
        } as const;
      }
      const unlinked = (
        await tx.query<{ business: string }>(
          "SELECT business FROM platform.unlinked ORDER BY business",
        )
      ).rows.map((r) => r.business);
      if (page === subscriptions)
        return {
          ...frame,
          page,
          unlinked,
          agreements: contracts.map((c) => ({
            business: c.business,
            version: c.book.version,
            plan: c.tier,
            status: c.status,
            cadence: c.cadence,
            seats: c.seats,
            locations: c.locations,
            matched: c.matched,
            deadline: c.deadline,
            request: c.request,
            current: c.current,
          })),
        } as const;
      return {
        ...frame,
        page,
        unlinked: unlinked.length,
        summary: snapshot(contracts),
        ...(await healthReport(tx)),
      } as const;
    };
    const view = await load();
    await event(tx, o.id, "OPEN", page, o.duty);
    return view;
  });
}
export type View = Awaited<ReturnType<typeof read>>;

const revision = z.strictObject({
  prior: z.coerce.number().int().positive(),
  plan: tier,
  effective: z.iso.datetime(),
  days: z.coerce.number().int().min(1).max(90),
  promo: z.coerce.number().int().min(0).max(90),
  grace: z.coerce.number().int().min(0).max(30),
  monthly: z.coerce.number().int(),
  annual: z.coerce.number().int(),
  extraMonthly: z.coerce.number().int(),
  extraAnnual: z.coerce.number().int(),
  included: z.coerce.number().int(),
  advanced: z.boolean(),
  features: z
    .array(z.enum(BUSINESS_FEATURE_KEYS))
    .refine((a) => new Set(a).size === a.length),
});
const invitation = z.strictObject({ email: address, role: duty });
function revise(old: Release, value: unknown) {
  const v = revision.parse(value);
  const when = new Date(v.effective);
  check(v.prior === old.version && when > old.effective && +when > Date.now());
  const book = structuredClone(old.terms);
  book.version = "isolated-" + (old.version + 1);
  book.graceDays = v.grace;
  const {
    monthly,
    annual,
    extraMonthly,
    extraAnnual,
    included,
    advanced,
    features,
  } = v;
  Object.assign(book.plans[v.plan], {
    monthly,
    annual,
    extraMonthly,
    extraAnnual,
    included,
    advanced,
    features,
  });
  return {
    terms: catalog.parse(book),
    effective: when,
    days: v.days,
    promo: v.promo,
    version: old.version + 1,
  };
}
export function propose(
  token: string,
  kind: "PRICE" | "INVITE",
  raw: unknown,
  code: string,
) {
  const v = kind === "PRICE" ? revision.parse(raw) : invitation.parse(raw);
  return run(
    token,
    kind === "PRICE" ? pricing : security,
    proof.parse(code),
    async (tx, o) => {
      if (kind === "INVITE") check(o.duty === "Director");
      else
        revise(
          (
            await tx.query<Release>(
              "SELECT * FROM platform.release ORDER BY version DESC LIMIT 1",
            )
          ).rows[0],
          v,
        );
      const p = { id: randomUUID() };
      await tx.query(
        "INSERT INTO platform.proposal(id,author,kind,payload,expires) VALUES ($1,$2,$3,$4,clock_timestamp()+interval '24 hours')",
        [p.id, o.id, kind, v],
      );
      await event(tx, o.id, "PROPOSE", p.id, kind);
      return String(p.id);
    },
  );
}
export function decide(
  token: string,
  id: string,
  approve: boolean,
  code: string,
) {
  return run(token, security, proof.parse(code), async (tx, o) => {
    check(o.duty === "Director");
    const {
      rows: [p],
    } = await tx.query<Proposal>(
      `UPDATE platform.proposal SET approver=$1,decided=clock_timestamp()
   WHERE id=$2 AND author<>$1 AND decided IS NULL AND expires>clock_timestamp() RETURNING *`,
      [o.id, z.uuid().parse(id)],
    );
    check(p);
    if (approve) {
      // Use an independent row lock on the proposer. A revoked operator cannot
      // leave an executable grant or pricing change behind.
      await tx.query("SET LOCAL ROLE qp_operator_auth");
      check(
        (
          await tx.query(
            "SELECT id FROM platform.operator WHERE id=$1 AND active FOR SHARE",
            [p.author],
          )
        ).rowCount,
      );
      await tx.query("SET LOCAL ROLE qp_operator_director");
      if (p.kind === "PRICE") {
        await tx.query("SELECT pg_advisory_xact_lock(832008)");
        const r = revise(
          (
            await tx.query<Release>(
              "SELECT * FROM platform.release ORDER BY version DESC LIMIT 1",
            )
          ).rows[0],
          p.payload,
        );
        check(
          (
            await tx.query(
              "INSERT INTO platform.release SELECT $1,$2,$3,$4,$5,$6 WHERE $2::timestamptz>clock_timestamp()",
              [r.version, r.effective, r.terms, r.days, r.promo, id],
            )
          ).rowCount === 1,
        );
      } else {
        const v = invitation.parse(p.payload);
        const subject = await invite(tx, v.email, v.role);
        await event(tx, o.id, "INVITE", subject, v.role);
      }
    }
    await event(tx, o.id, approve ? "APPROVE" : "REFUSE", id, p.kind);
  });
}
export function change(token: string, raw: unknown) {
  const v = z
    .strictObject({
      business: reference,
      revision: z.coerce.number().int().nonnegative(),
      action: z.enum(["SUSPEND", "REINSTATE", "LIMIT_PERFORMANCE"]),
      reason: z.enum(["OWNER_REQUEST", "INCIDENT", "RESOLVED"]),
      minutes: z.coerce.number().int().min(1).max(1440).default(60),
      code: proof,
    })
    .parse(raw);
  return run(token, customers, v.code, async (tx) => {
    await tx.query("SELECT platform.change($1,$2,$3,$4,$5)", [
      v.business,
      v.revision,
      v.action,
      v.reason,
      v.minutes,
    ]);
  });
}
export function review(token: string, raw: unknown) {
  const v = decision.parse(raw);
  return run(token, claims, v.code, async (tx) => {
    await tx.query("SELECT platform.review($1,$2,$3,$4)", [
      v.claim,
      v.evidence,
      v.number,
      v.approve,
    ]);
  });
}
export function extend(token: string, raw: unknown) {
  const v = z
    .strictObject({
      business: reference,
      deadline: z.string().regex(/^\d{13}$/),
      days: z.coerce.number().int().min(1).max(90),
      code: proof,
    })
    .parse(raw);
  return run(token, subscriptions, v.code, async (tx) => {
    await tx.query("SELECT platform.extend_trial($1,$2,$3)", [
      v.business,
      v.deadline,
      v.days,
    ]);
  });
}
export function ticket(token: string, raw: unknown) {
  const v = z
    .strictObject({
      id: z.string(),
      task: z.enum(["REQUEST", "CHECK", "CLOSE"]),
      purpose: z.enum(["ACTIVATION", "MISSING_FEATURE"]).optional(),
      code: proof,
    })
    .parse(raw);
  const id = (v.task === "REQUEST" ? reference : z.uuid()).parse(v.id);
  return run(
    token,
    support,
    v.code,
    async (tx) =>
      (
        await tx.query<{ missing: string[] | null }>(
          "SELECT platform.support($1,$2,$3) AS missing",
          [v.task, id, v.purpose],
        )
      ).rows[0].missing,
  );
}
