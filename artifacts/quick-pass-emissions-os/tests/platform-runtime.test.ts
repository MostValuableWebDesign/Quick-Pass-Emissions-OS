import { Client } from "pg";
import { businessDate } from "@/lib/time";
import { db as billing, lock } from "@/modules/subscription/broker";
import { consent, requestExtension } from "@/modules/platform/customer";
import { historyExport, menu } from "@/modules/subscription/entitlements";
import { overview } from "@/modules/subscription/service";
import { workspace } from "./identity-design/operations";
import { allowManualFixture } from "../review/gcaf-fixtures";
import { provider, report } from "@/modules/identity/resources";
import { ready } from "./onboarding-design/fixtures";
import {
  claim,
  processClaim,
  workerStep,
} from "@/modules/gcaf/retrieval/worker";
import { resume } from "@/modules/onboarding/wizard";
import { activate } from "@/modules/onboarding/provision";
import { day } from "@/modules/subscription/policy";
import { check } from "./identity-design/principal";
import { origin } from "@/modules/platform/boundary";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, afterAll, describe, it, expect, vi } from "vitest";
import { systemDb as db } from "@/lib/system-db";
import { install } from "../review/install-platform";
import { businesses } from "./platform-design/fixtures";
import { stop } from "./configuration-design/fixtures";
import { otp } from "./onboarding-design/fixtures";
import { operatorBrowser } from "./operator-browser";
import {
  bootstrap,
  begin,
  finish,
  login,
  recovery,
  logout,
  revoke,
} from "@/modules/platform/accounts";
import {
  read,
  decide,
  propose,
  change,
  extend,
  review,
  ticket,
} from "@/modules/platform/broker";
import { observe } from "@/modules/platform/monitor";
import { pages } from "@/modules/platform/policy";
import { adjudicate } from "@/modules/onboarding/wizard";

let mailbox = "";
const pass = randomBytes(28).toString("hex");
async function mail(email: string) {
  for (const file of await readdir(mailbox)) {
    const path = join(mailbox, file);
    const letter = JSON.parse(await readFile(path, "utf8"));
    if (letter.email === email) {
      await unlink(path);
      return String(letter.token);
    }
  }
  throw Error("Missing operator token");
}
async function enroll(email: string) {
  const token = await mail(email);
  const pending = await begin(token, pass);
  const result = await finish(pending.stage, await otp(pending.secret));
  return {
    email,
    token: result.token,
    used: token,
    secret: pending.secret,
    code: () => result.codes.shift()!,
  };
}
async function setup() {
  const f = await businesses();
  const { actors, pending, evidence } = f;
  await db.rateLimit.updateMany({
    where: {},
    data: { lastRequest: BigInt(Date.now() - 61000) },
  });
  await adjudicate(actors.west.key, {
    claim: pending.claim,
    number: pending.number,
    evidence,
    approve: true,
    code: actors.west.code(),
  });
  mailbox = await mkdtemp(join(tmpdir(), "operators-"));
  vi.stubEnv("QP_OPERATOR_MAILBOX", mailbox);
  vi.stubEnv("QP_OPERATOR_PIN", process.env.QP_ENROLL_PIN);
  vi.stubEnv("QP_OPERATOR_KEY", randomBytes(32).toString("hex"));
  vi.stubEnv("QP_OPERATOR_ORIGIN", "http://localhost:48902");
  vi.stubEnv("QP_PLATFORM", "isolated");
  const dburl = new URL(process.env.TEST_DATABASE_URL!);
  dburl.password = process.env.QP_FIXTURE_APP_PASSWORD!;
  dburl.username = "qp_console";
  vi.stubEnv("QP_OPERATOR_URL", dburl.href);
  dburl.username = "qp_sampler";
  vi.stubEnv("QP_MONITOR_URL", dburl.href);
  await install();
  await bootstrap("one@operator.test", "two@operator.test");
  const one = await enroll("one@operator.test"),
    two = await enroll("two@operator.test");
  async function add(role: string) {
    const email = role.toLowerCase() + "@operator.test";
    const id = await propose(one.token, "INVITE", { role, email }, one.code());
    await decide(two.token, id, true, two.code());
    return enroll(email);
  }
  const trust = await add("Trust"),
    support = await add("Support"),
    revenue = await add("Revenue"),
    audit = await add("Audit"),
    ops = await add("Operations");
  await observe({
    observed: new Date(Date.now() - 86460000),
    app: true,
    db: true,
    cpu: 24,
    storage: 584,
    mail: 0,
    lag: 3,
  });
  const early = await read(ops.token, "Integration Health");
  if (early.page !== "Integration Health") throw Error();
  expect(early.services.find((x) => x.name === "Application")?.status).toBe(
    "Stale",
  );
  await observe({
    observed: new Date(Date.now() - 1500),
    app: true,
    db: true,
    cpu: 28,
    storage: 631,
    mail: 2,
    lag: 16,
  });
  return { ...f, one, two, trust, support, revenue, audit, ops };
}
describe.skipIf(process.env.RUN_OPERATOR_RUNTIME !== "1")(
  "isolated platform service",
  () => {
    let f: Awaited<ReturnType<typeof setup>>;
    beforeAll(async () => {
      f = await setup();
    }, 120000);
    afterAll(async () => {
      if (mailbox) await rm(mailbox, { recursive: true, force: true });
      await stop();
    });
    it("reads only current subscription revenue and separately authorized platform sections", async () => {
      expect(await read(f.one.token)).toMatchObject({
        unlinked: 0,
        summary: {
          arr: 270800,
          mrr: 22567,
          active: 2,
          trials: 1,
          failed: 1,
          conversion: 75,
          locations: 5,
        },
      });
      for (const [actor, allowed] of [
        [f.one, [0, 1, 2, 3, 4, 5, 6, 7, 8]],
        [f.trust, [1, 2]],
        [f.revenue, [0, 3, 4]],
        [f.ops, [5, 6]],
        [f.support, [7]],
        [f.audit, [5, 8]],
      ] as const) {
        for (const [i, page] of pages.entries()) {
          if ((allowed as readonly number[]).includes(i))
            expect((await read(actor.token, page)).page).toBe(page);
          else await expect(read(actor.token, page)).rejects.toThrow();
        }
      }
    });

    it("denies forged sessions, customer credentials, invitation replay and missing factors", async () => {
      await expect(read(f.a.key.sessionId)).rejects.toThrow();
      await expect(read(randomBytes(32).toString("hex"))).rejects.toThrow();
      await expect(begin(f.trust.used, pass)).rejects.toThrow();
      await expect(login(f.trust.email, pass, "wrong")).rejects.toThrow();
      const once = f.trust.code();
      const attempts = await Promise.allSettled(
        [1, 2].map(() => login(f.trust.email, pass, once)),
      );
      expect(attempts.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      for (const a of attempts)
        if (a.status === "fulfilled") {
          await logout(a.value);
          await expect(read(a.value)).rejects.toThrow();
        }
      const site = origin();
      expect(site).toBeTruthy();
      vi.stubEnv("REPLIT_DEPLOYMENT", "1");
      try {
        expect(origin()).toBeUndefined();
        await expect(read(f.one.token)).rejects.toThrow();
      } finally {
        vi.stubEnv("REPLIT_DEPLOYMENT", undefined);
      }
    });
    it("keeps all operator duties out of tenant tables, private evidence and other duties", async () => {
      const c = new Client({ connectionString: process.env.QP_OPERATOR_URL });
      await c.connect();
      try {
        for (const role of [
          "auth",
          "director",
          "trust",
          "revenue",
          "support",
          "ops",
          "audit",
        ]) {
          await c.query("SET ROLE qp_operator_" + role);
          const { rows } =
            await c.query(`SELECT relname FROM pg_class WHERE relnamespace IN ('public'::regnamespace,'integration'::regnamespace) AND relkind IN ('r','p')
     AND (has_any_column_privilege(current_user,oid,'SELECT,INSERT,UPDATE,REFERENCES') OR has_table_privilege(current_user,oid,'DELETE,TRUNCATE'))`);
          expect(rows).toEqual([]);
          for (const name of [
            "DealerInvoice",
            "DealerPayment",
            "PayrollInput",
            "GcafVisit",
            "GcafCredentialVersion",
            "PersonalExpenseAttachment",
            "AccessIdentity",
            "SubscriptionCharge",
          ]) {
            await expect(
              c.query('SELECT * FROM public."' + name + '" LIMIT 0'),
            ).rejects.toThrow(/permission denied/);
          }
          for (const table of [
            "merchant",
            "operation",
            "mail",
            "attempt",
            "signal",
          ])
            await expect(
              c.query("SELECT * FROM integration." + table + " LIMIT 0"),
            ).rejects.toThrow(/permission denied/);
          if (["director", "ops", "revenue"].includes(role))
            await c.query("SELECT * FROM integration.summary");
          else
            await expect(
              c.query("SELECT * FROM integration.summary"),
            ).rejects.toThrow(/permission denied/);
          if (role !== "auth")
            await expect(
              c.query("SELECT secret FROM platform.operator"),
            ).rejects.toThrow();
          if (!["director", "trust"].includes(role))
            await expect(
              c.query("SELECT * FROM platform.directory"),
            ).rejects.toThrow();
          await c.query("RESET ROLE");
        }
        await expect(c.query("SET ROLE qp_operations")).rejects.toThrow();
      } finally {
        await c.end();
      }
      await expect(
        db.$executeRaw`UPDATE platform.event SET reason='rewrite'`,
      ).rejects.toThrow(/Append only/);
    });
    it("suspends a workspace with a leased job and preserves its owner billing, export and relationships", async () => {
      const { a, b, trust } = f;
      const stationId = a.sites[0];
      const w = await workspace(a.key, stationId);
      const other = await workspace(b.key, b.sites[0]);
      const date = businessDate();
      await allowManualFixture(db, a.b, stationId);
      const jobId = await provider(a.key, {
        nonce: w.nonce,
        operation: "preview",
        data: {
          start: date,
          end: date,
          total: 101,
          body:
            "Station ID,Inspection ID,Test Date,VIN,Result,Payment\r\n" +
            Array.from(
              { length: 101 },
              (_, i) =>
                `GA881001,SYNTH${i},${date},1HGCM82633A004352,Pass,PAID`,
            ).join("\r\n"),
        },
      });
      await provider(a.key, {
        nonce: w.nonce,
        operation: "decide",
        data: { jobId, action: "APPROVE" },
        code: a.code(),
      });
      const job = await claim("history");
      check(job);
      const records = () =>
        Promise.all(
          [a.b, "quick-pass"].map(async (businessId) => {
            const where = { businessId };
            return Promise.all([
              db.station.findMany({ where, orderBy: { id: "asc" } }),
              db.employee.findMany({ where, orderBy: { id: "asc" } }),
              db.dealerInvoice.findMany({ where, orderBy: { id: "asc" } }),
              db.payrollInput.findMany({ where, orderBy: { id: "asc" } }),
              db.gcafVisit.findMany({ where }),
              db.accessMember.findMany({ where, orderBy: { id: "asc" } }),
              db.$queryRaw`SELECT * FROM public."SubscriptionAccount" WHERE business=${businessId}`,
            ]);
          }),
        );
      const before = await records();
      const hold = {
        business: a.b,
        revision: 0,
        action: "SUSPEND",
        reason: "INCIDENT",
      };
      await expect(
        change(f.support.token, { ...hold, code: f.support.code() }),
      ).rejects.toThrow();
      expect(() =>
        change(trust.token, {
          ...hold,
          business: "quick-pass",
          code: "invalid",
        }),
      ).toThrow();
      const results = await Promise.allSettled(
        [1, 2].map(() => change(trust.token, { ...hold, code: trust.code() })),
      );
      expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
      await expect(w.run("dashboard")).rejects.toThrow();
      expect(await workerStep("history")).toBe("IDLE");
      expect(await processClaim(job)).toBe("STALE");
      await expect(other.run("dashboard")).resolves.toBeDefined();
      await expect(f.actors.home.run("dashboard")).resolves.toBeDefined();
      expect(
        (await menu(f.actors.home.key, f.actors.home.nonce)).entitlement,
      ).toBe("INTERNAL");
      const own = await ready(a.key);
      expect(own.choices).toHaveLength(0);
      expect(own.nonce).not.toBe(w.nonce);
      const target = {
        member: own.payers[0].member,
        revision: own.payers[0].revision,
        nonce: own.nonce,
      };
      expect((await overview(a.key, target)).support?.held).toBe(true);
      expect(
        (
          await historyExport(a.key, {
            ...target,
            site: stationId,
            code: a.code(),
          })
        ).station,
      ).toBe(stationId);
      await change(trust.token, {
        ...hold,
        revision: 1,
        action: "REINSTATE",
        reason: "RESOLVED",
        code: trust.code(),
      });
      await expect(w.run("dashboard")).rejects.toThrow();
      await expect(
        (await workspace(a.key, stationId)).run("dashboard"),
      ).resolves.toBeDefined();
      expect(await records()).toEqual(before);
      expect(await processClaim(job)).toBe("STALE");
      for (let page = 0; page < 5; page++)
        expect(await workerStep("history")).toBe("READY");
      expect(await workerStep("history")).toBe("DONE");
      const renewed = await workspace(a.key, stationId);
      const request = { nonce: renewed.nonce, domain: "visits" };
      const expected = {
        date,
        minute: null,
        outcome: "Pass",
        payment: "PAID",
        retest: "UNKNOWN",
        completion: "COMPLETED",
      };
      expect(await report(a.key, request)).toEqual(Array(100).fill(expected));
      expect(() =>
        report(a.key, { ...request, stationId: b.sites[0] }),
      ).toThrow();
      await expect(report(b.key, request)).rejects.toThrow();
      expect(await report(b.key, { ...request, nonce: other.nonce })).toEqual(
        [],
      );
      const form = {
        ...request,
        range: { start: date, end: date },
        code: a.code(),
      };
      expect(await report(a.key, form, true)).toEqual(
        Array(101).fill(expected),
      );
      await expect(report(a.key, form, true)).rejects.toThrow();
    });
    it("limits performance and leaves unrelated access intact", async () => {
      const { b, trust } = f;
      const w = await workspace(b.key, b.sites[0]);
      await expect(w.run("performance")).resolves.toBeDefined();
      await change(trust.token, {
        business: b.b,
        revision: 0,
        action: "LIMIT_PERFORMANCE",
        reason: "INCIDENT",
        minutes: 30,
        code: trust.code(),
      });
      expect((await menu(b.key, w.nonce)).commands).not.toContain(
        "performance",
      );
      await expect(w.run("performance")).rejects.toThrow();
      await expect(w.run("dashboard")).resolves.toBeDefined();
      await db.$executeRaw`UPDATE platform.control SET pause_performance_until=clock_timestamp() WHERE business=${b.b}`;
      await expect(w.run("performance")).resolves.toBeDefined();
    });
    it("extends a live trial exactly once without changing the original deadline or paid history", async () => {
      const { d, revenue } = f;
      const before = await billing((tx) => lock(tx, d.b));
      const input = {
        business: d.b,
        deadline: String(before.deadline),
        days: 5,
      };
      await expect(
        extend(revenue.token, {
          ...input,
          business: f.a.b,
          code: revenue.code(),
        }),
      ).rejects.toThrow();
      await expect(
        extend(revenue.token, { ...input, code: revenue.code() }),
      ).rejects.toThrow();
      const view = await ready(d.key);
      await requestExtension(d.key, {
        member: view.payers[0].member,
        revision: view.payers[0].revision,
        nonce: view.nonce,
        reason: "SETUP",
        days: 5,
        code: d.code(),
      });
      const rs = await Promise.allSettled(
        [1, 2].map(() =>
          extend(revenue.token, { ...input, code: revenue.code() }),
        ),
      );
      expect(rs.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const after = await billing((tx) => lock(tx, d.b));
      expect(after.original_trial).toEqual(before.original_trial);
      expect(after.deadline).toBe(before.deadline + BigInt(5 * day));
      expect(await read(revenue.token, "Overview")).toMatchObject({
        summary: { review: 0, arr: 270800 },
      });
    });
    it("requires separate evidence, binds approval to the station and stops a replay", async () => {
      const { pending, trust, evidence } = f;
      const r = await resume(pending.key, pending.id);
      await expect(
        activate(pending.key, {
          id: r.id,
          version: r.version,
          preview: r.preview,
          code: pending.code(),
          confirm: true,
        }),
      ).rejects.toThrow();
      const item = {
        claim: pending.claim,
        approve: true,
        evidence,
        number: pending.number,
      };
      await expect(
        review(trust.token, {
          ...item,
          number: "GA222334",
          code: trust.code(),
        }),
      ).rejects.toThrow();
      await review(trust.token, { ...item, code: trust.code() });
      await expect(
        review(trust.token, { ...item, code: trust.code() }),
      ).rejects.toThrow();
      expect((await resume(pending.key, pending.id)).state).toBe("SETUP");
    });
    it("requires a second director and pins the new offer only at future activation", async () => {
      const { pending, revenue, two } = f;
      const before = await billing((tx) => lock(tx, f.b.b));
      const old = await resume(pending.key, pending.id);
      const price = {
        prior: 1,
        plan: "Professional",
        effective: new Date(Date.now() + 2200).toISOString(),
        days: 23,
        promo: 6,
        grace: 12,
        monthly: 12400,
        annual: 124000,
        extraMonthly: 6400,
        extraAnnual: 64000,
        included: 2,
        advanced: false,
        features: ["employeeManagement", "inspectorCertification"],
      };
      const proposal = await propose(
        revenue.token,
        "PRICE",
        price,
        revenue.code(),
      );
      await expect(
        decide(revenue.token, proposal, true, revenue.code()),
      ).rejects.toThrow();
      const results = await Promise.allSettled(
        [1, 2].map(() => decide(two.token, proposal, true, two.code())),
      );
      expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
      expect((await resume(pending.key, pending.id)).days).toBe(14);
      await new Promise((r) => setTimeout(r, 2400));
      await expect(
        activate(pending.key, {
          id: old.id,
          version: old.version,
          preview: old.preview,
          code: pending.code(),
          confirm: true,
        }),
      ).rejects.toThrow();
      const updated = await resume(pending.key, pending.id);
      expect(updated.days).toBe(23);
      const launched = await activate(pending.key, {
        id: updated.id,
        version: updated.version,
        preview: updated.preview,
        code: pending.code(),
        confirm: true,
      });
      const agreement = await billing((tx) => lock(tx, launched));
      expect(agreement.catalog.version).toBe("isolated-2");
      expect(agreement.promo).toBe(6);
      expect(
        Math.round(
          (agreement.projection.end - agreement.projection.start) / day,
        ),
      ).toBe(23);
      expect(
        (
          await db.configurationGrant.findFirstOrThrow({
            where: { businessId: launched, binding: "payrollTracking" },
          })
        ).enabled,
      ).toBe(false);
      const v = await read(revenue.token, "Plans & Pricing");
      if (v.page !== "Plans & Pricing") throw Error("Missing catalog");
      expect(v.plans[0].terms.plans.Professional.extraAnnual).toBe(64000);
      expect(v.plans[0].terms.graceDays).toBe(12);
      expect(old.days).toBe(14);
      expect(await billing((tx) => lock(tx, f.b.b))).toEqual(before);
    });

    it("requires the right owner, exact assignment, scoped approval and prompt revocation", async () => {
      const { support, one, d, c } = f;
      const payer = async (u: typeof d) => {
        const view = await ready(u.key);
        return {
          member: view.payers[0].member,
          revision: view.payers[0].revision,
          nonce: view.nonce,
        };
      };
      await db.rateLimit.updateMany({
        data: { lastRequest: BigInt(Date.now() - 61000) },
      });
      const form = await payer(d);
      const request = async () => {
        await ticket(support.token, {
          task: "REQUEST",
          purpose: "MISSING_FEATURE",
          id: d.b,
          code: support.code(),
        });
        const view = await overview(d.key, form);
        return view.support!.tickets[0].id;
      };
      const first = await request();
      const checkCase = (id: string) =>
        ticket(support.token, { task: "CHECK", id, code: support.code() });
      await expect(checkCase(first)).rejects.toThrow();
      await expect(
        consent(c.key, {
          ...(await payer(c)),
          id: first,
          site: c.sites[0],
          action: "APPROVED",
          code: c.code(),
        }),
      ).rejects.toThrow();
      await consent(d.key, {
        ...form,
        id: first,
        action: "REFUSED",
        code: d.code(),
      });
      await expect(checkCase(first)).rejects.toThrow();
      const id = await request();
      await expect(
        consent(d.key, {
          ...form,
          id,
          site: c.sites[0],
          action: "APPROVED",
          code: d.code(),
        }),
      ).rejects.toThrow();
      await consent(d.key, {
        ...form,
        id,
        site: d.sites[0],
        action: "APPROVED",
        code: d.code(),
      });
      await expect(
        ticket(one.token, { task: "CHECK", id, code: one.code() }),
      ).rejects.toThrow();
      expect(await checkCase(id)).toEqual([]);
      await consent(d.key, { ...form, id, action: "REVOKED", code: d.code() });
      await expect(checkCase(id)).rejects.toThrow();
      const expired = await request();
      await consent(d.key, {
        ...form,
        id: expired,
        site: d.sites[0],
        action: "APPROVED",
        code: d.code(),
      });
      await db.$executeRaw`UPDATE platform.ticket SET expires=clock_timestamp() WHERE id=${expired}::uuid`;
      const after = await read(support.token, "Support");
      if (after.page !== "Support") throw Error();
      expect(after.tickets.find((x) => x.id === expired)?.state).toBe(
        "EXPIRED",
      );
      await expect(checkCase(expired)).rejects.toThrow();
      const events = await db.$queryRaw<
        { action: string }[]
      >`SELECT action FROM platform.event WHERE target=${id} ORDER BY at`;
      expect(events.map((x) => x.action)).toEqual([
        "REQUEST",
        "APPROVED",
        "CHECK",
        "REVOKED",
      ]);
    });
    it.skipIf(process.env.RUN_OPERATOR_BROWSER !== "1")(
      "serves the isolated Next dashboard on desktop and phone",
      async () =>
        operatorBrowser(
          f.one.email,
          pass,
          f.one.code,
          f.ops.email,
          f.ops.code,
          f.audit,
        ),
      120000,
    );
    it("recovers with mailbox plus a single-use backup code, kills old sessions and requires new MFA", async () => {
      const { audit } = f;
      if (process.env.RUN_OPERATOR_BROWSER === "1") {
        await expect(login(audit.email, pass, audit.code())).rejects.toThrow();
        await expect(read(audit.token)).rejects.toThrow();
      }
      await recovery(audit.email);
      const token = await mail(audit.email);
      await expect(begin(token, pass, "1".repeat(32))).rejects.toThrow();
      const rescue = audit.code();
      const replacement = randomBytes(28).toString("hex");
      await expect(begin(token, pass, rescue)).rejects.toThrow();
      const next = await begin(token, replacement, rescue);
      await expect(begin(token, pass, rescue)).rejects.toThrow();
      await expect(read(audit.token)).rejects.toThrow();
      await expect(login(audit.email, pass, audit.code())).rejects.toThrow();
      await expect(finish(next.stage, "bad")).rejects.toThrow();
      const result = await finish(next.stage, await otp(next.secret));
      await expect(read(audit.token)).rejects.toThrow();
      await expect(login(audit.email, replacement, rescue)).rejects.toThrow();
      await expect(login(audit.email, pass, result.codes[0])).rejects.toThrow();
      expect((await read(result.token)).duty).toBe("Audit");
      const session = await login(audit.email, replacement, result.codes[0]);
      const roster = await read(result.token, "Security & Audit");
      if (roster.page !== "Security & Audit") throw Error();
      expect(() =>
        revoke(f.two.token, undefined as unknown as string, roster.subject),
      ).toThrow();
      await revoke(f.two.token, f.two.code(), roster.subject);
      for (const key of [session, result.token])
        await expect(read(key)).rejects.toThrow();
      await expect(
        login(audit.email, replacement, result.codes[1]),
      ).rejects.toThrow();
    });
    it("distinguishes a fresh sample, unknown probes and expired observations", async () => {
      const report = async () => {
        const view = await read(f.ops.token, "Integration Health");
        if (view.page !== "Integration Health") throw Error();
        return view.services;
      };
      expect(await report()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: "Private storage",
            value: "631 MiB · 47 MiB / day",
          }),
          expect.objectContaining({ name: "Email delivery", status: "Review" }),
        ]),
      );
      const observation = {
        observed: new Date(),
        app: true,
        db: null,
        cpu: null,
        storage: null,
        mail: null,
        lag: null,
      };
      await observe(observation);
      expect((await report()).find((x) => x.name === "Database")?.status).toBe(
        "Unavailable",
      );
      await expect(
        observe({ ...observation, privateMessage: "unapproved" }),
      ).rejects.toThrow();
      await expect(
        observe({ ...observation, observed: new Date(Date.now() + day) }),
      ).rejects.toThrow();
      const high = {
        ...observation,
        lag: 61,
        cpu: 85,
        app: false,
        db: true,
        observed: new Date(),
      };
      await observe(high);
      await observe({ ...high, observed: new Date() });
      const raised = await report();
      for (const name of ["Availability", "Worker delay", "Processor load"])
        expect(raised).toContainEqual(
          expect.objectContaining({ name, status: "Review" }),
        );
      await observe({
        ...high,
        cpu: 10,
        app: true,
        lag: 0,
        observed: new Date(),
      });
      expect(
        (await report()).some((item) => item.name === "Processor load"),
      ).toBe(false);
      const transitions = await db.$queryRaw<
        { state: string }[]
      >`SELECT state FROM platform.alert WHERE signal='Processor load' ORDER BY observed DESC LIMIT 2`;
      expect(transitions.map((x) => x.state)).toEqual(["CLEAR", "REVIEW"]);
      const alert = await db.$queryRaw<
        unknown[]
      >`SELECT 1 FROM platform.alert WHERE signal='Delivery' AND state='REVIEW'`;
      expect(alert.length).toBeGreaterThan(0);
      await expect(
        db.$executeRaw`UPDATE platform.alert SET state='CLEAR'`,
      ).rejects.toThrow(/Append only/);
      await expect(
        db.$executeRaw`UPDATE platform.observation SET app=false`,
      ).rejects.toThrow();
    });
  },
);
