import type { PrismaClient } from "@prisma/client";
import { backfillBusinessWorkspaces, QUICK_PASS_BUSINESS_ID } from "@/lib/tenancy/backfill";
import type { BackfillReport } from "@/lib/tenancy/backfill";

export type RecoveryUser = {
  role: string;
  active: boolean;
  businessId: string | null;
};

export function isQuickPassRecoveryWorkspaceEligible({
  isProduction,
  user,
  businessIds,
}: {
  isProduction: boolean;
  user: RecoveryUser | null;
  businessIds: string[];
}) {
  const onlyQuickPass =
    businessIds.length === 0 ||
    (businessIds.length === 1 && businessIds[0] === QUICK_PASS_BUSINESS_ID);
  return (
    isProduction &&
    user?.role === "OWNER" &&
    (!user.businessId || user.businessId === QUICK_PASS_BUSINESS_ID) &&
    onlyQuickPass
  );
}

export function canStartQuickPassRecoverySession(input: {
  isProduction: boolean;
  user: RecoveryUser | null;
  businessIds: string[];
}) {
  return !!input.user && !input.user.active && isQuickPassRecoveryWorkspaceEligible(input);
}

export class WorkspaceRecoveryUnavailableError extends Error {}
export class WorkspaceOwnershipUnverifiedError extends Error {
  constructor(readonly report: BackfillReport) {
    super("Business ownership could not be verified.");
  }
}

/**
 * Restores the legacy Quick Pass workspace link only after the existing idempotent
 * backfill verifies every business-owned record and database guard.
 */
export async function recoverQuickPassWorkspace(
  client: PrismaClient,
  actorId: string,
  isProduction: boolean,
  env: NodeJS.ProcessEnv = process.env,
) {
  const [user, businesses] = await Promise.all([
    client.user.findUnique({
      where: { id: actorId },
      select: { id: true, role: true, active: true, businessId: true },
    }),
    client.business.findMany({ select: { id: true }, take: 2 }),
  ]);
  if (
    !isQuickPassRecoveryWorkspaceEligible({
      isProduction,
      user,
      businessIds: businesses.map(({ id }) => id),
    }) ||
    !user ||
    (user.active && user.businessId === QUICK_PASS_BUSINESS_ID)
  )
    throw new WorkspaceRecoveryUnavailableError();

  const report = await backfillBusinessWorkspaces(client, env);
  if (!report.ownershipVerified) throw new WorkspaceOwnershipUnverifiedError(report);

  await client.$transaction(async (tx) => {
    await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "User" WHERE "id" = ${actorId} FOR UPDATE
    `;
    const current = await tx.user.findUnique({
      where: { id: actorId },
      select: { role: true, active: true, businessId: true },
    });
    if (current?.role !== "OWNER" || current.businessId !== QUICK_PASS_BUSINESS_ID)
      throw new WorkspaceRecoveryUnavailableError();
    if (current.active) return;
    await tx.user.update({ where: { id: actorId }, data: { active: true } });
    await tx.auditLog.create({
      data: {
        businessId: QUICK_PASS_BUSINESS_ID,
        actorId,
        entityId: actorId,
        action: "WORKSPACE_RECOVERY_OWNER_ACTIVATED",
        details: { ownershipVerified: true, source: "owner_recovery" },
      },
    });
  });

  return { stationIssue: report.stationIssue };
}
