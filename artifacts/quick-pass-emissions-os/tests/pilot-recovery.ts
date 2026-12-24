import { privateRecovery } from "./private-recovery";
import { recoveredDashboard } from "./pilot-http";
import { exerciseCandidates } from "./review-candidates";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { cp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { expect, vi } from "vitest";
import { restoreDatabase } from "../src/lib/database-maintenance";
import { checkStorage } from "../src/lib/storage";
import { receivable } from "../src/modules/finance/rules";
import { sourceVisits } from "../src/modules/station/source-visits";
import { seal } from "../src/modules/station/history/crypto";
import {
  capture,
  type Snapshot,
  type Options,
} from "../scripts/preservation/snapshot";
import { sign } from "../scripts/preservation/snapshot";
import {
  compare,
  encode,
  decode,
  verifyManagedCopy,
} from "../scripts/preservation/compare";

// Fixture only. Never turn this into a general SQL replay or production restore command.
// Exercise one controlled change set, with the original IDs and times retained.
export async function pilotRecovery(
  source: PrismaClient,
  options: Options,
  baseline: Snapshot,
  dump: string,
  stationHash: string,
  fileCutoff: number,
  password?: string,
) {
  const original = new URL(options.url);
  const endpoint = new URL(process.env.PILOT_FIXTURE_SERVER_URL!);
  if (
    process.env.NODE_ENV !== "test" ||
    process.env.REPLIT_DEPLOYMENT ||
    process.env.EXPECTED_DATABASE_ID ||
    original.hostname !== "127.0.0.1" ||
    !/^\/drill_[a-f0-9]{32}_test$/.test(original.pathname) ||
    endpoint.hostname !== "127.0.0.1" ||
    endpoint.pathname !== "/postgres" ||
    !endpoint.port ||
    endpoint.port === original.port ||
    endpoint.search ||
    endpoint.hash ||
    endpoint.protocol !== "postgresql:" ||
    !options.mirror ||
    !baseline.archive
  )
    throw Error("Two isolated loopback fixture servers required");
  const name = "drill_" + randomUUID().replaceAll("-", "") + "_test";
  const url = new URL("/" + name, endpoint).href;
  const admin = new PrismaClient({ datasourceUrl: endpoint.href });
  const working = new PrismaClient({ datasourceUrl: url });
  const directory = options.mirror.directory;
  const vault = join(directory, "frozen"),
    recovered = join(directory, "pilot");

  const payment = await source.dealerPayment.findFirstOrThrow();
  const revision = await source.stationRevision.findFirstOrThrow();
  const evidence = await source.stationInspectionEvidence.findFirstOrThrow();
  const log = await source.auditLog.findFirstOrThrow({
    where: { action: "AFTER_BACKUP" },
  });
  const attachment = await source.personalExpenseAttachment.findFirstOrThrow();
  const image = await source.personalNoteImage.findFirstOrThrow();
  const pathOf = (item: typeof attachment | typeof image) =>
    item.objectPath.slice("/private/".length);
  const createdAt = new Date();
  const recordId = randomUUID(),
    revisionId = randomUUID();
  const receipt = {
    ...payment,
    id: randomUUID(),
    reference: "after-cutoff",
    amountCents: 175,
    createdAt,
  };
  const visit = {
    ...revision,
    id: revisionId,
    recordId,
    observedAt: createdAt,
    fingerprint: "after-cutoff",
    certificate: "AFTER",
  };
  const proof = {
    ...evidence,
    id: randomUUID(),
    recordId,
    revisionId,
    createdAt,
    signature: "after-cutoff",
    payload: seal({ original: "synthetic-later" }, "inspection:" + recordId),
  };
  const later = {
    ...attachment,
    id: randomUUID(),
    objectPath: attachment.objectPath + "-later",
    createdAt,
    uploadedAt: createdAt,
  };
  const journal = Buffer.from("later");
  await writeFile(join(directory, pathOf(later)), journal, { flag: "wx" });
  const fileAck = Date.now();
  const apply = (client: PrismaClient) =>
    client.$transaction(async (tx) => {
      const counts = await Promise.all([
        tx.dealerPayment.createMany({ data: [receipt], skipDuplicates: true }),
        tx.stationRecord.createMany({
          data: [
            {
              id: recordId,
              businessId: visit.businessId,
              stationHash,
              historicalOnly: true,
              currentRevisionId: revisionId,
            },
          ],
          skipDuplicates: true,
        }),
        tx.stationRevision.createMany({ data: [visit], skipDuplicates: true }),
        tx.stationInspectionEvidence.createMany({
          data: [proof],
          skipDuplicates: true,
        }),
        tx.personalExpenseAttachment.createMany({
          data: [later],
          skipDuplicates: true,
        }),
      ]);
      return counts.map((row) => row.count);
    });
  let created = false;
  try {
    expect(await apply(source)).toEqual([1, 1, 1, 1, 1]);
    const dbAck = Date.now();
    const incident = performance.now();
    vi.stubEnv("QP_RECOVERY_QUARANTINE", "1");
    const frozen = decode(
      encode(await capture({ ...options, verifyKeys: true }), options.key),
      options.key,
    );
    expect(frozen.issues).toEqual({});
    await admin.$executeRawUnsafe('CREATE DATABASE "' + name + '"');
    created = true;
    await restoreDatabase(dump, {
      ...process.env,
      DATABASE_URL: options.url,
      RESTORE_DATABASE_URL: url,
      RESTORE_ARCHIVE_SHA256: baseline.archive.sha256,
      EXPECTED_DATABASE_ID: options.pin,
    });
    await cp(vault, recovered, { recursive: true });
    const check = {
      ...options,
      url,
      verifyKeys: true,
      mirror: { ...options.mirror, directory: recovered },
    };
    const exact = await capture(check, baseline);
    expect(compare(baseline, exact, "restore-check")).toEqual([]);
    // Same two signed inputs as a protected operator run. No credentials
    // or network access needed by the final comparison.
    const descriptor = (u: URL) => "postgresql://" + u.host + u.pathname;
    const env = {
      PRESERVATION_KEY: options.key,
      EXPECTED_DATABASE_ID: options.pin,
      PRESERVATION_REVISION: options.revision,
      PRESERVATION_SOURCE_ENDPOINT: descriptor(original),
      PRESERVATION_COPY_ENDPOINT: descriptor(new URL(url)),
    };
    const first = encode(baseline, options.key);
    const checked = (report: Snapshot) =>
      encode(
        {
          ...report,
          comparison: {
            baseline: sign(JSON.stringify(baseline), options.key),
            mode: "migration-check",
            failures: compare(baseline, report, "migration-check"),
          },
        },
        options.key,
      );
    const second = checked(exact);
    expect(verifyManagedCopy(first, second, env)).toEqual([]);
    for (const [label, report] of [
      ["source", first],
      ["copy", second],
    ]) {
      await writeFile(join(directory, label + ".preservation.json"), report, {
        mode: 0o600,
        flag: "wx",
      });
    }
    await privateRecovery(directory, baseline.at, env, [image, attachment]);
    const result = await promisify(execFile)(
      process.execPath,
      [
        "--import",
        "tsx",
        "scripts/preserve.ts",
        "verify-managed",
        "copy",
        "source",
      ],
      {
        env: {
          ...env,
          NODE_ENV: "test",
          PRESERVATION_DIR: directory,
          TMPDIR: directory,
          PATH: process.env.PATH,
        },
      },
    );
    expect(result.stdout.trim()).toBe(
      "Strict signed copy comparison. Blocking findings: 0",
    );
    expect(() =>
      verifyManagedCopy(first, second, {
        ...env,
        PRESERVATION_COPY_ENDPOINT: env.PRESERVATION_SOURCE_ENDPOINT,
      }),
    ).toThrow();
    expect(() =>
      verifyManagedCopy(encode(frozen, options.key), second, env),
    ).toThrow();
    expect(() =>
      verifyManagedCopy(first, second.replace(exact.endpoint, "changed"), env),
    ).toThrow();
    expect(
      verifyManagedCopy(first, checked({ ...exact, verifiedKeys: false }), env),
    ).toContain("keys not checked");
    // A migration may add a table. An exact restore may not.
    const additive = {
      ...exact,
      tables: { ...exact.tables, Extra: exact.tables.Business },
    };
    expect(compare(baseline, additive, "migration-check")).toEqual([]);
    expect(verifyManagedCopy(first, checked(additive), env)).toContain(
      "table set",
    );
    for (const item of [image, attachment]) {
      const key = pathOf(item);
      expect(
        (await readFile(join(directory, key))).equals(
          await readFile(join(recovered, key)),
        ),
      ).toBe(true);
    }
    expect(exact.decrypted).toBe(3);
    expect(compare(frozen, exact, "restore-check")).toEqual(
      expect.arrayContaining([
        "Session.count",
        "DealerPayment.count",
        "StationRecord.count",
        "StationInspectionEvidence.count",
        "PersonalExpenseAttachment.count",
        "AuditLog.count",
        "business totals",
      ]),
    );
    const restoreMs = Math.ceil(performance.now() - incident);
    await exerciseCandidates(url, options.pin);
    await writeFile(join(recovered, pathOf(later)), journal, { flag: "wx" });
    await working.$transaction(async (tx) => {
      await tx.session.delete({ where: { id: "cutoff" } });
      await tx.auditLog.create({ data: { ...log, details: {} } });
    });
    expect(await apply(working)).toEqual([1, 1, 1, 1, 1]);
    expect(await apply(working)).toEqual([0, 0, 0, 0, 0]);
    // Conflicts are never accepted just because the insert was skipped.
    const reconciled = await capture(check, frozen);
    expect(compare(frozen, reconciled, "restore-check")).toEqual([]);
    expect(reconciled.decrypted).toBe(4);
    await checkStorage(working, options.pin);
    expect(await working.session.count()).toBe(0);
    expect(await sourceVisits(working, [stationHash])).toHaveLength(2);
    const invoice = await working.dealerInvoice.findFirstOrThrow({
      include: { payments: true },
    });
    expect(
      receivable(invoice, invoice.payments, "2026-01-03").remainingCents,
    ).toBe(500);
    expect((await working.certificateStock.findFirstOrThrow()).balance).toBe(
      42,
    );
    expect((await working.payrollDraft.findFirstOrThrow()).totalCents).toBe(
      12345,
    );
    if (password) await recoveredDashboard(url, options.pin, password);
    const metrics = {
      authenticatedDashboard: Boolean(password),
      restoreMs,
      workflowMs: Math.ceil(performance.now() - incident),
      dbLagMs: dbAck - Date.parse(baseline.at),
      fileLagMs: fileAck - fileCutoff,
    };
    console.info("QP_PILOT_FIXTURE_MS", JSON.stringify(metrics));
    expect(metrics.workflowMs).toBeLessThanOrEqual(3600000);
    expect(metrics.dbLagMs).toBeGreaterThanOrEqual(0);
    expect(metrics.dbLagMs).toBeLessThanOrEqual(300000);
    expect(metrics.fileLagMs).toBeGreaterThanOrEqual(0);
    expect(metrics.fileLagMs).toBeLessThanOrEqual(900000);
  } finally {
    await working.$disconnect();
    if (created) await admin.$executeRawUnsafe('DROP DATABASE "' + name + '"');
    await admin.$disconnect();
    vi.stubEnv("QP_RECOVERY_QUARANTINE", undefined);
  }
}
