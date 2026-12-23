import { createHash } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import type { Client } from "pg";
import { expect } from "vitest";
import { runInScope, type TenantScope } from "@/lib/tenancy/context";
import { digest } from "@/modules/station/report";
import { fixture } from "./fixture";

// Installed only inside Phase 2's owned, pinned restore drill. This is a partial
// data model for testing the role boundary, never a schema deployment script.
async function install(db: Client, pin: string) {
  if (
    process.env.NODE_ENV !== "test" ||
    process.env.REPLIT_DEPLOYMENT ||
    process.env.RUN_TENANT_REHEARSAL !== "1"
  )
    throw Error("Disposable rehearsal required");
  const safe = await db.query(
    `SELECT 1 FROM public."DataStore" WHERE id='business'
    AND "instanceId"::text=$1 AND current_database() ~ '^drill_[a-f0-9]{32}_test$'
    AND inet_server_addr()='127.0.0.1'::inet
    AND EXISTS (SELECT FROM pg_policies WHERE schemaname='public'
      AND tablename='StationGcafConnection' AND policyname='qp_scope')`,
    [pin],
  );
  if (safe.rowCount !== 1) throw Error("Unverified drill");
  await db.query(`
    CREATE SCHEMA gcaf_trial;
    REVOKE ALL ON SCHEMA gcaf_trial FROM PUBLIC;
    CREATE TABLE gcaf_trial.account (
      business text REFERENCES public."Business"(id),
      connection text NOT NULL,
      generation integer CHECK (generation>0),
      active boolean NOT NULL,
      PRIMARY KEY (business,connection,generation)
    );
    CREATE UNIQUE INDEX single_active ON gcaf_trial.account(business,connection) WHERE active;
    CREATE TABLE gcaf_trial.binding (
      business text, connection text, generation integer, station text,
      PRIMARY KEY (business,connection,generation,station),
      FOREIGN KEY (business,connection,generation) REFERENCES gcaf_trial.account,
      FOREIGN KEY (station,business) REFERENCES public."Station"(id,"businessId")
    );
    CREATE TABLE gcaf_trial.checkpoint (
      business text, connection text, generation integer, station text,
      work text, cursor integer NOT NULL CHECK (cursor>=0),
      PRIMARY KEY (business,connection,generation,station,work),
      FOREIGN KEY (business,connection,generation,station) REFERENCES gcaf_trial.binding
    );
    GRANT USAGE ON SCHEMA gcaf_trial TO qp_tenant;
    GRANT SELECT ON gcaf_trial.binding, gcaf_trial.checkpoint TO qp_tenant;
    ALTER TABLE gcaf_trial.binding ENABLE ROW LEVEL SECURITY;
    ALTER TABLE gcaf_trial.checkpoint ENABLE ROW LEVEL SECURITY;
    CREATE POLICY active_station ON gcaf_trial.binding FOR SELECT TO qp_tenant USING (
      business=convert_from(decode(current_setting('qp.business',true),'hex'),'UTF8')
      AND station=convert_from(decode(current_setting('qp.station_id',true),'hex'),'UTF8')
      AND EXISTS (SELECT FROM public."Station" s WHERE s.id=binding.station
        AND s."businessId"=binding.business AND s.active
        AND s."stationHash"=convert_from(decode(current_setting('qp.station',true),'hex'),'UTF8'))
    );
    CREATE POLICY visible_work ON gcaf_trial.checkpoint FOR SELECT TO qp_tenant USING (
      EXISTS (SELECT FROM gcaf_trial.binding b WHERE
        (b.business,b.connection,b.generation,b.station)=
        (checkpoint.business,checkpoint.connection,checkpoint.generation,checkpoint.station))
    );
  `);
}

async function legacySnapshot(db: Client) {
  const result: Record<string, { count: number; digest: string }> = {};
  for (const name of [
    "Business",
    "Station",
    "StationGcafConnection",
    "SharedGcafCredential",
    "StationImport",
    "StationRecord",
    "StationRevision",
    "StationInspectionEvidence",
    "StationVehiclePlate",
    "InspectionHistoryJob",
    "InspectionHistoryWindow",
    "InspectionHistoryRow",
    "InspectionHistoryDecision",
    "CertificateStock",
    "CertificatePurchase",
  ]) {
    const where =
      name === "SharedGcafCredential"
        ? "true"
        : (name === "Business" ? "id" : '"businessId"') + "='quick-pass'";
    const { rows } = await db.query(
      'SELECT to_jsonb(t)::text AS row FROM public."' +
        name +
        '" t WHERE ' +
        where +
        " ORDER BY 1",
    );
    result[name] = {
      count: rows.length,
      digest: createHash("sha256").update(JSON.stringify(rows)).digest("hex"),
    };
  }
  return result;
}

export async function rehearseGcaf(
  db: Client,
  pin: string,
  pool: PrismaClient,
  client: PrismaClient,
  original: TenantScope,
) {
  await install(db, pin);
  // The restored Phase 1 fixture already has the shared ciphertext. Supply
  // station metadata too, so a successful comparison cannot rely on zero rows.
  if (
    original.businessId !== "quick-pass" ||
    !original.activeStationId ||
    !original.activeStationHash
  )
    throw Error("Missing restored station");
  await pool.stationGcafConnection.create({
    data: {
      businessId: original.businessId,
      stationId: original.activeStationId,
      stationHash: original.activeStationHash,
      providerKind: "TEST_PROVIDER",
      verifiedStationNumber: "GA300001",
      verifiedAnalyzer: "Q1",
      verifiedAt: new Date(),
    },
  });
  const before = await legacySnapshot(db);
  for (const name of [
    "SharedGcafCredential",
    "StationGcafConnection",
    "StationInspectionEvidence",
    "StationRevision",
    "StationVehiclePlate",
    "InspectionHistoryWindow",
    "CertificateStock",
    "CertificatePurchase",
  ])
    expect(before[name].count).toBeGreaterThan(0);

  const { stations, connectA, connectB, broker, replacement } = fixture();
  const a = await connectA(),
    b = await connectB();
  for (const business of ["alpha", "beta"]) {
    const binding = business === "alpha" ? a : b;
    await pool.business.create({
      data: { id: business, name: business, slug: business },
    });
    await db.query("INSERT INTO gcaf_trial.account VALUES ($1,$2,1,true)", [
      business,
      binding.id,
    ]);
    for (const s of stations.filter((s) => s.business === business)) {
      await pool.station.create({
        data: {
          businessId: business,
          id: s.id,
          name: s.id,
          stationHash: digest(s.number),
          certificatePortal: s.certificates,
          registeredNumber: true,
        },
      });
      await db.query("INSERT INTO gcaf_trial.binding VALUES ($1,$2,1,$3)", [
        business,
        binding.id,
        s.id,
      ]);
      await db.query(
        "INSERT INTO gcaf_trial.checkpoint VALUES ($1,$2,1,$3,'same-window',0)",
        [business, binding.id, s.id],
      );
    }
  }
  await expect(
    db.query("INSERT INTO gcaf_trial.binding VALUES ('alpha',$1,1,'east')", [
      a.id,
    ]),
  ).rejects.toMatchObject({ code: "23503" });
  await expect(
    db.query(
      "INSERT INTO gcaf_trial.checkpoint VALUES ('beta',$1,1,'east','wrong',0)",
      [a.id],
    ),
  ).rejects.toMatchObject({ code: "23503" });

  const read = () =>
    client.$queryRawUnsafe(
      "SELECT business,station,cursor FROM gcaf_trial.checkpoint",
    );
  const scope = (id: string): TenantScope => {
    const s = stations.find((s) => s.id === id)!;
    return {
      ...original,
      businessId: s.business,
      businessName: s.business,
      stationHashes: [digest(s.number)],
      businessStationHashes: [digest(s.number)],
      activeStationId: id,
      activeStationHash: digest(s.number),
      environmentIntegrations: false,
      owner: false,
      userId: null,
      source: "job",
      certificateAccess: s.certificates,
      restrictedStations: true,
    };
  };
  for (const id of ["north", "east", "south", "north"]) {
    const scoped = scope(id);
    await runInScope(scoped, async () => {
      expect(await read()).toEqual([
        { business: scoped.businessId, station: id, cursor: 0 },
      ]);
      expect(
        await client.$queryRawUnsafe('SELECT id FROM "SharedGcafCredential"'),
      ).toEqual([]);
      await expect(
        client.$queryRawUnsafe("SELECT * FROM gcaf_trial.account"),
      ).rejects.toThrow(/permission denied/);
      await expect(
        client.$executeRawUnsafe("UPDATE gcaf_trial.checkpoint SET cursor=5"),
      ).rejects.toThrow(/permission denied/);
    });
  }
  await runInScope({ ...scope("north"), activeStationId: "south" }, async () =>
    expect(await read()).toEqual([]),
  );
  await runInScope(original, async () => {
    expect(await read()).toEqual([]);
    expect(
      await client.$queryRawUnsafe('SELECT id FROM "SharedGcafCredential"'),
    ).toHaveLength(1);
  });

  // Worker write uses a generation lock and a compare-and-swap cursor. A retry
  // following a lost acknowledgement cannot commit the same page twice.
  const checkpoint = (
    business: string,
    id: string,
    station: string,
    cursor: number,
  ) =>
    db.query(
      `
    WITH live AS (SELECT * FROM gcaf_trial.account WHERE business=$1 AND connection=$2
      AND generation=1 AND active FOR UPDATE)
    UPDATE gcaf_trial.checkpoint w SET cursor=cursor+1 FROM live l
    WHERE (w.business,w.connection,w.generation)=(l.business,l.connection,l.generation)
      AND w.station=$3 AND w.work='same-window' AND w.cursor=$4`,
      [business, id, station, cursor],
    );
  expect((await checkpoint("alpha", a.id, "north", 0)).rowCount).toBe(1);
  expect((await checkpoint("alpha", a.id, "north", 0)).rowCount).toBe(0);
  await broker.connect("alice", a.stations, replacement, a);
  await db.query(
    "UPDATE gcaf_trial.account SET active=false WHERE business='alpha' AND connection=$1",
    [a.id],
  );
  expect((await checkpoint("alpha", a.id, "north", 1)).rowCount).toBe(0);
  expect((await checkpoint("beta", b.id, "east", 0)).rowCount).toBe(1);
  await runInScope(scope("east"), async () =>
    expect(await read()).toEqual([
      { business: "beta", station: "east", cursor: 1 },
    ]),
  );
  expect(await legacySnapshot(db)).toEqual(before);
  console.info(
    "Verified GCAF station isolation, fenced checkpoints and unchanged Quick Pass fixture evidence.",
  );
}
