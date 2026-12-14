import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { isManager } from "./policy";
import { systemDb as db } from "./system-db";
import { previewTrustedOrigins } from "./auth-origins";
import {
  canStartQuickPassRecoverySession,
  isQuickPassRecoveryWorkspaceEligible,
} from "@/modules/tenancy/workspace-recovery";
export const auth = betterAuth({
  database: prismaAdapter(db, { provider: "postgresql" }),
  baseURL: process.env.BETTER_AUTH_URL,
  secret: process.env.BETTER_AUTH_SECRET,
  trustedOrigins: previewTrustedOrigins(process.env),
  emailAndPassword: {
    enabled: true,
    disableSignUp: true,
    minPasswordLength: 12,
    maxPasswordLength: 128,
  },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (!["/change-password", "/get-session"].includes(ctx.path)) return;
      const session = await getSessionFromCtx(ctx);
      if (!session) {
        if (ctx.path === "/get-session") return;
        throw new APIError("UNAUTHORIZED", { message: "Sign in to continue." });
      }
      const user = await db.user.findUnique({
        where: { id: session.user.id },
        select: { active: true, role: true, businessId: true },
      });
      if (!user?.active || !isManager(user.role)) {
        if (ctx.path === "/get-session" && process.env.NODE_ENV === "production" && user) {
          const businesses = await db.business.findMany({ select: { id: true }, take: 2 });
          if (
            canStartQuickPassRecoverySession({
              isProduction: true,
              user,
              businessIds: businesses.map(({ id }) => id),
            })
          )
            return;
        }
        throw new APIError("FORBIDDEN", { message: "Owner or manager access is required." });
      }
      // Enforce this on the supported endpoint as well as the native form.
      if (ctx.path === "/change-password") ctx.body.revokeOtherSessions = true;
    }),
  },
  databaseHooks: {
    account: {
      update: {
        after: async (account, ctx) => {
          if (ctx?.path !== "/change-password") return;
          // Only fixed metadata: never password hashes, request bodies, or tokens.
          // Record the completed credential update even if subsequent session rotation fails.
          // The audit belongs to the user's own business workspace.
          const owner = await db.user.findUnique({
            where: { id: account.userId },
            select: { businessId: true },
          });
          if (!owner?.businessId) throw new APIError("FORBIDDEN");
          await db.auditLog.create({
            data: {
              businessId: owner.businessId,
              actorId: account.userId,
              entityId: account.userId,
              action: "PASSWORD_CHANGED",
              details: { source: "self_service", sessionPolicy: "rotate-current-revoke-others" },
            },
          });
        },
      },
    },
    session: {
      create: {
        before: async (session) => {
          const user = await db.user.findUnique({
            where: { id: session.userId },
            select: { active: true, role: true, businessId: true },
          });
          if (user?.active && isManager(user.role)) return true;
          if (process.env.NODE_ENV !== "production" || user?.active || user?.role !== "OWNER")
            return false;
          const businesses = await db.business.findMany({
            select: { id: true },
            take: 2,
          });
          return isQuickPassRecoveryWorkspaceEligible({
            isProduction: true,
            user,
            businessIds: businesses.map(({ id }) => id),
          });
        },
      },
    },
  },
  session: { expiresIn: 60 * 60 * 12, updateAge: 60 * 60, cookieCache: { enabled: false } },
  rateLimit: {
    enabled: true,
    storage: "database",
    window: 60,
    max: 40,
    customRules: {
      "/sign-in/email": { window: 60, max: 5 },
      "/change-password": { window: 60, max: 5 },
    },
  },
  advanced: {
    useSecureCookies: process.env.NODE_ENV === "production",
    // Better Auth otherwise disables origin checks automatically in test mode.
    // Exercise the same CSRF boundary in isolated tests as in the running app.
    disableOriginCheck: false,
    disableCSRFCheck: false,
  },
});
