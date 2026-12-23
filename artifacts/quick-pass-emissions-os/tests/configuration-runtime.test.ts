import { randomUUID } from "node:crypto";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { systemDb as db } from "@/lib/system-db";
import { businessDate, addDays } from "@/lib/time";
import { start, stop } from "./configuration-design/fixtures";
import { workspace } from "./identity-design/operations";
import { allowManualFixture } from "../review/gcaf-fixtures";
import { workerStep } from "@/modules/gcaf/retrieval/worker";
import { provider, report } from "@/modules/identity/resources";
import { operate } from "@/modules/operations/service";
import { accountView } from "@/modules/identity/membership";
import { attest } from "../scripts/configuration-grant";
import { BUSINESS_FEATURE_KEYS } from "@/modules/configuration/features";
import { effective, type Section } from "@/modules/configuration/contract";
import type { SettingsView } from "@/modules/configuration/service";
import { dispatchDigests } from "@/modules/configuration/worker";

const day = businessDate(),
  future = addDays(day, 1);
type Actor = Awaited<ReturnType<typeof workspace>>;
const proposal = (
  section: Section,
  settings: object,
  options: object = {},
) => ({
  section,
  level: "business",
  expected: 0,
  requestId: randomUUID(),
  effectiveDate: day,
  reason: "Synthetic owner review",
  settings,
  ...options,
});
type Change = ReturnType<typeof proposal> & { confirmManagedTerms?: boolean };
async function approve(a: Actor, change: Change) {
  const { preview } = (await a.run("settings", { change })) as {
    preview: string;
  };
  return a.run("publishSettings", { change, preview });
}
async function view(a: Actor) {
  return (await a.run("settings")) as SettingsView;
}
const flags = Object.fromEntries(BUSINESS_FEATURE_KEYS.map((k) => [k, true]));
const grant = (
  businessId: string,
  kind: string,
  binding: string,
  enabled = true,
  expected = 0,
) =>
  attest({
    businessId,
    kind,
    binding,
    enabled,
    expected,
    evidence: randomUUID(),
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
  });
const terms = { unitCents: 1700, termsDays: 24, taxBps: 50 };
const pay = {
  kind: "DAILY",
  amountCents: 14300,
  scheduledDaysPerWeek: null,
  scheduledMinutesPerDay: null,
  eligible: true,
  threshold: 11,
  rateCents: 80,
  volumeThreshold: null,
  volumeIncreaseCents: null,
};

describe.skipIf(process.env.RUN_SETTINGS_RUNTIME !== "1")(
  "isolated settings with real workspace authorization",
  () => {
    let a: Awaited<ReturnType<typeof start>>;
    let oldInvoice: unknown, oldInput: unknown;
    beforeAll(async () => {
      a = await start();
      oldInvoice = await db.dealerInvoice.findFirstOrThrow();
      oldInput = await db.payrollInput.findFirstOrThrow();
    }, 90000);
    afterAll(stop);
    it("keeps manager, station and stale session access out of owner settings", async () => {
      for (const user of [a.limited, a.manager]) {
        await expect(view(user)).rejects.toThrow();
        await expect(
          approve(user, proposal("pricing", { priceCents: 1 })),
        ).rejects.toThrow();
      }
      await expect(
        a.east.run("settings", { businessId: "west" }),
      ).rejects.toThrow();
      await expect(
        a.east.run("settings", {
          change: proposal(
            "assignment",
            { assigned: true },
            { target: "employee-staff", level: "station" },
          ),
        }),
      ).rejects.toThrow();
      await db.$transaction(async (tx) => {
        await tx.$executeRawUnsafe("SET LOCAL ROLE qp_operations");
        expect(
          await tx.$queryRaw`SELECT * FROM "ConfigurationRevision"`,
        ).toEqual([]);
      });
    });
    it("saves independent membership-scoped identity, prices, pay defaults, calendars and billing", async () => {
      for (const [i, owner] of [a.home, a.east, a.west].entries()) {
        const name = ["Managed fixture", "Eastern example", "Western example"][
          i
        ];
        await approve(
          owner,
          proposal("profile", {
            name,
            address: i + " Example Lane",
            phone: "202-555-0100",
            email: i + "@example.test",
            theme: ["harbor", "forest", "plum"][i],
            logo: i === 2 ? Buffer.alloc(40960, 127).toString("base64") : null,
          }),
        );
        await approve(
          owner,
          proposal("pricing", { priceCents: 2000 + i * 50 }),
        );
        await approve(
          owner,
          proposal("hours", {
            week: Array(7).fill(["0" + (i + 7) + ":00", "17:00"]),
            holidays: [addDays(day, i + 5)],
          }),
        );
        await approve(
          owner,
          proposal("pay", { ...pay, amountCents: pay.amountCents + i * 500 }),
        );
        await approve(
          owner,
          proposal(
            "billing",
            {
              ...terms,
              prefix: i === 0 ? "QP" : "INV",
              termsDays: terms.termsDays + i,
            },
            i === 0 ? { effectiveDate: future, confirmManagedTerms: true } : {},
          ),
        );
        const session = await accountView(owner.key);
        expect(session.stage === "ready" && session.selected?.business).toBe(
          name,
        );
        const v = await view(owner);
        expect(v.rows).toHaveLength(5);
        expect(effective(v.rows, "pricing", null, day)?.value.priceCents).toBe(
          2000 + i * 50,
        );
        expect(
          effective(v.rows, "billing", null, future)?.value.termsDays,
        ).toBe(24 + i);
        expect(effective(v.rows, "pay", null, day)?.value.amountCents).toBe(
          pay.amountCents + i * 500,
        );
        expect(await owner.run("dashboard")).toMatchObject({
          operatingToday: [
            { priceCents: 2000 + i * 50, hours: "0" + (i + 7) + ":00 – 17:00" },
          ],
        });
      }
    }, 40000);
    it("requires a prospective Quick Pass decision and binds previews to actor and values", async () => {
      const proposed = proposal(
        "billing",
        { ...terms, prefix: "QP" },
        { expected: 1, effectiveDate: addDays(day, 3) },
      );
      await expect(approve(a.home, proposed)).rejects.toThrow();
      await expect(
        approve(a.home, {
          ...proposed,
          confirmManagedTerms: true,
          effectiveDate: day,
        }),
      ).rejects.toThrow();
      const change = proposal(
        "pricing",
        { priceCents: 2350 },
        { expected: 1, effectiveDate: future },
      );
      const { preview } = (await a.east.run("settings", { change })) as {
        preview: string;
      };
      for (const user of [a.home, a.west])
        await expect(
          user.run("publishSettings", { change, preview }),
        ).rejects.toThrow();
      await expect(
        a.east.run("publishSettings", {
          change: { ...change, settings: { priceCents: 1 } },
          preview,
        }),
      ).rejects.toThrow();
      const result = await a.east.run("publishSettings", { change, preview });
      expect(await a.east.run("publishSettings", { change, preview })).toEqual(
        result,
      );
      const v = await view(a.east);
      expect(effective(v.rows, "pricing", null, day)?.value.priceCents).toBe(
        2050,
      );
      expect(effective(v.rows, "pricing", null, future)?.value.priceCents).toBe(
        2350,
      );
    });
    it("accepts only one concurrent correction and retains the superseded pending revision", async () => {
      const attempts = await Promise.all(
        [2200, 2300].map(async (priceCents) => {
          const change = proposal(
            "pricing",
            { priceCents },
            { effectiveDate: future, expected: 2 },
          );
          const { preview } = (await a.east.run("settings", { change })) as {
            preview: string;
          };
          return { change, preview };
        }),
      );
      const writes = await Promise.allSettled(
        attempts.map((r) => a.east.run("publishSettings", r)),
      );
      expect(writes.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const rows = (await view(a.east)).rows.filter(
        (r) => r.section === "pricing",
      );
      expect(rows.map((r) => r.revision)).toEqual([3, 2, 1]);
      expect(effective(rows, "pricing", null, day)?.value.priceCents).toBe(
        2050,
      );
      expect([2200, 2300]).toContain(
        effective(rows, "pricing", null, future)?.value.priceCents,
      );
    });
    it("enforces plan revocation on navigation, direct operations and reports", async () => {
      await approve(a.west, proposal("features", flags));
      await a.west.run("campaigns");
      await grant("west", "feature", "marketing", false);
      await expect(a.west.run("campaigns")).rejects.toThrow();
      await expect(a.west.run("invoices")).rejects.toThrow();
      await expect(
        report(a.west.key, { nonce: a.west.nonce, domain: "billing" }),
      ).rejects.toThrow();
      for (const command of [
        "features",
        "terms",
        "orderSettings",
        "businessName",
      ]) {
        await expect(
          operate(a.west.key, {
            nonce: a.west.nonce,
            command,
            data: { revision: 0, feature: "marketing", enabled: true },
          }),
        ).rejects.toThrow();
      }
      const session = await accountView(a.west.key);
      expect(
        session.stage === "ready" && session.selected?.features.marketing,
      ).toBe(false);
      await expect(
        approve(
          a.west,
          proposal("features", flags, { expected: 1, effectiveDate: future }),
        ),
      ).rejects.toThrow();
      await grant("west", "feature", "marketing", true, 1);
      await a.west.run("campaigns");
    });
    it("keeps employee terms dated and station assignments separate from membership", async () => {
      const employeeId = "employee-staff";
      await db.employee.update({
        where: { id: employeeId },
        data: { jobRole: "Inspector" },
      });
      await approve(a.home, proposal("pay", pay, { target: employeeId }));
      await approve(
        a.home,
        proposal(
          "assignment",
          { assigned: true },
          { target: employeeId, level: "station" },
        ),
      );
      expect(
        await db.payArrangement.findFirst({ where: { employeeId } }),
      ).toMatchObject({ amountCents: 14300 });
      expect(
        await db.commissionPolicy.findFirst({ where: { employeeId } }),
      ).toMatchObject({
        threshold: 11,
        attribution: "PERSONAL_APPROVED_DAILY",
      });
      expect(await db.accessMember.count({ where: { subject: "staff" } })).toBe(
        0,
      );
      await expect(
        approve(a.east, proposal("pay", pay, { target: employeeId })),
      ).rejects.toThrow();
    });
    it("applies dealer terms and series to a real invoice, retaining amounts after a future correction", async () => {
      await a.east.run("dealer", {
        name: "Partner",
        billingAddress: "1 Example",
        code: "EAST",
      });
      const dealer = await db.dealership.findFirstOrThrow({
        where: { businessId: "east" },
      });
      expect(dealer.termsDays).toBe(25);
      await approve(
        a.east,
        proposal(
          "dealer",
          { unitCents: 1650, termsDays: 7, taxBps: 100 },
          { target: dealer.id },
        ),
      );
      await a.east.run("service", {
        dealershipId: dealer.id,
        date: day,
        description: "Inspection",
        quantity: 2,
        reference: "fixture-service",
        evidence: "Signed fixture",
      });
      const service = await db.dealerService.findFirstOrThrow({
        where: { businessId: "east" },
      });
      expect(service.unitCents).toBe(1650);
      await a.east.run("invoice", {
        issueDate: day,
        dealershipId: dealer.id,
        serviceIds: [service.id],
        notes: "",
      });
      const row = await db.dealerInvoice.findFirstOrThrow({
        where: { businessId: "east" },
      });
      expect(row).toMatchObject({
        number: "INV-" + day.slice(0, 4) + "-0001",
        dueDate: addDays(day, 7),
        totalCents: 3333,
      });
      await approve(
        a.east,
        proposal("dealer", terms, {
          target: dealer.id,
          effectiveDate: future,
          expected: 1,
        }),
      );
      expect(
        await db.dealerInvoice.findUnique({ where: { id: row.id } }),
      ).toEqual(row);
    });
    it("uses verified addresses only, checks revocation at dispatch and never sends", async () => {
      await approve(a.east, proposal("features", flags));
      const digest = proposal("digest", {
        enabled: true,
        sender: "from@example.test",
        recipient: "to@example.test",
        days: [1, 2, 3, 4, 5, 6, 7],
        at: "00:00",
      });
      await grant("east", "sender", "from@example.test");
      await grant("west", "recipient", "to@example.test");
      await expect(approve(a.east, digest)).rejects.toThrow();
      await grant("east", "recipient", "to@example.test");
      await approve(a.east, digest);
      await grant("east", "recipient", "to@example.test", false, 1);
      await grant("quick-pass", "sender", "from@example.test");
      await grant("quick-pass", "recipient", "to@example.test");
      await approve(a.home, proposal("features", flags));
      await approve(a.home, digest);
      const runs = await Promise.all([dispatchDigests(), dispatchDigests()]);
      expect(runs[0] + runs[1]).toBe(
        2 +
          (await db.station.count({
            where: { businessId: "quick-pass", active: true },
          })),
      );
      expect((await view(a.home)).runs).toEqual([
        { day, outcome: "SIMULATED" },
      ]);
      expect(await dispatchDigests()).toBe(0);
      expect((await view(a.east)).runs).toEqual([{ day, outcome: "BLOCKED" }]);
    });
    it("applies only authorized station overrides and keeps shared ledgers separate", async () => {
      const importVisit = async (
        actor: Actor,
        station: string,
        number: string,
      ) => {
        await allowManualFixture(db, "east", station);
        const body =
          "Station ID,Inspection ID,Test Date,VIN,Result,Payment\r\n" +
          [number, "FIXTURE-1", day, "1HGCM82633A004352", "Pass", "PAID"].join(
            ",",
          );
        const jobId = await provider(actor.key, {
          nonce: actor.nonce,
          operation: "preview",
          data: { body, start: day, end: day, total: 1 },
        });
        await provider(actor.key, {
          nonce: actor.nonce,
          operation: "decide",
          data: { jobId, action: "APPROVE" },
          code: a.east.code(),
        });
        expect(await workerStep("history")).toBe("DONE");
      };
      await importVisit(a.east, "e1", "GA440003");
      const second = await workspace(a.east.key, "e2");
      await approve(
        second,
        proposal("pricing", { priceCents: 2450 }, { level: "station" }),
      );
      await approve(
        second,
        proposal(
          "hours",
          { week: Array(7).fill(null), holidays: [] },
          { level: "station" },
        ),
      );
      expect(await second.run("dashboard")).toMatchObject({
        operatingToday: [{ priceCents: 2450, hours: "Closed" }],
      });
      await expect(view(a.east)).rejects.toThrow();
      await expect(second.run("certificates")).rejects.toThrow();
      await importVisit(second, "e2", "GA440004");
      const first = await workspace(a.east.key, "e1");
      expect(await first.run("dashboard")).toMatchObject({
        operatingToday: [{ priceCents: 2050 }],
      });
      const result = await first.run("settings", { start: day, end: day });
      expect(result).toMatchObject([
        { paid: 1, estimateCents: 2050 },
        { paid: 1, estimateCents: 2450 },
        { paid: 2, estimateCents: 4500 },
      ]);
      expect(
        await a.home.run("settings", { start: day, end: day }),
      ).toMatchObject([
        { tests: 0 },
        { tests: 0 },
        { tests: 0, estimateCents: null },
      ]);
      await approve(
        first,
        proposal("stock", {
          minimumOrder: 500,
          reorderPoint: 20,
          leadDays: 1,
          windowDays: 10,
        }),
      );
      await expect(
        first.run("requestPurchase", { quantity: 400, reason: "insufficient" }),
      ).rejects.toThrow();
      await first.run("requestPurchase", { quantity: 500, reason: "Fixture" });
      expect(
        await db.certificatePurchase.count({
          where: { businessId: "east", minimumOrder: 500 },
        }),
      ).toBe(1);
      expect(
        await db.dealerInvoice.findFirst({
          where: { businessId: "quick-pass" },
        }),
      ).toEqual(oldInvoice);
      expect(
        await db.payrollInput.findFirst({
          where: { businessId: "quick-pass" },
        }),
      ).toEqual(oldInput);
      await expect(
        db.configurationRevision.updateMany({ data: { reason: "rewrite" } }),
      ).rejects.toThrow("append-only");
    });
  },
);
