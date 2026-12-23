import { spawn } from "node:child_process";
import { StorageError } from "./storage";

// No database connection, operator secrets or identifiers in diagnostics.
// Drain even a large TOC, retaining only the beginning of its English header.
function inspect(command: string, args: string[], env: NodeJS.ProcessEnv) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(command, args, {
      env: { PATH: env.PATH, LC_ALL: "C", NODE_ENV: env.NODE_ENV },
      stdio: ["ignore", "pipe", "ignore"],
    });
    let header = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (header.length < 4096) header += chunk.slice(0, 4096 - header.length);
    });
    const fail = () =>
      reject(
        new StorageError(
          "Archive inspection failed. Check PostgreSQL client tools and quarantine the dump.",
        ),
      );
    child.once("error", fail);
    child.once("close", (code) => (code === 0 ? resolve(header) : fail()));
  });
}

export function checkArchiveVersions(
  list: string,
  version: string,
  target?: number,
) {
  const source = Number(
    /^;\s+Dumped from database version: (\d+)\./m.exec(list)?.[1],
  );
  const dump = Number(
    /^;\s+Dumped by pg_dump version: (\d+)\./m.exec(list)?.[1],
  );
  const restore = Number(
    /^pg_restore \(PostgreSQL\) (\d+)\./.exec(version)?.[1],
  );
  // Same-engine disaster recovery. An engine upgrade needs a separate rehearsal.
  if (
    !Number.isInteger(source) ||
    source < 10 ||
    source !== dump ||
    dump !== restore ||
    (target !== undefined && restore !== target)
  )
    throw new StorageError(
      "PostgreSQL major versions must match for recovery. Check source, pg_dump, pg_restore and destination before proceeding.",
    );
}

export async function inspectArchive(
  command: string,
  archive: string,
  env: NodeJS.ProcessEnv,
  target?: number,
) {
  const version = await inspect(command, ["--version"], env);
  const list = await inspect(command, ["--list", archive], env);
  checkArchiveVersions(list, version, target);
}
