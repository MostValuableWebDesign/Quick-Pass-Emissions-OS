// Trusted fixture operator only. No call path from workspace requests.
// Supply a local test attestation through stdin. Never print addresses or keys.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { systemDb } from "../src/lib/system-db";
import {
  operationsEnabled,
  requireAccess,
} from "../src/modules/identity/boundary";
import { BUSINESS_FEATURE_KEYS } from "../src/modules/configuration/features";

const input = z.strictObject({
  businessId: z.string().min(1),
  kind: z.enum(["feature", "sender", "recipient"]),
  binding: z.string(),
  enabled: z.boolean(),
  expected: z.int().nonnegative(),
  evidence: z.uuid(),
  expiresAt: z.iso.datetime().nullable(),
});
export async function attest(raw: unknown) {
  requireAccess(operationsEnabled());
  const v = input.parse(raw);
  const binding =
    v.kind === "feature"
      ? z.enum(BUSINESS_FEATURE_KEYS).parse(v.binding)
      : z.email().toLowerCase().endsWith(".test").parse(v.binding);
  const expiresAt = v.expiresAt ? new Date(v.expiresAt) : null;
  if (v.enabled && v.kind !== "feature")
    requireAccess(expiresAt && expiresAt > new Date());
  return systemDb.$transaction(async (tx) => {
    const [business] =
      (await tx.$queryRaw`SELECT id FROM "Business" WHERE id=${v.businessId}
     AND "ownershipVerifiedAt" IS NOT NULL AND inet_server_addr()='127.0.0.1'::inet
     AND current_database() ~ '^drill_[a-f0-9]{32}_test$' FOR UPDATE`) as {
        id: string;
      }[];
    requireAccess(business);
    const key = { businessId: v.businessId, kind: v.kind, binding };
    const last = await tx.configurationGrant.findFirst({
      where: key,
      orderBy: { revision: "desc" },
    });
    requireAccess((last?.revision ?? 0) === v.expected);
    await tx.configurationGrant.create({
      data: {
        ...key,
        enabled: v.enabled,
        evidence: v.evidence,
        expiresAt,
        revision: v.expected + 1,
      },
    });
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  void Promise.resolve()
    .then(() => attest(JSON.parse(readFileSync(0, "utf8"))))
    .catch(() => {
      console.error("Test attestation refused.");
      process.exitCode = 1;
    })
    .finally(() => systemDb.$disconnect());
