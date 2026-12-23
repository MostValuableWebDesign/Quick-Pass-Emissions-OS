import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { stop } from "./configuration-design/fixtures";
import { fixtures, type Group, sample } from "./platform-design/fixtures";
import { exercise } from "./platform-design/browser";
import { activate } from "@/modules/onboarding/provision";
import { resume } from "@/modules/onboarding/wizard";
import { randomUUID } from "node:crypto";
import { systemDb as db } from "@/lib/system-db";
import { audit, day } from "@/modules/subscription/policy";
import { digest } from "@/modules/identity/account";
import { accountView, selectWorkspace } from "@/modules/identity/membership";
import { db as billing, lock } from "@/modules/subscription/broker";
import { reconcile } from "@/modules/subscription/webhook";
import { advance, renew } from "@/modules/subscription/provider";
import { workspace } from "./identity-design/operations";
import { snapshot, monitoring, type Contract } from "./platform-design/metrics";
import {
  read,
  reporting,
  control,
  pages,
  review,
  publish,
  effective,
  consent,
  diagnose,
  close,
} from "./platform-design/broker";

describe.skipIf(process.env.RUN_PLATFORM_TRIAL !== "1")(
  "isolated administration",
  () => {
    let f: Group;
    beforeAll(async () => {
      f = await fixtures();
    }, 120000);
    afterAll(stop);
    it("preserves all 191 public tables around installation of the review schema", () => {
      expect(f.compared).toBe(191);
    });
    it.skipIf(process.env.RUN_PLATFORM_BROWSER !== "1")(
      "exercises desktop and mobile controls and denies direct access",
      async () => exercise(f),
      45000,
    );
    it("counts activated customers, independently verified sites and paid run rate", async () => {
      const v = await read(f.director.key, "Overview", sample());
      expect(v).toMatchObject({
        summary: {
          businesses: 4,
          locations: 5,
          active: 2,
          converted: 3,
          conversion: 75,
          failed: 1,
          trials: 1,
          arr: 270800,
          mrr: 22567,
          review: 0,
        },
        pending: 1,
        setup: 1,
      });
    });

    it("keeps original access intact and denies missing proof, forged identity and tenant credentials", async () => {
      const { actors, director, a } = f;
      await expect(actors.home.run("dashboard")).resolves.toBeDefined();
      expect((await accountView(director.key)).stage).toBe("platform");
      for (const key of [
        actors.home.key,
        actors.limited.key,
        a.key,
        actors.witness.key,
        { ...director.key, proofDigest: undefined },
        { ...director.key, sessionId: a.key.sessionId },
      ]) {
        await expect(read(key, "Overview")).rejects.toThrow();
      }
      const w = await workspace(a.key, a.sites[0]);
      await expect(
        selectWorkspace(director.key, {
          memberId: w.memberId,
          nonce: w.nonce,
          stationId: a.sites[0],
        }),
      ).rejects.toThrow();
      await expect(
        selectWorkspace(f.b.key, {
          memberId: w.memberId,
          nonce: w.nonce,
          stationId: a.sites[0],
        }),
      ).rejects.toThrow();
      expect(() => read(director.key, "quick-pass")).toThrow();
    });
    it("enforces the page matrix on the server without trusting navigation", async () => {
      for (const [actor, allowed] of [
        [f.director, [0, 1, 2, 3, 4, 5, 6, 7, 8]],
        [f.revenue, [0, 3, 4]],
        [f.trust, [1, 2]],
        [f.support, [7]],
        [f.operations, [5, 6]],
        [f.audit, [5, 8]],
      ] as const) {
        for (const [i, page] of pages.entries()) {
          const result = read(actor.key, page);
          if ((allowed as readonly number[]).includes(i))
            expect((await result).page).toBe(page);
          else await expect(result).rejects.toThrow();
        }
      }
      const visible = JSON.stringify(
        await read(f.revenue.key, "Subscriptions"),
      );
      for (const hidden of [
        "Peachtree",
        "@example",
        "Avery",
        f.b.sites[0],
        "cus_fixture_",
        "in_fixture_",
        "envelope",
        "stationHash",
      ])
        expect(visible).not.toContain(hidden);
    });
    it("denies the reporting role every raw customer, authentication and payment source tested", async () => {
      await billing(async (tx) => {
        await reporting(tx);
        const [r] = await tx.$queryRaw<
          { role: string }[]
        >`SELECT current_user AS role`;
        expect(r.role).toBe("qp_platform");
        const denied = await tx.$queryRaw<
          { name: string }[]
        >`SELECT c.relname AS name FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind IN ('r','p')
    AND (has_any_column_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(current_user,c.oid,'DELETE,TRUNCATE'))`;
        expect(denied).toEqual([]);
      });
      for (const table of [
        "PayrollInput",
        "DealerInvoice",
        "DealerPayment",
        "GcafVisit",
        "GcafCredentialVersion",
        "PersonalExpenseAttachment",
        "Session",
        "SubscriptionAccount",
        "SubscriptionCharge",
        "AccessMember",
      ]) {
        await expect(
          billing(async (tx) => {
            await reporting(tx);
            return tx.$queryRawUnsafe(
              'SELECT * FROM public."' + table + '" LIMIT 0',
            );
          }),
        ).rejects.toThrow(/permission denied|42501/);
      }
    });
    it("requires fresh MFA, serializes concurrent holds and preserves operational history and other customers", async () => {
      const { a, b, trust } = f;
      const first = await workspace(a.key, a.sites[0]);
      const second = await workspace(b.key, b.sites[0]);
      const rows = () =>
        Promise.all(
          [a.b, b.b, "quick-pass"].map(async (businessId) => {
            const where = { businessId };
            return Promise.all([
              db.business.findUniqueOrThrow({ where: { id: businessId } }),
              db.station.findMany({ where, orderBy: { id: "asc" } }),
              db.employee.findMany({ where, orderBy: { id: "asc" } }),
              db.accessMember.findMany({ where, orderBy: { id: "asc" } }),
              db.payrollInput.findMany({ where, orderBy: { id: "asc" } }),
              db.dealerInvoice.findMany({ where, orderBy: { id: "asc" } }),
              db.gcafVisit.findMany({ where, orderBy: { identity: "asc" } }),
              db.$queryRaw`SELECT * FROM public."SubscriptionAccount" WHERE business=${businessId}`,
            ]);
          }),
        );
      const before = await rows();
      const hold = {
        business: a.b,
        action: "SUSPEND",
        revision: 0,
        reason: "INCIDENT",
      };
      await expect(
        control(trust.key, { ...hold, code: "00000x" }),
      ).rejects.toThrow();
      await expect(
        control(f.revenue.key, { ...hold, code: f.revenue.code() }),
      ).rejects.toThrow();
      await expect(async () =>
        control(trust.key, {
          ...hold,
          business: "quick-pass",
          code: trust.code(),
        }),
      ).rejects.toThrow();
      const codes = [trust.code(), trust.code()];
      const attempts = await Promise.allSettled(
        codes.map((code) => control(trust.key, { ...hold, code })),
      );
      expect(attempts.filter((x) => x.status === "fulfilled")).toHaveLength(1);
      await expect(first.run("dashboard")).rejects.toThrow();
      await expect(second.run("dashboard")).resolves.toBeDefined();
      await expect(f.actors.home.run("dashboard")).resolves.toBeDefined();
      const release = {
        ...hold,
        revision: 1,
        action: "REINSTATE",
        reason: "RESOLVED",
      };
      await expect(
        control(trust.key, {
          ...release,
          code: codes[attempts.findIndex((x) => x.status === "fulfilled")],
        }),
      ).rejects.toThrow();
      await control(trust.key, { ...release, code: trust.code() });
      await expect(first.run("dashboard")).resolves.toBeDefined();
      expect(await rows()).toEqual(before);
    });
    it("only narrows a feature for the specified tenant and enforces expiry", async () => {
      const { b, director } = f;
      const w = await workspace(b.key, b.sites[0]);
      await expect(w.run("performance")).resolves.toBeDefined();
      await control(director.key, {
        business: b.b,
        action: "LIMIT_PERFORMANCE",
        reason: "INCIDENT",
        revision: 0,
        code: director.code(),
      });
      await expect(w.run("performance")).rejects.toThrow();
      await expect(w.run("dashboard")).resolves.toBeDefined();
      await db.$executeRaw`UPDATE platform_trial.control SET pause_performance_until=clock_timestamp() WHERE business=${b.b}`;
      await expect(w.run("performance")).resolves.toBeDefined();
    });
    it("binds future pricing, trial, promotion and grace to a new version and retains every existing agreement", async () => {
      const { revenue, b } = f;
      const before = await billing((tx) => lock(tx, b.b));
      const when = new Date(Date.now() + day);
      const next = {
        prior: 1,
        plan: "Professional",
        effective: when,
        monthly: 12900,
        annual: 129000,
        extraMonthly: 7800,
        extraAnnual: 78000,
        included: 2,
        advanced: false,
        days: 21,
        promo: 4,
        grace: 9,
      };
      await expect(
        publish(revenue.key, {
          ...next,
          effective: new Date(0),
          code: revenue.code(),
        }),
      ).rejects.toThrow();
      const result = await Promise.allSettled(
        [1, 2].map(() =>
          publish(revenue.key, { ...next, code: revenue.code() }),
        ),
      );
      expect(result.filter((x) => x.status === "fulfilled")).toHaveLength(1);
      const v = await read(revenue.key, "Plans & Pricing");
      if (v.page !== "Plans & Pricing") throw Error("Missing plans");
      expect(effective(v.plans, new Date(+when - 1)).terms).toEqual(audit);
      expect(effective(v.plans, when)).toMatchObject({
        version: 2,
        days: 21,
        promo: 4,
        terms: {
          graceDays: 9,
          plans: {
            Professional: {
              annual: 129000,
              advanced: false,
              extraMonthly: 7800,
            },
          },
        },
      });
      await expect(
        db.$executeRaw`UPDATE platform_trial.release SET days=10 WHERE version=1`,
      ).rejects.toThrow(/Append only/);
      expect(await billing((tx) => lock(tx, b.b))).toEqual(before);
      expect(await read(revenue.key, "Overview")).toMatchObject({
        summary: { arr: 270800 },
      });
    });
    it("requires independent station evidence and rejects reuse without activating a customer", async () => {
      const { pending, operations, director, evidence } = f;
      // New synthetic rate window after exercising unrelated administrative duties.
      await db.rateLimit.updateMany({
        where: { key: "workspace:" + digest("factor:" + director.key.subject) },
        data: { lastRequest: BigInt(Date.now() - 61000) },
      });
      const request = {
        claim: pending.claim,
        number: pending.number,
        approve: true,
        evidence,
      };
      await expect(
        review(operations.key, { ...request, code: operations.code() }),
      ).rejects.toThrow();
      await expect(
        review(director.key, {
          ...request,
          evidence: randomUUID(),
          code: director.code(),
        }),
      ).rejects.toThrow();
      await review(director.key, { ...request, code: director.code() });
      await expect(
        review(director.key, { ...request, code: director.code() }),
      ).rejects.toThrow();
      expect(await read(f.trust.key, pages[2])).toMatchObject({
        requests: [{ state: "VERIFIED", stage: "SETUP" }],
      });
      expect(await read(f.revenue.key, "Overview")).toMatchObject({
        pending: 0,
        summary: { businesses: 4, locations: 5 },
      });
    });
    it("limits support to an assigned, owner-approved setup checklist until revocation or expiry", async () => {
      const { a, b, support } = f;
      const w = await workspace(a.key, a.sites[0]);
      const request = {
        nonce: w.nonce,
        agent: support.key.subject,
        scope: "SETUP_CHECKLIST",
      };
      await expect(
        consent(b.key, { ...request, code: b.code() }),
      ).rejects.toThrow();
      await expect(async () =>
        consent(a.key, { ...request, scope: "FILES", code: a.code() }),
      ).rejects.toThrow();
      const id = await consent(a.key, { ...request, code: a.code() });
      await expect(
        diagnose(f.director.key, { id, code: f.director.code() }),
      ).rejects.toThrow();
      expect(await diagnose(support.key, { id, code: support.code() })).toEqual(
        [],
      );
      await close(a.key, { id, code: a.code() }, true);
      await expect(
        diagnose(support.key, { id, code: support.code() }),
      ).rejects.toThrow();
      const expired = await consent(a.key, { ...request, code: a.code() });
      await db.$executeRaw`UPDATE platform_trial.ticket SET expires=clock_timestamp() WHERE id=${expired}::uuid`;
      await expect(
        diagnose(support.key, { id: expired, code: support.code() }),
      ).rejects.toThrow();
      expect(await read(support.key, "Support")).toMatchObject({
        tickets: expect.arrayContaining([expect.objectContaining({ id })]),
      });
    });
    it("records accepted actions atomically and prevents rewriting the audit trail", async () => {
      const v = await read(f.audit.key, "Security & Audit");
      if (v.page !== "Security & Audit") throw Error("Missing events");
      expect(v.events.map((e) => e.action)).toEqual(
        expect.arrayContaining([
          "SUSPEND",
          "REINSTATE",
          "LIMIT_PERFORMANCE",
          "PUBLISH",
          "STATION_VERIFIED",
          "CONSENT",
          "REVOKE",
          "DIAGNOSE",
        ]),
      );
      expect(v.events.filter((e) => e.action === "DIAGNOSE")).toHaveLength(1);
      await expect(
        db.$executeRaw`UPDATE platform_trial.event SET action='CHANGED' WHERE seq=1`,
      ).rejects.toThrow(/Append only/);
    });
    it("revokes a platform grant on an existing session", async () => {
      await db.$executeRaw`UPDATE platform_trial.operator SET active=false WHERE subject=${f.operations.key.subject}`;
      await expect(
        read(f.operations.key, "Integration Health"),
      ).rejects.toThrow();
    });
    it("excludes scheduled cancellation immediately, retains conversions and flags processor divergence", async () => {
      const { a } = f;
      // The owner already performed MFA at setup, activation, checkout and three support changes.
      await db.rateLimit.updateMany({
        where: { key: "workspace:" + digest("factor:" + a.key.subject) },
        data: { lastRequest: BigInt(Date.now() - 61000) },
      });
      const receipt = await a.order({ kind: "cancel" });
      const overview = () => read(f.revenue.key, "Overview");
      expect(await overview()).toMatchObject({
        summary: { arr: 188000, converted: 3, ending: 1, canceled: 0 },
      });
      await advance(a.b, receipt.end);
      await renew(a.b, receipt.subscription, receipt.end);
      expect(await overview()).toMatchObject({ summary: { review: 1 } });
      await reconcile(a.b);
      expect(await overview()).toMatchObject({
        summary: {
          arr: 188000,
          converted: 3,
          canceled: 1,
          ending: 0,
          review: 0,
        },
      });
    });
    it("selects future terms only for a new synthetic activation, retaining all older catalog versions", async () => {
      const { pending, b } = f;
      const v = await read(f.revenue.key, "Plans & Pricing");
      if (v.page !== "Plans & Pricing") throw Error("Expected catalog");
      const terms = effective(v.plans, new Date(Date.now() + 2 * day));
      // Isolated time projection. Substitute the selected version at the Phase 6 seam.
      vi.stubEnv("QP_SUBSCRIPTION_CATALOG", JSON.stringify(terms.terms));
      vi.stubEnv("QP_TRIAL_DAYS", String(terms.days));
      vi.stubEnv("QP_PROMO_DAYS", String(terms.promo));
      const r = await resume(pending.key, pending.id);
      const business = await activate(pending.key, {
        id: pending.id,
        version: r.version,
        preview: r.preview,
        code: pending.code(),
        confirm: true,
      });
      const a = await billing((tx) => lock(tx, business));
      expect(a.catalog.version).toBe("preview-2");
      expect(a.promo).toBe(4);
      expect(Math.round((a.projection.end - a.projection.start) / day)).toBe(
        21,
      );
      expect((await billing((tx) => lock(tx, b.b))).catalog).toEqual(audit);
    });
  },
);

describe("platform metric definitions", () => {
  const base: Contract = {
    business: "trial-a",
    tier: "Multi-location",
    locations: 3,
    seats: 3,
    book: audit,
    activated: new Date(0),
    cadence: "annual",
    current: true,
    status: "paid",
    free: false,
    converted: true,
    matched: true,
  };
  it("normalizes annual cents once across accounts and excludes operational amounts", () => {
    const a = {
      ...base,
      invoiceCents: 987654321,
      payrollCents: 987654321,
      dealershipCents: 987654321,
    };
    const b = { ...a, business: "trial-b" };
    expect(snapshot([a, b])).toMatchObject({
      mrr: 44667,
      arr: 536000,
      active: 2,
      locations: 6,
    });
    expect(snapshot([])).toMatchObject({ conversion: null, arr: 0, mrr: 0 });
  });
  it("counts no revenue for uncollected, expired, promotional or nonrenewing periods", () => {
    for (const changes of [
      { status: "promo" },
      { status: "trial" },
      { status: "failed" },
      { status: "ending" },
      { status: "canceled" },
      { converted: false },
      { current: false },
      { free: true },
    ] as const) {
      expect(snapshot([{ ...base, ...changes }]).arr).toBe(0);
    }
    for (const rows of [
      [base, base],
      [{ ...base, business: "quick-pass" }],
      [{ ...base, seats: 4 }],
    ])
      expect(() => snapshot(rows)).toThrow();
  });
  it("distinguishes stale samples and missing connections from healthy service", () => {
    const signals = {
      drift: 0,
      failures: 1,
      blocked: 2,
      backlog: 1,
      connections: 0,
      uncertain: 0,
      issues: 2,
      running: 1,
      waiting: 3,
      steps: 23,
      total: 41,
      delayed: 2,
      pending: 0,
      setup: 0,
    };
    const p = sample();
    const m = monitoring(signals, 0, p, p.at + 300000);
    expect(m.filter((x) => x.status === "Review").map((x) => x.name)).toEqual([
      "Subscription sync",
      "Imports",
      "Automations",
    ]);
    expect(m.find((x) => x.name === "Database")?.status).toBe("Unknown");
    expect(m.find((x) => x.name === "GCAF")?.status).toBe("Unknown");
    expect(
      monitoring(signals, 0, { ...p, app: false, cpu: 95 })
        .filter((x) => x.status === "Review")
        .map((x) => x.name),
    ).toEqual(
      expect.arrayContaining([
        "Application",
        "Email delivery",
        "CPU utilization",
      ]),
    );
  });
});
