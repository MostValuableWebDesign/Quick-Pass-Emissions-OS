import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmod,
  link,
  readFile,
  realpath,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect } from "vitest";
import { verifyFiles } from "../scripts/preservation/private-files";

export async function privateRecovery(
  directory: string,
  cutoff: string,
  config: Record<string, string>,
  files: { objectPath: string; mimeType: string; byteSize: number }[],
) {
  const frozen = await realpath(join(directory, "frozen")),
    copy = await realpath(join(directory, "pilot"));
  for (const dir of [frozen, copy]) await chmod(dir, 0o700);
  const sha = (value: Buffer | string) =>
    createHash("sha256").update(value).digest("hex");
  const rel = (key: string) => key.slice("/private/".length);
  const objects = await Promise.all(
    files.map(async (item) => ({
      key: item.objectPath,
      bytes: item.byteSize,
      sha256: sha(await readFile(join(frozen, rel(item.objectPath)))),
      mime: item.mimeType,
      recoveredMime: item.mimeType,
      version: "frozen-1",
      recoveredFrom: "frozen-1",
      recoveredVersion: "restored-2",
      sourcePrivate: true,
      copyPrivate: true,
      ownerRead: true,
      anonymousDenied: true,
      unrelatedDenied: true,
    })),
  );
  const record = {
    version: 1,
    cutoff,
    source: "bucket-a",
    target: "bucket-b",
    objects,
  };
  const manifest = join(directory, "copy.files.json");
  const env = {
    ...config,
    PRESERVATION_DIR: directory,
    PRESERVATION_SOURCE_FILES: frozen,
    PRESERVATION_COPY_FILES: copy,
    PRIVATE_OBJECT_DIR: "/private",
    PRESERVATION_FILES_SHA256: sha(JSON.stringify(record)),
  };
  await writeFile(manifest, JSON.stringify(record), {
    mode: 0o600,
    flag: "wx",
  });
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      "--import",
      "tsx",
      "scripts/preserve.ts",
      "verify-files",
      "copy",
      "source",
    ],
    {
      env: {
        ...env,
        NODE_ENV: "test",
        TMPDIR: directory,
        PATH: process.env.PATH,
      },
    },
  );
  expect(stdout.trim()).toBe(
    "Verified 2 private files against signed references and approved inventory. Database and provider review remain separate.",
  );
  const verify = (target = copy, config: Record<string, string> = env) =>
    verifyFiles(
      join(directory, "source.preservation.json"),
      join(directory, "copy.preservation.json"),
      frozen,
      target,
      config,
    );
  await expect(verify(frozen)).rejects.toThrow();
  await expect(
    verify(copy, { ...env, PRESERVATION_FILES_SHA256: "0".repeat(64) }),
  ).rejects.toThrow();
  await expect(
    verify(copy, { ...env, PRESERVATION_KEY: "0".repeat(64) }),
  ).rejects.toThrow();
  for (const invalid of [
    { target: record.source },
    { cutoff: "wrong" },
    { objects: [] },
    { objects: objects.slice(1) },
    { objects: [objects[0], objects[0]] },
    ...[
      { copyPrivate: false },
      { unrelatedDenied: false },
      { recoveredFrom: "other" },
      { mime: "other", recoveredMime: "other" },
      { key: "/private/../outside" },
      { sha256: "0".repeat(64) },
    ].map((change) => ({
      objects: [{ ...objects[0], ...change }, objects[1]],
    })),
  ]) {
    const raw = JSON.stringify({ ...record, ...invalid });
    await writeFile(manifest, raw);
    await expect(
      verify(copy, { ...env, PRESERVATION_FILES_SHA256: sha(raw) }),
    ).rejects.toThrow();
  }
  await writeFile(manifest, JSON.stringify(record));
  const extra = join(copy, "extra");
  await writeFile(extra, "x");
  await expect(verify()).rejects.toThrow();
  await unlink(extra);
  const key = rel(files[0].objectPath),
    path = join(copy, key),
    source = join(frozen, key);
  const original = await readFile(path);
  await writeFile(path, Buffer.alloc(original.length));
  await expect(verify()).rejects.toThrow();
  await unlink(path);
  await expect(verify()).rejects.toThrow();
  for (const fn of [symlink, link]) {
    await fn(source, path);
    await expect(verify()).rejects.toThrow();
    await unlink(path);
  }
  await writeFile(path, original, { flag: "wx" });
  expect(await verify()).toBe(2);
}
