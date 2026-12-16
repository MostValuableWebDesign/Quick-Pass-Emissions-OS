import { PrismaClient } from "@prisma/client";

/**
 * Unscoped Prisma client. It bypasses business/station isolation, so only use it for:
 * authentication (Better Auth), tenancy resolution, migrations/backfills and looking up
 * which business owns an unauthenticated token (payment links, webhooks, invites) before
 * switching to a scoped `runInBusiness` context. Never use it for page or action data.
 */
const globalDb = globalThis as unknown as { systemPrisma?: PrismaClient };
export const systemDb = globalDb.systemPrisma ?? new PrismaClient();
if (process.env.NODE_ENV !== "production") globalDb.systemPrisma = systemDb;
