import { isDeepStrictEqual as equal } from "node:util";
import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { sign, type Snapshot } from "./snapshot";

export function encode(report: Snapshot, key: string) {
  return JSON.stringify(
    { report, signature: sign(JSON.stringify(report), key) },
    null,
    2,
  );
}

export function decode(file: string, key: string): Snapshot {
  const { report, signature } = JSON.parse(file);
  if (report?.format !== 1 || sign(JSON.stringify(report), key) !== signature)
    throw new Error("Invalid evidence");
  return report;
}

// Authenticate the operator record before trusting its filename or reading
// the archive. This command never connects to PostgreSQL or executes SQL.
export async function verifyArchive(
  encoded: string,
  directory: string,
  key: string,
  pin: string,
  revision: string,
) {
  if (!/^[a-f0-9]{64}$/i.test(key) || !pin || !/^[a-f0-9]{40}$/i.test(revision))
    throw new Error("Missing independent evidence");
  const report = decode(encoded, key);
  const archive = report.archive;
  if (
    report.comparison ||
    report.storage !== sign(pin.toLowerCase(), key) ||
    report.revision !== revision ||
    !archive ||
    !/^quick-pass-[a-z0-9.-]+\.dump$/i.test(archive.name)
  )
    throw new Error("Unmatched archive");
  const handle = await open(
    path.join(directory, archive.name),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size !== archive.bytes || info.mode & 0o077)
      throw new Error("Invalid archive");
    const hash = createHash("sha256");
    for await (const part of handle.createReadStream({ autoClose: false }))
      hash.update(part);
    if (hash.digest("hex") !== archive.sha256)
      throw new Error("Archive checksum mismatch");
    return report;
  } finally {
    await handle.close();
  }
}

// No network connection and no restore. Re-evaluate the signed, key-checked
// candidate census under the stricter restore rules before any DDL is run.
// Endpoints must come from the operator's independent resource inventory.
export function authenticatedPair(
  original: string,
  candidate: string,
  env: Readonly<Record<string, string | undefined>>,
) {
  const key = env.PRESERVATION_KEY ?? "";
  const revision = env.PRESERVATION_REVISION ?? "";
  const pin = env.EXPECTED_DATABASE_ID;
  if (!/^[a-f0-9]{64}$/i.test(key) || !pin || !/^[a-f0-9]{40}$/i.test(revision))
    throw Error("Missing independent evidence");
  const endpoint = (value?: string) => {
    const url = new URL(value ?? "");
    if (
      url.protocol !== "postgresql:" ||
      !url.hostname ||
      !url.port ||
      !/^\/[\w-]+$/.test(url.pathname) ||
      url.username ||
      url.password ||
      url.hash ||
      url.search
    )
      throw Error("Require a credential-free endpoint descriptor");
    return sign([url.hostname, url.port, url.pathname].join("/"), key);
  };
  const before = decode(original, key);
  const after = decode(candidate, key);
  if (
    before.comparison ||
    before.storage !== sign(pin.toLowerCase(), key) ||
    before.revision !== revision ||
    before.endpoint !== endpoint(env.PRESERVATION_SOURCE_ENDPOINT) ||
    after.endpoint !== endpoint(env.PRESERVATION_COPY_ENDPOINT) ||
    before.endpoint === after.endpoint ||
    after.comparison?.mode !== "migration-check" ||
    after.comparison.baseline !== sign(JSON.stringify(before), key)
  )
    throw Error("Unbound managed copy");
  return { before, after, key, comparison: after.comparison };
}

export function verifyManagedCopy(
  ...args: Parameters<typeof authenticatedPair>
) {
  const { before, after, comparison } = authenticatedPair(...args);
  const failures = compare(before, after, "restore-check");
  if (comparison.failures.length) failures.push("prior comparison findings");
  if (before.server.split(".")[0] !== after.server.split(".")[0])
    failures.push("server major");
  return failures;
}

// No blanket ignore list. New tables, columns, constraints and ledger entries
// are allowed only in migration mode. Changes to historical data always block.
export function compare(
  before: Snapshot,
  after: Snapshot,
  mode: "restore-check" | "migration-check",
) {
  const failures: string[] = [];
  const migration = mode === "migration-check";
  if (!migration && before.endpoint === after.endpoint)
    failures.push("same endpoint");
  if (!after.verifiedKeys) failures.push("keys not checked");
  if (before.storage !== after.storage) failures.push("storage identity");
  if (Object.keys(before.issues).length) failures.push("baseline findings");
  if (Object.keys(after.issues).length) failures.push("current findings");
  // A source can already have unresolved imports or missing guards. Keep that
  // gate closed but distinguish it from damage introduced by recovery.
  for (const issue of new Set([
    ...Object.keys(before.issues),
    ...Object.keys(after.issues),
  ])) {
    if (before.issues[issue] !== after.issues[issue])
      failures.push("finding changed: " + issue);
  }
  if (!equal(before.totals, after.totals)) failures.push("business totals");
  if (
    !migration &&
    (before.schema !== after.schema || before.revision !== after.revision)
  )
    failures.push("source version");
  for (const field of ["ledger", "migrations"] as const) {
    const changed = Object.entries(before[field]).some(
      ([name, digest]) => after[field][name] !== digest,
    );
    if (changed || (!migration && !equal(before[field], after[field])))
      failures.push(field);
  }
  if (
    !migration &&
    !equal(Object.keys(before.tables).sort(), Object.keys(after.tables).sort())
  )
    failures.push("table set");
  for (const [name, old] of Object.entries(before.tables)) {
    const current = after.tables[name];
    if (!current) {
      failures.push(name + ".missing");
      continue;
    }
    if (
      !equal(old.primary, current.primary) ||
      Object.entries(old.columns).some(([k, v]) => current.columns[k] !== v) ||
      old.constraints.some((c) => !current.constraints.includes(c)) ||
      (!migration &&
        (!equal(old.columns, current.columns) ||
          !equal(old.constraints, current.constraints)))
    )
      failures.push(name + ".schema");
    if (migration && name === "_prisma_migrations") continue;
    for (const field of [
      "count",
      "ids",
      "contents",
      "quickPass",
      "scope",
      "files",
      "fileDigest",
    ] as const) {
      if (!equal(old[field], current[field])) failures.push(name + "." + field);
    }
  }
  return failures;
}
