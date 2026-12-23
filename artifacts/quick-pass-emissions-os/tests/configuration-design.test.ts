import { afterAll, beforeAll, describe, it, expect } from "vitest";
import { systemDb as db } from "@/lib/system-db";
import { db as tenant } from "@/lib/db";
import { memberScope } from "@/lib/tenancy/scope";
import { runInScope } from "@/lib/tenancy/context";
import { businessDealershipTerms } from "@/modules/finance/dealership-terms";
import { businessInvoicePrefix } from "@/modules/finance/invoice-number";
import { quickPassIssuerProfile } from "@/modules/finance/invoice-document";
import {
  DEFAULT_TEST_PRICE_CENTS,
  businessBrand,
  testPriceCents,
  invoiceIssuerProfile,
} from "@/modules/setup/branding";
import { INVOICE_DUE_DAYS_AFTER_ISSUE } from "@/modules/finance/invoice-math";
import { legacyDigest } from "./identity-design/fixture";
import { workspace } from "./identity-design/operations";
import { start, stop, merchants } from "./configuration-design/fixtures";
import {
  access,
  settings,
  counter,
  publish,
  freeze,
  history,
  consolidated,
  today,
} from "./configuration-design/store";
import {
  enabledFor,
  company,
  station,
  hoursOn,
  example,
  publishRequest,
  resolve,
} from "./configuration-design/policy";

async function managed() {
  return runInScope(await memberScope("original", "q1"), async () => ({
    brand: await businessBrand(),
    originalIssuer: (await invoiceIssuerProfile()) === quickPassIssuerProfile,
    price: await testPriceCents(),
    prefix: await businessInvoicePrefix(),
    terms: await businessDealershipTerms(tenant),
    saved: await tenant.businessSetting.findUniqueOrThrow({
      where: { id: "business" },
    }),
  }));
}
const { "quick-pass": home, east, west } = merchants;
const order = { day: today, personal: 15, paid: 20, dealerUnits: 3 };
const next = "2026-01-06";
const change = (value: unknown, expected = 0, effective = today) => ({
  expected,
  effective,
  change: { level: "business", value },
});
describe("configuration contract", () => {
  it("rejects foreign fields, service connections, retired tools and station-level pay", () => {
    for (const invalid of [
      { businessId: "east" },
      { stationId: "e1" },
      { credentials: {} },
      { entitlements: ["marketing"] },
      { theme: "url(no)" },
      { price: 0.5 },
      { contact: { ...east.contact, email: "a@example.org" } },
      { features: ["rental"] },
      { features: ["carwash"] },
      { hours: Array(7).fill(["19:00", "09:00"]) },
      { holidays: ["2026-02-29"] },
    ])
      expect(company.safeParse({ ...east, ...invalid }).success).toBe(false);
    for (const invalid of [
      { pay: home.pay },
      { billing: west.billing },
      { name: "other" },
      { logo: home.logo },
      { price: null },
    ])
      expect(station.safeParse(invalid).success).toBe(false);
    expect(
      publishRequest.safeParse({ ...change(east), actor: "westOwner" }).success,
    ).toBe(false);
  });
  it("resolves whole calendars and explicit closures without falling back across businesses", () => {
    expect(() => resolve(undefined, {})).toThrow();
    expect(hoursOn(east, today)).toEqual(["08:00", "17:30"]);
    expect(hoursOn(east, east.holidays[0])).toBeNull();
    expect(hoursOn(resolve(east, { holidays: [] }), east.holidays[0])).toEqual([
      "08:00",
      "17:30",
    ]);
    expect(
      hoursOn(resolve(east, { hours: Array(7).fill(null) }), today),
    ).toBeNull();
    expect(resolve(east, { reorder: 0 }).reorder).toBe(0);
  });
  it("intersects eligibility, explicit choice, readiness and permission for every combination", () => {
    for (let i = 0; i < 16; i++)
      expect(
        enabledFor(
          "marketing",
          i & 1 ? ["marketing"] : [],
          i & 2 ? ["marketing"] : [],
          !!(i & 4),
          !!(i & 8),
        ),
      ).toBe(i === 15);
  });
  it("uses existing managed estimate and issue offsets as compatibility examples, with exact amounts", () => {
    expect(home.price).toBe(DEFAULT_TEST_PRICE_CENTS);
    expect(home.billing.net).toBe(INVOICE_DUE_DAYS_AFTER_ISSUE);
    expect(example(home, order, ["QP-2026-0011"])).toMatchObject({
      estimateCents: 40000,
      payroll: { totalCents: 12375 },
      invoice: { number: "QP-2026-0012", due: "2026-01-20", totalCents: 4500 },
    });
    expect(() => example(home, { ...order, paid: 100001 }, [])).toThrow();
  });
});
describe.skipIf(process.env.RUN_CONFIG_TRIAL !== "1")(
  "dedicated configuration drill",
  () => {
    let actors: Awaited<ReturnType<typeof start>>,
      before: string,
      originalAuditIds: string[];
    let legacy: Awaited<ReturnType<typeof managed>>;
    beforeAll(async () => {
      actors = await start();
      originalAuditIds = (
        await db.auditLog.findMany({ select: { id: true } })
      ).map((r) => r.id);
      before = await legacyDigest();
      legacy = await managed();
      for (const [actor, config] of [
        [actors.home, home],
        [actors.east, east],
        [actors.west, west],
      ] as const)
        expect(await publish(actor, change(config), actor.code())).toBe(1);
    }, 90000);
    afterAll(stop);
    it("reads independent branding, contacts, terms, hours, pay, schedule intent and eligibility", async () => {
      for (const [a, v] of [
        [actors.home, home],
        [actors.east, east],
        [actors.west, west],
      ] as const) {
        const { value, eligible } = await settings(a, today);
        expect(value).toEqual(v);
        expect(
          enabledFor("marketing", value.features, eligible, true, true),
        ).toBe(a !== actors.west);
        await expect(settings(a, "2026-01-04")).rejects.toThrow("Unconfigured");
      }
    });
    it("gives a business manager no configuration or entitlement authority", async () => {
      const a = actors.manager;
      expect((await counter(a, today)).price).toBe(west.price);
      await expect(settings(a, today)).rejects.toThrow();
      await expect(
        publish(a, change(west, 1, next), a.code()),
      ).rejects.toThrow();
      await expect(consolidated(a)).rejects.toThrow();
      await expect(
        access(
          actors.west,
          "config-view",
          ({ tx }) =>
            tx.$executeRaw`UPDATE config_trial.plan SET eligible=ARRAY['marketing']`,
        ),
      ).rejects.toThrow(/permission denied/);
    });
    it("limits the station manager to an operational projection even with direct SQL", async () => {
      const a = actors.limited;
      expect(await counter(a, today)).toEqual({
        name: home.name,
        theme: home.theme,
        price: home.price,
        hours: home.hours,
        holidays: home.holidays,
      });
      await expect(settings(a, today)).rejects.toThrow();
      await expect(publish(a, change(east), a.code())).rejects.toThrow();
      await expect(consolidated(a)).rejects.toThrow();
      await access(a, "emissions", async ({ tx }) => {
        expect(await tx.$queryRaw`SELECT * FROM config_trial.edition`).toEqual(
          [],
        );
        expect(await tx.$queryRaw`SELECT * FROM config_trial.plan`).toEqual([]);
        for (const [b, s] of [
          ["quick-pass", "q1"],
          ["east", "e1"],
        ])
          expect(
            await tx.$queryRaw`SELECT * FROM config_trial.counter(${b},${s},${today}::date)`,
          ).toEqual([]);
      });
    });
    it("blocks stale choices, foreign logos, missing proof and unscoped writes", async () => {
      const { home: h, east: e, west: w } = actors;
      await expect(settings({ ...h, nonce: e.nonce }, today)).rejects.toThrow();
      await expect(
        publish(w, change({ ...west, logo: east.logo }, 1, next), w.code()),
      ).rejects.toThrow(/row-level security/);
      await expect(publish(h, change(home, 1, next), "")).rejects.toThrow();
      await access(e, "config-view", async ({ tx }) => {
        expect(
          await tx.$queryRaw`SELECT business FROM config_trial.edition`,
        ).toEqual([{ business: "east" }]);
      });
      await expect(
        access(
          h,
          "config-view",
          ({ tx, actor }) => tx.$executeRaw`
    INSERT INTO config_trial.edition(business,station,effective,revision,payload,actor)
    VALUES ('east','e2',CURRENT_DATE,1,'{}',${actor})`,
        ),
      ).rejects.toThrow(/row-level security/);
      await db.$transaction(async (tx) => {
        await tx.$executeRawUnsafe("SET LOCAL ROLE qp_config");
        expect(await tx.$queryRaw`SELECT * FROM config_trial.edition`).toEqual(
          [],
        );
      });
    });
    it("rejects cross-business publication with a genuine owner write permit", async () => {
      const owner = actors.home;
      await expect(
        access(
          owner,
          "config-publish",
          ({ tx, actor }) => tx.$executeRaw`
      INSERT INTO config_trial.edition(business,station,effective,revision,payload,actor)
      VALUES ('east','e2',CURRENT_DATE,1,'{}',${actor})`,
          owner.code(),
        ),
      ).rejects.toThrow(/row-level security/);
    });
    it("serializes conflicting publications and preserves the prior effective day", async () => {
      const w = actors.west;
      const writes = await Promise.allSettled(
        [1900, 1925].map((price) =>
          publish(w, change({ ...west, price }, 1, next), w.code()),
        ),
      );
      expect(writes.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(writes.find((r) => r.status === "rejected")?.reason.message).toBe(
        "Stale revision",
      );
      expect((await settings(w, today)).value.price).toBe(1875);
      expect([1900, 1925]).toContain((await settings(w, next)).value.price);
      expect(await freeze(w, order, w.code())).toMatchObject({
        estimateCents: 37500,
        invoice: { number: "INV-2026-0001", totalCents: 5151 },
        payroll: { totalCents: 13375 },
      });
    });
    it("applies only selected station overrides, prevents backdating and consolidates within one business", async () => {
      const a = actors.east;
      expect(await freeze(a, order, a.code())).toMatchObject({
        invoice: { number: "INV-2026-0001", totalCents: 4824 },
        payroll: { totalCents: 12900 },
      });
      const b = await workspace(a.key, "e2");
      await expect(counter(a, today)).rejects.toThrow();
      const override = {
        price: 2400,
        hours: [["11:00", "16:00"], ...east.hours.slice(1)],
        holidays: [],
        reorder: 0,
      };
      await publish(
        b,
        { ...change(null), change: { level: "station", value: override } },
        a.code(),
      );
      expect((await settings(b, today)).value).toEqual({
        ...east,
        ...override,
      });
      expect(await counter(b, today)).toMatchObject({
        price: 2400,
        hours: override.hours,
      });
      expect(await freeze(b, { ...order, day: next }, a.code())).toMatchObject({
        invoice: { number: "INV-2026-0002" },
      });
      const first = await workspace(a.key, "e1");
      expect((await settings(first, next)).value).toEqual(east);
      await expect(
        publish(first, change(east, 1, next), a.code()),
      ).rejects.toThrow("Closed");
      expect(await consolidated(first)).toEqual([
        { station: "e1", paid: "20", estimate: "45000", billed: "4824" },
        { station: "e2", paid: "20", estimate: "48000", billed: "4824" },
        { station: null, paid: "40", estimate: "93000", billed: "9648" },
      ]);
    });
    it("keeps frozen issuer, due date, number, estimate and compensation through policy changes", async () => {
      const a = actors.home;
      const old = await freeze(a, order, a.code());
      const changed = {
        ...home,
        name: "Synthetic New",
        price: 2600,
        billing: { ...home.billing, unit: 1900, net: 21 },
        pay: { daily: 15000, threshold: 15, rate: 100 },
      };
      await publish(a, change(changed, 1, next), a.code());
      const updated = await freeze(a, { ...order, day: next }, a.code());
      expect(updated).toMatchObject({
        estimateCents: 52000,
        payroll: { totalCents: 15000 },
        invoice: {
          issuer: { name: changed.name },
          due: "2026-01-27",
          number: "QP-2026-0002",
          totalCents: 5700,
        },
      });
      expect(await history(a)).toEqual([
        { snapshot: old },
        { snapshot: updated },
      ]);
      expect((await settings(a, today)).value).toEqual(home);
      await expect(
        access(
          a,
          "config-view",
          ({ tx }) =>
            tx.$executeRaw`UPDATE config_trial.sample SET snapshot='{}'`,
        ),
      ).rejects.toThrow(/permission denied/);
      await expect(
        db.$executeRaw`UPDATE config_trial.sample SET snapshot=snapshot WHERE business='quick-pass'`,
      ).rejects.toThrow("Frozen evidence");
    });
    it("preserves existing scoped Quick Pass readers, issuer and explicit saved choices", async () => {
      expect(legacy).toMatchObject({
        brand: { name: "Quick Pass Emissions", wordmark: false },
        originalIssuer: true,
        price: 2000,
        prefix: "QP",
        terms: { defaultRateCents: 1500, termsDays: 30, taxBps: 0 },
        saved: {
          id: "business",
          businessId: "quick-pass",
          features: { marketing: false, payrollTracking: true },
          featureRevision: 9,
          paydayWeekday: 4,
        },
      });
      expect(await managed()).toEqual(legacy);
    });
    it("reconciles all original rows and exactly the committed step-up events", async () => {
      expect((await legacyDigest(originalAuditIds)) === before).toBe(true);
      const additions = await db.auditLog.findMany({
        where: { id: { notIn: originalAuditIds } },
        select: { action: true },
      });
      expect(additions).toEqual(
        Array(11).fill({ action: "ACCESS_RECOVERY_CODE_USED" }),
      );
      expect(
        await db.accessEvent.count({ where: { action: "config-publish" } }),
      ).toBe(6);
      expect(
        await db.accessEvent.count({ where: { action: "config-freeze" } }),
      ).toBe(5);
    });
  },
);
