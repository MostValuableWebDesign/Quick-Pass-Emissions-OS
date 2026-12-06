// Operator-only: create a new business workspace and its Owner invitation. Never imported by
// the app. The invited Owner sets a password from the one-time link and then completes guided
// setup. No email is sent: the operator shares the link privately.
//
// Development and preview only until production onboarding is separately approved:
//   INVITE_BUSINESS_NAME="Peach State Emissions" INVITE_OWNER_NAME="Dana Owner" \
//   INVITE_OWNER_EMAIL=dana@example.com pnpm exec tsx scripts/invite-business-owner.ts
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { inviteBusinessOwner } from "../src/modules/setup/business-invitation";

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
