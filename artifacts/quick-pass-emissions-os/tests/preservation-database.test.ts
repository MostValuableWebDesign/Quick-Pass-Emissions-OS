import { hashPassword } from "better-auth/crypto";
import { pilotRecovery } from "./pilot-recovery";
import { rehearseInvoiceResolution } from "./pilot-ledger";
import { identityModels } from "../src/modules/identity/boundary";
import { backfillBusinessWorkspaces } from "../src/lib/tenancy/backfill";
import {
  rehearseBoundaries,
  deployFixtureMigrations,
  checkKeyUpgrade,
} from "./tenant-rehearsal";
import { exerciseCandidates } from "./review-candidates";
import { Client } from "pg";
import { NextRequest } from "next/server";
import { proxy } from "../src/proxy";
import { database as serviceDatabase } from "../src/lib/service-db";
import { PrismaClient } from "@prisma/client";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile, cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import {
  backupSnapshot,
  migrateDatabase,
  restoreDatabase,
} from "../src/lib/database-maintenance";
import { capture } from "../scripts/preservation/snapshot";
import {
  compare,
  decode,
  encode,
  verifyArchive,
} from "../scripts/preservation/compare";
import { seal } from "../src/modules/station/history/crypto";
import { sealSharedGcafCredentials } from "../src/modules/gcaf/crypto";
import { sourceVisits } from "../src/modules/station/source-visits";
import { receivable } from "../src/modules/finance/rules";

const url = process.env.TEST_DATABASE_URL;
const businessId = "quick-pass";
const date = "2026-01-01";

async function fixtures(db: PrismaClient, directory: string) {
  const stationHash = randomBytes(32).toString("hex");
  await db.station.create({
    data: { businessId, stationHash, name: "Fixture", certificatePortal: true },
  });
  const owner = await db.user.create({
    data: {
      businessId,
      email: "owner@example.test",
      role: "OWNER",
      name: "Synthetic owner",
      employee: { create: { businessId } },
    },
    include: { employee: true },
  });
  const createdBy = owner.id;
  const period = await db.payrollPeriod.create({
    data: {
      businessId,
      createdBy,
      startDate: date,
      endDate: "2026-01-07",
      label: "Fixture",
    },
  });
  await db.payrollDraft.create({
    data: {
      businessId,
      periodId: period.id,
      preparedBy: createdBy,
      revision: 1,
      totalCents: 12345,
      status: "APPROVED",
      reviewedBy: "reviewer",
      reviewedAt: new Date(),
      lines: {
        create: {
          businessId,
          employeeId: owner.employee!.id,
          employeeName: "Fixture",
          baseCents: 12000,
          commissionCents: 345,
          totalCents: 12345,
          snapshot: { frozen: true },
        },
      },
    },
  });
  const dealer = await db.dealership.create({
    data: {
      businessId,
      code: "FIXTURE",
      name: "Dealer",
      billingAddress: "Fixture",
    },
  });
  const invoice = await db.dealerInvoice.create({
    data: {
      businessId,
      number: "TEST",
      dealershipId: dealer.id,
      issueDate: date,
      dueDate: "2026-01-31",
      state: "APPROVED",
      subtotalCents: 1000,
      taxBps: 0,
      taxCents: 0,
      totalCents: 1000,
      snapshot: { frozen: true },
      notes: "",
      createdBy,
      approvedBy: "reviewer",
      approvedAt: new Date(),
    },
  });
  await db.dealerPayment.create({
    data: {
      businessId,
      invoiceId: invoice.id,
      date,
      amountCents: 325,
      reference: "receipt",
      evidence: "Fixture",
      createdBy,
    },
  });
  await db.certificateStock.create({
    data: { businessId, balance: 42, openingDate: date, reconciledDate: date },
  });
  await db.certificatePurchase.create({
    data: {
      businessId,
      quantity: 300,
      minimumOrder: 300,
      requestedBy: createdBy,
      reason: "Fixture",
    },
  });
  await db.auditLog.create({
    data: {
      businessId,
      action: "CERTIFICATE_PORTAL_BALANCE",
      entityId: "scope",
      details: { balance: 37 },
    },
  });
  const imp = await db.stationImport.create({
    data: {
      businessId,
      stationHash,
      digest: "test",
      startDate: date,
      endDate: date,
      status: "HISTORY_ONLY",
      reason: "fixture",
      createdBy,
    },
  });
  const original = "Synthetic VIR";
  await db.inspectionHistoryJob.create({
    data: {
      businessId,
      stationHashes: [stationHash],
      createdBy,
      startDate: date,
      endDate: date,
      mode: "PORTAL",
      source: "fixture",
      windows: {
        create: {
          id: "window",
          businessId,
          stationHash,
          startDate: date,
          endDate: date,
          revision: 1,
          importId: imp.id,
          reportPayload: seal({ body: original }, "report:window"),
          reportDigest: createHash("sha256").update(original).digest("hex"),
        },
      },
    },
  });
  const record = await db.stationRecord.create({
    data: { businessId, stationHash, historicalOnly: true },
  });
  const revision = await db.stationRevision.create({
    data: {
      businessId,
      stationHash,
      recordId: record.id,
      importId: imp.id,
      fingerprint: "fixture",
      sourceDate: date,
      businessDate: date,
      inspector: "Fixture",
      outcome: "PASS",
      certificate: "TEST",
      vehicleSuffix: "1234",
      vehicleHash: "fixture-vin",
    },
  });
  await db.stationRecord.update({
    where: { id: record.id },
    data: { currentRevisionId: revision.id },
  });
  await db.stationInspectionEvidence.create({
    data: {
      businessId,
      stationHash,
      recordId: record.id,
      revisionId: revision.id,
      source: "fixture",
      signature: "fixture",
      sourceKind: "VIR",
      businessDate: date,
      vinHash: "fixture-vin",
      plateHash: "fixture-plate",
      payment: "PAID",
      retest: "INITIAL",
      completion: "COMPLETED",
      payload: seal({ original: "synthetic" }, "inspection:" + record.id),
      provenance: "fixture",
      createdBy,
    },
  });
  await db.stationVehiclePlate.create({
    data: {
      businessId,
      stationHash,
      vinHash: "fixture-vin",
      plateHash: "fixture-plate",
    },
  });
  await db.sharedGcafCredential.create({
    data: {
      id: "test",
      sealedCredentials: sealSharedGcafCredentials({
        username: "synthetic",
        password: "synthetic-password",
      }),
    },
  });
  const folder = "personal-notes-tasks/" + createdBy;
  await mkdir(path.join(directory, folder), { recursive: true });
  const file = path.join(directory, folder, "image");
  await writeFile(file, "test");
  await db.personalNote.create({
    data: {
      businessId,
      userId: createdBy,
      body: "do not print this note",
      images: {
        create: {
          businessId,
          id: "fixture",
          filename: "hidden.png",
          mimeType: "image/png",
          byteSize: 4,
          uploadedAt: new Date(),
          objectPath: "/private/" + folder + "/image",
        },
      },
    },
  });
  const expenses = "personal-expenses/" + createdBy;
  await mkdir(path.join(directory, expenses), { recursive: true });
  await writeFile(path.join(directory, expenses, "receipt"), "paper");
  await db.personalExpense.create({
    data: {
      businessId,
      id: "expense",
      userId: createdBy,
      title: "Receipt",
      date,
      attachments: {
        create: {
          businessId,
          id: "attachment",
          filename: "hidden.png",
          mimeType: "image/png",
          byteSize: 5,
          uploadedAt: new Date(),
          objectPath: "/private/" + expenses + "/receipt",
        },
      },
    },
  });
  await db.session.create({
    data: {
      id: "cutoff",
      userId: createdBy,
      token: randomUUID(),
      expiresAt: new Date(Date.now() + 3600000),
    },
  });
  return { file, stationHash };
}

it.skipIf(!url)(
  "reconciles a real synthetic restore, exercises restored workflows and blocks data loss",
  async () => {
    const adminUrl = new URL(url!);
    if (
      adminUrl.hostname !== "127.0.0.1" ||
      !adminUrl.pathname.endsWith("_test") ||
      adminUrl.search ||
      process.env.REPLIT_DEPLOYMENT ||
      process.env.NODE_ENV !== "test"
    )
      throw new Error("Use a local fixture cluster");
    const admin = new PrismaClient({ datasourceUrl: url });
    const directory = await mkdtemp(path.join(tmpdir(), "preserve-"));
    const owned = new Map<string, PrismaClient>();
    async function database() {
      const name = "drill_" + randomUUID().replaceAll("-", "") + "_test";
      const url = new URL("/" + name, adminUrl).href;
      await admin.$executeRawUnsafe('CREATE DATABASE "' + name + '"');
      const client = new PrismaClient({ datasourceUrl: url });
      owned.set(name, client);
      return { url, client };
    }
    vi.stubEnv("GA_STATION_ID", "");
    vi.stubEnv("BETTER_AUTH_SECRET", randomBytes(32).toString("hex"));
    try {
      const source = await database(),
        target = await database();
      const env = {
        ...process.env,
        DATABASE_URL: source.url,
        RESTORE_DATABASE_URL: target.url,
        EXPECTED_DATABASE_ID: "",
        DATA_BACKUP_DIR: "",
      };
      if (process.env.RUN_TENANT_REHEARSAL === "1") {
        await rehearseInvoiceResolution((await database()).url, directory);
        await deployFixtureMigrations(source.url, directory);
        await backfillBusinessWorkspaces(source.client, env, {
          assignLegacy: false,
        });
      } else await migrateDatabase(source.client, env);
      const { file, stationHash } = await fixtures(source.client, directory);
      const pin = (await source.client.dataStore.findFirstOrThrow()).instanceId;
      await exerciseCandidates(source.url, pin);
      const options = {
        url: source.url,
        pin,
        key: randomBytes(32).toString("hex"),
        revision: "a".repeat(40),
        mirror: { directory, prefix: "/private" },
        verifyKeys: false,
      };
      const pilot = process.env.RUN_PILOT_RECOVERY === "1";
      const password =
        process.env.RUN_PILOT_HTTP === "1"
          ? randomBytes(32).toString("hex")
          : undefined;
      if (password) {
        if (!pilot || process.env.RUN_TENANT_REHEARSAL === "1")
          throw Error("HTTP drill needs the full current recovery fixture");
        const owner = await source.client.user.findFirstOrThrow({
          where: { email: "owner@example.test" },
        });
        await source.client.account.create({
          data: {
            id: randomUUID(),
            providerId: "credential",
            userId: owner.id,
            accountId: owner.id,
            password: await hashPassword(password),
          },
        });
      }
      if (pilot)
        for (const name of ["personal-notes-tasks", "personal-expenses"])
          await cp(
            path.join(directory, name),
            path.join(directory, "frozen", name),
            { recursive: true },
          );
      const fileCutoff = Date.now();
      const started = performance.now();
      const before = await capture({
        ...options,
        backup: async (snapshot) => {
          // Commit after the census snapshot but BEFORE pg_dump starts.
          // Independent read transactions would disagree about this row.
          await source.client.session.delete({ where: { id: "cutoff" } });
          await source.client.auditLog.create({
            data: {
              businessId,
              action: "AFTER_BACKUP",
              entityId: "fixture",
              details: {},
            },
          });
          return backupSnapshot(
            source.url,
            { ...env, DATA_BACKUP_DIR: directory },
            snapshot,
          );
        },
      });
      const backupMs = Math.round(performance.now() - started);
      expect(before.issues).toEqual({});
      expect(before.tables.PersonalExpenseAttachment.files).toBe(1);
      expect(before.tables.StationInspectionEvidence.quickPass).toBe(1);
      expect(before.tables.PersonalNoteImage.files).toBe(1);
      const encoded = encode(before, options.key);
      expect(encoded).not.toMatch(
        /fixture-vin|hidden.png|do not print|example.test|synthetic-password/,
      );
      expect(() =>
        decode(encoded.replace(options.revision, "b".repeat(40)), options.key),
      ).toThrow();
      const baseline = decode(encoded, options.key);
      expect(baseline.archive?.name).toMatch(/^quick-pass-.*\.dump$/);
      const dump = path.join(directory, baseline.archive!.name);
      const verify = (identity = pin) =>
        verifyArchive(
          encoded,
          directory,
          options.key,
          identity,
          options.revision,
        );
      await expect(verify()).resolves.toEqual(baseline);
      await expect(verify(randomUUID())).rejects.toThrow("Unmatched archive");
      await expect(
        restoreDatabase(dump, {
          ...env,
          RESTORE_ARCHIVE_SHA256: "0".repeat(64),
        }),
      ).rejects.toThrow("checksum mismatch");
      const checksum = createHash("sha256")
        .update(await readFile(dump))
        .digest("hex");
      expect(baseline.archive?.sha256).toBe(checksum);
      expect(baseline.archive?.bytes).toBe((await readFile(dump)).length);
      if (process.env.QP_INCOMPATIBLE_PG_TOOLS) {
        await expect(
          restoreDatabase(dump, {
            ...env,
            RESTORE_ARCHIVE_SHA256: checksum,
            PG_TOOLS_BIN: process.env.QP_INCOMPATIBLE_PG_TOOLS,
          }),
        ).rejects.toThrow("major versions");
      }
      const restoreStart = performance.now();
      await restoreDatabase(dump, {
        ...env,
        EXPECTED_DATABASE_ID: pin,
        RESTORE_ARCHIVE_SHA256: checksum,
      });
      const restoreMs = Math.round(performance.now() - restoreStart);
      const isolated =
        process.env.RUN_TENANT_REHEARSAL === "1" ? await database() : null;
      if (isolated)
        await restoreDatabase(dump, {
          ...env,
          RESTORE_DATABASE_URL: isolated.url,
          EXPECTED_DATABASE_ID: pin,
          RESTORE_ARCHIVE_SHA256: checksum,
        });
      if (pilot)
        await pilotRecovery(
          source.client,
          options,
          baseline,
          dump,
          stationHash,
          fileCutoff,
          password,
        );
      const altered = await readFile(dump);
      altered[altered.length - 1] ^= 1;
      await writeFile(dump, altered);
      await expect(verify()).rejects.toThrow("checksum mismatch");
      const verifyStart = performance.now();
      const recovered = path.join(directory, "recovered");
      for (const namespace of ["personal-notes-tasks", "personal-expenses"])
        await cp(
          path.join(directory, namespace),
          path.join(recovered, namespace),
          { recursive: true },
        );
      const restored = {
        ...options,
        url: target.url,
        verifyKeys: true,
        mirror: { ...options.mirror, directory: recovered },
      };
      const after = await capture(restored, baseline);
      expect(after.issues).toEqual({});
      expect(after.decrypted).toBe(3);
      expect(after.totals.DealerPayment).toEqual([
        { receipts: "325", net: "325", reversals: null },
      ]);
      expect(after.totals.certificatePortal[0].balances).toBe("37");
      expect(compare(baseline, after, "restore-check")).toEqual([]);
      console.info(
        "QP_RECOVERY_MS",
        JSON.stringify({
          backupMs,
          restoreMs,
          copyAndVerifyMs: Math.round(performance.now() - verifyStart),
        }),
      );
      if (isolated) {
        const clone = { ...restored, url: isolated.url };
        expect(
          compare(baseline, await capture(clone, baseline), "restore-check"),
        ).toEqual([]);
        await deployFixtureMigrations(isolated.url, directory, true);
        const keys = await capture(clone, baseline);
        checkKeyUpgrade(baseline, keys);
        await deployFixtureMigrations(isolated.url, directory, true, true);
        const upgraded = await capture(clone, keys);
        expect(compare(keys, upgraded, "migration-check")).toEqual([]);
        expect(
          Object.keys(upgraded.tables)
            .filter((name) => !keys.tables[name])
            .sort(),
        ).toEqual([
          "GcafConnection",
          "GcafConnectionEvent",
          "GcafCredentialVersion",
          "GcafProviderPermit",
          "GcafStationAuthority",
          "GcafStationGrant",
        ]);
        expect(
          Object.keys(upgraded.ledger).filter((k) => !keys.ledger[k]),
        ).toEqual([expect.stringMatching(/^202612230001_gcaf_connections[.]/)]);
        console.info(
          "Reconciled the 76 to 77 upgrade, six new GCAF tables and all legacy content.",
        );
        await deployFixtureMigrations(
          isolated.url,
          directory,
          true,
          true,
          true,
        );
        const retrieval = await capture(clone, upgraded);
        expect(compare(upgraded, retrieval, "migration-check")).toEqual([]);
        expect(
          Object.keys(retrieval.tables)
            .filter((k) => !upgraded.tables[k])
            .sort(),
        ).toEqual([
          "GcafManualApproval",
          "GcafReport",
          "GcafSchedule",
          "GcafVisit",
          "GcafWork",
          "GcafWorkEvent",
        ]);
        expect(
          Object.keys(retrieval.ledger).filter((k) => !upgraded.ledger[k]),
        ).toEqual([expect.stringMatching(/^202612230002_gcaf_retrieval[.]/)]);
        console.info(
          "Reconciled 77 to 78, six new retrieval tables and all legacy content.",
        );
        await deployFixtureMigrations(
          isolated.url,
          directory,
          true,
          true,
          true,
          true,
        );
        const identity = await capture(clone, retrieval);
        expect(compare(retrieval, identity, "migration-check")).toEqual([]);
        expect(
          Object.keys(identity.tables)
            .filter((k) => !retrieval.tables[k])
            .sort(),
        ).toEqual(identityModels.filter((m) => m !== "AccessAuthority").sort());
        expect(
          Object.keys(identity.ledger).filter((k) => !retrieval.ledger[k]),
        ).toEqual([
          expect.stringMatching(/^202612230003_workspace_identity[.]/),
        ]);
        console.info(
          "Reconciled 78 to 79, nine new identity tables and all legacy content.",
        );
        await deployFixtureMigrations(
          isolated.url,
          directory,
          true,
          true,
          true,
          true,
          true,
        );
        const operations = await capture(clone, identity);
        expect(compare(identity, operations, "migration-check")).toEqual([]);
        expect(
          Object.keys(operations.tables).filter((k) => !identity.tables[k]),
        ).toEqual(["AccessAuthority"]);
        expect(
          Object.keys(operations.ledger).filter((k) => !identity.ledger[k]),
        ).toEqual([
          expect.stringMatching(/^202612230004_operational_authority[.]/),
        ]);
        console.info(
          "Reconciled 79 to 80, operational authority and all legacy content.",
        );
        await deployFixtureMigrations(
          isolated.url,
          directory,
          true,
          true,
          true,
          true,
          true,
          true,
        );
        const configuration = await capture(clone, operations);
        expect(compare(operations, configuration, "migration-check")).toEqual(
          [],
        );
        expect(
          Object.keys(configuration.tables)
            .filter((k) => !operations.tables[k])
            .sort(),
        ).toEqual([
          "ConfigurationGrant",
          "ConfigurationRevision",
          "ConfigurationRun",
        ]);
        expect(
          Object.keys(configuration.ledger).filter(
            (k) => !operations.ledger[k],
          ),
        ).toEqual([expect.stringMatching(/^202612230005_configuration[.]/)]);
        console.info(
          "Reconciled 80 to 81, three configuration registers and all legacy content.",
        );
        await deployFixtureMigrations(
          isolated.url,
          directory,
          true,
          true,
          true,
          true,
          true,
          true,
          true,
        );
        const setup = await capture(clone, configuration);
        expect(compare(configuration, setup, "migration-check")).toEqual([]);
        expect(
          Object.keys(setup.tables)
            .filter((k) => !configuration.tables[k])
            .sort(),
        ).toEqual([
          "EnrollmentClaim",
          "EnrollmentDraft",
          "EnrollmentEvent",
          "EnrollmentPermit",
          "EnrollmentProof",
        ]);
        expect(
          Object.keys(setup.ledger).filter((k) => !configuration.ledger[k]),
        ).toEqual([
          expect.stringMatching(/^202612230006_workspace_onboarding[.]/),
        ]);
        console.info(
          "Reconciled 81 to 82, empty onboarding registers and all legacy content.",
        );
        await deployFixtureMigrations(
          isolated.url,
          directory,
          true,
          true,
          true,
          true,
          true,
          true,
          true,
          true,
        );
        const billing = await capture(clone, setup);
        expect(compare(setup, billing, "migration-check")).toEqual([]);
        const registers = Object.keys(billing.tables)
          .filter((k) => !setup.tables[k])
          .sort();
        expect(registers).toEqual([
          "SubscriptionAccount",
          "SubscriptionCharge",
          "SubscriptionHistory",
          "SubscriptionInbox",
          "SubscriptionIntent",
          "SubscriptionLegacy",
          "SubscriptionPause",
          "SubscriptionPortal",
          "SubscriptionRemote",
          "SubscriptionResult",
        ]);
        expect(
          Object.keys(billing.ledger).filter((k) => !setup.ledger[k]),
        ).toEqual([expect.stringMatching(/^202612230007_subscription[.]/)]);
        console.info(
          "Reconciled 82 to 83, ten empty billing registers and all legacy content.",
        );
        await deployFixtureMigrations(
          isolated.url,
          directory,
          true,
          true,
          true,
          true,
          true,
          true,
          true,
          true,
          true,
        );
        const platform = await capture(clone, billing);
        expect(compare(billing, platform, "migration-check")).toEqual([]);
        expect(
          Object.keys(platform.ledger).filter((k) => !billing.ledger[k]),
        ).toEqual([expect.stringMatching(/^202612230008_platform[.]/)]);
        expect(
          Object.keys(platform.tables).filter((x) => x.startsWith("platform.")),
        ).toHaveLength(13);
        console.info(
          "Reconciled 83 to 84 with no public table or data changes.",
        );
        await deployFixtureMigrations(
          isolated.url,
          directory,
          true,
          true,
          true,
          true,
          true,
          true,
          true,
          true,
          true,
          true,
        );
        const adapters = await capture(clone, platform);
        expect(compare(platform, adapters, "migration-check")).toEqual([]);
        expect(
          Object.keys(adapters.ledger).filter((k) => !platform.ledger[k]),
        ).toEqual([expect.stringMatching(/^202612230009_integrations[.]/)]);
        expect(
          Object.keys(adapters.tables)
            .filter((k) => !platform.tables[k])
            .sort(),
        ).toEqual([
          "integration.attempt",
          "integration.mail",
          "integration.merchant",
          "integration.operation",
          "integration.signal",
        ]);
        console.info(
          "Reconciled 84 to 85, five empty private integration registers and all legacy content.",
        );
        // Lose the DDL connection after the real migration body, before COMMIT.
        const ddl = await readFile(
          "prisma/migrations/202612230010_hardening/migration.sql",
          "utf8",
        );
        expect(ddl).toMatch(/COMMIT;\s*$/);
        const interrupted = new Client({ connectionString: isolated.url });
        await interrupted.connect();
        try {
          await interrupted.query(ddl.replace(/COMMIT;\s*$/, ""));
          const check = await interrupted.query(
            "SELECT count(*) FROM platform.passkey",
          );
          expect(check.rows[0].count).toBe("0");
        } finally {
          await interrupted.end();
        }
        const rolledBack = await capture(clone, adapters);
        expect(compare(adapters, rolledBack, "migration-check")).toEqual([]);
        expect(rolledBack.ledger).toEqual(adapters.ledger);
        expect(rolledBack.tables).toEqual(adapters.tables);
        await deployFixtureMigrations(isolated.url);
        const hardened = await capture(clone, adapters);
        expect(compare(adapters, hardened, "migration-check")).toEqual([]);
        expect(
          Object.keys(hardened.ledger).filter((k) => !adapters.ledger[k]),
        ).toEqual([expect.stringMatching(/^202612230010_hardening[.]/)]);
        expect(
          Object.keys(hardened.tables)
            .filter((k) => !adapters.tables[k])
            .sort(),
        ).toEqual(["platform.alert", "platform.challenge", "platform.passkey"]);
        console.info(
          "Reconciled 85 to 86, three private tables, unchanged operational history.",
        );
        await rehearseBoundaries(isolated.url, pin, stationHash, async () => {
          expect(
            compare(
              hardened,
              await capture(clone, hardened),
              "migration-check",
            ),
          ).toEqual([]);
        });
      }
      const knownIssues = { "InspectionHistoryRow.review": 1 };
      expect(
        compare(
          { ...baseline, issues: knownIssues },
          { ...after, issues: knownIssues },
          "restore-check",
        ),
      ).toEqual(["baseline findings", "current findings"]);
      expect(
        compare(
          { ...baseline, issues: knownIssues },
          { ...after, issues: { "InspectionHistoryRow.review": 2 } },
          "restore-check",
        ),
      ).toContain("finding changed: InspectionHistoryRow.review");
      const delta = compare(
        baseline,
        await capture({ ...restored, url: source.url }, baseline),
        "migration-check",
      );
      expect(delta).toEqual(
        expect.arrayContaining(["Session.count", "AuditLog.count"]),
      );
      const db = target.client;
      const invoice = await db.dealerInvoice.findFirstOrThrow({
        include: { payments: true },
      });
      expect(
        receivable(invoice, invoice.payments, "2026-01-03").remainingCents,
      ).toBe(675);
      expect(
        (await db.payrollDraft.findFirstOrThrow({ include: { lines: true } }))
          .lines[0].totalCents,
      ).toBe(12345);
      expect((await db.certificateStock.findFirstOrThrow()).balance).toBe(42);
      expect(await sourceVisits(db, [stationHash])).toHaveLength(1);
      // A normal development migration used to assign every null owner to the
      // sole business and expand station access. Simulate it only on our copy.
      await source.client.$transaction(async (tx) => {
        await tx.$executeRawUnsafe("SET LOCAL app.tenancy_backfill = 'on'");
        await tx.$executeRawUnsafe('UPDATE "AuditLog" SET "businessId"=NULL');
      });
      await migrateDatabase(source.client, { ...env, TEST_DATABASE_URL: "" });
      expect(
        await source.client.auditLog.count({ where: { businessId: null } }),
      ).toBe(2);
      await db.$executeRawUnsafe(
        'ALTER TABLE "DealerPayment" ADD COLUMN "additive" text',
      );
      expect(
        compare(baseline, await capture(restored, baseline), "migration-check"),
      ).toEqual([]);
      // Real post-cutoff revocation. A byte-perfect restore can still authorize a stale session.
      expect(await source.client.session.count()).toBe(0);
      const recoveredLogin = await target.client.session.findUniqueOrThrow({
        where: { id: "cutoff" },
      });
      expect(recoveredLogin.expiresAt.getTime()).toBeGreaterThan(Date.now());
      vi.stubEnv("QP_RECOVERY_QUARANTINE", "1");
      expect(
        proxy(
          new NextRequest("https://fixture.invalid/api/auth/get-session", {
            headers: {
              cookie: "better-auth.session_token=" + recoveredLogin.token,
            },
          }),
        ).status,
      ).toBe(503);
      expect(() => serviceDatabase("login")).toThrow("Recovery quarantine");
      expect(() => serviceDatabase("queue")).toThrow("Recovery quarantine");
      await db.session.delete({ where: { id: recoveredLogin.id } });
      expect(
        await db.session.findUnique({ where: { token: recoveredLogin.token } }),
      ).toBeNull();
      vi.stubEnv("QP_RECOVERY_QUARANTINE", undefined);
      await db.dealerPayment.updateMany({ data: { amountCents: 326 } });
      await db.stationVehiclePlate.updateMany({ data: { id: randomUUID() } });
      await db.business.create({
        data: {
          id: "other",
          name: "Other",
          slug: "other",
          invoicePrefix: "OT",
        },
      });
      const foreign = await db.station.create({
        data: { businessId: "other", stationHash: "foreign", name: "Other" },
      });
      await db.userStationAccess.create({
        data: { userId: invoice.createdBy, stationId: foreign.id },
      });
      await db.inspectionHistoryJob.create({
        data: {
          businessId,
          stationHashes: [stationHash, "unregistered"],
          createdBy: "fixture",
          startDate: date,
          endDate: date,
          mode: "PORTAL",
          source: "fixture",
        },
      });
      await db.$executeRawUnsafe(
        'ALTER TABLE "AuditLog" DISABLE TRIGGER business_scope_guard',
      );
      await db.inspectionHistoryWindow.update({
        where: { id: "window" },
        data: {
          status: "PARTIAL",
          unresolved: 1,
          rows: {
            create: {
              businessId,
              rowNumber: 1,
              status: "UNRESOLVED",
              payload: seal({ source: "test" }, "window:window:1"),
            },
          },
        },
      });
      await db.$executeRawUnsafe('UPDATE "AuditLog" SET "businessId"=NULL');
      await writeFile(
        path.join(recovered, path.relative(directory, file)),
        "lost",
      );
      vi.stubEnv("BETTER_AUTH_SECRET", randomBytes(32).toString("hex"));
      const damaged = await capture(restored, baseline);
      expect(damaged.totals.InspectionHistoryWindow).toContainEqual(
        expect.objectContaining({
          superseded: false,
          status: "PARTIAL",
          windows: "1",
          unresolved: "1",
        }),
      );
      expect(damaged.issues).toMatchObject({
        "AuditLog.guard": 1,
        "AuditLog.unassigned": 1,
        "UserStationAccess.crossBusiness": 1,
        "StationInspectionEvidence.unreadableCiphertext": 1,
        "InspectionHistoryJob.unknownStation": 1,
        "InspectionHistoryRow.review": 1,
        "InspectionHistoryWindow.review": 1,
      });
      expect(compare(baseline, damaged, "migration-check")).toEqual(
        expect.arrayContaining([
          "business totals",
          "StationVehiclePlate.ids",
          "PersonalNoteImage.fileDigest",
          "DealerPayment.contents",
        ]),
      );
      expect(await db.auditLog.count({ where: { businessId: null } })).toBe(1);
      await expect(capture({ ...restored, pin: randomUUID() })).rejects.toThrow(
        "Identity mismatch",
      );
      // A future ledger entry changes schema discovery. Keep it separate
      // from the damage rehearsal against the original release.
      await db.$executeRaw`INSERT INTO "_prisma_migrations" (id,checksum,migration_name)
        VALUES (${randomUUID()},${"0".repeat(64)},'fixture_interrupted')`;
      await expect(
        migrateDatabase(db, { ...env, DATABASE_URL: target.url }),
      ).rejects.toThrow("Unfinished migration");
    } finally {
      vi.unstubAllEnvs();
      for (const [name, db] of owned) {
        await db.$disconnect();
        await admin.$executeRawUnsafe('DROP DATABASE "' + name + '"');
      }
      await admin.$disconnect();
      await rm(directory, { recursive: true, force: true });
    }
  },
  120000,
);
