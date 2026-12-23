import { stripeFixture, eventBody, signature } from "./integration-fixtures";
import { intake } from "@/modules/integrations/billing";
import {
  enqueue,
  dispatchMail,
  notice,
  prepareNotices,
} from "@/modules/integrations/mail";
import { exerciseBilling } from "./subscription-browser";
import { subscription } from "@/modules/subscription/service";
import { tick } from "@/modules/subscription/worker";
import { POST as webhook } from "@/app/api/subscription/webhook/route";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { vi, afterAll, beforeAll, describe, expect, it } from "vitest";
import { systemDb as db } from "@/lib/system-db";
import { businessDate } from "@/lib/time";
import { digest, type Login } from "@/modules/identity/account";
import { selectWorkspace } from "@/modules/identity/membership";
import { register } from "@/modules/onboarding/access";
import {
  activate,
  activateLocation,
  retireDue,
} from "@/modules/onboarding/provision";
import { location, resume } from "@/modules/onboarding/wizard";
import { provider } from "@/modules/identity/resources";
import { workerStep } from "@/modules/gcaf/retrieval/worker";
import { allowManualFixture } from "../review/gcaf-fixtures";
import { stop } from "./configuration-design/fixtures";
import { workspace } from "./identity-design/operations";
import { email, password } from "./identity-design/fixture";
import { setup, enroll, prepare, ready } from "./onboarding-design/fixtures";
import {
  access,
  audit,
  day,
  nextPeriod,
  priceChange,
  selection,
  total,
  type Action,
  type Tier,
  type State,
} from "@/modules/subscription/policy";
import {
  attach,
  db as drill,
  lock,
  portal,
  preview,
  reserve,
  visit,
  verifiedSites,
} from "@/modules/subscription/broker";
import {
  advance,
  renew,
  settle,
  endDunning,
} from "@/modules/subscription/provider";
import {
  accept,
  processEvent,
  reconcile,
  signedFixture,
} from "@/modules/subscription/webhook";
import { historyExport, menu } from "@/modules/subscription/entitlements";

function choose(
  tier: Tier,
  sites: string[],
  interval: "monthly" | "annual" = "monthly",
): Action {
  return {
    kind: "choose",
    selection: selection.parse({ tier, sites, interval }),
  };
}
describe("provisional pricing", () => {
  it("prices excess verified locations once, with an independent catalog version", () => {
    const s = selection.parse({
      tier: "Multi-location",
      sites: ["b", "a", "c"],
      interval: "annual",
    });
    expect(total(audit, s)).toEqual({
      extras: 1,
      base: 199000,
      rate: 69000,
      cents: 268000,
    });
    const custom = structuredClone(audit);
    custom.version = "audit-2";
    custom.plans["Multi-location"].extraAnnual = 10000;
    expect(total(custom, s).cents).toBe(209000);
    expect(total(audit, s).cents).toBe(268000);
    expect(() => choose("Essentials", ["a", "a"])).toThrow();
    expect(() => choose("Essentials", [])).toThrow();
  });
  it("keeps monthly anchors through February and rounds the positive delta once", () => {
    const start = Date.UTC(2028, 0, 31);
    const end = nextPeriod(start, "monthly");
    expect(end).toBe(Date.UTC(2028, 1, 29));
    expect(nextPeriod(end, "monthly", 31)).toBe(Date.UTC(2028, 2, 31));
    const s: State = {
      revision: 1,
      status: "paid",
      start,
      end,
      anchor: 31,
      current: { tier: "Essentials", sites: ["a"], interval: "monthly" },
      subscription: "sub",
      order: "order",
      invoice: "invoice",
      pending: null,
    };
    expect(
      priceChange(audit, s, choose("Professional", ["a"]), (start + end) / 2, 0)
        .nowCents,
    ).toBe(2500);
    expect(() =>
      priceChange(audit, s, choose("Essentials", ["a"]), start, 0),
    ).toThrow();
    expect(
      priceChange(audit, s, choose("Essentials", ["a"], "annual"), start, 0)
        .change,
    ).toBe("next");
  });
});

type Buyer = { key: Login; b: string; id: string; sites: string[] };
const state = (b: string) => drill((tx) => lock(tx, b));
async function target({ key, b }: Buyer) {
  const { id: member, revision } = await db.accessMember.findFirstOrThrow({
    where: { businessId: b, subject: key.subject },
  });
  return { member, revision, nonce: (await ready(key)).nonce };
}
// Issue synthetic one-time proofs and advance the persisted fixture rate window.
// Production factor verification is still invoked for every consent.
async function code(key: Login) {
  const userId = key.subject;
  const token = randomBytes(16).toString("hex");
  await db.rateLimit.updateMany({
    where: { key: "workspace:" + digest("factor:" + userId) },
    data: { lastRequest: BigInt(Date.now() - 61000) },
  });
  await db.accessCode.create({ data: { userId, digest: digest(token) } });
  return token;
}
async function proposal(u: Buyer, action: Action) {
  const v = { ...(await target(u)), action };
  return {
    ...v,
    request: randomUUID(),
    code: await code(u.key),
    confirm: true,
    offer: await preview(u.key, v),
  };
}
async function pay(u: Buyer, action: Action) {
  const receipt = await settle(await reserve(u.key, await proposal(u, action)));
  if (!receipt) throw Error("Unsettled");
  return receipt;
}
async function chargeCount(b: string) {
  const [r] = await db.$queryRaw<
    { n: number }[]
  >`SELECT count(*)::int AS n FROM public."SubscriptionCharge" JOIN public."SubscriptionAccount" USING(customer) WHERE business=${b}`;
  return r.n;
}
function records(businessId: string) {
  const where = { businessId };
  return Promise.all([
    db.business.findUniqueOrThrow({ where: { id: businessId } }),
    db.station.findMany({ where, orderBy: { id: "asc" } }),
    db.configurationRevision.findMany({ where, orderBy: { id: "asc" } }),
    db.employee.findMany({ where, orderBy: { id: "asc" } }),
    db.gcafVisit.findMany({ where, orderBy: { identity: "asc" } }),
    db.dealerInvoice.findMany({ where, orderBy: { id: "asc" } }),
    db.stationRecord.findMany({ where, orderBy: { id: "asc" } }),
    db.payrollInput.findMany({ where, orderBy: { id: "asc" } }),
    db.businessSetting.findMany({ where, orderBy: { id: "asc" } }),
    db.certificateMovement.findMany({ where, orderBy: { id: "asc" } }),
    db.dealerPayment.findMany({ where, orderBy: { id: "asc" } }),
  ]);
}
describe.skipIf(process.env.RUN_SUBSCRIPTION_TRIAL !== "1")(
  "isolated subscription lifecycle",
  () => {
    let actors: Awaited<ReturnType<typeof setup>>;
    let a: Buyer, b: Buyer;
    let original: Awaited<ReturnType<typeof records>>;
    async function buyer(
      name: string,
      number: string,
      extra?: string,
      promo = 0,
    ) {
      await register({
        email: email(name),
        name,
        password,
        token: await actors.ticket(name, "INVITE"),
      });
      const u = await enroll(name);
      const { key, id } = u;
      const v = await prepare(key, id, number, true);
      await actors.decide(v.station!.id, number);
      const r = await resume(key, id);
      vi.stubEnv("QP_PROMO_DAYS", String(promo));
      const business = await activate(key, {
        id,
        version: r.version,
        preview: r.preview,
        code: u.code(),
        confirm: true,
      });
      expect((await state(business)).promo).toBe(promo);
      if (extra) {
        await location(key, {
          id,
          version: (await resume(key, id)).version,
          value: { number: extra, name: "Branch" },
          code: u.code(),
        });
        const c = (await resume(key, id)).locations[0];
        await actors.decide(c.id, extra);
        const view = await resume(key, id);
        await activateLocation(key, {
          id,
          version: view.version,
          preview: view.preview,
          slot: c.slot,
          code: u.code(),
          confirm: true,
        });
      }
      const sites = (await drill((tx) => verifiedSites(tx, business, id))).map(
        (s) => s.id,
      );
      return { key, id, b: business, sites };
    }
    beforeAll(async () => {
      actors = await setup();
      vi.stubEnv("QP_SUBSCRIPTION_KEY", randomBytes(32).toString("hex"));
      vi.stubEnv("QP_SUBSCRIPTIONS", "synthetic");
      vi.stubEnv("QP_BILLING_CLOCK", "fixed");
      const client = new Client({
        connectionString: process.env.TEST_DATABASE_URL,
      });
      await client.connect();
      try {
        await client.query("SELECT set_config('qp.trial_pin',$1,false)", [
          process.env.QP_ENROLL_PIN,
        ]);
        await client.query(
          await readFile("review/subscription-trial.sql", "utf8"),
        );
      } finally {
        await client.end();
      }
      original = await records("quick-pass");
      a = await buyer("alpha", "GA980001", "GA980002");
      b = await buyer("bravo", "GA980003", undefined, 10);
    }, 90000);
    afterAll(stop);

    it("binds a single payer to the original active trial, limits the second station and forbids foreign checkout", async () => {
      expect(await attach(a.id, audit)).toBe(a.b);
      expect(a.sites).toHaveLength(2);
      const w = await workspace(a.key, a.sites[0]);
      expect((await menu(a.key, w.nonce)).commands).toContain("invoices");
      expect((await ready(a.key)).choices.map((s) => s.stationId)).toEqual([
        a.sites[0],
      ]);
      await expect(
        selectWorkspace(a.key, {
          nonce: w.nonce,
          memberId: w.memberId,
          stationId: a.sites[1],
        }),
      ).rejects.toThrow();
      const action = choose("Professional", a.sites);
      await expect(
        preview(b.key, {
          ...(await target(a)),
          nonce: (await target(b)).nonce,
          action,
        }),
      ).rejects.toThrow();
      await expect(
        preview(a.key, {
          ...(await target(a)),
          action: choose("Professional", b.sites),
        }),
      ).rejects.toThrow();
      await expect(
        preview(a.key, { ...(await target(a)), action, customer: "cus_other" }),
      ).rejects.toThrow();
      expect(await chargeCount(a.b)).toBe(0);
    });

    it("preserves imported inspection evidence, staff, approvals and the activated workspace through interrupted checkout", async () => {
      const stationId = a.sites[0];
      const w = await workspace(a.key, stationId);
      const day = businessDate();
      await allowManualFixture(db, a.b, stationId);
      const jobId = await provider(a.key, {
        nonce: w.nonce,
        operation: "preview",
        data: {
          start: day,
          end: day,
          total: 1,
          body:
            "Station ID,Inspection ID,Test Date,VIN,Result,Payment\r\nGA980001,TEST1," +
            day +
            ",1HGCM82633A004352,Pass,PAID",
        },
      });
      await provider(a.key, {
        nonce: w.nonce,
        operation: "decide",
        data: { jobId, action: "APPROVE" },
        code: await code(a.key),
      });
      expect(await workerStep("history")).toBe("DONE");
      const before = await records(a.b);
      expect(before[3].length).toBeGreaterThan(0);
      expect(before[4]).toHaveLength(1);
      const action = choose("Professional", [stationId]);
      const first = await proposal(a, action);
      await expect(
        reserve(a.key, {
          ...first,
          offer: {
            ...first.offer,
            quote: { ...first.offer.quote, nowCents: 1 },
          },
        }),
      ).rejects.toThrow();
      const declined = await reserve(a.key, first);
      expect(await settle(declined, false)).toBeNull();
      await expect(settle(declined)).rejects.toThrow();
      expect(await chargeCount(a.b)).toBe(0);
      const p = await proposal(a, action);
      const [id, retry] = await Promise.all([
        reserve(a.key, p),
        reserve(a.key, p),
      ]);
      expect(id).toBe(retry);
      await expect(
        reserve(a.key, { ...p, request: randomUUID() }),
      ).rejects.toThrow();
      await expect(
        reserve(a.key, { ...p, action: choose("Essentials", [stationId]) }),
      ).rejects.toThrow();
      const [r, again] = await Promise.all([settle(id), settle(id)]);
      expect(r).toEqual(again);
      expect(r?.status).toBe("paid");
      expect(await chargeCount(a.b)).toBe(1);
      expect((await state(a.b)).projection.status).toBe("trial");
      await expect(reserve(a.key, await proposal(a, action))).rejects.toThrow();
      // A corrupted latest-provider read cannot override immutable receipts.
      const { customer } = await state(a.b);
      await db.$executeRaw`UPDATE public."SubscriptionRemote" SET snapshot=jsonb_set(snapshot,'{current,tier}',to_jsonb('Multi-location'::text)) WHERE customer=${customer}`;
      await expect(reconcile(a.b)).rejects.toThrow();
      expect((await state(a.b)).projection.status).toBe("trial");
      await db.$executeRaw`UPDATE public."SubscriptionRemote" r SET snapshot=x.snapshot FROM public."SubscriptionResult" x WHERE x.customer=r.customer AND r.customer=${customer} AND x.operation=${id}`;
      const packet = signedFixture(r!, { type: "invoice.paid" });
      const [event, duplicate] = await Promise.all([
        accept(packet),
        accept(packet),
      ]);
      expect(event).toBe(duplicate);
      await expect(
        processEvent(event, () => {
          throw Error("interrupted");
        }),
      ).rejects.toThrow("interrupted");
      expect((await state(a.b)).projection.status).toBe("trial");
      expect(
        await Promise.all([processEvent(event), processEvent(event)]).then(
          (x) => x.sort(),
        ),
      ).toEqual([false, true]);
      const grants = await db.configurationGrant.count({
        where: { businessId: a.b },
      });
      expect(await processEvent(await accept(signedFixture(r!)))).toBe(false);
      expect(
        await db.configurationGrant.count({ where: { businessId: a.b } }),
      ).toBe(grants);
      expect((await state(a.b)).projection.status).toBe("paid");
      expect(await records(a.b)).toEqual(before);
      expect(await w.run("dashboard")).toMatchObject({
        operatingToday: [{ priceCents: 2250 }],
      });
      expect(await w.run("invoices")).toMatchObject({ invoices: [] });
    }, 30000);

    it("rejects bad signatures, old deliveries, live/wrong account, unknown or conflicting IDs and tenant swaps", async () => {
      const x = await state(a.b);
      const ref = { customer: x.customer, subscription: x.sub! };
      const p = signedFixture(ref);
      await expect(
        accept({ ...p, raw: Buffer.concat([p.raw, Buffer.from(" ")]) }),
      ).rejects.toThrow();
      await expect(
        accept(signedFixture(ref, {}, Math.floor(Date.now() / 1000) - 301)),
      ).rejects.toThrow();
      await expect(
        accept(signedFixture(ref, {}, Math.floor(Date.now() / 1000) + 301)),
      ).rejects.toThrow();
      for (const patch of [
        { livemode: true },
        { account: "acct_dealer" },
        { type: "payment_intent.succeeded" },
        { customer: (await state(b.b)).customer },
        { subscription: "sub_fixture_none" },
        { business: b.b },
      ]) {
        await expect(accept(signedFixture(ref, patch))).rejects.toThrow();
      }
      const id = await accept(p);
      await expect(
        accept(signedFixture(ref, { id, type: "invoice.payment_failed" })),
      ).rejects.toThrow();
      expect(await processEvent(id)).toBe(false);
    });

    it("reopens an expired trial with the same IDs after the Phase 6 retirement sweep, then charges annual pricing once after the promotion", async () => {
      const x = await state(b.b);
      const before = await records(b.b);
      await advance(b.b, x.projection.end);
      expect(await retireDue()).toBe(1);
      expect((await ready(b.key)).choices).toEqual([]);
      const promo = await pay(b, choose("Essentials", b.sites, "annual"));
      expect(promo.status).toBe("promo");
      expect(promo.end).toBe(x.projection.end + 10 * day);
      expect(await reconcile(b.b)).toBe(true);
      expect(await chargeCount(b.b)).toBe(0);
      expect(await records(b.b)).toEqual(before);
      expect((await state(b.b)).projection.current.sites).toEqual(b.sites);
      const w = await workspace(b.key, b.sites[0]);
      expect((await menu(b.key, w.nonce)).commands).not.toContain("invoices");
      await expect(w.run("invoices")).rejects.toThrow();
      await advance(b.b, promo.end);
      const payYear = () => renew(b.b, promo.subscription, promo.end);
      const [paid, again] = await Promise.all([payYear(), payYear()]);
      expect(paid).toEqual(again);
      expect(await reconcile(b.b)).toBe(true);
      expect((await state(b.b)).projection.end).toBe(
        nextPeriod(promo.end, "annual"),
      );
      expect(
        await db.$queryRaw`SELECT amount FROM public."SubscriptionCharge" WHERE customer=${x.customer}`,
      ).toEqual([{ amount: 69000 }]);
      expect(await processEvent(await accept(signedFixture(promo)))).toBe(
        false,
      );
      expect(await chargeCount(a.b)).toBe(1);
    });

    it("scopes a one-use portal by membership and customer without exposing billing tables to application roles", async () => {
      const v = await target(a);
      await expect(
        portal(b.key, {
          ...v,
          nonce: (await target(b)).nonce,
          code: await code(b.key),
        }),
      ).rejects.toThrow();
      const token = await portal(a.key, { ...v, code: await code(a.key) });
      await expect(
        visit(b.key, { ...(await target(b)), token }),
      ).rejects.toThrow();
      expect(
        (await visit(a.key, { ...v, token })).subscription.subscription,
      ).toBe((await state(a.b)).sub);
      await expect(visit(a.key, { ...v, token })).rejects.toThrow();
      for (const role of [
        "qp_tenant",
        "qp_operations",
        "qp_gcaf",
        "qp_dispatch",
        "qp_identity",
        "qp_subscription",
      ]) {
        await expect(
          drill(async (tx) => {
            await tx.$executeRawUnsafe("SET LOCAL ROLE " + role);
            await tx.$queryRaw`SELECT * FROM public."SubscriptionCharge"`;
          }),
        ).rejects.toThrow(/permission denied/i);
      }
    });

    it("reserves an extra verified station only after settlement and gates queued work and features at downgrade", async () => {
      const x = await state(a.b);
      const before = x.projection;
      const midway = Math.floor((before.start + before.end) / 2);
      await advance(a.b, midway);
      const buy = await proposal(a, choose("Professional", a.sites));
      expect(buy.offer.quote).toMatchObject({
        change: "upgrade",
        nowCents: 3450,
        nextCents: 18800,
      });
      const order = await reserve(a.key, buy);
      const pending = await settle(order);
      expect((await ready(a.key)).choices).toHaveLength(1);
      expect(await reconcile(a.b)).toBe(true);
      const w = await workspace(a.key, a.sites[1]);
      await w.run("dashboard");
      expect((await menu(a.key, w.nonce)).integrationEligible).toBe(true);
      const multi = await pay(a, choose("Multi-location", a.sites));
      await processEvent(await accept(signedFixture(multi)));
      expect(await menu(a.key, w.nonce)).toMatchObject({
        live: false,
        consolidated: true,
      });
      expect(await chargeCount(a.b)).toBe(3);
      const down = await pay(a, choose("Essentials", [a.sites[0]]));
      expect(await reconcile(a.b)).toBe(true);
      expect((await state(a.b)).projection.current.tier).toBe("Multi-location");
      await w.run("invoices");
      const date = businessDate();
      await allowManualFixture(db, a.b, a.sites[1]);
      const jobId = await provider(a.key, {
        nonce: w.nonce,
        operation: "preview",
        data: {
          start: date,
          end: date,
          total: 1,
          body:
            "Station ID,Inspection ID,Test Date,VIN,Result,Payment\r\nGA980002,TEST2," +
            date +
            ",1HGCM82633A004352,Pass,PAID",
        },
      });
      await provider(a.key, {
        nonce: w.nonce,
        operation: "decide",
        data: { jobId, action: "APPROVE" },
        code: await code(a.key),
      });
      await advance(a.b, down.end);
      const renewal = await renew(a.b, down.subscription, down.end);
      // An older event arrives first. Its contents cannot resurrect the old plan.
      expect(await processEvent(await accept(signedFixture(pending!)))).toBe(
        true,
      );
      expect(await processEvent(await accept(signedFixture(renewal)))).toBe(
        false,
      );
      expect((await state(a.b)).projection.current.tier).toBe("Essentials");
      await expect(w.run("dashboard")).rejects.toThrow();
      expect(await workerStep("history")).toBe("IDLE");
      expect(
        await db.gcafWork.findFirst({
          where: { businessId: a.b, stationId: a.sites[1] },
        }),
      ).toMatchObject({ state: "READY" });
      const primary = await workspace(a.key, a.sites[0]);
      const visible = await menu(a.key, primary.nonce);
      expect(visible.commands).toContain("dashboard");
      expect(visible.commands).not.toContain("performance");
      expect(visible.commands).not.toContain("invoice");
      expect(visible.integrationEligible).toBe(false);
      await expect(primary.run("invoices")).rejects.toThrow();
      await expect(primary.run("performance")).rejects.toThrow();
      await expect(
        primary.run("settings", { start: businessDate(), end: businessDate() }),
      ).rejects.toThrow();
      expect(
        (
          await historyExport(a.key, {
            ...(await target(a)),
            site: a.sites[1],
            code: await code(a.key),
          })
        ).inspections,
      ).toEqual([]);
      expect(await chargeCount(a.b)).toBe(4);
    }, 20000);
    it("holds a fixed grace period, restricts operations, preserves authorized export, and recovers one missed payment", async () => {
      const s = (await state(a.b)).projection;
      const w = await workspace(a.key, a.sites[0]);
      await advance(a.b, s.end);
      const fail = () => renew(a.b, s.subscription!, s.end, false);
      const failed = await fail();
      await processEvent(
        await accept(signedFixture(failed, { type: "invoice.payment_failed" })),
      );
      const grace = await state(a.b);
      expect(access(audit, grace.projection, s.end)).toBe("grace");
      await w.run("dashboard");
      await advance(a.b, s.end + 7 * day);
      expect(await fail()).toEqual(failed);
      expect(await reconcile(a.b)).toBe(false);
      await expect(w.run("dashboard")).rejects.toThrow();
      const v = {
        ...(await target(a)),
        site: a.sites[0],
        code: await code(a.key),
      };
      await expect(
        historyExport(b.key, {
          ...(await target(b)),
          site: a.sites[0],
          code: await code(b.key),
        }),
      ).rejects.toThrow();
      expect((await historyExport(a.key, v)).inspections).toHaveLength(1);
      expect(await chargeCount(a.b)).toBe(4);
      const pay = () => renew(a.b, s.subscription!, s.end);
      const paid = await pay();
      expect(await pay()).toEqual(paid);
      expect(await reconcile(a.b)).toBe(true);
      expect(
        await processEvent(
          await accept(
            signedFixture(failed, { type: "invoice.payment_failed" }),
          ),
        ),
      ).toBe(false);
      expect(await chargeCount(a.b)).toBe(5);
      await w.run("dashboard");
      expect((await state(b.b)).projection.status).toBe("paid");
    });
    it("keeps paid access until term, drops late paid events, closes archive on time and permits a fresh reactivation", async () => {
      const prior = await state(a.b);
      const w = await workspace(a.key, a.sites[0]);
      await pay(a, { kind: "cancel" });
      await reconcile(a.b);
      const resumed = await pay(a, { kind: "resume" });
      expect(resumed.end).toBe(prior.projection.end);
      await reconcile(a.b);
      const last = await pay(a, { kind: "cancel" });
      await reconcile(a.b);
      await w.run("dashboard");
      await advance(a.b, last.end);
      const canceled = await renew(a.b, last.subscription, last.end);
      expect(canceled.status).toBe("canceled");
      await processEvent(
        await accept(
          signedFixture(canceled, { type: "customer.subscription.deleted" }),
        ),
      );
      await expect(w.run("dashboard")).rejects.toThrow();
      expect(await chargeCount(a.b)).toBe(5);
      const v = async () => ({
        ...(await target(a)),
        site: a.sites[0],
        code: await code(a.key),
      });
      expect((await historyExport(a.key, await v())).inspections).toHaveLength(
        1,
      );
      await advance(a.b, last.end + 30 * day);
      await expect(historyExport(a.key, await v())).rejects.toThrow();
      const resume = await pay(a, choose("Professional", [a.sites[0]]));
      expect(resume.subscription).not.toEqual(last.subscription);
      expect(await reconcile(a.b)).toBe(true);
      expect(
        await processEvent(
          await accept(signedFixture(last, { type: "invoice.paid" })),
        ),
      ).toBe(false);
      expect((await state(a.b)).sub).toBe(resume.subscription);
      expect(await chargeCount(a.b)).toBe(6);
      expect((await historyExport(a.key, await v())).inspections).toHaveLength(
        1,
      );
      await w.run("invoices");
    });
    it("rejects stale checkout and owner authorization without charging or affecting another business", async () => {
      const before = await state(a.b);
      const action = choose("Professional", b.sites, "annual");
      const old = await proposal(b, action);
      const id = await reserve(b.key, old);
      await advance(b.b, Number((await state(b.b)).stamp) + 1800000);
      await expect(settle(id)).rejects.toThrow();
      const v = await proposal(b, action);
      const current = await reserve(b.key, v);
      const token = await portal(b.key, {
        ...(await target(b)),
        code: await code(b.key),
      });
      await db.accessMember.update({
        where: { id: v.member },
        data: { revision: { increment: 1 } },
      });
      await expect(settle(current)).rejects.toThrow();
      await expect(
        visit(b.key, { ...(await target(b)), token }),
      ).rejects.toThrow();
      expect(await chargeCount(b.b)).toBe(1);
      expect(await state(a.b)).toEqual(before);
    });
    it("requires a terminal processor decision for a new purchase after exhausted retries", async () => {
      const prior = await state(b.b);
      const due = prior.projection.end;
      const sub = prior.sub!;
      await advance(b.b, due);
      await renew(b.b, sub, due, false);
      await reconcile(b.b);
      await expect(endDunning(b.b, sub, due)).rejects.toThrow();
      await advance(b.b, due + 7 * day);
      await expect(
        proposal(b, choose("Essentials", b.sites)),
      ).rejects.toThrow();
      const terminal = await endDunning(b.b, sub, due);
      expect(await endDunning(b.b, sub, due)).toEqual(terminal);
      await reconcile(b.b);
      expect((await state(b.b)).projection.end).toBe(due);
      await expect(renew(b.b, sub, due)).rejects.toThrow();
      const fresh = await pay(b, choose("Essentials", b.sites));
      expect(fresh.status).toBe("paid");
      expect(fresh.subscription).not.toBe(sub);
      await reconcile(b.b);
      expect(await chargeCount(b.b)).toBe(2);
    });
    it("respects a platform restriction across upgrade, and rejects a switched session", async () => {
      const latest = await db.configurationGrant.findFirstOrThrow({
        where: {
          businessId: b.b,
          kind: "feature",
          binding: "dealershipBilling",
        },
        orderBy: { revision: "desc" },
      });
      await db.configurationGrant.create({
        data: {
          businessId: b.b,
          kind: latest.kind,
          binding: latest.binding,
          enabled: false,
          evidence: "operator-hold",
          revision: latest.revision + 1,
        },
      });
      await pay(b, choose("Professional", b.sites));
      await reconcile(b.b);
      const w = await workspace(b.key, b.sites[0]);
      expect((await menu(b.key, w.nonce)).commands).not.toContain("invoices");
      await expect(w.run("invoices")).rejects.toThrow();
      const v = await proposal(a, { kind: "cancel" });
      const order = await reserve(a.key, v);
      await workspace(a.key, a.sites[0]);
      await expect(settle(order)).rejects.toThrow();
      expect((await state(a.b)).projection.status).toBe("paid");
    });
    it("keeps internal access subject to existing permissions without a payer or paid plan", async () => {
      const { home, limited } = actors;
      expect(await menu(home.key, home.nonce)).toMatchObject({
        entitlement: "INTERNAL",
        live: false,
      });
      expect((await menu(limited.key, limited.nonce)).commands).not.toContain(
        "invoices",
      );
      await limited.run("dashboard");
      await home.run("dashboard");
      const owner = await db.accessMember.findUniqueOrThrow({
        where: { id: home.memberId },
      });
      await expect(
        preview(home.key, {
          member: owner.id,
          nonce: home.nonce,
          revision: owner.revision,
          action: choose("Professional", ["q1"]),
        }),
      ).rejects.toThrow();
      await expect(state("quick-pass")).rejects.toThrow();
      expect(
        await db.$queryRaw`SELECT business FROM public."SubscriptionAccount" WHERE business='quick-pass'`,
      ).toEqual([]);
      expect(await records("quick-pass")).toEqual(original);
    });
    it("checks the raw webhook and safely processes one durable event after two deliveries", async () => {
      const x = await state(b.b);
      const packet = signedFixture({
        customer: x.customer,
        subscription: x.sub!,
      });
      const send = (signature: string) =>
        webhook(
          new Request("http://127.0.0.1/api/subscription/webhook", {
            method: "POST",
            headers: {
              "stripe-signature": signature,
              "content-type": "application/json",
            },
            body: packet.raw.toString(),
          }),
        );
      expect((await send("invalid")).status).toBe(400);
      expect((await send(packet.signature)).status).toBe(202);
      expect((await send(packet.signature)).status).toBe(202);
      const id = JSON.parse(packet.raw.toString()).id;
      expect(
        (await db.subscriptionInbox.findUniqueOrThrow({ where: { event: id } }))
          .handled,
      ).toBeNull();
      const before = await chargeCount(b.b);
      expect((await tick()).failed).toBe(0);
      expect(
        (await db.subscriptionInbox.findUniqueOrThrow({ where: { event: id } }))
          .handled,
      ).toBeTruthy();
      expect(await chargeCount(b.b)).toBe(before);
      await expect(
        subscription(a.key, {
          operation: "view",
          payload: { ...(await target(b)), nonce: (await target(a)).nonce },
        }),
      ).rejects.toThrow();
    });
    it("renews through the worker, handles a real fixture decline, and retries through the scoped portal", async () => {
      const t = await target(b);
      const call = (operation: string, extra: object = {}) =>
        subscription(b.key, { operation, payload: { ...t, ...extra } });
      const method = async (value: string) => {
        const token = await call("portal", { code: await code(b.key) });
        await call("visit", { token, method: value });
      };
      await method("decline");
      const x = await state(b.b);
      const count = await chargeCount(b.b);
      await advance(b.b, x.projection.end);
      await Promise.all([tick(), tick()]);
      expect((await state(b.b)).projection.status).toBe("failed");
      expect(await chargeCount(b.b)).toBe(count);
      await method("ready");
      await call("recover", { code: await code(b.key) });
      expect((await state(b.b)).projection.status).toBe("paid");
      expect(await chargeCount(b.b)).toBe(count + 1);
    });
    it.skipIf(process.env.RUN_SUBSCRIPTION_BROWSER !== "1")(
      "reviews and resumes checkout on desktop and mobile and manages the customer portal",
      async () => {
        vi.stubEnv("QP_BILLING_CLOCK", "wall");
        const c = await buyer("charlie", "GA980004", "GA980005");
        await exerciseBilling(() => code(c.key));
        expect(await chargeCount(c.b)).toBe(1);
        expect((await state(c.b)).projection.current).toMatchObject({
          interval: "annual",
          tier: "Multi-location",
        });
      },
      150000,
    );
    it("binds Stripe test checkout and replay to one account, preserves history and rechecks mail grants", async () => {
      vi.stubEnv("QP_BILLING_CLOCK", "wall");
      // The two reviewers also authorized the desktop/mobile stations. Advance
      // only their synthetic factor windows before a fourth independent buyer.
      for (const { key } of [actors.witness, actors.west])
        await db.rateLimit.updateMany({
          where: { key: "workspace:" + digest("factor:" + key.subject) },
          data: { lastRequest: BigInt(Date.now() - 61000) },
        });
      const u = await buyer("delta", "GA980006");
      const prior = await records(u.b);
      const { state: remote, calls, send } = stripeFixture();
      const t = await target(u);
      const run = (operation: string, payload: object = {}) =>
        subscription(u.key, { operation, payload: { ...t, ...payload } });
      const id = await reserve(
        u.key,
        await proposal(u, choose("Professional", u.sites)),
      );
      const url = await run("finish", { id });
      expect(url).toMatch(/^https:\/\/checkout.stripe.com/);
      expect(await run("finish", { id })).toBe(url);
      expect(remote.checkout).toBe(1);
      expect(calls.get("checkout/sessions")?.get("line_items[0][price]")).toBe(
        "price_base",
      );
      expect(await chargeCount(u.b)).toBe(0);
      const raw = eventBody(),
        post = (raw: Buffer) => intake({ raw, signature: signature(raw) });
      await expect(post(eventBody("cus_other"))).rejects.toThrow();
      await Promise.all([post(raw), post(raw)]);
      remote.done = true;
      remote.foreign = true;
      await expect(processEvent("test/evt_one")).rejects.toThrow();
      expect(await chargeCount(u.b)).toBe(0);
      remote.foreign = false;
      expect(await processEvent("test/evt_one")).toBe(true);
      expect(await processEvent("test/evt_one")).toBe(false);
      expect(await reconcile(u.b)).toBe(false);
      expect(await chargeCount(u.b)).toBe(1);
      expect(await run("portal", { code: await code(u.key) })).toMatch(
        /^https:\/\/billing.stripe.com/,
      );
      const end = (await state(u.b)).projection.end;
      remote.status = "past_due";
      remote.start = end / 1000;
      remote.invoice = "in_second";
      await reconcile(u.b);
      expect((await state(u.b)).projection).toMatchObject({
        status: "failed",
        end,
      });
      remote.status = "active";
      await post(eventBody("cus_saas", "evt_late"));
      await processEvent("test/evt_late");
      expect(await chargeCount(u.b)).toBe(2);
      expect(await records(u.b)).toEqual(prior);
      expect(await records("quick-pass")).toEqual(original);
      vi.stubEnv("QP_TRANSACTIONAL_MAIL", "isolated");
      vi.stubEnv("QP_MAIL_KEY", randomBytes(32).toString("hex"));
      const business = u.b,
        to = email("delta"),
        from = "sender@example.test";
      vi.stubEnv(
        "QP_MAIL_ROUTES",
        JSON.stringify([
          {
            business,
            from,
            to,
            station: null,
            purpose: "BILLING",
            expires: new Date(Date.now() + 60000).toISOString(),
          },
        ]),
      );
      const first = {
        business,
        purpose: "BILLING" as const,
        station: null,
        source: "1",
      };
      await expect(notice(first)).rejects.toThrow();
      const grant = (kind: string, binding: string, revision = 1) =>
        db.configurationGrant.create({
          data: {
            kind,
            binding,
            businessId: business,
            enabled: revision === 1,
            revision,
            evidence: "verified fixture",
          },
        });
      await grant("sender", from);
      await grant("recipient", to);
      await expect(notice({ ...first, business: b.b })).rejects.toThrow();
      const issued = await Promise.all([notice(first), notice(first)]);
      expect(issued[0]).toBe(issued[1]);
      const [row] = await db.$queryRaw<
        { envelope: string }[]
      >`SELECT envelope FROM integration.mail WHERE id=${issued[0]}::uuid`;
      expect(row.envelope).not.toContain(to);
      const mailbox = process.env.QP_TEST_MAILBOX;
      vi.stubEnv("QP_TEST_MAILBOX", "/unavailable");
      expect(await dispatchMail()).toBe("RETRY");
      vi.stubEnv("QP_TEST_MAILBOX", mailbox);
      await db.$executeRaw`UPDATE integration.mail SET due=now() WHERE id=${issued[0]}::uuid`;
      expect(
        (await Promise.all([dispatchMail(), dispatchMail()])).sort(),
      ).toEqual(["DELIVERED", "IDLE"]);
      await notice({ ...first, source: "2" });
      await grant("recipient", to, 2);
      expect(await dispatchMail()).toBe("BLOCKED");
      const token = randomBytes(32).toString("hex");
      await db.accessToken.create({
        data: {
          digest: digest(token),
          email: to,
          userId: u.key.subject,
          kind: "RESET",
          expiresAt: new Date(Date.now() + 60000),
        },
      });
      await db.$transaction((tx) =>
        enqueue(tx, {
          business: null,
          purpose: "RESET",
          kind: "RESET",
          email: to,
          token,
        }),
      );
      expect(await dispatchMail()).toBe("DELIVERED");
      // A second operator connection can only poll its own accepted delivery.
      const domain = randomUUID(),
        receipt = randomUUID();
      vi.stubEnv(
        "QP_MAIL_CONNECTIONS",
        JSON.stringify([
          { business, domain, key: "re_fixture_" + "2".repeat(32), port: 8001 },
        ]),
      );
      vi.stubEnv(
        "QP_MAIL_ROUTES",
        JSON.stringify([
          {
            business,
            from,
            to,
            station: null,
            purpose: "BILLING",
            since: new Date(Date.now() - 60000).toISOString(),
            expires: new Date(Date.now() + 60000).toISOString(),
          },
        ]),
      );
      await db.configurationGrant.create({
        data: {
          kind: "recipient",
          binding: to,
          businessId: business,
          enabled: true,
          revision: 3,
          evidence: "verified fixture",
        },
      });
      const callsToMail = vi.fn(async (url: string, opts: RequestInit) =>
        Response.json(
          url.includes("domains/")
            ? { id: domain, name: "example.test", status: "verified" }
            : opts.method === "POST"
              ? { id: receipt }
              : { id: receipt, last_event: "delivered" },
        ),
      );
      vi.stubGlobal("fetch", callsToMail);
      expect(await prepareNotices()).toEqual({ attempted: 3, blocked: 0 });
      expect(await dispatchMail()).toBe("ACCEPTED");
      await db.$executeRaw`UPDATE integration.mail SET due=now() WHERE state='ACCEPTED'`;
      expect(await dispatchMail()).toBe("DELIVERED");
      expect(
        callsToMail.mock.calls.filter(([, o]) => o.method === "POST"),
      ).toHaveLength(1);
      vi.stubGlobal("fetch", send);
      // Bring the mock renewal clock into its active term for owner changes.
      remote.start = Math.floor(Date.now() / 1000) - 1;
      await reconcile(u.b);
      const change = async (action: Action) => {
        const order = await reserve(u.key, await proposal(u, action));
        await run("finish", { id: order });
        return (await state(u.b)).projection;
      };
      expect(
        (await change(choose("Professional", u.sites, "annual"))).pending
          ?.interval,
      ).toBe("annual");
      expect(await change({ kind: "cancel" })).toMatchObject({
        status: "ending",
        pending: null,
      });
      expect(remote.schedule).toBeNull();
      expect((await change({ kind: "resume" })).status).toBe("paid");
      expect(await chargeCount(u.b)).toBe(2);
      expect(await records(u.b)).toEqual(prior);
      vi.unstubAllGlobals();
    }, 60000);
  },
);
