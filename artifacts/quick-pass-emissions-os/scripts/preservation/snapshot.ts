import { createHash, createHmac } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { preservationModels } from "./integrity";
import { Client } from "pg";
import { checkCiphertext, checkFile, type Mirror } from "./evidence";
import { inspectOwnership, quote, type Findings } from "./integrity";

export type Options = {
  url: string;
  pin: string;
  revision: string;
  key: string;
  mirror?: Mirror;
  verifyKeys: boolean;
  backup?: (snapshot: string) => Promise<Archive>;
};

type Archive = { name: string; bytes: number; sha256: string };

type Table = {
  columns: Record<string, string>;
  primary: string[];
  constraints: string[];
  count: number;
  quickPass: number;
  scope: Findings;
  ids: string;
  contents: string;
  files: number;
  fileDigest: string;
  fileBindings?: string[];
};
export type Snapshot = {
  format: 1;
  revision: string;
  at: string;
  storage: string;
  endpoint: string;
  schema: string;
  server: string;
  archive?: Archive;
  migrations: Record<string, string>;
  ledger: Record<string, string>;
  tables: Record<string, Table>;
  totals: Record<string, Record<string, unknown>[]>;
  comparison?: { mode: string; baseline: string; failures: string[] };
  issues: Findings;
  verifiedKeys: boolean;
  decrypted: number;
};

const sha = (data: Buffer | string) =>
  createHash("sha256").update(data).digest("hex");
export const sign = (data: string, key: string) =>
  createHmac("sha256", key).update(data).digest("hex");

async function committedMigrations() {
  const migrations: Record<string, string> = {};
  for (const entry of (
    await readdir("prisma/migrations", { withFileTypes: true })
  ).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isDirectory())
      migrations[entry.name] = sha(
        await readFile("prisma/migrations/" + entry.name + "/migration.sql"),
      );
  }
  return migrations;
}

export async function totals(db: Client) {
  // PostgreSQL numeric/integer sums stay decimal strings. Do not combine estimates,
  // drafts, voids or multiple cached snapshots with booked revenue.
  const result: Snapshot["totals"] = {};
  const measures: Record<string, string> = {
    DealerInvoice:
      'state, sum("subtotalCents") subtotal, sum("taxCents") tax, sum("totalCents") total',
    DealerInvoiceLine: 'sum("amountCents") lines',
    DealerPayment: `sum("amountCents") net, sum("amountCents") FILTER (WHERE "reversesId" IS NULL) receipts,
      sum("amountCents") FILTER (WHERE "reversesId" IS NOT NULL) reversals`,
    PayrollDraft: 'status, sum("totalCents") total',
    PayrollLine:
      'sum("baseCents") base, sum("commissionCents") commissions, sum("totalCents") total',
    FinanceEntry:
      'direction,basis,("voidDate" IS NULL) active,("verifiedAt" IS NOT NULL) verified,sum("amountCents") total',
    PersonalExpenseEntry: 'kind,sum("amountCents") total',
    CertificateStock: "sum(balance) balance",
    CertificateMovement: "kind,sum(delta) delta",
    CertificatePurchase: "status,sum(quantity) quantity,sum(received) received",
    DailyEmission: "sum(count) tests",
    StationRecord: '"historicalOnly",count(*) records',
    StationRevision:
      'min("businessDate") first,max("businessDate") last,count(*) revisions',
    StationInspectionEvidence:
      'min("businessDate") first,max("businessDate") last,count(*) inspections,count("vinHash") vins,count("plateHash") plates,count(distinct "vinHash") vehicles',
    InspectionHistoryWindow:
      'superseded,status,count(*) windows,count("reportPayload") reports,sum(imported) imported,sum(unresolved) unresolved,sum(rejected) rejected,sum(duplicates) duplicates,count(*) FILTER (WHERE unresolved>0) unresolved_windows',
    InspectionHistoryRow:
      'status,count(*) staged,count(*) FILTER (WHERE "recordId" IS NULL) unlinked',
  };
  const groups: Record<string, string> = {
    DealerInvoice: "state",
    PayrollDraft: "status",
    FinanceEntry:
      'direction,basis,("voidDate" IS NULL),("verifiedAt" IS NOT NULL)',
    PersonalExpenseEntry: "kind",
    CertificateMovement: "kind",
    CertificatePurchase: "status",
    StationRecord: '"historicalOnly"',
    InspectionHistoryWindow: "superseded,status",
    InspectionHistoryRow: "status",
  };
  for (const [table, expr] of Object.entries(measures)) {
    const group = groups[table] ? " GROUP BY " + groups[table] : "";
    const { rows } = await db.query(
      `SELECT ${expr} FROM ${quote(table)} WHERE "businessId"='quick-pass'${group}`,
    );
    result[table] = rows.sort((a, b) =>
      JSON.stringify(a).localeCompare(JSON.stringify(b), "en"),
    );
  }
  const { rows } = await db.query(`WITH latest AS (
    SELECT DISTINCT ON ("entityId",action) action,details FROM "AuditLog"
    WHERE "businessId"='quick-pass' AND action IN ('CERTIFICATE_PORTAL_BALANCE','CERTIFICATE_ORDER_HISTORY_CACHED')
    ORDER BY "entityId",action,"createdAt" DESC,id DESC)
    SELECT count(*) snapshots,sum((details->>'balance')::numeric) balances,
      (SELECT sum((o->>'quantity')::numeric) FROM latest l, jsonb_array_elements(l.details->'orders') o) ordered FROM latest`);
  result.certificatePortal = rows;
  return result;
}

const attachments: Record<string, [string, string, string]> = {
  PersonalNoteImage: ["PersonalNote", "noteId", "personal-notes-tasks"],
  PersonalTaskImage: ["PersonalTask", "taskId", "personal-notes-tasks"],
  PersonalExpenseAttachment: [
    "PersonalExpense",
    "expenseId",
    "personal-expenses",
  ],
};

async function scan(
  db: Client,
  options: Options,
  report: Snapshot,
  name: string,
  before?: Table,
) {
  const table = name.startsWith("integration.")
    ? "integration." + quote(name.slice(12))
    : name.startsWith("platform.")
      ? "platform." + quote(name.slice(9))
      : quote(name);
  const { rows } = await db.query(
    `
    SELECT a.attname, format_type(a.atttypid,a.atttypmod) AS type, a.attnotnull,
      array_position(p.conkey,a.attnum) AS pos
    FROM pg_attribute a LEFT JOIN pg_constraint p ON p.conrelid=a.attrelid AND p.contype='p'
    WHERE a.attrelid=$1::regclass AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attname COLLATE "C"`,
    [table],
  );
  const columns = Object.fromEntries(
    rows.map((r) => [r.attname, r.type + (r.attnotnull ? "!" : "?")]),
  );
  const primary = rows
    .filter((r) => r.pos)
    .sort((a, b) => a.pos - b.pos)
    .map((r) => String(r.attname));
  if (!primary.length) report.issues[name + ".missingKey"] = 1;
  const constraints = (
    await db.query(
      `SELECT pg_get_constraintdef(oid,true) AS def FROM pg_constraint
    WHERE conrelid=$1::regclass AND contype IN ('c','f','p','u','x')
    UNION ALL SELECT pg_get_indexdef(indexrelid) FROM pg_index WHERE indrelid=$1::regclass AND indisunique AND indisvalid
    UNION ALL SELECT a.attname || ' DEFAULT ' || pg_get_expr(d.adbin,d.adrelid,true) FROM pg_attrdef d
      JOIN pg_attribute a ON a.attrelid=d.adrelid AND a.attnum=d.adnum WHERE d.adrelid=$1::regclass`,
      [table],
    )
  ).rows
    .map((r) => String(r.def))
    .sort();
  // On additive upgrades hash the entire old projection, including columns
  // unknown to Prisma. Extra columns remain visible in the schema inventory.
  const projection =
    Object.keys(before?.columns ?? columns)
      .filter((c) => Object.hasOwn(columns, c))
      .map(quote)
      .join(",") || "*";
  const ids = createHmac("sha256", options.key);
  const contents = createHmac("sha256", options.key);
  const bindings: string[] = [];
  const files = createHmac("sha256", options.key);
  const addIssue = (kind: string) => {
    const k = name + "." + kind;
    report.issues[k] = (report.issues[k] ?? 0) + 1;
  };
  const attachment = Object.hasOwn(attachments, name)
    ? attachments[name]
    : undefined;
  const owner = attachment
    ? `(SELECT "userId" FROM ${quote(attachment[0])} p WHERE p.id=t.${quote(attachment[1])})`
    : "NULL";
  const key = primary.length
    ? "jsonb_build_array(" +
      primary.map((c) => "t." + quote(c)).join(",") +
      ")::text"
    : "to_jsonb(t)::text";
  await db.query(`DECLARE preserve_rows NO SCROLL CURSOR FOR
    SELECT ${key} AS identity, to_jsonb(t)::text AS payload, ${owner} AS owner
    FROM (SELECT ${projection} FROM ${table}) t ORDER BY (${key}) COLLATE "C"`);
  const scope: Findings = {};
  let count = 0,
    quickPass = 0,
    fileCount = 0;
  for (;;) {
    const batch = await db.query("FETCH FORWARD 64 FROM preserve_rows");
    if (!batch.rows.length) break;
    for (const { identity, payload, owner } of batch.rows) {
      count++;
      ids.update(identity + "\n");
      contents.update(payload + "\n");
      const row = JSON.parse(payload);
      const business = name === "Business" ? row.id : row.businessId;
      if (business === "quick-pass") quickPass++;
      const station = row.stationHash ?? row.stationHashes ?? row.stationId;
      const bucket =
        (business === "quick-pass"
          ? "quick-pass"
          : business
            ? "other"
            : "unscoped") +
        (station || (business && business !== "quick-pass")
          ? "." +
            sign(JSON.stringify([business, station]), options.key).slice(0, 24)
          : "");
      scope[bucket] = (scope[bucket] ?? 0) + 1;
      if (name === "_prisma_migrations") {
        report.ledger[row.migration_name + "." + row.id] = sign(
          payload,
          options.key,
        );
        if (!row.finished_at && !row.rolled_back_at) addIssue("unfinished");
        if (report.migrations[row.migration_name] !== row.checksum)
          addIssue("checksum");
      }
      if (options.verifyKeys) {
        try {
          report.decrypted += checkCiphertext(name, row);
        } catch {
          addIssue("unreadableCiphertext");
        }
      }
      if (attachment && !row.uploadedAt) {
        addIssue("pendingUpload");
        continue;
      }
      if (
        attachment ||
        (name === "MarketingMaterial" && row.objectPath != null)
      ) {
        try {
          if (attachment && !owner) throw new Error();
          const digest = await checkFile(
            options.mirror,
            row.objectPath,
            attachment ? attachment[2] + "/" + owner : "marketing/" + business,
            row.byteSize,
            files,
          );
          bindings.push(
            sign(
              JSON.stringify([
                row.objectPath,
                row.byteSize,
                row.mimeType,
                digest,
              ]),
              options.key,
            ),
          );
          fileCount++;
        } catch {
          addIssue("unverifiedObject");
        }
      }
    }
  }
  await db.query("CLOSE preserve_rows");
  return {
    columns,
    primary,
    constraints,
    count,
    quickPass,
    scope,
    ids: ids.digest("hex"),
    contents: contents.digest("hex"),
    files: fileCount,
    fileDigest: files.digest("hex"),
    ...(bindings.length ? { fileBindings: bindings.sort() } : {}),
  };
}

export async function capture(
  options: Options,
  before?: Snapshot,
): Promise<Snapshot> {
  const { url, pin, revision, key } = options;
  if (options.backup && (before || options.verifyKeys))
    throw new Error("Backup requires an original source capture");
  if (!/^[a-f0-9]{64}$/i.test(key) || !/^[a-f0-9]{40}$/i.test(revision) || !pin)
    throw new Error("Invalid configuration");
  const source = new URL(url);
  if (
    !["postgres:", "postgresql:"].includes(source.protocol) ||
    !source.hostname ||
    !/^\/[\w-]+$/.test(source.pathname) ||
    [...source.searchParams.keys()].some(
      (k) => !["sslmode", "sslrootcert"].includes(k),
    )
  )
    throw new Error("Invalid connection");
  if (
    source.hostname !== "127.0.0.1" &&
    source.searchParams.get("sslmode") !== "verify-full"
  )
    throw new Error("Use verified TLS");
  const db = new Client({
    connectionString: url,
    connectionTimeoutMillis: 10000,
    application_name: "quick-pass-preservation",
  });
  await db.connect();
  try {
    await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await db.query(
      "SET LOCAL search_path=pg_catalog,public; SET LOCAL TIME ZONE 'UTC'; SET LOCAL row_security=off; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='120s'",
    );
    const { rows } = await db.query(
      `SELECT id,"instanceId",current_setting('server_version') AS server,
       transaction_timestamp() AS captured FROM "DataStore"`,
    );
    if (
      rows.length !== 1 ||
      rows[0].id !== "business" ||
      rows[0].instanceId !== pin.toLowerCase()
    )
      throw new Error("Identity mismatch");
    const report: Snapshot = {
      format: 1,
      revision,
      at: rows[0].captured.toISOString(),
      storage: sign(rows[0].instanceId, key),
      endpoint: sign(
        [source.hostname, source.port || "5432", source.pathname].join("/"),
        key,
      ),
      server: rows[0].server,
      schema: sha(await readFile("prisma/schema.prisma")),
      migrations: await committedMigrations(),
      ledger: {},
      tables: Object.create(null),
      totals: {},
      issues: {},
      verifiedKeys: options.verifyKeys,
      decrypted: 0,
    };
    // Keep this exact read-only MVCC snapshot alive until pg_dump finishes.
    // A concurrent receipt must appear in both the archive and census, or neither.
    if (options.backup) {
      const result = await db.query("SELECT pg_export_snapshot() AS snapshot");
      report.archive = await options.backup(result.rows[0].snapshot);
    }
    const extras =
      await db.query(`SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname NOT LIKE 'pg_%' AND n.nspname<>'information_schema' AND
        ((n.nspname NOT IN ('public','platform','integration') AND c.relkind IN ('r','p')) OR c.relkind IN ('f','m','S'))`);
    if (Number(extras.rows[0].count))
      report.issues.additionalStorageReview = Number(extras.rows[0].count);
    const models = new Map(
      (await preservationModels(db)).map((m) => [m.name, m]),
    );
    // The private operator schema is SQL-only. Reconcile all its columns and
    // rows with the same keyed census. Unknown relations remain findings.
    const expectedIntegrations = new Set([
      "merchant",
      "operation",
      "mail",
      "attempt",
      "signal",
    ]);
    const integrationLedger =
      (
        await db.query(`SELECT 1 FROM "_prisma_migrations"
      WHERE migration_name='202612230009_integrations' AND finished_at IS NOT NULL AND rolled_back_at IS NULL`)
      ).rows.length > 0;
    const privateTables = await db.query(
      "SELECT relname FROM pg_class WHERE relnamespace=to_regnamespace('integration') AND relkind IN ('r','p') AND NOT relispartition",
    );
    for (const { relname } of privateTables.rows) {
      const name = "integration." + relname;
      if (!integrationLedger || !expectedIntegrations.delete(relname))
        report.issues[name + ".unclassified"] = 1;
      report.tables[name] = await scan(
        db,
        options,
        report,
        name,
        before?.tables[name],
      );
    }
    if (integrationLedger)
      for (const missing of expectedIntegrations)
        report.issues["integration." + missing + ".missing"] = 1;
    const expectedPlatform = new Set([
      "operator",
      "session",
      "token",
      "attempt",
      "event",
      "proposal",
      "release",
      "control",
      "trial_request",
      "extension",
      "decision",
      "ticket",
      "observation",
    ]);
    const hardened = await db.query(
      `SELECT 1 FROM "_prisma_migrations" WHERE migration_name='202612230010_hardening' AND finished_at IS NOT NULL AND rolled_back_at IS NULL`,
    );
    if (hardened.rowCount)
      for (const name of ["alert", "challenge", "passkey"])
        expectedPlatform.add(name);
    const platform = await db.query(
      "SELECT relname FROM pg_class WHERE relnamespace=to_regnamespace('platform') AND relkind IN ('r','p') AND NOT relispartition",
    );
    const applied =
      (
        await db.query(
          `SELECT 1 FROM "_prisma_migrations" WHERE migration_name='202612230008_platform' AND finished_at IS NOT NULL AND rolled_back_at IS NULL`,
        )
      ).rows.length > 0;
    for (const { relname } of platform.rows) {
      const name = "platform." + relname;
      if (!applied || !expectedPlatform.delete(relname))
        report.issues[name + ".unclassified"] = 1;
      report.tables[name] = await scan(
        db,
        options,
        report,
        name,
        before?.tables[name],
      );
    }
    if (applied)
      for (const missing of expectedPlatform)
        report.issues["platform." + missing + ".missing"] = 1;
    const catalog =
      await db.query(`SELECT relname FROM pg_class WHERE relnamespace='public'::regnamespace
      AND relkind IN ('r','p') AND NOT relispartition ORDER BY relname COLLATE "C"`);
    for (const { relname: name } of catalog.rows) {
      if (name.startsWith("platform."))
        throw Error("Unexpected public table name");
      const table = await scan(db, options, report, name, before?.tables[name]);
      report.tables[name] = table;
      const model = models.get(name);
      if (!model && name !== "_prisma_migrations")
        report.issues[name + ".unclassified"] = 1;
      if (model)
        for (const f of model.fields) {
          if (f.kind !== "object" && !Object.hasOwn(table.columns, f.name))
            report.issues[name + "." + f.name + ".missing"] = 1;
        }
    }
    for (const name of models.keys())
      if (!report.tables[name]) report.issues[name + ".missing"] = 1;
    if (!Object.keys(report.issues).some((k) => k.endsWith(".missing"))) {
      await inspectOwnership(db, report.issues);
      report.totals = await totals(db);
    }
    return report;
  } finally {
    try {
      await db.query("ROLLBACK");
    } finally {
      await db.end();
    }
  }
}
