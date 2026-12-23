import { setTimeout as pause } from "node:timers/promises";
import { BUSINESS_FEATURE_KEYS } from "@/modules/configuration/features";
import { businessDate, addDays } from "@/lib/time";
import { randomBytes, randomUUID } from "node:crypto";
import {
  mkdtemp,
  readdir,
  readFile,
  writeFile,
  rm,
  unlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOTP } from "@better-auth/utils/otp";
import { base32 } from "@better-auth/utils/base32";
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { localSettings } from "@/lib/tenancy/runtime";
import { systemDb as db } from "@/lib/system-db";
import {
  install,
  login,
  password,
  email,
  home,
  second,
} from "./identity-design/fixture";
import { installIdentityPolicies } from "../review/identity-policies";
import { approveFixture } from "../review/gcaf-fixtures";
import {
  projectAttribution,
  verifyAttribution,
  projectMemberships,
  compareProjection,
  highWaterMark,
} from "@/modules/identity/backfill";
import { enabled } from "@/modules/identity/boundary";
import {
  signed,
  sendChallenge,
  verifyAddress,
  beginEnrollment,
  verifyFactor,
  digest,
  devices,
  resetPassword,
  type Login,
} from "@/modules/identity/account";
import {
  acceptInvite,
  accountView,
  authorize,
  selectWorkspace,
  createInvite,
  changeMembership,
  roster,
} from "@/modules/identity/membership";
import {
  readFile as download,
  report,
  provider,
  restrict,
} from "@/modules/identity/resources";
import {
  claim,
  processClaim,
  dispatchDue,
} from "@/modules/gcaf/retrieval/worker";
import * as syntheticProvider from "@/modules/gcaf/retrieval/provider";
import {
  workspace,
  stationTest,
  date,
  grantTest,
} from "./identity-design/operations";
import { POST } from "@/app/api/workspace/route";

const random = () => randomBytes(32).toString("hex");
let inbox = "",
  files = "";
async function message(name: string, kind: string) {
  for (const file of await readdir(inbox)) {
    const path = join(inbox, file);
    const item = JSON.parse(await readFile(path, "utf8"));
    if (item.email === email(name) && item.kind === kind) {
      await unlink(path);
      return String(item.token);
    }
  }
  throw Error("Missing synthetic message");
}
async function ready(key: Login) {
  const v = await accountView(key);
  if (v.stage !== "ready") throw Error("Expected verified login");
  return v;
}
async function choose(key: Login, stationId: string) {
  const v = await ready(key);
  const c = v.choices.find((c) => c.stationId === stationId)!;
  return selectWorkspace(key, {
    nonce: v.nonce,
    memberId: c.memberId,
    stationId,
  });
}
const otp = (secret: string) =>
  createOTP(new TextDecoder().decode(base32.decode(secret))).totp();
async function elevate(key: Login, code: string, headers?: Headers) {
  const { codes, proof } = await verifyFactor(key, code);
  key.proofDigest = digest(proof);
  if (headers)
    headers.set("cookie", headers.get("cookie") + "; qp-factor=" + proof);
  return codes;
}
async function enroll(name: string, headers?: Headers) {
  const h = headers ?? (await login(name));
  const key = await signed(h);
  expect((await accountView(key)).stage).toBe("verify");
  await sendChallenge(key);
  const token = await message(name, "VERIFY");
  await verifyAddress(key, token);
  await expect(verifyAddress(key, token)).rejects.toThrow();
  const uri = await beginEnrollment(key, password);
  const secret = new URL(uri).searchParams.get("secret")!;
  expect(
    (
      await db.accessIdentity.findUniqueOrThrow({ where: { userId: name } })
    ).secret?.includes(secret),
  ).toBe(false);
  const codes = await elevate(key, await otp(secret), h);
  await expect(
    accountView({ ...key, proofDigest: undefined }),
  ).rejects.toThrow();
  expect(codes?.length).toBe(10);
  return { key, codes: codes!, headers: h };
}
type Actor = Awaited<ReturnType<typeof enroll>>;
function api(h: Headers, data: object, origin = process.env.BETTER_AUTH_URL!) {
  return POST(
    new Request(process.env.BETTER_AUTH_URL + "/api/workspace", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: h.get("cookie") ?? "",
        origin,
      },
      body: JSON.stringify(data),
    }),
  );
}
describe.skipIf(process.env.RUN_IDENTITY_RUNTIME !== "1")(
  "isolated membership runtime",
  () => {
    let owner: Actor, east: Actor, restricted: Actor;
    let prior: Headers;
    beforeAll(async () => {
      vi.stubEnv("RUN_IDENTITY_REHEARSAL", "1");
      vi.stubEnv("GCAF_SYNTHETIC_ONLY", "1");
      vi.stubEnv("GCAF_FIXTURE_KEY", random());
      vi.stubEnv("QP_IDENTITY_KEY", random());
      expect(enabled()).toBe(true);
      inbox = await mkdtemp(join(tmpdir(), "identity-mail-"));
      files = await mkdtemp(join(tmpdir(), "identity-files-"));
      vi.stubEnv("QP_TEST_MAILBOX", inbox);
      vi.stubEnv("QP_TEST_FILES", files);
      const fixture = await install(async (admin, pin) => {
        await installIdentityPolicies(admin, pin);
        const through = await highWaterMark();
        const first = await projectMemberships("", 3, through);
        expect(first.next).toBeTruthy();
        await projectMemberships(first.next!, 100, through);
        expect(await projectMemberships()).toMatchObject({
          inserted: 0,
          unresolved: 0,
        });
      });
      prior = fixture.preexisting;
    }, 60000);
    afterAll(async () => {
      if (inbox) await rm(inbox, { recursive: true });
      if (files) await rm(files, { recursive: true });
      vi.unstubAllEnvs();
    });
    it("reconciles the home profiles and station grants without inferring legacy domain permissions", async () => {
      expect(await compareProjection()).toEqual({
        profiles: 0,
        stations: 0,
        review: 8,
      });
      expect(await db.accessIdentity.count()).toBe(12);
      expect(
        await db.accessIdentity.findUnique({ where: { userId: "staff" } }),
      ).toBeNull();
    });
    it("stages existing owner enrollment, verifies real TOTP and protects emergency codes", async () => {
      owner = await enroll("original", prior);
      east = await enroll("eastOwner");
      restricted = await enroll("limited");
      const row = await db.accessCode.findUniqueOrThrow({
        where: { digest: digest(owner.codes[0]) },
      });
      expect(row.usedAt).toBeNull();
      expect(row.digest === owner.codes[0]).toBe(false);
    }, 20000);
    it("rejects foreign origins, forged roles, out-of-station selection, payroll, credentials and exports", async () => {
      const { key, headers } = restricted;
      const nonce = await choose(key, "q2");
      const view = await ready(key);
      expect(view.choices.map((c) => c.stationId)).toEqual(["q2"]);
      const change = {
        action: "switch",
        nonce,
        memberId: view.selected!.memberId,
        stationId: "q2",
      };
      for (const data of [
        { ...change, role: "OWNER" },
        { ...change, stationId: "q1" },
        { ...change, memberId: (await ready(owner.key)).choices[0].memberId },
        { action: "provider", nonce, operation: "connections" },
        {
          action: "export",
          nonce,
          domain: "emissions",
          code: restricted.codes[0],
        },
      ]) {
        expect((await api(headers, data)).status).toBe(403);
      }
      expect((await api(headers, change, "https://example.test")).status).toBe(
        403,
      );
      for (const domain of [
        "payroll",
        "billing",
        "finance",
        "staff",
        "certificates",
        "activity",
        "private",
        "settings",
      ])
        await expect(report(key, { nonce, domain })).rejects.toThrow();
      expect(await report(key, { nonce, domain: "emissions" })).toMatchObject([
        { id: "record-q2" },
      ]);
      await authorize(key, nonce, "emissions", async (tx, { scope }) => {
        await restrict(tx, key, scope, nonce, "emissions");
        expect(await tx.stationRecord.count()).toBe(1);
        expect(await tx.dealerInvoice.count()).toBe(0);
        const [rights] = await tx.$queryRaw<
          { canRead: boolean; pii: boolean; source: boolean }[]
        >`
          SELECT has_column_privilege(current_user,'"GcafVisit"','outcome','SELECT') AS "canRead",
                 has_column_privilege(current_user,'"GcafVisit"','vinHash','SELECT')
                 OR has_column_privilege(current_user,'"GcafVisit"','plateHash','SELECT') AS pii,
                 has_column_privilege(current_user,'"GcafVisit"','identity','SELECT')
                 OR has_column_privilege(current_user,'"GcafReport"','envelope','SELECT') AS source`;
        expect(rights).toEqual({ canRead: true, pii: false, source: false });
        expect(
          await tx.stationRecord.updateMany({ data: { state: "BLOCKED" } }),
        ).toEqual({ count: 0 });
        // A real permit for q2 cannot be paired with another station ID.
        await tx.$queryRaw`SELECT set_config('qp.station_id',encode(convert_to('q1','UTF8'),'hex'),true)`;
        expect(await tx.stationRecord.count()).toBe(0);
        expect(await tx.$queryRaw`SELECT outcome FROM "GcafVisit"`).toEqual([]);
      });
    });
    it("rejects replay of genuine prior SQL settings without a current transaction permit", async () => {
      const { key } = restricted;
      const { nonce } = await ready(key);
      const settings = await authorize(
        key,
        nonce,
        "emissions",
        async (tx, { scope }) => {
          await restrict(tx, key, scope, nonce, "emissions");
          expect(await tx.stationRecord.count()).toBe(1);
          return localSettings(scope);
        },
      );
      await db.$transaction(async (tx) => {
        await tx.$executeRawUnsafe("SET LOCAL ROLE qp_tenant");
        for (const stmt of settings) await tx.$executeRawUnsafe(stmt);
        await tx.$queryRaw`SELECT set_config('qp.choice',${nonce},true),set_config('qp.purpose','emissions',true)`;
        expect(await tx.stationRecord.count()).toBe(0);
      });
    });
    it("serves scoped records, exports and only the actor's own original private bytes", async () => {
      const { key, codes } = owner;
      const nonce = await choose(key, "q1");
      expect(
        await report(key, { nonce, domain: "billing", code: codes[0] }, true),
      ).toMatchObject([{ number: "SYN-1", totalCents: 5000 }]);
      expect(await report(key, { nonce, domain: "staff" })).toEqual([
        { profiles: 6 },
      ]);
      expect(await report(key, { nonce, domain: "time" })).toMatchObject([
        { employeeId: "employee-staff", minutes: 240 },
      ]);
      for (const domain of [
        "stock",
        "inspections",
        "history",
        "windows",
        "certificates",
        "payments",
        "payroll",
        "finance",
      ])
        expect(await report(key, { nonce, domain })).toEqual([]);
      await expect(
        provider(key, { nonce, operation: "connections" }),
      ).rejects.toThrow();
      const objectPath = "fixture/quick-pass/original/expense/proof";
      const data = {
        businessId: home,
        id: "expense",
        userId: "original",
        date: "2025-01-01",
        title: "Synthetic",
      };
      await db.personalExpense.create({ data });
      await db.personalExpenseAttachment.create({
        data: {
          businessId: home,
          id: "proof",
          expenseId: data.id,
          objectPath,
          byteSize: 3,
          filename: "test",
          mimeType: "text/plain",
          uploadedAt: new Date(),
        },
      });
      await writeFile(join(files, digest(objectPath)), "abc");
      expect(
        await download(key, {
          nonce,
          id: "proof",
          kind: "expense",
          code: codes[1],
        }),
      ).toBe("YWJj");
      const other = await choose(east.key, "e1");
      await expect(
        download(east.key, {
          nonce: other,
          id: "proof",
          kind: "expense",
          code: east.codes[0],
        }),
      ).rejects.toThrow();
    });
    it("prevents sole-owner removal, binds an invitation to the recipient and consumes it once", async () => {
      const v = await ready(east.key);
      const c = v.selected!;
      await expect(
        changeMembership(east.key, {
          nonce: v.nonce,
          memberId: c.memberId,
          revision: c.revision,
          operation: "REMOVE",
          code: east.codes[0],
        }),
      ).rejects.toThrow();
      await createInvite(east.key, {
        nonce: v.nonce,
        email: email("original"),
        role: "OWNER",
        code: east.codes[0],
      });
      const token = await message("original", "INVITE");
      await expect(
        acceptInvite(
          restricted.key,
          token,
          (await ready(restricted.key)).nonce,
          restricted.codes[1],
        ),
      ).rejects.toThrow();
      const { nonce } = await ready(owner.key);
      await acceptInvite(owner.key, token, nonce, owner.codes[7]);
      await expect(
        acceptInvite(owner.key, token, nonce, owner.codes[8]),
      ).rejects.toThrow();
    });
    it("serializes concurrent switches and invalidates late requests without changing another device", async () => {
      await db.rateLimit.deleteMany({
        where: { key: "workspace:" + digest("factor:original") },
      });
      const other = await signed(await login("original"));
      await elevate(other, owner.codes[2]);
      await choose(other, "q1");
      const { key } = owner;
      const { nonce, choices } = await ready(key);
      const memberId = choices.find((c) => c.stationId === "e1")!.memberId;
      const race = await Promise.allSettled(
        ["e1", "e2"].map((stationId) =>
          selectWorkspace(key, { nonce, stationId, memberId }),
        ),
      );
      expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      await expect(report(key, { nonce, domain: "billing" })).rejects.toThrow();
      expect((await ready(other)).selected?.stationId).toBe("q1");
      const active = await choose(key, "e1");
      expect(
        await report(key, { nonce: active, domain: "emissions" }),
      ).toMatchObject([{ id: "record-e1" }]);
      expect(await report(key, { nonce: active, domain: "billing" })).toEqual(
        [],
      );
      await devices(key, owner.codes[3], digest(other.sessionId));
      await expect(ready(other)).rejects.toThrow();
    });
    it("binds a foreign-home owner's GCAF jobs and schedules and stops them after suspension", async () => {
      const permitId = await approveFixture(db, second, [
        { id: "e1", number: "GA440003", analyzer: "UNITE1" },
        { id: "e2", number: "GA440004", analyzer: "UNITE2" },
      ]);
      const { key, codes } = owner;
      const { nonce, selected } = await ready(key);
      // A new rate window for the second operation group on this disposable fixture.
      await db.rateLimit.deleteMany({
        where: { key: "workspace:" + digest("factor:original") },
      });
      await provider(key, {
        nonce,
        operation: "manage",
        data: {
          permitId,
          generation: 0,
          action: "connect",
          stations: ["e1", "e2"],
        },
        code: codes[4],
      });
      await provider(key, {
        nonce,
        operation: "schedule",
        data: { kind: "PERFORMANCE", enabled: true },
        code: codes[5],
      });
      const job = await provider(key, {
        nonce,
        operation: "queue",
        data: { kind: "HISTORY", start: "2025-01-01", end: "2025-01-01" },
      });
      const leased = await claim("history");
      expect(leased?.id).toBe(job);
      const started = Promise.withResolvers<void>(),
        release = Promise.withResolvers<void>();
      const original = syntheticProvider.retrieve;
      const spy = vi
        .spyOn(syntheticProvider, "retrieve")
        .mockImplementationOnce(async (...args) => {
          const page = await original(...args);
          started.resolve();
          await release.promise;
          return page;
        });
      const pending = processClaim(leased!);
      await started.promise;
      const admin = await ready(east.key);
      await changeMembership(east.key, {
        nonce: admin.nonce,
        operation: "SUSPEND",
        memberId: selected!.memberId,
        revision: selected!.revision,
        code: east.codes[1],
      });
      await expect(
        provider(key, { nonce, operation: "activity" }),
      ).rejects.toThrow();
      release.resolve();
      spy.mockRestore();
      expect(await pending).toBe("STOPPED");
      expect(await db.gcafReport.count({ where: { jobId: leased!.id } })).toBe(
        0,
      );
      await db.gcafSchedule.updateMany({
        where: { businessId: second },
        data: { nextAt: new Date(0) },
      });
      await dispatchDue();
      expect((await db.gcafSchedule.findFirstOrThrow()).status).toBe(
        "SUSPENDED",
      );
      expect((await ready(key)).choices.map((c) => c.stationId)).toEqual([
        "q1",
        "q2",
      ]);
      expect(
        await provider(east.key, { nonce: admin.nonce, operation: "activity" }),
      ).toMatchObject({ connected: true });
    });

    it("allows a surviving owner to run work and rejects the in-flight response on credential withdrawal", async () => {
      const { key, codes } = east;
      const { nonce } = await ready(key);
      const permits = (await provider(key, {
        nonce,
        operation: "connections",
      })) as { id: string; generation: number }[];
      const daily = (start: string) =>
        provider(key, {
          nonce,
          operation: "queue",
          data: { kind: "PERFORMANCE", start, end: start },
        });
      // Respect the real Phase 3 one-second tenant cooldown.
      await pause(1050);
      const job = await daily("2025-01-02");
      const first = await claim("daily");
      expect(first?.id).toBe(job);
      expect(await processClaim(first!)).toBe("DONE");
      await pause(1050);
      const other = await daily("2025-01-03");
      const next = await claim("daily");
      expect(next?.id).toBe(other);
      await db.rateLimit.deleteMany({
        where: { key: "workspace:" + digest("factor:eastOwner") },
      });
      const started = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const original = syntheticProvider.retrieve;
      const spy = vi
        .spyOn(syntheticProvider, "retrieve")
        .mockImplementationOnce(async (...args) => {
          const page = await original(...args);
          started.resolve();
          await release.promise;
          return page;
        });
      const pending = processClaim(next!);
      await started.promise;
      await provider(key, {
        nonce,
        operation: "manage",
        data: {
          action: "revoke",
          permitId: permits[0].id,
          generation: permits[0].generation,
        },
        code: codes[7],
      });
      release.resolve();
      spy.mockRestore();
      expect(await pending).toBe("STOPPED");
      expect(await db.gcafReport.count({ where: { jobId: next!.id } })).toBe(0);
    }, 15000);
    it("separates manager grants, rejects foreign grants and ends stale access on removal", async () => {
      const admin = await ready(east.key);
      const nonce = admin.nonce;
      const target = (await roster(east.key, nonce)).find(
        (r) => r.name === "original",
      )!;
      const action = {
        nonce,
        memberId: target.id,
        operation: "RESTORE",
        revision: target.revision,
        code: east.codes[2],
      };
      await changeMembership(east.key, action);
      await db.rateLimit.deleteMany({
        where: { key: "workspace:" + digest("factor:eastOwner") },
      });
      const next = {
        ...action,
        operation: "ASSIGN",
        revision: target.revision + 1,
        code: east.codes[3],
      };
      await expect(
        changeMembership(east.key, {
          ...next,
          role: "STATION",
          stations: ["q1"],
        }),
      ).rejects.toThrow();
      await changeMembership(east.key, {
        ...next,
        role: "MANAGER",
        rights: ["billing"],
      });
      await expect(
        changeMembership(east.key, {
          ...next,
          role: "OWNER",
          code: east.codes[4],
        }),
      ).rejects.toThrow();
      const selected = await choose(owner.key, "e2");
      expect(
        await report(owner.key, { nonce: selected, domain: "billing" }),
      ).toEqual([]);
      await expect(
        report(
          owner.key,
          { nonce: selected, domain: "billing", code: owner.codes[6] },
          true,
        ),
      ).rejects.toThrow();
      await expect(
        report(owner.key, { nonce: selected, domain: "finance" }),
      ).rejects.toThrow();
      await expect(roster(owner.key, selected)).rejects.toThrow();
      await db.businessSetting.create({
        data: { businessId: second, features: { dealershipBilling: false } },
      });
      await expect(
        report(owner.key, { nonce: selected, domain: "payments" }),
      ).rejects.toThrow();
      await changeMembership(east.key, {
        ...next,
        operation: "REMOVE",
        revision: (await roster(east.key, nonce)).find(
          (r) => r.id === target.id,
        )!.revision,
        code: east.codes[4],
      });
      await expect(
        report(owner.key, { nonce: selected, domain: "billing" }),
      ).rejects.toThrow();
      expect((await ready(owner.key)).selected).toBeNull();
      expect(await projectMemberships()).toMatchObject({ inserted: 0 });
    });
    describe.skipIf(process.env.QP_OPERATIONS !== "1")(
      "operational application",
      () => {
        it("projects only missing foreign attribution once and preserves home relationships", async () => {
          const user = await db.user.findUniqueOrThrow({
            where: { id: "removeMe" },
            include: { employee: true },
          });
          await db.accessMember.create({
            data: { subject: user.id, businessId: second, role: "MANAGER" },
          });
          expect(await verifyAttribution()).toBe(1);
          expect(await projectAttribution(1)).toBe(1);
          expect(await projectAttribution(1)).toBe(0);
          expect(await verifyAttribution()).toBe(0);
          expect(
            await db.user.findUnique({
              where: { id: user.id },
              include: { employee: true },
            }),
          ).toEqual(user);
        });
        it("rechecks station, stale selections and missing proof", () =>
          stationTest(restricted.key, east.key));
        async function publish(
          run: Awaited<ReturnType<typeof workspace>>["run"],
          section: string,
          settings: object,
          target = "",
          expected = 0,
          effectiveDate = businessDate(),
        ) {
          const change = {
            section,
            level: "business",
            requestId: randomUUID(),
            settings,
            effectiveDate,
            expected,
            target,
            reason: "Synthetic approval",
          };
          const { preview } = (await run("settings", { change })) as {
            preview: string;
          };
          await run("publishSettings", { change, preview });
        }
        it("authorizes independent owner reads and feature configuration", async () => {
          const { run } = await workspace(east.key, "e1");
          await db.businessSetting.update({
            where: { businessId: "east" },
            data: { features: { dealershipBilling: true } },
          });
          await publish(
            run,
            "features",
            Object.fromEntries(
              BUSINESS_FEATURE_KEYS.map((key) => [
                key,
                [
                  "employeeManagement",
                  "marketing",
                  "payrollTracking",
                  "dealershipBilling",
                ].includes(key),
              ]),
            ),
          );
          for (const command of [
            "dashboard",
            "performance",
            "inspections",
            "certificates",
            "employees",
            "finance",
            "payroll",
            "dealerships",
            "invoices",
            "collections",
            "payments",
            "campaigns",
            "personal",
            "settings",
          ] as const)
            await run(command);
        });
        it("posts station inventory and purchase requests", async () => {
          const { run } = await workspace(east.key, "e1");
          const reason = "Synthetic physical count";
          await run("reconcile", {
            date,
            observed: 340,
            reference: "initial",
            version: 0,
            reason,
          });
          await run("useCertificates", {
            date,
            reference: "batch",
            reason,
            quantity: 2,
          });
          await publish(run, "stock", {
            minimumOrder: 300,
            reorderPoint: 50,
            leadDays: 2,
            windowDays: 14,
          });

          expect(await run("certificates")).toMatchObject({
            stock: [{ balance: 338 }],
            purchases: [],
          });
        });
        it("binds station usage to an assigned certificate portal and records an independent approval", async () => {
          const manager = await enroll("removeMe");
          const { key } = manager;
          const ws = await workspace(east.key, "e1");
          const assignment = (await roster(east.key, ws.nonce)).find(
            (r) => r.name === "removeMe",
          )!;
          await db.rateLimit.deleteMany({
            where: { key: "workspace:" + digest("factor:eastOwner") },
          });
          await changeMembership(east.key, {
            operation: "ASSIGN",
            role: "STATION",
            stations: ["e1"],
            nonce: ws.nonce,
            memberId: assignment.id,
            revision: assignment.revision,
            code: east.codes[8],
          });
          const station = await workspace(key, "e1");
          expect(
            (await ready(key)).choices.some((s) => s.stationId === "e2"),
          ).toBe(false);
          const reason = "Independent station testing";
          await station.run("useCertificates", {
            quantity: 1,
            date,
            reason,
            reference: "station",
          });
          await station.run("requestPurchase", { quantity: 400, reason });
          const { id } = await db.certificatePurchase.findFirstOrThrow({
            where: { quantity: 400, businessId: second },
          });
          await expect(
            station.run("reviewPurchase", { id, reason, decision: "APPROVED" }),
          ).rejects.toThrow();
          await ws.run("reviewPurchase", { id, reason, decision: "APPROVED" });
          await ws.run("order", {
            id,
            reason,
            confirmation: "fixture",
            paymentReference: "invoice",
          });
          await ws.run("receive", {
            id,
            reason,
            quantity: 400,
            date,
            reference: "receipt",
          });
          expect(await station.run("certificates")).toMatchObject({
            stock: [{ balance: 737 }],
          });
          await expect(station.run("finance")).rejects.toThrow();
        });
        it("preserves VIN evidence and rejects another station or stale inspection review", async () => {
          const recordId = "record-e1",
            businessId = second;
          const { stationHash, version } =
            await db.stationRecord.findUniqueOrThrow({
              where: { id: recordId },
            });
          const source = await db.stationImport.create({
            data: {
              businessId,
              stationHash,
              digest: random(),
              startDate: date,
              endDate: date,
              reason: "Inspection evidence",
              status: "IMPORTED",
              createdBy: east.key.subject,
            },
          });
          const revision = await db.stationRevision.create({
            data: {
              businessId,
              stationHash,
              recordId,
              importId: source.id,
              fingerprint: random(),
              businessDate: date,
              sourceDate: date,
              inspector: "Synthetic",
              outcome: "PASS",
              certificate: "fixture",
              vehicleSuffix: "TEST",
              vehicleHash: random(),
            },
          });
          await db.stationRecord.update({
            where: { id: recordId },
            data: { currentRevisionId: revision.id },
          });
          const data = {
            version,
            recordId,
            disposition: "RETAIL",
            reason: "Checked source evidence",
          };
          await expect(
            (await workspace(east.key, "e2")).run("reviewInspection", data),
          ).rejects.toThrow();
          const { run } = await workspace(east.key, "e1");
          await run("reviewInspection", data);
          await expect(run("reviewInspection", data)).rejects.toThrow();
          expect(
            await db.stationRevision.findUnique({ where: { id: revision.id } }),
          ).toEqual(revision);
        });
        it("saves personal work and completes tasks", async () => {
          const { run } = await workspace(east.key, "e1");
          await run("note", { title: "Owner note" });
          await run("task", { title: "Review supplies" });
          const data = (await run("personal")) as {
            tasks: { id: string; version: number }[];
            notes: { id: string; version: number }[];
          };
          const n = data.notes[0],
            t = data.tasks[0];
          await run("saveNote", {
            id: n.id,
            version: n.version,
            title: "Owner note",
            body: "New text",
          });
          await run("complete", {
            id: t.id,
            version: t.version,
            completionNote: "Ordered",
          });
          expect(await run("personal")).toMatchObject({
            tasks: [{ status: "COMPLETED" }],
            notes: [{ body: "New text" }],
          });
        });
        it("updates a staff contact and opens a payroll period", async () => {
          const { run } = await workspace(east.key, "e1");
          expect(await run("employees")).toEqual({
            staff: [{ profiles: 1 }],
            stationAssignments: [],
          });
          await run("staffPhone", {
            id: "employee-eastOwner",
            previous: "",
            phone: "404-555-0101",
          });
          await expect(
            run("staffPhone", {
              id: "employee-original",
              previous: "",
              phone: "404-555-0101",
            }),
          ).rejects.toThrow();
          await run("period", {
            startDate: date,
            endDate: date,
            label: "January",
          });
          expect(await run("payroll")).toMatchObject({
            periods: [{ label: "January" }],
          });
        });
        it("creates and archives a station campaign", async () => {
          const { run } = await workspace(east.key, "e1");
          await run("campaign", {
            name: "Pilot",
            channel: "GOOGLE",
            startDate: date,
            endDate: date,
            offer: "Inspection",
            budgetCents: 3000,
          });
          const { campaigns } = (await run("campaigns")) as {
            campaigns: { id: string; version: number }[];
          };
          expect(
            await (await workspace(east.key, "e2")).run("campaigns"),
          ).toEqual({ campaigns: [] });
          await (await workspace(east.key, "e1")).run("archive", campaigns[0]);
        });
        it("applies independent billing terms and creates service, invoice and collection evidence", async () => {
          const { run } = await workspace(east.key, "e1");
          await publish(run, "billing", {
            unitCents: 2000,
            termsDays: 15,
            taxBps: 0,
            prefix: "EAST",
          });
          await run("dealer", {
            name: "East dealer",
            billingAddress: "1 Synthetic St, Atlanta GA 30301",
            code: "EAST",
            notes: "",
            phone: "4045550111",
            email: "dealer@example.test",
          });
          const { id: dealershipId } = await db.dealership.findFirstOrThrow({
            where: { businessId: second, code: "EAST" },
          });
          await run("service", {
            dealershipId,
            date,
            description: "Inspection",
            quantity: 1,
            unitCents: 2000,
            reference: "dealer-001",
            evidence: "Inspection ticket",
          });
          const service = await db.dealerService.findFirstOrThrow({
            where: { dealershipId },
          });
          await run("collection", {
            dealershipId,
            detail: "Follow up on next statement",
          });
          await run("invoice", {
            issueDate: date,
            dealershipId,
            serviceIds: [service.id],
            notes: "",
          });
          expect(await run("invoices")).toMatchObject({
            invoices: [{ totalCents: 2000 }],
          });
        });
        it("revokes cross-home grants, exports and private attachments", async () => {
          const legacy = await enroll("legacy");
          const nonce = await choose(east.key, "e1");
          await db.rateLimit.deleteMany({
            where: { key: "workspace:" + digest("factor:eastOwner") },
          });
          await createInvite(east.key, {
            nonce,
            email: email("legacy"),
            role: "MANAGER",
            code: east.codes[9],
          });
          await acceptInvite(
            legacy.key,
            await message("legacy", "INVITE"),
            (await ready(legacy.key)).nonce,
            legacy.codes[0],
          );
          await grantTest(east.key, legacy.key);
        });
        it("keeps approved payroll, payments, receipt evidence and inventory movements intact on policy changes", async () => {
          const { run } = await workspace(east.key, "e1");
          const where = { businessId: "east" };
          const payment = await db.dealerPayment.findFirstOrThrow({ where });
          const evidence = () =>
            Promise.all([
              db.payrollDraft.findFirstOrThrow({
                where: { ...where, status: "APPROVED" },
                include: { lines: true },
              }),
              db.dealerInvoice.findFirstOrThrow({
                where,
                include: { payments: true, lines: true },
              }),
              db.certificateMovement.findMany({
                where,
                orderBy: { id: "asc" },
              }),
              run("receipt", { id: payment.id }),
            ]);
          const before = await evidence();
          expect(before[2].length).toBeGreaterThan(0);
          await publish(
            run,
            "dealer",
            { unitCents: 2500, termsDays: 60, taxBps: 100 },
            before[1].dealershipId,
          );
          await publish(
            run,
            "pay",
            {
              kind: "DAILY",
              amountCents: 14500,
              scheduledDaysPerWeek: null,
              scheduledMinutesPerDay: null,
              eligible: false,
              threshold: 0,
              rateCents: 0,
              volumeThreshold: null,
              volumeIncreaseCents: null,
            },
            "employee-eastOwner",
          );
          await publish(
            run,
            "stock",
            {
              minimumOrder: 600,
              reorderPoint: 100,
              leadDays: 3,
              windowDays: 30,
            },
            "",
            1,
            addDays(businessDate(), 1),
          );
          expect(await evidence()).toEqual(before);
        });
      },
    );
    it("rejects expired invitations and excludes the platform identity from customer workspaces", async () => {
      const v = await ready(owner.key);
      const nonce = await choose(owner.key, "q1");
      await createInvite(owner.key, {
        nonce,
        role: "STATION",
        email: email("eastOwner"),
        code: owner.codes[6],
      });
      const token = await message("eastOwner", "INVITE");
      await db.accessInvite.update({
        where: { digest: digest(token) },
        data: { expiresAt: new Date(0) },
      });
      await expect(
        acceptInvite(
          east.key,
          token,
          (await ready(east.key)).nonce,
          east.codes[6],
        ),
      ).rejects.toThrow();
      await db.accessIdentity.update({
        where: { userId: "delegate" },
        data: { platform: true },
      });
      const platform = await enroll("delegate");
      expect((await accountView(platform.key)).stage).toBe("platform");
      await expect(
        selectWorkspace(platform.key, {
          nonce: v.nonce,
          memberId: v.choices[0].memberId,
          stationId: "q1",
        }),
      ).rejects.toThrow();
      await expect(
        report(platform.key, { nonce, domain: "staff" }),
      ).rejects.toThrow();
    });
    it("requires a second factor for password recovery, atomically consumes codes and revokes all sessions", async () => {
      const name = "recover";
      const { key, codes } = await enroll(name);
      const other = await signed(await login(name));
      const other2 = await signed(await login(name));
      const attempts = await Promise.allSettled([
        verifyFactor(other, codes[0]),
        verifyFactor(other2, codes[0]),
      ]);
      expect(attempts.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      await sendChallenge(email(name));
      const token = await message(name, "RESET"),
        replacement = random();
      await expect(
        resetPassword(token, replacement, codes[0]),
      ).rejects.toThrow();
      await resetPassword(token, replacement, codes[1]);
      await expect(
        resetPassword(token, replacement, codes[2]),
      ).rejects.toThrow();
      await expect(ready(key)).rejects.toThrow();
      expect(await db.session.count({ where: { userId: name } })).toBe(0);
      await expect(login(name)).rejects.toThrow();
      const recovered = await signed(await login(name, replacement));
      expect((await accountView(recovered)).stage).toBe("challenge");
      await elevate(recovered, codes[2]);
      expect((await ready(recovered)).choices.map((c) => c.stationId)).toEqual([
        "w1",
      ]);
    }, 15000);
    it("serializes competing last-owner removals without granting another business", async () => {
      const other = await enroll("reduced");
      const a = await ready(owner.key);
      const { nonce } = a;
      await db.rateLimit.deleteMany({
        where: { key: "workspace:" + digest("factor:original") },
      });
      await createInvite(owner.key, {
        nonce,
        email: email("reduced"),
        role: "OWNER",
        code: owner.codes[8],
      });
      await acceptInvite(
        other.key,
        await message("reduced", "INVITE"),
        (await ready(other.key)).nonce,
        other.codes[0],
      );
      const alternate = await choose(other.key, "q2");
      const b = await ready(other.key);
      const changes = await Promise.allSettled([
        changeMembership(owner.key, {
          nonce,
          operation: "REMOVE",
          memberId: a.selected!.memberId,
          revision: a.selected!.revision,
          code: owner.codes[9],
        }),
        changeMembership(other.key, {
          nonce: alternate,
          operation: "REMOVE",
          memberId: b.selected!.memberId,
          revision: b.selected!.revision,
          code: other.codes[1],
        }),
      ]);
      expect(changes.filter((c) => c.status === "fulfilled")).toHaveLength(1);
      expect(
        await db.accessMember.count({
          where: { role: "OWNER", state: "ACTIVE", businessId: home },
        }),
      ).toBe(1);
      expect(
        (await ready(other.key)).choices.some((c) => c.stationId === "w1"),
      ).toBe(true);
    });
    it("refuses normalized email collisions and leaves projected memberships untouched", async () => {
      const prior = await db.accessMember.count();
      await db.user.create({
        data: {
          businessId: second,
          id: "duplicateLogin",
          name: "Collision",
          email: email("original").toUpperCase(),
          role: "ADMIN",
        },
      });
      expect(await projectMemberships()).toMatchObject({
        unresolved: 2,
        inserted: 0,
      });
      expect(await db.accessMember.count()).toBe(prior);
      expect((await compareProjection()).profiles).toBeGreaterThan(0);
      await expect(accountView(owner.key)).rejects.toThrow();
    });
    it.skipIf(process.env.RUN_ACCESS_BROWSER !== "1")(
      "uses signed browser cookies, inbox verification, TOTP and switching, blocks legacy entry points",
      async () => {
        const { exerciseWorkspace } = await import("./identity-design/browser");
        await exerciseWorkspace(
          async () => message("westOwner", "VERIFY"),
          otp,
          async () => {
            await createInvite(east.key, {
              nonce: (await ready(east.key)).nonce,
              role: "STATION",
              email: email("westOwner"),
              code: east.codes[5],
            });
            return message("westOwner", "INVITE");
          },
          async () => {
            const { nonce } = await ready(east.key);
            const target = (await roster(east.key, nonce)).find(
              (r) => r.name === "westOwner",
            )!;
            await db.rateLimit.deleteMany({
              where: { key: "workspace:" + digest("factor:eastOwner") },
            });
            await changeMembership(east.key, {
              operation: "ASSIGN",
              role: "MANAGER",
              rights: ["finance"],
              code: east.codes[6],
              nonce,
              memberId: target.id,
              revision: target.revision,
            });
          },
        );
      },
      120000,
    );
  },
);
