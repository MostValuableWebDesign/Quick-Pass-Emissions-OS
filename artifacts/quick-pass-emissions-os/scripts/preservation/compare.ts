import { isDeepStrictEqual as equal } from "node:util";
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
