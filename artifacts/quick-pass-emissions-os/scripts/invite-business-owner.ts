// Operator-only: create a new business workspace and its Owner invitation. Never imported by
// the app. The invited Owner sets a password from the one-time link and then completes guided
// setup. No email is sent: the operator shares the link privately.
//
// Development and preview only until production onboarding is separately approved:
//   INVITE_BUSINESS_NAME="Peach State Emissions" INVITE_OWNER_NAME="Dana Owner" \
//   INVITE_OWNER_EMAIL=dana@example.com pnpm exec tsx scripts/invite-business-owner.ts
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";

export type OwnerInvitation = { businessId: string; userId: string; invitePath: string };

/** Creates the business (setup required), its Owner, and a 48-hour one-time invitation. */
export async function inviteBusinessOwner(
  client: PrismaClient,
  input: { businessName: string; ownerName: string; ownerEmail: string },
): Promise<OwnerInvitation> {
  const v = z
    .object({
      businessName: z.string().trim().min(2).max(120),
      ownerName: z.string().trim().min(2).max(160),
      ownerEmail: z
        .email()
        .max(254)
        .transform((e) => e.toLowerCase()),
    })
    .parse(input);
  const base =
    v.businessName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "business";
  const token = randomBytes(32).toString("hex");
  return client.$transaction(async (tx) => {
    if (await tx.user.findUnique({ where: { email: v.ownerEmail }, select: { id: true } }))
      throw new Error("That email already has an account.");
    const business = await tx.business.create({
      data: {
        name: v.businessName,
        slug: `${base}-${randomBytes(3).toString("hex")}`,
        environmentIntegrations: false,
        setupRequired: true,
      },
    });
    const user = await tx.user.create({
      data: {
        businessId: business.id,
        name: v.ownerName,
        email: v.ownerEmail,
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
        employeeId: user.employee!.id,
        tokenHash: createHash("sha256").update(token).digest("hex"),
        expiresAt: new Date(Date.now() + 48 * 3600000),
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
    return { businessId: business.id, userId: user.id, invitePath: `/invite#${token}` };
  });
}

async function main() {
  if (process.env.NODE_ENV === "production" || process.env.REPLIT_DEPLOYMENT)
    throw new Error(
      "Business invitations are preview-only until production onboarding is approved.",
    );
  const client = new PrismaClient();
  try {
    const invite = await inviteBusinessOwner(client, {
      businessName: process.env.INVITE_BUSINESS_NAME ?? "",
      ownerName: process.env.INVITE_OWNER_NAME ?? "",
      ownerEmail: process.env.INVITE_OWNER_EMAIL ?? "",
    });
    console.log("Business created. Share this one-time link privately (expires in 48 hours):");
    console.log(invite.invitePath);
  } finally {
    await client.$disconnect();
  }
}

if (process.argv[1]?.endsWith("invite-business-owner.ts"))
  main().catch((error) => {
    console.error(
      "Invitation failed:",
      error instanceof Error ? error.message.replace(/postgres(?:ql)?:\/\/\S+/g, "[url]") : error,
    );
    process.exitCode = 1;
  });
