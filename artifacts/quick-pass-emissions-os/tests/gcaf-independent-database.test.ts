import { randomBytes, randomUUID } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { db, systemDb } from "@/lib/db";
import { memberScope } from "@/lib/tenancy/scope";
import { runInScope } from "@/lib/tenancy/context";
import { localSettings } from "@/lib/tenancy/runtime";
import { syntheticEnabled } from "@/modules/gcaf/independent/boundary";
import {
  connections,
  manageConnection,
} from "@/modules/gcaf/independent/service";
import { fixtureCustody } from "@/modules/gcaf/independent/custody";
import * as provider from "@/modules/gcaf/provider";
import { digest } from "@/modules/station/report";
import {
  allowManualFixture,
  approveFixture,
  installFixtureBroker,
  withdrawFixture,
} from "../review/gcaf-fixtures";
import { checkCiphertext } from "../scripts/preservation/evidence";

import { reportView, sourceText } from "@/modules/gcaf/retrieval/view";
import {
  claim,
  processClaim,
  workerStep,
  dispatchDue,
} from "@/modules/gcaf/retrieval/worker";
import {
  requestJob,
  decide,
  previewManual,
  changeSchedule,
} from "@/modules/gcaf/retrieval/jobs";
import * as simulator from "@/modules/gcaf/test-provider";
import * as reports from "@/modules/gcaf/retrieval/provider";
import { normalizeVin } from "@/modules/station/history/rules";
import { original } from "@/modules/gcaf/retrieval/evidence";

let sequence = 301010;
async function business(count = 1, wrongAnalyzer = false, manualOnly = false) {
  const businessId = randomUUID();
  await systemDb.business.create({
    data: {
      id: businessId,
      name: "Synthetic station operator",
      slug: businessId,
    },
  });
  const actorId = randomUUID();
  await systemDb.user.create({
    data: {
      businessId,
      id: actorId,
      name: "Owner",
      email: actorId + "@example.test",
      role: "OWNER",
    },
  });
  const stations = [];
  for (let i = 0; i < count; i++) {
    const number = "GA" + sequence++,
      id = randomUUID();
    await systemDb.station.create({
      data: {
        businessId,
        id,
        stationHash: digest(number),
        name: "Station " + i,
        registeredNumber: true,
        certificatePortal: i === 0,
      },
    });
    stations.push({ id, number, analyzer: "UNIT" + i });
  }
  const scopeFromProvider = stations.map(({ number, analyzer }, i) => ({
    number,
    analyzer: wrongAnalyzer && i === 1 ? "OTHER" : analyzer,
  }));
  const permitId = manualOnly
    ? ""
    : await approveFixture(systemDb, businessId, stations, scopeFromProvider);
  const scope = await memberScope(actorId, stations[0].id);
  const ids = stations.map((s) => s.id);
  const command = (
    action: string,
    generation: number,
    extra: Record<string, unknown> = {},
  ) =>
    runInScope(scope, () =>
      manageConnection(actorId, { action, generation, permitId, ...extra }),
    );
  return {
    scope,
    businessId,
    actorId,
    permitId,
    ids,
    stations,
    command,
    connect: () => command("connect", 0, { stations: ids }),
    read: () => runInScope(scope, () => connections(actorId)),
  };
}

describe.skipIf(process.env.RUN_GCAF_REHEARSAL !== "1")(
  "isolated connection broker",
  () => {
    beforeAll(async () => {
      vi.stubEnv("GCAF_FIXTURE_KEY", randomBytes(32).toString("hex"));
      vi.stubEnv("GCAF_SYNTHETIC_ONLY", "1");
      expect(syntheticEnabled()).toBe(true);
      await installFixtureBroker();
      vi.stubGlobal(
        "fetch",
        vi.fn(() => {
          throw Error("No network");
        }),
      );
    });
    afterEach(() => {
      vi.restoreAllMocks();
      expect(globalThis.fetch).not.toHaveBeenCalled();
    });
    afterAll(() => {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    });

    it("binds independent versions to multiple stations, persists activity and never serializes a secret", async () => {
      const a = await business(2),
        b = await business();
      const verifier = vi.spyOn(provider, "verifyGcafStationConnection");
      expect(await Promise.all([a.connect(), b.connect()])).toEqual([
        "ACTIVATED",
        "ACTIVATED",
      ]);
      expect(new Set(verifier.mock.calls.map(([c]) => c.transport)).size).toBe(
        3,
      );
      expect(new Set(verifier.mock.calls.map(([c]) => c.password)).size).toBe(
        2,
      );
      const first = (await a.read())[0];
      expect(first.stations.filter((s) => s.assigned)).toHaveLength(2);
      const v = await systemDb.gcafCredentialVersion.findFirstOrThrow({
        where: { businessId: a.businessId },
      });
      expect(JSON.stringify(first)).not.toContain(v.envelope);
      expect(JSON.stringify(first)).not.toContain(
        verifier.mock.calls[0][0].password,
      );
      expect(
        checkCiphertext("GcafCredentialVersion", JSON.parse(JSON.stringify(v))),
      ).toBe(1);
      await expect(
        fixtureCustody.use(
          { ...v, businessId: b.businessId },
          v,
          async () => true,
        ),
      ).rejects.toThrow();
      await expect(
        fixtureCustody.use({ ...v, generation: 2 }, v, async () => true),
      ).rejects.toThrow();
      await expect(
        fixtureCustody.use({ ...v, permitId: b.permitId }, v, async () => true),
      ).rejects.toThrow();
      expect(await a.command("rotate", 1)).toBe("ROTATED");
      expect(await a.command("check", 2)).toBe("VERIFIED");
      expect(await a.command("disconnect", 2)).toBe("DISCONNECTED");
      await expect(a.command("check", 2)).rejects.toThrow();
      expect(await a.command("connect", 3, { stations: [a.ids[0]] })).toBe(
        "RECONNECTED",
      );
      expect(await a.command("revoke", 4)).toBe("REVOKED");
      expect((await a.read())[0].history.map((e) => e.event)).toEqual([
        "REVOKED",
        "RECONNECTED",
        "DISCONNECTED",
        "VERIFIED",
        "ROTATED",
        "ACTIVATED",
        "APPROVED",
      ]);
      expect(
        await systemDb.gcafCredentialVersion.count({
          where: { businessId: a.businessId, retiredAt: null },
        }),
      ).toBe(0);
      expect((await b.read())[0]).toMatchObject({
        status: "ACTIVE",
        generation: 1,
      });
    });
    it("refuses cross-business control, nested Prisma access, forged request scopes and real login fields", async () => {
      const a = await business(),
        b = await business();
      await b.connect();
      await expect(
        a.command("connect", 0, { stations: b.ids }),
      ).rejects.toThrow();
      await expect(
        a.command("disconnect", 1, { permitId: b.permitId }),
      ).rejects.toThrow();
      await expect(
        a.command("connect", 0, { stations: a.ids, password: "invalid" }),
      ).rejects.toThrow();
      await expect(
        runInScope(a.scope, () => db.gcafCredentialVersion.findMany()),
      ).rejects.toThrow();
      await expect(
        runInScope(a.scope, () =>
          db.business.findMany({ include: { gcafPermits: true } }),
        ),
      ).rejects.toThrow();
      await expect(
        runInScope({ ...a.scope, source: "job" }, () => connections(a.actorId)),
      ).rejects.toThrow();
      await expect(
        runInScope({ ...a.scope, businessId: "quick-pass" }, () =>
          connections(a.actorId),
        ),
      ).rejects.toThrow();
      await systemDb.user.update({
        where: { id: a.actorId },
        data: { role: "ADMIN" },
      });
      await expect(a.connect()).rejects.toThrow();
      expect((await b.read())[0].status).toBe("ACTIVE");
    });
    it("rejects failed verification without a partial grant and keeps a verified version on failed replacement", async () => {
      const a = await business(2);
      const spy = vi.spyOn(provider, "verifyGcafStationConnection");
      const fail = {
        ok: false as const,
        failure: {
          code: "WRONG_STATION" as const,
          message: "private station name",
          nextAction: "private provider response",
        },
      };
      spy.mockResolvedValueOnce(fail);
      expect(await a.connect()).toBe("FAILED");
      expect(
        await systemDb.gcafConnection.count({
          where: { businessId: a.businessId },
        }),
      ).toBe(0);
      await a.connect();
      spy.mockResolvedValueOnce(fail);
      expect(await a.command("rotate", 1)).toBe("FAILED");
      const [status] = await a.read();
      expect(status).toMatchObject({
        generation: 1,
        connected: true,
        status: "NEEDS_ATTENTION",
      });
      expect(JSON.stringify(status)).not.toContain("private");
      expect(await a.command("check", 1)).toBe("VERIFIED");
    });
    it("rejects a provider mismatch at the second station without activating the first", async () => {
      const a = await business(2, true);
      const verifier = vi.spyOn(provider, "verifyGcafStationConnection");
      expect(await a.connect()).toBe("FAILED");
      expect(verifier).toHaveBeenCalledTimes(2);
      expect(
        await systemDb.gcafStationGrant.count({
          where: { businessId: a.businessId },
        }),
      ).toBe(0);
      expect(
        await systemDb.gcafCredentialVersion.count({
          where: { businessId: a.businessId },
        }),
      ).toBe(0);
      expect(JSON.stringify(await a.read())).not.toContain("OTHER");
    });
    it("commits only one competing rotation and enforces one active grant per station", async () => {
      const a = await business();
      await a.connect();
      const attempts = await Promise.allSettled([
        a.command("rotate", 1),
        a.command("rotate", 1),
      ]);
      expect(attempts.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(
        await systemDb.gcafStationGrant.count({
          where: { businessId: a.businessId, endedAt: null },
        }),
      ).toBe(1);
      expect((await a.read())[0].generation).toBe(2);
    });
    it("suspends a withdrawn assignment and can reconnect only the remaining station", async () => {
      const a = await business(2);
      await a.connect();
      await withdrawFixture(systemDb, a.businessId, a.permitId, a.ids[1]);
      expect((await a.read())[0]).toMatchObject({
        status: "REVOKED",
        generation: 2,
      });
      await expect(
        a.command("connect", 2, { stations: a.ids }),
      ).rejects.toThrow();
      expect(await a.command("connect", 2, { stations: [a.ids[0]] })).toBe(
        "RECONNECTED",
      );
      await withdrawFixture(systemDb, a.businessId, a.permitId);
      await expect(
        a.command("connect", 4, { stations: [a.ids[0]] }),
      ).rejects.toThrow();
    });
    it("rechecks permission after verification and rejects late responses", async () => {
      const a = await business();
      const verify = provider.verifyGcafStationConnection;
      vi.spyOn(provider, "verifyGcafStationConnection").mockImplementationOnce(
        async (input) => {
          const result = await verify(input);
          await withdrawFixture(systemDb, a.businessId, a.permitId, a.ids[0]);
          return result;
        },
      );
      await expect(a.connect()).rejects.toThrow();
      expect((await a.read())[0].generation).toBe(0);
    });
    it("retires an expired version or lost authorization without a provider call", async () => {
      const a = await business(),
        b = await business();
      await a.connect();
      await b.connect();
      await systemDb.gcafCredentialVersion.updateMany({
        where: { businessId: a.businessId },
        data: {
          issuedAt: new Date(Date.now() - 60000),
          expiresAt: new Date(Date.now() - 2000),
        },
      });
      await systemDb.gcafProviderPermit.updateMany({
        where: { businessId: b.businessId },
        data: { revokedAt: new Date() },
      });
      const spy = vi.spyOn(provider, "verifyGcafStationConnection");
      expect(await a.command("check", 1)).toBe("EXPIRED");
      expect(await b.command("check", 1)).toBe("REVOKED");
      expect(spy).not.toHaveBeenCalled();
      await expect(
        b.command("connect", 2, { stations: b.ids }),
      ).rejects.toThrow();
    });
    it("requires explicit synthetic mode, an independent key and a local test database", () => {
      const original = process.env.DATABASE_URL;
      const saved = process.env.GCAF_FIXTURE_KEY;
      try {
        for (const url of [
          "postgresql://fixture@external.invalid:5432/a_test",
          "postgresql://127.0.0.1:5432/production",
          "postgresql://127.0.0.1:5432/a_test?host=external.invalid",
        ]) {
          process.env.TEST_DATABASE_URL = process.env.DATABASE_URL = url;
          expect(syntheticEnabled()).toBe(false);
        }
        process.env.TEST_DATABASE_URL = process.env.DATABASE_URL = original!;
        process.env.GCAF_FIXTURE_KEY = process.env.BETTER_AUTH_SECRET!;
        expect(syntheticEnabled()).toBe(false);
        process.env.GCAF_FIXTURE_KEY = saved!;
        delete process.env.GCAF_SYNTHETIC_ONLY;
        expect(syntheticEnabled()).toBe(false);
      } finally {
        process.env.TEST_DATABASE_URL = process.env.DATABASE_URL = original!;
        process.env.GCAF_FIXTURE_KEY = saved!;
        process.env.GCAF_SYNTHETIC_ONLY = "1";
      }
    });
    it("enforces RLS with missing and foreign context, denies self approval, transfer and audit edits", async () => {
      const a = await business(),
        b = await business();
      await a.connect();
      await b.connect();
      const scoped = (sql: string, context = true) =>
        systemDb.$transaction(async (tx) => {
          await tx.$executeRawUnsafe("SET LOCAL ROLE qp_gcaf");
          if (context)
            for (const setting of localSettings(a.scope))
              await tx.$executeRawUnsafe(setting);
          return tx.$queryRawUnsafe(sql);
        });
      const query = 'SELECT "businessId" FROM "GcafCredentialVersion"';
      expect(await scoped(query, false)).toEqual([]);
      expect(await scoped(query)).toEqual([{ businessId: a.businessId }]);
      for (const table of [
        "GcafConnection",
        "GcafStationGrant",
        "GcafProviderPermit",
        "GcafStationAuthority",
        "GcafConnectionEvent",
      ]) {
        expect(
          await scoped('SELECT DISTINCT "businessId" FROM "' + table + '"'),
        ).toEqual([{ businessId: a.businessId }]);
      }
      // Both the target permit and actor exist. RLS must reject this write
      // independently of the composite foreign keys and application checks.
      await expect(
        systemDb.$transaction(async (tx) => {
          await tx.$executeRawUnsafe("SET LOCAL ROLE qp_gcaf");
          for (const setting of localSettings(a.scope))
            await tx.$executeRawUnsafe(setting);
          return tx.$executeRaw`INSERT INTO "GcafConnectionEvent"
            ("businessId",id,"permitId","actorId",event,generation)
            VALUES (${b.businessId},${randomUUID()},${b.permitId},${a.actorId},'FAILED',1)`;
        }),
      ).rejects.toThrow(/row-level security/);
      for (const sql of [
        'UPDATE "GcafStationAuthority" SET "revokedAt"=NULL RETURNING 1',
        'UPDATE "GcafProviderPermit" SET "revokedAt"=NULL RETURNING 1',
        'UPDATE "GcafCredentialVersion" SET "businessId"=\'other\' RETURNING 1',
        'DELETE FROM "GcafConnectionEvent" RETURNING 1',
        'SELECT * FROM "SharedGcafCredential"',
      ])
        await expect(scoped(sql)).rejects.toThrow(/permission denied/);
      await expect(
        systemDb.gcafStationGrant.create({
          data: {
            businessId: a.businessId,
            permitId: a.permitId,
            generation: 1,
            stationId: b.ids[0],
          },
        }),
      ).rejects.toThrow();
    });
    type Company = Awaited<ReturnType<typeof business>>;
    const day = "2025-01-01";
    const queue = (
      a: Company,
      kind = "HISTORY",
      i = 0,
      start = day,
      end = start,
    ) =>
      runInScope(a.scope, () =>
        requestJob(a.actorId, { kind, stationId: a.ids[i], start, end }),
      );
    const read = (id: string) =>
      systemDb.gcafWork.findUniqueOrThrow({ where: { id } });
    const release = async (id: string) =>
      systemDb.gcafWork.update({
        where: { id },
        data: { readyAt: new Date(0), lastTurn: new Date(0), cooldown: null },
      });
    const csv = (a: Company, n: number) =>
      "Station ID,Inspection ID,Test Date,VIN,Result\r\n" +
      Array.from({ length: n }, (_, i) =>
        [a.stations[0].number, "R" + i, day, "1HGCM82633A004352", "Pass"].join(
          ",",
        ),
      ).join("\r\n");
    const preview = (a: Company, body: string, total: number | null) =>
      runInScope(a.scope, () =>
        previewManual(a.actorId, {
          stationId: a.ids[0],
          start: day,
          end: day,
          body,
          total,
        }),
      );
    const accept = (a: Company, jobId: string) =>
      runInScope(a.scope, () =>
        decide(a.actorId, { jobId, action: "APPROVE" }),
      );

    it("imports overlapping station IDs concurrently and isolates performance and certificate histories", async () => {
      const a = await business(2),
        b = await business();
      await Promise.all([a.connect(), b.connect()]);
      const [first, second] = await Promise.all([queue(a), queue(b)]);
      expect(await queue(a)).toBe(first);
      await expect(
        runInScope(a.scope, () =>
          requestJob(a.actorId, {
            kind: "HISTORY",
            stationId: b.ids[0],
            start: day,
            end: day,
          }),
        ),
      ).rejects.toThrow();
      expect(
        await Promise.all([workerStep("history"), workerStep("history")]),
      ).toEqual(["DONE", "DONE"]);
      for (const id of [first, second])
        expect(await read(id)).toMatchObject({ accepted: 5, cursor: 1 });
      await release(first);
      const id = await queue(a, "PERFORMANCE", 1);
      expect(await workerStep("daily")).toBe("DONE");
      expect((await read(id)).accepted).toBe(5);
      await expect(queue(a, "CERTIFICATES", 1)).rejects.toThrow();
      await release(id);
      const cert = await queue(a, "CERTIFICATES");
      expect(await workerStep("daily")).toBe("DONE");
      const report = await systemDb.gcafReport.findFirstOrThrow({
        where: { jobId: cert },
      });
      expect(report.summary).toMatchObject({
        balance: 42,
        orders: [{ quantity: 50 }],
      });
      expect(
        checkCiphertext("GcafReport", JSON.parse(JSON.stringify(report))),
      ).toBe(1);
      expect(
        await systemDb.certificateStock.count({
          where: { businessId: a.businessId },
        }),
      ).toBe(0);
      await release(cert);
      const overlap = await queue(a, "PERFORMANCE");
      expect(await workerStep("daily")).toBe("DONE");
      expect(await read(overlap)).toMatchObject({ accepted: 0, duplicates: 5 });
    });
    it("keeps the approved original accessible when an import proposes a conflicting correction", async () => {
      const a = await business(1, false, true);
      await allowManualFixture(systemDb, a.businessId, a.ids[0]);
      const baseline = await preview(a, csv(a, 1), 1);
      const other = await preview(a, csv(a, 1).replace("Pass", "Fail"), 1);
      await accept(a, baseline);
      expect(await workerStep("history")).toBe("DONE");
      await accept(a, other);
      expect(await workerStep("history")).toBe("PARTIAL");
      const data = await runInScope(a.scope, () =>
        reportView(a.actorId, { stationId: a.ids[0] }),
      );
      expect(
        data?.jobs.find((j) => j.id === other)?.sources[0].issues,
      ).toMatchObject([{ row: 1, prior: { job: baseline, row: 1 } }]);
      expect(
        await runInScope(a.scope, () => sourceText(a.actorId, baseline, 0)),
      ).toBe(csv(a, 1));
    });
    it("previews an approved manual station offline, reviews conflicts and resumes without duplicating a source", async () => {
      const a = await business(1, false, true),
        b = await business();
      await expect(preview(a, csv(a, 1), 1)).rejects.toThrow();
      await allowManualFixture(systemDb, a.businessId, a.ids[0]);
      await expect(preview(a, csv(b, 1), 1)).rejects.toThrow();
      await expect(preview(a, "invalid", 1)).rejects.toThrow();
      const body = csv(a, 23);
      const id = await preview(a, body, 23);
      expect(await preview(a, body, 23)).toBe(id);
      expect(await workerStep("history")).toBe("IDLE");
      await expect(accept(b, id)).rejects.toThrow();
      const source = await systemDb.gcafReport.findFirstOrThrow({
        where: { jobId: id },
      });
      expect(source.envelope).not.toContain("1HGCM");
      expect(original(source)).toBe(body);
      expect(
        await runInScope(a.scope, () => sourceText(a.actorId, id, 0)),
      ).toBe(body);
      await expect(
        runInScope(b.scope, () => sourceText(b.actorId, id, 0)),
      ).rejects.toThrow();
      await expect(
        runInScope(b.scope, () => db.gcafReport.findMany()),
      ).rejects.toThrow();
      expect(
        await runInScope(b.scope, () =>
          reportView(b.actorId, { stationId: a.ids[0] }),
        ),
      ).toBeNull();
      await systemDb.$transaction(async (tx) => {
        await tx.$executeRawUnsafe("SET LOCAL ROLE qp_gcaf");
        for (const setting of localSettings(b.scope))
          await tx.$executeRawUnsafe(setting);
        expect(
          await tx.gcafReport.findFirst({ where: { jobId: id } }),
        ).toBeNull();
        expect(
          await tx.gcafWork.updateMany({
            where: { id },
            data: { state: "DECLINED" },
          }),
        ).toEqual({ count: 0 });
      });
      await accept(a, id);
      expect(await workerStep("history")).toBe("READY");
      expect(await read(id)).toMatchObject({ accepted: 20, cursor: 1 });
      const abandoned = await claim("history");
      expect(abandoned?.id).toBe(id);
      await systemDb.gcafWork.update({
        where: { id },
        data: { leaseUntil: new Date(0) },
      });
      const next = await claim("history");
      expect(await processClaim(abandoned!)).toBe("STALE");
      expect(await processClaim(next!)).toBe("DONE");
      expect(await read(id)).toMatchObject({ accepted: 23, cursor: 2 });
      const changed = await preview(a, body.replace("Pass", "Fail"), null);
      expect(
        (
          await systemDb.gcafReport.findFirstOrThrow({
            where: { jobId: changed },
          })
        ).summary,
      ).toMatchObject({ duplicates: 22, issues: [{ row: 1 }] });
      await accept(a, changed);
      await workerStep("history");
      expect(await workerStep("history")).toBe("PARTIAL");
      expect(await read(changed)).toMatchObject({
        accepted: 0,
        held: 1,
        duplicates: 22,
      });
      expect(
        await systemDb.gcafVisit.count({ where: { businessId: a.businessId } }),
      ).toBe(23);
    });
    it("rejects a response revoked during retrieval and leaves the cursor and evidence unchanged", async () => {
      const a = await business();
      await a.connect();
      const id = await queue(a);
      const real = reports.retrieve;
      vi.spyOn(reports, "retrieve").mockImplementationOnce(async (...args) => {
        const response = await real(...args);
        await withdrawFixture(systemDb, a.businessId, a.permitId);
        return response;
      });
      expect(await workerStep("history")).toBe("STOPPED");
      expect((await read(id)).cursor).toBe(0);
      expect(await systemDb.gcafReport.count({ where: { jobId: id } })).toBe(0);
    });
    it("shares tenant cooldown across stations and yields to other businesses after an outage", async () => {
      const a = await business(2),
        b = await business();
      await a.connect();
      await b.connect();
      const id = await queue(a, "HISTORY", 0, day, "2025-02-01");
      const request = vi.spyOn(simulator, "createGcafTestProviderTransport");
      request.mockReturnValueOnce(
        async () =>
          new Response(null, { status: 429, headers: { "Retry-After": "20" } }),
      );
      expect(await workerStep("history")).toBe("RETRY");
      expect((await read(id)).reason).toBe("ACCOUNT_LIMIT");
      expect((await read(id)).readyAt.getTime()).toBeGreaterThan(
        Date.now() + 15000,
      );
      const daily = await queue(a, "PERFORMANCE", 1);
      expect(await workerStep("daily")).toBe("IDLE");
      await queue(b);
      expect(await workerStep("history")).toBe("DONE");
      await release(id);
      expect(await workerStep("daily")).toBe("DONE");
      await release(daily);
      request.mockReturnValueOnce(
        async () => new Response(null, { status: 503 }),
      );
      expect(await workerStep("history")).toBe("RETRY");
      await release(id);
      expect(await workerStep("history")).toBe("READY");
      expect((await read(id)).cursor).toBe(1);
      await release(id);
      expect(await workerStep("history")).toBe("DONE");
      expect(await read(id)).toMatchObject({ cursor: 2, attempt: 0 });
    });
    it("coalesces a due daily occurrence, fences an old generation and suspends a withdrawn schedule", async () => {
      const a = await business();
      await a.connect();
      const key = { stationId: a.ids[0], kind: "PERFORMANCE" };
      await runInScope(a.scope, () =>
        changeSchedule(a.actorId, { ...key, enabled: true }),
      );
      const due = () =>
        systemDb.gcafSchedule.updateMany({
          where: key,
          data: { nextAt: new Date(0) },
        });
      await due();
      await Promise.all([dispatchDue(), dispatchDue()]);
      expect(await systemDb.gcafWork.count({ where: key })).toBe(1);
      await a.command("rotate", 1);
      expect(await workerStep("daily")).toBe("STOPPED");
      await due();
      await dispatchDue();
      expect(
        (await systemDb.gcafSchedule.findFirstOrThrow({ where: key })).enabled,
      ).toBe(false);
    });

    it("checkpoints two full manual reports without admitting cross-page conflicts or replaying visits", async () => {
      const companies = [
        await business(1, false, true),
        await business(1, false, true),
      ];
      const jobs: string[] = [];
      for (const a of companies) {
        await allowManualFixture(systemDb, a.businessId, a.ids[0]);
        const lines = csv(a, 500)
          .split("\r\n")
          .map((line, i) => {
            const vin = [..."0123456789X"]
              .map(
                (digit) =>
                  "1HGCM826" + digit + "3A" + String(i).padStart(6, "0"),
              )
              .find(normalizeVin);
            if (!vin) throw new Error("Invalid fixture VIN");
            return line.replace("1HGCM82633A004352", vin);
          });
        lines[21] = lines[2];
        lines[500] = lines[1].replace("Pass", "Fail");
        const body = lines.join("\r\n");
        await expect(
          preview(a, body + "\r\n" + lines[1], null),
        ).rejects.toThrow();
        const id = await preview(a, body, 500);
        jobs.push(id);
        await accept(a, id);
      }
      for (let i = 1; i <= 25; i++) {
        const turns = await Promise.all([
          workerStep("history"),
          workerStep("history"),
        ]);
        expect(turns).toEqual(Array(2).fill(i === 25 ? "PARTIAL" : "READY"));
        if (i === 1) {
          for (const id of jobs)
            expect(await read(id)).toMatchObject({
              cursor: 1,
              accepted: 19,
              held: 1,
            });
        }
      }
      for (const [index, id] of jobs.entries()) {
        const a = companies[index];
        expect(await read(id)).toMatchObject({
          cursor: 25,
          accepted: 497,
          duplicates: 1,
          held: 2,
          review: [{ row: 1 }, { row: 500 }],
        });
        const where = { businessId: a.businessId, stationId: a.ids[0] };
        expect(await systemDb.gcafVisit.count({ where })).toBe(497);
        const report = await systemDb.gcafReport.findFirstOrThrow({
          where: { ...where, jobId: id },
        });
        expect(report.parsed).toBe(500);
        expect(await preview(a, original(report), 500)).toBe(id);
      }
      expect(await workerStep("history")).toBe("IDLE");
    }, 60000);
    it("uses the established rolling VIN rule at 30 and 31 days, even with no provider account", async () => {
      const a = await business(1, false, true);
      await allowManualFixture(systemDb, a.businessId, a.ids[0]);
      const body = csv(a, 3)
        .replace("R1,2025-01-01", "R1,2025-01-31")
        .replace("R2,2025-01-01", "R2,2025-03-03");
      const id = await runInScope(a.scope, () =>
        previewManual(a.actorId, {
          stationId: a.ids[0],
          body,
          total: 3,
          start: day,
          end: "2025-03-03",
        }),
      );
      await accept(a, id);
      expect(await workerStep("history")).toBe("DONE");
      const view = (start: string) =>
        runInScope(a.scope, () =>
          reportView(a.actorId, {
            stationId: a.ids[0],
            start,
            end: "2025-03-03",
          }),
        );
      expect((await view(day))?.performance).toMatchObject({
        total: 3,
        excluded: 1,
        selected: { vehicles: 1, returning: 0 },
      });
      const march = await view("2025-03-01");
      expect(march?.performance?.selected).toMatchObject({
        vehicles: 1,
        returning: 1,
        rate: 1,
      });
      expect(JSON.stringify(march)).not.toContain("1HGCM");
      expect(JSON.stringify(march)).not.toContain(digest("1HGCM82633A004352"));
    });
    it("reconciles a manual inspection against a later VIR without double counting the VIN", async () => {
      const a = await business();
      await allowManualFixture(systemDb, a.businessId, a.ids[0]);
      // Let the shared one-second provider budget expire after prior tests.
      await new Promise((resolve) => setTimeout(resolve, 1050));
      const body =
        "Station ID,Inspection ID,Test Date,VIN,Result,License Plate,Issued By,Cert Number\n" +
        a.stations[0].number +
        ",PREVIEW101-01/01/2025,01/01/2025 09:15 AM,1HGCM82633A004352,Pass,GAX1001,Jordan Ellis,PREVIEW101";
      const manualId = await preview(a, body, 1);
      await accept(a, manualId);
      expect(await workerStep("history")).toBe("DONE");
      await a.connect();
      const id = await queue(a);
      expect(await workerStep("history")).toBe("DONE");
      expect(await read(id)).toMatchObject({ accepted: 4, duplicates: 1 });
      expect(
        await systemDb.gcafVisit.count({ where: { businessId: a.businessId } }),
      ).toBe(5);
    });
    it("caps history admissions independently from performance work", async () => {
      const a = await business();
      await a.connect();
      for (let i = 1; i <= 16; i++)
        await queue(a, "HISTORY", 0, "2025-01-" + String(i).padStart(2, "0"));
      await expect(queue(a, "HISTORY", 0, "2025-01-17")).rejects.toThrow(
        "capacity",
      );
      await queue(a, "PERFORMANCE");
      // End this private capacity fixture before exercising other businesses.
      await systemDb.gcafWork.updateMany({
        where: { businessId: a.businessId },
        data: { state: "STOPPED" },
      });
    });
    it("reserves daily capacity during a long independent history import and gives another tenant the next turn", async () => {
      await new Promise((resolve) => setTimeout(resolve, 1050));
      const a = await business(2),
        b = await business();
      await a.connect();
      await b.connect();
      const backlog = await queue(a, "HISTORY", 0, "2020-01-01", "2025-01-01");
      const busy = await claim("history");
      expect(busy?.id).toBe(backlog);
      const other = await queue(b);
      const critical = await queue(b, "PERFORMANCE");
      expect(await workerStep("daily")).toBe("DONE");
      expect((await read(critical)).accepted).toBe(5);
      await release(critical);
      const next = await claim("history");
      expect(next?.id).toBe(other);
      expect(await processClaim(next!)).toBe("DONE");
      expect(await processClaim(busy!)).toBe("READY");
      await release(backlog);
      const sibling = await queue(a, "HISTORY", 1);
      // Record an earlier turn without waiting for a real provider cooldown.
      await systemDb.gcafWork.update({
        where: { id: backlog },
        data: { lastTurn: new Date(Date.now() - 5000) },
      });
      const turn = await claim("history");
      expect(turn?.id).toBe(sibling);
      expect(await processClaim(turn!)).toBe("DONE");
      await a.command("disconnect", 1);
      await release(sibling);
      expect(await workerStep("history")).toBe("STOPPED");
      expect((await read(backlog)).cursor).toBe(1);
      expect(
        await systemDb.gcafWork.count({ where: { businessId: "quick-pass" } }),
      ).toBe(0);
    });
    it("rechecks offline authority at approval and blocks a withdrawn permission after a checkpoint", async () => {
      const a = await business(1, false, true);
      const { id } = await allowManualFixture(systemDb, a.businessId, a.ids[0]);
      const first = await preview(a, csv(a, 21), 21);
      const second = await preview(a, csv(a, 2), 2);
      await accept(a, first);
      expect(await workerStep("history")).toBe("READY");
      await systemDb.gcafManualApproval.updateMany({
        where: { businessId: a.businessId, id },
        data: { withdrawnAt: new Date() },
      });
      await expect(accept(a, second)).rejects.toThrow();
      expect(await workerStep("history")).toBe("STOPPED");
      expect(await read(first)).toMatchObject({ accepted: 20, cursor: 1 });
      expect((await read(second)).state).toBe("PREVIEW");
    });
    it("does not alias a replacement permit at generation one with a pending old permit", async () => {
      await new Promise((resolve) => setTimeout(resolve, 1050));
      const a = await business();
      await a.connect();
      const first = await queue(a);
      await withdrawFixture(systemDb, a.businessId, a.permitId);
      const permitId = await approveFixture(systemDb, a.businessId, a.stations);
      await a.command("connect", 0, { permitId, stations: a.ids });
      const second = await queue(a);
      expect(second).not.toBe(first);
      expect(await workerStep("history")).toBe("STOPPED");
      await release(first);
      expect(await workerStep("history")).toBe("DONE");
      expect((await read(second)).accepted).toBe(5);
    });
    it("honors a provider-wide pause, exhausts retries and requires an owner to resume", async () => {
      await new Promise((resolve) => setTimeout(resolve, 1050));
      const a = await business(),
        b = await business();
      await a.connect();
      await b.connect();
      const id = await queue(a);
      vi.spyOn(
        simulator,
        "createGcafTestProviderTransport",
      ).mockReturnValueOnce(
        async () =>
          new Response(null, {
            status: 429,
            headers: {
              "Retry-After": "20",
              "x-synthetic-limit-scope": "provider",
            },
          }),
      );
      const mock = vi.spyOn(reports, "retrieve");
      expect(await workerStep("history")).toBe("RETRY");
      const other = await queue(b, "PERFORMANCE");
      expect(await workerStep("daily")).toBe("IDLE");
      for (let i = 2; i <= 4; i++) {
        await release(id);
        mock.mockRejectedValueOnce(
          i === 4
            ? new reports.RetryLater(20000, true)
            : new Error("not for the UI"),
        );
        expect(await workerStep("history")).toBe(i === 4 ? "REVIEW" : "RETRY");
      }
      expect((await read(id)).reason).toBe("PROVIDER_LIMIT");
      await expect(
        runInScope(b.scope, () =>
          decide(b.actorId, { jobId: id, action: "RETRY" }),
        ),
      ).rejects.toThrow();
      await runInScope(a.scope, () =>
        decide(a.actorId, { jobId: id, action: "RETRY" }),
      );
      // Resetting attempts must not lift the provider's pause for other tenants.
      expect(await read(id)).toMatchObject({
        state: "READY",
        providerWide: true,
      });
      expect(await workerStep("daily")).toBe("IDLE");
      expect(await workerStep("history")).toBe("IDLE");
      await release(id);
      expect(await workerStep("history")).toBe("DONE");
      expect(await workerStep("daily")).toBe("DONE");
      expect((await read(other)).state).toBe("DONE");
    });
  },
);
