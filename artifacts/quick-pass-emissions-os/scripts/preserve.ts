import { lstat, readFile, realpath, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { verifyFiles } from "./preservation/private-files";
import { backupSnapshot } from "../src/lib/database-maintenance";
import { capture, sign } from "./preservation/snapshot";
import {
  compare,
  decode,
  encode,
  verifyArchive,
  verifyManagedCopy,
} from "./preservation/compare";

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === "--") args.shift();
  const [mode, name, baseline, ...extra] = args;
  const env = process.env;
  const key = env.PRESERVATION_KEY ?? "";
  const checkout = await realpath("../..");
  async function privateDirectory(value: string | undefined) {
    if (!value || !path.isAbsolute(value)) throw new Error();
    const dir = await realpath(value);
    const info = await stat(dir);
    if (
      dir === checkout ||
      dir.startsWith(checkout + path.sep) ||
      !info.isDirectory() ||
      info.mode & 0o077
    )
      throw new Error();
    return dir;
  }
  const directory = await privateDirectory(env.PRESERVATION_DIR);
  function file(label: string) {
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(label)) throw new Error();
    return path.join(directory, label + ".preservation.json");
  }
  if (mode === "verify-files") {
    if (!name || !baseline || name === baseline || extra.length) throw Error();
    const verified = await verifyFiles(
      file(baseline),
      file(name),
      await privateDirectory(env.PRESERVATION_SOURCE_FILES),
      await privateDirectory(env.PRESERVATION_COPY_FILES),
      env,
    );
    console.log(
      `Verified ${verified} private files against signed references and approved inventory. Database and provider review remain separate.`,
    );
    return;
  }
  if (mode === "verify-managed") {
    if (!name || !baseline || name === baseline || extra.length) throw Error();
    const failures = verifyManagedCopy(
      await readFile(file(baseline), "utf8"),
      await readFile(file(name), "utf8"),
      env,
    );
    console.log(
      "Strict signed copy comparison. Blocking findings:",
      failures.length,
    );
    if (failures.length) process.exitCode = 2;
    return;
  }
  if (mode === "verify-archive") {
    if (!name || baseline !== undefined || extra.length) throw new Error();
    const verified = await verifyArchive(
      await readFile(file(name), "utf8"),
      await privateDirectory(env.DATA_BACKUP_DIR),
      key,
      env.EXPECTED_DATABASE_ID ?? "",
      env.PRESERVATION_REVISION ?? "",
    );
    const issues = Object.keys(verified.issues).length;
    console.log(
      `Archive matches the authenticated source report. Source finding categories: ${issues}. Recovery remains unverified.`,
    );
    if (issues) process.exitCode = 2;
    return;
  }
  const original = mode === "capture" || mode === "backup";
  if (
    !name ||
    extra.length ||
    (!original && mode !== "restore-check" && mode !== "migration-check") ||
    (original ? !!baseline : !baseline)
  )
    throw new Error();
  const output = file(name);
  // Avoid an expensive scan or a second dump for a reused label. The final
  // exclusive write remains mandatory in case another process wins the race.
  if (
    await lstat(output).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return null;
    })
  )
    throw new Error();
  const before = baseline
    ? decode(await readFile(file(baseline), "utf8"), key)
    : undefined;
  if (before?.comparison) throw new Error();
  const url = env.PRESERVATION_DATABASE_URL ?? "";
  const destination =
    mode === "backup" ? await privateDirectory(env.DATA_BACKUP_DIR) : undefined;
  if (
    mode === "restore-check" &&
    (new URL(url).hostname !== "127.0.0.1" ||
      !/_(recovery|test)$/.test(new URL(url).pathname))
  )
    throw new Error();
  const report = await capture(
    {
      url,
      pin: env.EXPECTED_DATABASE_ID ?? "",
      key,
      revision: env.PRESERVATION_REVISION ?? "",
      verifyKeys: !original,
      backup: destination
        ? (snapshot) =>
            backupSnapshot(
              url,
              { ...env, DATA_BACKUP_DIR: destination },
              snapshot,
            )
        : undefined,
      mirror: {
        directory: env.PRESERVATION_OBJECTS ?? "",
        prefix: env.PRIVATE_OBJECT_DIR ?? "",
      },
    },
    before,
  );
  const failures = before && !original ? compare(before, report, mode) : [];
  if (before)
    report.comparison = {
      mode,
      baseline: sign(JSON.stringify(before), key),
      failures,
    };
  await writeFile(output, encode(report, key), { flag: "wx", mode: 0o600 });
  const findings = Object.keys(report.issues).length;
  const differences = failures.filter(
    (failure) =>
      failure !== "baseline findings" && failure !== "current findings",
  );
  console.log(
    `Checked ${Object.keys(report.tables).length} tables. Current finding categories: ${findings}.` +
      (before ? ` Comparison differences: ${differences.length}.` : "") +
      " Review the private report.",
  );

  if (findings || failures.length) process.exitCode = 2;
}

main().catch(() => {
  // Driver and filesystem exceptions can contain secrets or personal paths.
  console.error(
    "Preservation check failed. Verify the private configuration, storage pin, evidence, database access and unused output name. See DATA_PRESERVATION.md.",
  );
  process.exitCode = 1;
});
