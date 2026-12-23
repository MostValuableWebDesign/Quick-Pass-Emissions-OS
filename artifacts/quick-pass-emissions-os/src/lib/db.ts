import type { PrismaClient } from "@prisma/client";
import { systemDb } from "./system-db";
import { runtimeClient } from "./tenancy/runtime";

/**
 * Business-scoped Prisma client used by pages, actions, routes and jobs. Every model
 * operation is limited to the verified business workspace (and authorized station).
 * See src/lib/tenancy and SAAS_PHASE_2.md.
 */
const globalDb = globalThis as unknown as { scopedPrisma?: PrismaClient };
export const db = globalDb.scopedPrisma ?? runtimeClient(systemDb);
if (process.env.NODE_ENV !== "production") globalDb.scopedPrisma = db;
export { systemDb };
