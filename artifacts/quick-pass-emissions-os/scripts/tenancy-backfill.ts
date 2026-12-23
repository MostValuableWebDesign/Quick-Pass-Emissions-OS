import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { requireDevelopment } from "../src/lib/database-maintenance";
import { backfillBusinessWorkspaces, summarizeBackfill } from "../src/lib/tenancy/backfill";

// Legacy development setup writes data and installs guards. Never use it as a census.
// Use db:preserve for read-only verification.
async function main() {
  requireDevelopment(process.env);
  const client = new PrismaClient();
  try {
    const report = await backfillBusinessWorkspaces(client, process.env);
    console.log(summarizeBackfill(report));
    console.log(JSON.stringify(report, null, 2));
    if (!report.ownershipVerified) process.exitCode = 2;
  } finally {
    await client.$disconnect();
  }
}
main().catch(() => {
  console.error(
    "Business workspace backfill failed. No reset was requested; check database access.",
  );
  process.exitCode = 1;
});
