import { readFile, realpath, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { capture, sign } from "./preservation/snapshot";
import { compare, decode, encode } from "./preservation/compare";

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === "--") args.shift();
  const [mode, name, baseline, ...extra] = args;
  const env = process.env;
  const key = env.PRESERVATION_KEY ?? "";
  const directory = await realpath(env.PRESERVATION_DIR ?? "");
  const checkout = await realpath("../..");
  if (
    !env.PRESERVATION_DIR ||
    !path.isAbsolute(env.PRESERVATION_DIR) ||
    directory === checkout ||
    directory.startsWith(checkout + path.sep) ||
    (await stat(directory)).mode & 0o077
  )
    throw new Error();
  function file(label: string) {
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(label)) throw new Error();
    return path.join(directory, label + ".preservation.json");
  }
  if (
    !name ||
    extra.length ||
    (mode !== "capture" &&
      mode !== "restore-check" &&
      mode !== "migration-check") ||
    (mode === "capture" ? !!baseline : !baseline)
  )
    throw new Error();
  const output = file(name);
  const before = baseline
    ? decode(await readFile(file(baseline), "utf8"), key)
    : undefined;
  if (before?.comparison) throw new Error();
  const url = env.PRESERVATION_DATABASE_URL ?? "";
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
      verifyKeys: mode !== "capture",
      mirror: {
        directory: env.PRESERVATION_OBJECTS ?? "",
        prefix: env.PRIVATE_OBJECT_DIR ?? "",
      },
    },
    before,
  );
  const failures =
    before && mode !== "capture" ? compare(before, report, mode) : [];
  if (before)
    report.comparison = {
      mode,
      baseline: sign(JSON.stringify(before), key),
      failures,
    };
  await writeFile(output, encode(report, key), { flag: "wx", mode: 0o600 });
  const blockers = Object.keys(report.issues).length + failures.length;
  console.log(
    `Checked ${Object.keys(report.tables).length} tables. ${blockers} blocking findings. Review the private report.`,
  );

  if (blockers) process.exitCode = 2;
}

main().catch(() => {
  // Driver and filesystem exceptions can contain secrets or personal paths.
  console.error(
    "Preservation check failed. Verify the private configuration, storage pin, evidence, database access and unused output name. See DATA_PRESERVATION.md.",
  );
  process.exitCode = 1;
});
