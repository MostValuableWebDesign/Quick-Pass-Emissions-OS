import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { authenticatedPair } from "./compare";
import { checkFile } from "./evidence";
import { sign } from "./snapshot";

// The operator and reviewer attest storage identity, lineage and ACL probes
// out of band. This disconnected check never accepts a credential or calls a bucket.
const text = z.string().min(1).regex(/^\S+$/);
const inventory = z
  .object({
    version: z.literal(1),
    source: text,
    target: text,
    cutoff: text,
    objects: z
      .array(
        z
          .object({
            key: text,
            bytes: z.number().int().positive(),
            sha256: z.string().regex(/^[0-9a-f]{64}$/),
            mime: text,
            recoveredMime: text,
            version: text,
            recoveredFrom: text,
            recoveredVersion: text,
            sourcePrivate: z.literal(true),
            copyPrivate: z.literal(true),
            ownerRead: z.literal(true),
            anonymousDenied: z.literal(true),
            unrelatedDenied: z.literal(true),
          })
          .strict(),
      )
      .min(2),
  })
  .strict();

async function privateText(file: string) {
  const fd = await open(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const info = await fd.stat();
    if (
      !info.isFile() ||
      info.nlink !== 1 ||
      info.mode & 0o077 ||
      info.size > 64 * 1024 * 1024
    )
      throw Error();
    return await fd.readFile("utf8");
  } finally {
    await fd.close();
  }
}

async function walk(dir: string, names: Set<string>, prefix = "") {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const key = prefix + entry.name;
    if (entry.isDirectory())
      await walk(path.join(dir, entry.name), names, key + "/");
    else if (!entry.isFile() || !names.delete(key)) throw Error();
  }
}

export async function verifyFiles(
  sourceFile: string,
  copyFile: string,
  source: string,
  copy: string,
  env: Readonly<Record<string, string | undefined>>,
) {
  const { before, after, key } = authenticatedPair(
    await privateText(sourceFile),
    await privateText(copyFile),
    env,
  );
  if (
    before.storage !== after.storage ||
    before.revision !== after.revision ||
    before.schema !== after.schema ||
    !after.verifiedKeys ||
    !copyFile.endsWith(".preservation.json")
  )
    throw Error();
  const raw = await privateText(
    copyFile.replace(/\.preservation\.json$/, ".files.json"),
  );
  if (
    createHash("sha256").update(raw).digest("hex") !==
    env.PRESERVATION_FILES_SHA256
  )
    throw Error();
  const record = inventory.parse(JSON.parse(raw));
  if (record.source === record.target || record.cutoff !== before.at)
    throw Error();
  const prefix = env.PRIVATE_OBJECT_DIR?.replace(/\/+$/, "");
  if (!prefix) throw Error();
  const paths = [source, copy];
  const [a, b] = await Promise.all(paths.map((dir) => stat(dir)));
  if (
    (a.dev === b.dev && a.ino === b.ino) ||
    source.startsWith(copy + path.sep) ||
    copy.startsWith(source + path.sep)
  )
    throw Error();

  // All four object-bearing tables must be covered, including empty ones.
  // Keep unrelated ledger/guard findings visible to verify-managed.
  const expected: string[] = [];
  for (const table of [
    "PersonalNoteImage",
    "PersonalTaskImage",
    "PersonalExpenseAttachment",
    "MarketingMaterial",
  ]) {
    const original = before.tables[table];
    const restored = after.tables[table];
    if (
      !original ||
      !restored ||
      !isDeepStrictEqual(original, restored) ||
      Object.keys({ ...before.issues, ...after.issues }).some((k) =>
        k.startsWith(table + "."),
      ) ||
      (original.fileBindings?.length ?? 0) !== original.files ||
      (table !== "MarketingMaterial" && original.files !== original.count)
    )
      throw Error();
    expected.push(...(original.fileBindings ?? []));
  }
  if (
    !before.tables.PersonalExpenseAttachment.files ||
    !(
      before.tables.PersonalNoteImage.files +
      before.tables.PersonalTaskImage.files
    )
  )
    throw Error();
  const bindings: string[] = [];
  const names = new Set<string>();
  for (const item of record.objects) {
    if (
      item.version !== item.recoveredFrom ||
      item.mime !== item.recoveredMime ||
      !item.key.startsWith(prefix + "/")
    )
      throw Error();
    const relative = item.key.slice(prefix.length + 1);
    if (names.has(relative)) throw Error();
    names.add(relative);
    bindings.push(
      sign(JSON.stringify([item.key, item.bytes, item.mime, item.sha256]), key),
    );
  }
  if (!isDeepStrictEqual(expected.sort(), bindings.sort())) throw Error();

  for (const directory of paths) {
    const info = await stat(directory);
    if (
      !info.isDirectory() ||
      info.mode & 0o077 ||
      (await realpath(directory)) !== directory
    )
      throw Error();
    const remaining = new Set(names);
    await walk(directory, remaining);
    if (remaining.size) throw Error();
    for (const item of record.objects) {
      const folder = item.key.slice(prefix.length + 1).split("/")[0];
      const digest = await checkFile(
        { directory, prefix },
        item.key,
        folder,
        item.bytes,
      );
      if (digest !== item.sha256) throw Error();
    }
  }
  return names.size;
}
