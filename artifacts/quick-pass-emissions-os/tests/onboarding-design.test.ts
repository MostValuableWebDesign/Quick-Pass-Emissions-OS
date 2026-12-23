import { randomBytes, randomUUID } from "node:crypto";
import { duration } from "@/modules/onboarding/boundary";
import { exercise } from "./onboarding-design/browser";
import { afterAll, beforeAll, describe, it, expect, vi } from "vitest";
import { systemDb as db } from "@/lib/system-db";
import { businessDate } from "@/lib/time";
import {
  sendChallenge,
  resetPassword,
  signed,
  digest,
} from "@/modules/identity/account";
import {
  acceptInvite,
  createInvite,
  accountView,
} from "@/modules/identity/membership";
import { report, provider } from "@/modules/identity/resources";
import { workerStep } from "@/modules/gcaf/retrieval/worker";
import { allowManualFixture } from "../review/gcaf-fixtures";
import { email, password, login } from "./identity-design/fixture";
import { workspace } from "./identity-design/operations";
import { stop } from "./configuration-design/fixtures";
import {
  setup,
  profile,
  ready,
  enroll,
  message,
  prepare,
} from "./onboarding-design/fixtures";
import {
  staffInvite,
  mine,
  issue,
  additional,
  register,
} from "@/modules/onboarding/access";
import {
  nextStep,
  validate,
  stationNumber,
} from "@/modules/onboarding/contract";
import {
  attest,
  location,
  autosave,
  available,
  save,
  resume,
  adjudicate,
  queue,
} from "@/modules/onboarding/wizard";
import {
  activateLocation,
  activate,
  completeLater,
  retireDue,
} from "@/modules/onboarding/provision";

describe("setup contract", () => {
  it("rejects extra authority and protects required steps", () => {
    expect(() => validate("profile", { ...profile, role: "OWNER" })).toThrow();
    expect(() => validate("station", null)).toThrow();
    expect(() =>
      validate("station", {
        name: "Example",
        number: "GA123456",
        verified: true,
      }),
    ).toThrow();
    expect(() => validate("gcaf", { password: "synthetic" })).toThrow();
    expect(() => validate("pricing", { priceCents: 1.1 })).toThrow();
    expect(validate("pay", null)).toBeNull();
    expect(stationNumber.parse(" ga123456 ")).toBe("GA123456");
    expect(nextStep({})).toBe("profile");
  });
  it("accepts bounded operator lifetimes without customer plan inputs", () => {
    try {
      vi.stubEnv("QP_TRIAL_DAYS", "28");
      vi.stubEnv("QP_DEMO_DAYS", "2");
      expect(duration("TRIAL")).toBe(28);
      expect(duration("DEMO")).toBe(2);
      vi.stubEnv("QP_TRIAL_DAYS", "0");
      expect(() => duration("TRIAL")).toThrow();
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("cannot dispatch a registration outside the isolated runner", async () => {
    vi.stubEnv("QP_ONBOARDING", "0");
    try {
      await expect(register({})).rejects.toThrow("Workspace access denied");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe.skipIf(process.env.RUN_ONBOARDING_TRIAL !== "1")(
  "private onboarding trial",
  () => {
    let a: Awaited<ReturnType<typeof setup>>;
    let sam: Awaited<ReturnType<typeof enroll>>;
    const historical = () =>
      Promise.all([
        db.business.findUniqueOrThrow({ where: { id: "quick-pass" } }),
        db.station.findMany({
          where: { businessId: "quick-pass" },
          orderBy: { id: "asc" },
        }),
        db.stationRecord.findMany({
          where: { businessId: "quick-pass" },
          orderBy: { id: "asc" },
        }),
        db.dealerInvoice.findMany({ where: { businessId: "quick-pass" } }),
        db.payrollInput.findMany({ where: { businessId: "quick-pass" } }),
        db.user.findFirstOrThrow({
          where: { id: "original" },
          include: { accounts: true, employee: true },
        }),
      ]);
    let before: Awaited<ReturnType<typeof historical>>;
    beforeAll(async () => {
      a = await setup();
      before = await historical();
    }, 90000);
    afterAll(stop);
    it("refuses unauthorized issuers, expired invitations, token swaps and duplicate accounts", async () => {
      await expect(
        issue(a.home.key, {
          purpose: "INVITE",
          email: email("pat"),
          mode: "TRIAL",
          code: a.home.code(),
        }),
      ).rejects.toThrow();
      const token = await a.ticket("pat", "INVITE");
      const input = { email: email("pat"), name: "Pat", password, token };
      await expect(
        register({ ...input, email: email("other") }),
      ).rejects.toThrow();
      await db.$executeRaw`UPDATE "EnrollmentPermit" SET expires=clock_timestamp() WHERE digest=${digest(token)}`;
      await expect(register(input)).rejects.toThrow();
      await expect(
        register({
          ...input,
          email: email("original").toUpperCase(),
          token: await a.ticket("original"),
        }),
      ).rejects.toThrow();
      expect(await db.user.count({ where: { id: "original" } })).toBe(1);
    });
    it("persists failed signup limits without creating homes or credentials", async () => {
      const input = {
        name: "Blocked",
        email: email("blocked"),
        password,
        token: randomBytes(32).toString("hex"),
      };
      const count = await db.business.count();
      for (let i = 0; i < 4; i++)
        await expect(register(input)).rejects.toThrow();
      const valid = await a.ticket("blocked");
      await expect(register({ ...input, token: valid })).rejects.toThrow();
      expect(
        await db.$queryRaw`SELECT used FROM "EnrollmentPermit" WHERE digest=${digest(valid)}`,
      ).toEqual([{ used: null }]);
      expect(
        await db.rateLimit.findUnique({
          where: { key: "workspace:" + digest("enroll:" + input.email) },
        }),
      ).toMatchObject({ count: 5 });
      expect(await db.business.count()).toBe(count);
      expect(await db.user.count({ where: { email: input.email } })).toBe(0);
    });
    it("redeems an invitation once during concurrent registration and requires verification plus MFA", async () => {
      const token = await a.ticket("sam", "INVITE");
      const input = { token, email: email("sam"), name: "Sam", password };
      const attempts = await Promise.allSettled([
        register(input),
        register({ ...input, email: input.email.toUpperCase() }),
      ]);
      expect(attempts.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      await expect(register(input)).rejects.toThrow();
      sam = await enroll("sam");
      expect(await mine(a.east.key)).toEqual([]);
      await expect(resume(a.east.key, sam.id)).rejects.toThrow();
      await expect(
        mine({ ...sam.key, proofDigest: undefined }),
      ).rejects.toThrow();
      expect(
        await db.accessMember.count({ where: { subject: sam.key.subject } }),
      ).toBe(0);
      expect(await db.station.count()).toBe(5);
      await expect(
        db.$transaction(async (tx) => {
          await tx.$executeRawUnsafe("SET LOCAL ROLE qp_operations");
          await tx.$queryRaw`SELECT id FROM "EnrollmentDraft"`;
        }),
      ).rejects.toThrow(/permission denied/);
      await db.$transaction(async (tx) => {
        await tx.$executeRawUnsafe("SET LOCAL ROLE qp_enroll");
        expect(await tx.$queryRaw`SELECT id FROM "EnrollmentDraft"`).toEqual(
          [],
        );
      });
    });
    it("resumes from the authoritative checkpoint, rejects stale or foreign writes and reserved station numbers", async () => {
      const { key, id } = sam;
      const one = { id, version: 0, section: "profile", value: profile };
      await expect(save(a.east.key, one)).rejects.toThrow();
      await expect(
        autosave(key, {
          id,
          version: 0,
          section: "profile",
          fields: { password: "no" },
        }),
      ).rejects.toThrow();
      await expect(
        autosave(a.east.key, {
          id,
          version: 0,
          section: "profile",
          fields: { name: "no" },
        }),
      ).rejects.toThrow();
      await save(key, one);
      await expect(save(key, one)).rejects.toThrow();
      const draft = await resume(key, id);
      expect(draft.step).toBe("station");
      await expect(
        save(key, {
          id,
          section: "station",
          version: 1,
          value: { number: " ga440001 ", name: "Existing" },
        }),
      ).rejects.toThrow();
      expect((await resume(key, id)).version).toBe(1);
      await save(key, {
        id,
        version: 1,
        section: "station",
        value: { number: "GA990010", name: "Old pending claim" },
      });
      const pending = await resume(key, id);
      await db.$executeRaw`UPDATE "EnrollmentClaim" SET expires=clock_timestamp() WHERE id=${pending.station!.id}::uuid`;
      expect((await resume(key, id)).station?.state).toBe("EXPIRED");
      await save(key, {
        id,
        version: pending.version,
        section: "station",
        value: { number: "GA990001", name: "New location" },
      });
      const v = await prepare(key, id, "GA990001", true);
      expect(v.step).toBe("review");
      await expect(
        activate(key, {
          id,
          version: v.version,
          preview: v.preview,
          confirm: true,
          code: sam.code(),
        }),
      ).rejects.toThrow();
      await expect(
        adjudicate(key, {
          claim: v.station!.id,
          number: "GA990001",
          approve: true,
          code: sam.code(),
          evidence: randomUUID(),
        }),
      ).rejects.toThrow();
      await expect(queue(key)).rejects.toThrow();
      expect(await queue(a.west.key)).toMatchObject([
        { id: v.station!.id, business: profile.name, station: "New location" },
      ]);
      await expect(a.decide(v.station!.id, "GA990002")).rejects.toThrow();
      await a.decide(v.station!.id, "GA990001");
    });
    it("rolls back a mid-provisioning interruption and commits one workspace under retry", async () => {
      const { id, key } = sam;
      const { version, preview } = await resume(key, id);
      // Simulate a different operator recording a provider alias after
      // review. Recheck only the fingerprint retained for activation.
      await expect(
        db.$transaction(async (tx) => {
          const other = await tx.station.findFirstOrThrow({
            where: { businessId: { not: "quick-pass" }, gcafConnection: null },
          });
          await tx.stationGcafConnection.create({
            data: {
              businessId: other.businessId,
              stationId: other.id,
              stationHash: other.stationHash,
              providerKind: "SYNTHETIC",
              verifiedStationNumber: " ga990001 ",
            },
          });
          await available(tx, digest("GA990001"));
          throw Error("Unexpectedly allowed a conflicting alias");
        }),
      ).rejects.toThrow("Workspace access denied");
      const v = { id, version, preview, code: sam.code(), confirm: true };
      await expect(
        activate(key, { ...v, preview: "0".repeat(64) }),
      ).rejects.toThrow();
      await db.$transaction(async (tx) => {
        await tx.$executeRawUnsafe("SET LOCAL ROLE qp_provision");
        expect(
          await tx.$executeRaw`UPDATE "EnrollmentClaim" SET state='BOUND' WHERE state='VERIFIED'`,
        ).toBe(0);
      });
      await expect(
        activate(key, v, () => {
          throw Error("worker stopped");
        }),
      ).rejects.toThrow("worker stopped");
      expect((await ready(key)).choices).toHaveLength(0);
      expect(await db.station.count()).toBe(5);
      expect(await db.configurationGrant.count()).toBe(0);
      const [businessId, retried] = await Promise.all([
        activate(key, v),
        activate(key, v),
      ]);
      expect(retried).toBe(businessId);
      const where = { businessId };
      const receipt = await db.enrollmentDraft.findUniqueOrThrow({
        where: { business: businessId },
      });
      expect(
        Math.round(
          (receipt.expires!.getTime() - receipt.activated!.getTime()) /
            86400000,
        ),
      ).toBe(14);
      expect(
        (await db.configurationGrant.findMany({ where })).every(
          (r) => r.expiresAt?.getTime() === receipt.expires!.getTime(),
        ),
      ).toBe(true);
      expect(await db.station.count({ where })).toBe(1);
      expect(await db.accessMember.count({ where })).toBe(1);
      expect(await db.configurationRevision.count({ where })).toBe(7);
      expect(await db.configurationGrant.count({ where })).toBe(4);
      expect(await db.employee.count({ where })).toBe(1);
      expect(
        await db.user.count({
          where: { ...where, role: "EMPLOYEE", accounts: { some: {} } },
        }),
      ).toBe(0);
      for (const count of await Promise.all([
        db.stationRecord.count({ where }),
        db.gcafVisit.count({ where }),
        db.certificateStock.count({ where }),
        db.certificateMovement.count({ where }),
        db.dealerInvoice.count({ where }),
        db.payrollInput.count({ where }),
        db.dealerPayment.count({ where }),
        db.gcafConnection.count({ where }),
        db.gcafProviderPermit.count({ where }),
      ]))
        expect(count).toBe(0);
    });
    it("uses real operations, verified station invitations and separately authorized manual imports", async () => {
      const { key } = sam;
      const stationId = (await ready(key)).choices[0].stationId;
      const w = await workspace(key, stationId);
      expect(await w.run("dashboard")).toMatchObject({
        operatingToday: [{ priceCents: 2250 }],
      });
      expect(await w.run("invoices")).toMatchObject({ invoices: [] });
      const who = (await resume(key, sam.id)).answers.team!.manager;
      await createInvite(key, {
        nonce: w.nonce,
        role: "STATION",
        email: who,
        code: sam.code(),
      });
      const token = await message("eastOwner", "INVITE");
      await acceptInvite(
        a.east.key,
        token,
        (await ready(a.east.key)).nonce,
        a.east.code(),
      );
      const restricted = await workspace(a.east.key, stationId);
      await restricted.run("dashboard");
      await expect(restricted.run("settings")).rejects.toThrow();
      await expect(restricted.run("payroll")).rejects.toThrow();
      await expect(resume(a.east.key, sam.id)).rejects.toThrow();
      const day = businessDate();
      const input = {
        nonce: w.nonce,
        operation: "preview",
        data: {
          start: day,
          end: day,
          total: 1,
          body:
            "Station ID,Inspection ID,Test Date,VIN,Result,Payment\r\nGA990001,TEST1," +
            day +
            ",1HGCM82633A004352,Pass,PAID",
        },
      };
      await expect(provider(key, input)).rejects.toThrow();
      const { businessId } = await db.station.findUniqueOrThrow({
        where: { id: stationId },
      });
      await allowManualFixture(db, businessId, stationId);
      const jobId = await provider(key, input);
      await provider(key, {
        nonce: w.nonce,
        operation: "decide",
        data: { jobId, action: "APPROVE" },
        code: sam.code(),
      });
      expect(await workerStep("history")).toBe("DONE");
      expect(await db.gcafVisit.count({ where: { businessId } })).toBe(1);
      expect(await provider(key, input)).toBe(jobId);
      await expect(
        provider(key, {
          nonce: w.nonce,
          operation: "queue",
          data: { kind: "HISTORY", start: day, end: day },
        }),
      ).rejects.toThrow();
    });
    it("binds one extra location when two businesses present competing claims", async () => {
      const { key, id } = sam;
      // Advance only this synthetic owner's factor window between workflows.
      await db.rateLimit.update({
        where: { key: "workspace:" + digest("factor:" + key.subject) },
        data: { lastRequest: BigInt(Date.now() - 61000) },
      });
      const original = await resume(key, id);
      const number = "GA990004";
      await expect(
        location(a.east.key, {
          id,
          version: original.version,
          value: { number, name: "Denied" },
          code: "123456",
        }),
      ).rejects.toThrow();
      await location(key, {
        id,
        version: original.version,
        value: { number, name: "Branch" },
        code: sam.code(),
      });
      const second = (await resume(key, id)).locations[0];
      const competing = await additional(a.home.key, {
        nonce: a.home.nonce,
        request: randomUUID(),
        code: a.home.code(),
      });
      const rival = await prepare(a.home.key, competing, number);
      const proof = await attest(a.manager.key, {
        claim: rival.station!.id,
        number,
        site: true,
        entity: true,
        signer: true,
        document: digest(randomUUID()),
        code: a.manager.code(),
      });
      await expect(
        adjudicate(a.manager.key, {
          claim: rival.station!.id,
          number,
          evidence: proof,
          approve: true,
          code: a.manager.code(),
        }),
      ).rejects.toThrow();
      await a.decide(second.id, number);
      await expect(
        adjudicate(a.west.key, {
          claim: rival.station!.id,
          number,
          evidence: proof,
          approve: true,
          code: a.west.code(),
        }),
      ).rejects.toThrow();
      const reviewed = await resume(key, id);
      const bind = {
        id,
        version: reviewed.version,
        preview: reviewed.preview,
        slot: second.slot,
        code: sam.code(),
        confirm: true,
      };
      await activateLocation(key, bind);
      await activateLocation(key, bind);
      expect((await ready(key)).choices).toHaveLength(2);
      expect(
        (await ready(key)).choices.filter((c) => c.certificate),
      ).toHaveLength(1);
      expect(
        (await ready(a.east.key)).choices.some((c) => c.station === "Branch"),
      ).toBe(false);
      expect(
        await db.station.count({ where: { stationHash: digest(number) } }),
      ).toBe(1);
      expect((await resume(a.home.key, competing)).station?.state).toBe(
        "PENDING",
      );
    });
    it("confirms an employee invitation once without a login or pay rights", async () => {
      const { key, id } = sam;
      const version = (await resume(key, id)).version;
      await staffInvite(key, { id, version, code: sam.code() });
      const token = await message("inspector", "STAFF");
      const confirmation = { id, version, token, code: sam.code() };
      await expect(staffInvite(a.east.key, confirmation)).rejects.toThrow();
      await staffInvite(key, confirmation);
      await expect(staffInvite(key, confirmation)).rejects.toThrow();
      expect((await resume(key, id)).staffConfirmed).toBe(true);
      const { staff } = await db.enrollmentDraft.findUniqueOrThrow({
        where: { id },
      });
      const employee = await db.employee.findUniqueOrThrow({
        where: { id: staff! },
        include: { user: { include: { accounts: true } } },
      });
      expect(employee).toMatchObject({
        payrollExcluded: true,
        user: { role: "EMPLOYEE", accounts: [] },
      });
    });
    it("recovers a new account with a private token and a single-use second factor, invalidating the old session", async () => {
      const { key } = sam;
      await db.rateLimit.update({
        where: { key: "workspace:" + digest("factor:" + key.subject) },
        data: { lastRequest: BigInt(Date.now() - 61000) },
      });
      await sendChallenge(email("sam"));
      const token = await message("sam", "RESET"),
        secret = randomBytes(20).toString("hex"),
        code = sam.code();
      await resetPassword(token, secret, code);
      await expect(resetPassword(token, secret, code)).rejects.toThrow();
      await expect(mine(key)).rejects.toThrow();
      const next = await signed(await login("sam", secret));
      expect((await accountView(next)).stage).toBe("challenge");
    });
    it("provisions an additional business without replacing the original login, then completes deferred pricing", async () => {
      const { key, nonce } = a.home;
      const request = { request: randomUUID(), nonce, code: a.home.code() };
      await expect(
        additional(a.limited.key, { ...request, nonce: a.limited.nonce }),
      ).rejects.toThrow();
      const id = await additional(key, request);
      expect(await additional(key, request)).toBe(id);
      const draft = await prepare(key, id, "GA990002");
      await a.decide(draft.station!.id, "GA990002", false);
      const denied = await resume(key, id);
      expect(denied.station?.state).toBe("REJECTED");
      await expect(
        activate(key, {
          id,
          version: denied.version,
          preview: denied.preview,
          confirm: true,
          code: a.home.code(),
        }),
      ).rejects.toThrow();
      const location = {
        id,
        version: denied.version,
        section: "station",
        value: { name: "Second station", number: "GA990001" },
      };
      await expect(save(key, location)).rejects.toThrow();
      await save(key, {
        ...location,
        value: { name: "Second station", number: "GA990002" },
      });
      const pending = await resume(key, id);
      expect(pending.station?.id).not.toBe(denied.station!.id);
      await a.decide(pending.station!.id, "GA990002");
      const review = await resume(key, id);
      const businessId = await activate(key, {
        id,
        preview: review.preview,
        version: review.version,
        code: a.home.code(),
        confirm: true,
      });
      const first = await ready(key);
      expect(first.selected?.stationId).toBe("q1");
      expect(first.choices).toHaveLength(3);
      const station = await db.station.findFirstOrThrow({
        where: { businessId },
      });
      const active = await workspace(key, station.id);
      expect(await active.run("dashboard")).toMatchObject({
        operatingToday: [{ priceCents: null }],
      });
      await expect(active.run("invoices")).rejects.toThrow();
      await expect(active.run("certificates")).rejects.toThrow();
      await expect(active.run("payroll")).rejects.toThrow();
      const after = await resume(key, id);
      await expect(
        completeLater(a.east.key, {
          id,
          version: after.version,
          section: "pricing",
          value: { priceCents: 1 },
          code: a.east.code(),
        }),
      ).rejects.toThrow();
      await completeLater(key, {
        id,
        version: after.version,
        section: "pricing",
        value: { priceCents: 1850 },
        code: a.home.code(),
      });
      expect(await active.run("dashboard")).toMatchObject({
        operatingToday: [{ priceCents: 1850 }],
      });
      await expect(a.home.run("dashboard")).rejects.toThrow();
      expect(digest(JSON.stringify(await historical()))).toBe(
        digest(JSON.stringify(before)),
      );
      const day = businessDate();
      await allowManualFixture(db, businessId, station.id);
      const jobId = await provider(key, {
        nonce: active.nonce,
        operation: "preview",
        data: {
          start: day,
          end: day,
          total: 1,
          body:
            "Station ID,Inspection ID,Test Date,VIN,Result,Payment\r\nGA990002,T1," +
            day +
            ",1HGCM82633A004352,Pass,PAID",
        },
      });
      await provider(key, {
        nonce: active.nonce,
        operation: "decide",
        data: { jobId, action: "APPROVE" },
        code: a.home.code(),
      });
      expect(
        await db.gcafWork.count({ where: { businessId, state: "READY" } }),
      ).toBe(1);
      await db.$executeRaw`UPDATE "EnrollmentDraft" SET expires=clock_timestamp() WHERE id=${id}::uuid`;
      // No sweeper has run. Neither a stale browser nor a worker may proceed.
      expect((await ready(key)).choices).toHaveLength(2);
      await expect(active.run("dashboard")).rejects.toThrow();
      await expect(
        provider(key, { nonce: active.nonce, operation: "activity" }),
      ).rejects.toThrow();
      await expect(
        report(
          key,
          { nonce: active.nonce, domain: "emissions", code: a.home.code() },
          true,
        ),
      ).rejects.toThrow();
      expect(await workerStep("history")).toBe("IDLE");
      expect(await db.gcafVisit.count({ where: { businessId } })).toBe(0);
      expect(await retireDue()).toBe(1);
      expect(await retireDue()).toBe(0);
      expect((await ready(key)).choices).toHaveLength(2);
      await expect(active.run("dashboard")).rejects.toThrow();
      await expect(resume(key, id)).rejects.toThrow();
      const original = await workspace(key, "q1");
      expect(await original.run("dashboard")).toMatchObject({
        station: [{ inspections: 1 }],
      });
    });
    it.skipIf(process.env.RUN_ONBOARDING_BROWSER !== "1")(
      "completes registration on desktop and resumes the same demo in a mobile viewport",
      async () => {
        for (const { key } of [a.witness, a.west])
          await db.rateLimit.update({
            where: { key: "workspace:" + digest("factor:" + key.subject) },
            data: { lastRequest: BigInt(Date.now() - 61000) },
          });
        await exercise(a);
        expect(digest(JSON.stringify(await historical()))).toBe(
          digest(JSON.stringify(before)),
        );
      },
      65000,
    );
  },
);
