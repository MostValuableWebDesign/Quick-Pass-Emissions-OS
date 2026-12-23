import { Client } from "pg";
import type { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { digest } from "../src/modules/station/report";
import { installGcafPolicies } from "./gcaf-role";
import { syntheticDatabase } from "../src/modules/gcaf/independent/boundary";

function fixtureUrl() {
  const url = process.env.DATABASE_URL;
  if (
    !url ||
    !syntheticDatabase(url) ||
    url !== process.env.TEST_DATABASE_URL ||
    process.env.REPLIT_DEPLOYMENT ||
    process.env.EXPECTED_DATABASE_ID ||
    (process.env.NODE_ENV !== "test" &&
      (!process.env.E2E_OWNED_DATABASE ||
        new URL(url).pathname !== "/" + process.env.E2E_OWNED_DATABASE))
  )
    throw Error("Owned test database required");
  return url;
}

export async function installFixtureBroker() {
  const url = fixtureUrl();
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    await db.query("BEGIN");
    await installGcafPolicies(db, url);
    await db.query("COMMIT");
  } finally {
    await db.end();
  }
}

// Test operator only. No web action imports this file. The evidence references
// identify simulated decisions, never customer documents or real authority.
export async function approveFixture(
  db: PrismaClient,
  businessId: string,
  stations: { id: string; number: string; analyzer: string }[],
  providerScope = stations.map(({ number, analyzer }) => ({
    number,
    analyzer,
  })),
) {
  const url = fixtureUrl();
  if (!stations.length || businessId === "quick-pass")
    throw Error("Invalid test approval");
  const id = randomUUID(),
    approvedBy = "synthetic-reviewer";
  const expiresAt = new Date(Date.now() + 7 * 86400000);
  return db.$transaction(async (tx) => {
    const target = await tx.$queryRaw<
      { ok: boolean }[]
    >`SELECT current_database()=${new URL(url).pathname.slice(1)}
      AND inet_server_addr()='127.0.0.1'::inet AS ok`;
    if (!target[0]?.ok) throw Error("Wrong fixture connection");
    await tx.gcafProviderPermit.create({
      data: {
        id,
        businessId,
        approvedBy,
        evidenceRef: randomUUID(),
        providerScope,
        expiresAt,
      },
    });
    for (const s of stations) {
      await tx.station.findFirstOrThrow({
        where: {
          id: s.id,
          businessId,
          active: true,
          registeredNumber: true,
          stationHash: digest(s.number),
        },
      });
      await tx.gcafStationAuthority.create({
        data: {
          businessId,
          permitId: id,
          stationId: s.id,
          approvedBy,
          stationNumber: s.number,
          analyzer: s.analyzer,
          evidenceRef: randomUUID(),
          expiresAt,
        },
      });
    }
    await tx.gcafConnectionEvent.create({
      data: {
        businessId,
        permitId: id,
        actorId: approvedBy,
        generation: 0,
        event: "APPROVED",
      },
    });
    return id;
  });
}

// An operator withdrawing one station suspends the entire affected version.
// A fresh verification can subsequently select the remaining approved set.
export async function withdrawFixture(
  db: PrismaClient,
  businessId: string,
  permitId: string,
  stationId?: string,
) {
  const url = fixtureUrl();
  if (
    businessId === "quick-pass" ||
    !businessId ||
    !permitId ||
    stationId === ""
  )
    throw Error("Invalid test withdrawal");
  await db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM "Business" WHERE id=${businessId}
      AND NOT "environmentIntegrations" AND current_database()=${new URL(url).pathname.slice(1)}
      AND inet_server_addr()='127.0.0.1'::inet FOR UPDATE`;
    if (locked.length !== 1) throw Error("Invalid fixture owner");
    const now = new Date();
    const key = { businessId, permitId };
    const changed = stationId
      ? await tx.gcafStationAuthority.updateMany({
          where: { ...key, stationId, revokedAt: null },
          data: { revokedAt: now },
        })
      : await tx.gcafProviderPermit.updateMany({
          where: { businessId, id: permitId, revokedAt: null },
          data: { revokedAt: now },
        });
    if (changed.count !== 1) throw Error("Permission unavailable");
    const where = { businessId_permitId: key };
    const connection = await tx.gcafConnection.findUnique({ where });
    let generation = connection?.generation ?? 0;
    if (connection?.status === "ACTIVE") {
      await tx.gcafStationGrant.updateMany({
        where: { ...key, generation, endedAt: null },
        data: { endedAt: now },
      });
      await tx.gcafCredentialVersion.updateMany({
        where: { ...key, generation, retiredAt: null },
        data: { retiredAt: now },
      });
      generation++;
      await tx.gcafConnection.update({
        where,
        data: { status: "REVOKED", generation, checkedAt: now },
      });
    }
    await tx.gcafConnectionEvent.create({
      data: {
        ...key,
        actorId: "synthetic-reviewer",
        event: "REVOKED",
        generation,
      },
    });
  });
}

// Manual authority is independent of provider credentials. No browser grant.
export async function allowManualFixture(
  db: PrismaClient,
  businessId: string,
  stationId: string,
) {
  const url = fixtureUrl();
  if (businessId === "quick-pass") throw Error("Invalid fixture");
  return db.$transaction(async (tx) => {
    const target = await tx.$queryRaw<
      { ok: boolean }[]
    >`SELECT current_database()=${new URL(url).pathname.slice(1)}
 AND inet_server_addr()='127.0.0.1'::inet AND inet_server_port()=${Number(new URL(url).port)} AS ok`;
    if (!target[0]?.ok) throw Error("Wrong fixture connection");
    const station = await tx.station.findFirstOrThrow({
      where: {
        id: stationId,
        businessId,
        active: true,
        registeredNumber: true,
      },
    });
    return tx.gcafManualApproval.create({
      data: {
        businessId,
        stationId,
        stationHash: station.stationHash,
        approvedBy: "synthetic-reviewer",
        evidenceRef: randomUUID(),
        expiresAt: new Date(Date.now() + 7 * 86400000),
      },
    });
  });
}
