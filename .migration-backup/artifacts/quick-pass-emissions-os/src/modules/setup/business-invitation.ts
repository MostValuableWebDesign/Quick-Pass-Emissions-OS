import { createHash, randomBytes } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";

export type OwnerInvitation = { businessId: string; userId: string; invitePath: string };
export type ProvisioningActor = { userId: string; businessId: string };

export class BusinessInvitationError extends Error {}

/** Create a preview business and its private, one-time Owner invitation. No email is sent. */
export async function inviteBusinessOwner(
  client: PrismaClient,
  input: { businessName: string; ownerName: string; ownerEmail: string },
  invitedBy?: ProvisioningActor,
): Promise<OwnerInvitation> {
  const values = z
    .object({
      businessName: z.string().trim().min(2).max(120),
      ownerName: z.string().trim().min(2).max(160),
      ownerEmail: z
        .email()
        .max(254)
        .transform((email) => email.toLowerCase()),
    })
    .parse(input);
  const slugBase =
    values.businessName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "business";
  const token = randomBytes(32).toString("hex");

  return client.$transaction(async (tx) => {
    if (invitedBy) {
      const [actor, source, unverifiedBusinesses] = await Promise.all([
        tx.user.findUnique({
          where: { id: invitedBy.userId },
          select: { businessId: true, role: true, active: true },
        }),
        tx.business.findUnique({
          where: { id: invitedBy.businessId },
          select: { environmentIntegrations: true },
        }),
        tx.business.count({ where: { ownershipVerifiedAt: null } }),
      ]);
      if (
        !actor?.active ||
        actor.role !== "OWNER" ||
        actor.businessId !== invitedBy.businessId ||
        invitedBy.businessId !== "quick-pass" ||
        !source?.environmentIntegrations
      )
        throw new BusinessInvitationError(
          "Only an active Quick Pass Owner can create a preview workspace.",
        );
      if (unverifiedBusinesses)
        throw new BusinessInvitationError(
          "Verify all existing workspace records before creating another business.",
        );
    }

    const existingUser = await tx.user.findFirst({
      where: { email: { equals: values.ownerEmail, mode: "insensitive" } },
      select: { id: true },
    });
    if (existingUser) throw new BusinessInvitationError("That email already has an account.");

    const business = await tx.business.create({
      data: {
        name: values.businessName,
        slug: `${slugBase}-${randomBytes(3).toString("hex")}`,
        environmentIntegrations: false,
        setupRequired: true,
      },
    });
    const owner = await tx.user.create({
      data: {
        businessId: business.id,
        name: values.ownerName,
        email: values.ownerEmail,
        role: "OWNER",
        emailVerified: true,
        allStations: true,
        businessWideAccess: true,
        employee: { create: { businessId: business.id, jobRole: "Owner" } },
      },
      include: { employee: true },
    });
    await tx.invite.create({
      data: {
        businessId: business.id,
        employeeId: owner.employee!.id,
        tokenHash: createHash("sha256").update(token).digest("hex"),
        expiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000),
      },
    });
    await tx.auditLog.create({
      data: {
        businessId: business.id,
        action: "BUSINESS_OWNER_INVITED",
        entityId: business.id,
        details: { setupRequired: true },
      },
    });
    if (invitedBy)
      await tx.auditLog.create({
        data: {
          businessId: invitedBy.businessId,
          actorId: invitedBy.userId,
          action: "BUSINESS_WORKSPACE_CREATED",
          entityId: business.id,
          details: { inviteExpiresInHours: 48 },
        },
      });

    return { businessId: business.id, userId: owner.id, invitePath: `/invite#${token}` };
  });
}
