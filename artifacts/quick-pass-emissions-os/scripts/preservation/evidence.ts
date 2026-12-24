import { verifyFixtureEnvelope } from "../../src/modules/gcaf/independent/custody";
import { createHash, type Hmac } from "node:crypto";
import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import path from "node:path";
import { decrypt } from "../../src/lib/google-business/crypto";
import {
  unsealGcafCredentials,
  unsealSharedGcafCredentials,
} from "../../src/modules/gcaf/crypto";
import { unseal } from "../../src/modules/station/history/crypto";

export type Mirror = { directory: string; prefix: string };

// The mount is a frozen, read-only export. Never consult a live bucket or follow
// a database-provided absolute path. Bind bytes to their row in primary key order.
export async function checkFile(
  mirror: Mirror | undefined,
  key: string,
  expectedPath: string,
  bytes: number,
  hash?: Hmac,
) {
  if (!mirror?.prefix || !path.isAbsolute(mirror.directory))
    throw new Error("Missing mirror");
  const prefix = mirror.prefix.replace(/\/+$/, "") + "/";
  const relative = key.slice(prefix.length);
  if (
    !key.startsWith(prefix) ||
    !relative.startsWith(expectedPath + "/") ||
    relative
      .split("/")
      .some(
        (part) => !part || part === "." || part === ".." || part.includes("\\"),
      )
  )
    throw new Error("Invalid private key");
  const file = path.join(await realpath(mirror.directory), relative);
  if ((await realpath(file)) !== file)
    throw new Error("Unexpected object link");
  const handle = await open(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.nlink !== 1 || info.size !== bytes || !bytes)
      throw new Error("Size mismatch");
    const digest = createHash("sha256");
    for await (const part of handle.createReadStream({ autoClose: false }))
      digest.update(part);
    const after = await handle.stat();
    if (
      after.size !== bytes ||
      after.ctimeMs !== info.ctimeMs ||
      after.nlink !== 1
    )
      throw new Error("File changed");
    const sha = digest.digest("hex");
    hash?.update(JSON.stringify([key, sha]));
    return sha;
  } finally {
    await handle.close();
  }
}

// These functions authenticate ciphertext with the same context as the app.
// Values are discarded immediately. No clients, network calls or token refresh.
export function checkCiphertext(table: string, row: Record<string, string>) {
  switch (table) {
    case "GcafReport":
      unseal(
        row.envelope,
        JSON.stringify([
          "retrieval",
          row.businessId,
          row.stationId,
          row.jobId,
          Number(row.page),
          row.sourceHash,
        ]),
      );
      return 1;
    case "GcafCredentialVersion":
      verifyFixtureEnvelope({
        businessId: row.businessId,
        permitId: row.permitId,
        generation: Number(row.generation),
        keyVersion: row.keyVersion,
        envelope: row.envelope,
      });
      return 1;
    case "StationInspectionEvidence":
      unseal(row.payload, "inspection:" + row.recordId);
      return 1;
    case "InspectionHistoryRow":
      unseal(row.payload, `window:${row.windowId}:${row.rowNumber}`);
      return 1;
    case "InspectionHistoryWindow":
      if (!row.reportPayload) return 0;
      if (
        createHash("sha256")
          .update(
            unseal<{ body: string }>(row.reportPayload, "report:" + row.id)
              .body,
          )
          .digest("hex") !== row.reportDigest
      )
        throw new Error("Report digest mismatch");
      return 1;
    case "SharedGcafCredential":
      unsealSharedGcafCredentials(row.sealedCredentials);
      return 1;
    case "StationGcafConnection":
      if (!row.sealedCredentials) return 0;
      unsealGcafCredentials(
        row.businessId,
        row.stationId,
        row.sealedCredentials,
      );
      return 1;
    case "GoogleBusinessConnection":
      if (row.credentials) decrypt(row.credentials, "tokens:business");
      if (row.discovery) decrypt(row.discovery, "discovery");
      return Number(!!row.credentials) + Number(!!row.discovery);
    case "GoogleBusinessOAuth":
      decrypt(row.verifier, "oauth:" + row.stateHash);
      return 1;
    case "GoogleBusinessSync":
      if (!row.cursor) return 0;
      decrypt(row.cursor, "cursor:" + row.id);
      return 1;
    case "GoogleBusinessCache":
      decrypt(
        row.payload,
        `google:${row.locationId}:${row.kind}:${row.period}:${row.cycle}:${row.page}`,
      );
      return 1;
    default:
      return 0;
  }
}
