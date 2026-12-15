import type { PrismaClient } from "@prisma/client";
import { systemDb } from "./system-db";
import { tenancyExtension } from "./tenancy/extension";

/**
 * Business-scoped Prisma client used by pages, actions, routes and jobs. Every model
 * operation is limited to the verified business workspace (and authorized station).
 * See src/lib/tenancy and BUSINESS_WORKSPACES.md.
 */
// A query-only extension keeps the PrismaClient model API unchanged, so existing services
// and transaction helpers keep their PrismaClient / TransactionClient types.
function scopedClient() {
  return systemDb.$extends(tenancyExtension) as unknown as PrismaClient;
}
const globalDb = globalThis as unknown as { scopedPrisma?: PrismaClient };
export const db = globalDb.scopedPrisma ?? scopedClient();
if (process.env.NODE_ENV !== "production") globalDb.scopedPrisma = db;
export { systemDb };
