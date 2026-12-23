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
  approveFixture,
  installFixtureBroker,
  withdrawFixture,
} from "../review/gcaf-fixtures";
import { checkCiphertext } from "../scripts/preservation/evidence";

let sequence = 301010;
async function business(count = 1, wrongAnalyzer = false) {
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
      },
    });
    stations.push({ id, number, analyzer: "UNIT" + i });
  }
  const scopeFromProvider = stations.map(({ number, analyzer }, i) => ({
    number,
    analyzer: wrongAnalyzer && i === 1 ? "OTHER" : analyzer,
  }));
  const permitId = await approveFixture(
    systemDb,
    businessId,
    stations,
    scopeFromProvider,
  );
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
  },
);
