import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Prisma } from "@prisma/client";
import type { Client } from "pg";

// Models without a direct businessId require an explicit authority path.
// This is a schema classification, never a grant of access to a table.
const paths: Record<string, string> = {
  DataStore: "storage pin",
  Business: "workspace root",
  SharedGcafCredential: "managed integration only",
  Session: "user",
  Account: "user",
  Verification: "auth service",
  RateLimit: "auth service",
  ChemicalSensorRate: "retired",
  UserStationAccess: "user + station",
  GeorgiaBriefCollectionSchedule: "shared schedule",
  GeorgiaBriefIssue: "shared publication",
  AccessIdentity: "user",
  AccessToken: "user",
  AccessCode: "user",
  AccessLogin: "session + membership",
  EnrollmentPermit: "enrollment broker",
  EnrollmentDraft: "business + subject",
  EnrollmentProof: "claim",
  EnrollmentClaim: "draft",
  EnrollmentEvent: "draft",
  SubscriptionLegacy: "business",
  SubscriptionAccount: "business",
  SubscriptionIntent: "business",
  SubscriptionPortal: "business",
  SubscriptionRemote: "billing customer",
  SubscriptionResult: "billing customer",
  SubscriptionCharge: "billing customer",
  SubscriptionInbox: "billing customer",
  SubscriptionHistory: "business",
  SubscriptionPause: "business",
};

export async function inspectReplitShape(
  admin: Client,
  stage: "migrated" | "restricted",
) {
  await admin.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try {
    await admin.query(
      "SET LOCAL search_path=pg_catalog,public; SET LOCAL statement_timeout='10s'",
    );
    const {
      rows: [identity],
    } = await admin.query(
      `SELECT current_database() ~ '^drill_[a-f0-9]{32}_test$' AND inet_server_addr()='127.0.0.1'::inet AND inet_client_addr()='127.0.0.1'::inet AS ok, current_setting('max_connections') AS connections`,
    );
    assert(
      identity.ok &&
        process.env.NODE_ENV === "test" &&
        !process.env.REPLIT_DEPLOYMENT,
    );
    const {
      rows: [profile],
    } = await admin.query(await readFile("review/replit-profile.sql", "utf8"));
    const { rows: manifest } = await admin.query(
      await readFile("review/replit-host.sql", "utf8"),
    );
    assert.equal(profile.tables, 191);
    assert.equal(profile.creation, 1);
    assert.equal(
      profile.ledger,
      "e0b262540f6c6d5482bed13ecf3c58a2f1ee2166d1b951e5565a43072e2563ca",
    );
    assert.equal(profile.policies, stage === "migrated" ? 0 : 1227);
    assert.equal(profile.rls, stage === "migrated" ? 40 : 184);
    assert.equal(profile.collections, 5);
    assert.equal(profile.notifications, 13);
    assert.equal(profile.unfinished, 0);
    const { rows } = await admin.query(
      await readFile("review/ownership-paths.sql", "utf8"),
    );
    const models = Prisma.dmmf.datamodel.models;
    assert.equal(rows.length, models.length);
    assert.equal(rows.length, 190);
    let direct = 0,
      nullable = 0;
    const inventory = [
      "Model\tAuthority path\tStation fields\tStation FK or trigger\tRLS\tPolicies\tTenant grant",
    ];
    for (const row of rows) {
      const model = models.find((m) => m.name === row.name);
      assert(model);
      const owner = model.fields.find((f) => f.name === "businessId");
      assert.equal(row.required, owner?.isRequired ?? null, model.name);
      if (owner) {
        direct++;
        if (!owner.isRequired) nullable++;
        assert(row.linked, model.name + " owner relationship");
        if (stage === "restricted") {
          assert(row.required || row.checked, model.name + " null guard");
          assert(
            row.triggers.includes("a_explicit_owner"),
            model.name + " owner guard",
          );
        }
      } else assert(Object.hasOwn(paths, model.name), model.name);
      if (row.tenant && !row.rls)
        assert(
          [
            "DataStore",
            "GeorgiaBriefCollectionSchedule",
            "GeorgiaBriefIssue",
          ].includes(row.name),
          model.name + " unscoped grant",
        );
      const keys = model.fields
        .filter((f) =>
          ["stationId", "stationHash", "stationHashes"].includes(f.name),
        )
        .map((f) => f.name + (f.isRequired ? "" : "?"));
      inventory.push(
        [
          model.name,
          owner
            ? owner.isRequired
              ? "businessId"
              : "businessId + check"
            : paths[model.name],
          keys.join(",") || "-",
          [
            ...row.station_links,
            ...(row.triggers.includes("qp_station") ? ["qp_station"] : []),
          ].join(",") || "-",
          row.forced ? "forced" : row.rls ? "enabled" : "off",
          row.policies,
          row.tenant ? "yes" : "no",
        ].join("\t"),
      );
    }
    assert.deepEqual([direct, nullable], [160, 131]);
    console.log(
      "QP_HOST",
      JSON.stringify({
        stage,
        limit: identity.connections,
        profile,
        counts: Object.fromEntries(
          manifest.map((row) => [row.category, row.objects]),
        ),
      }),
    );
    if (stage === "restricted") {
      const tsv = inventory.join("\n") + "\n";
      assert.equal(tsv, await readFile("review/replit-ownership.tsv", "utf8"));
    }
    return manifest;
  } finally {
    await admin.query("ROLLBACK");
  }
}
