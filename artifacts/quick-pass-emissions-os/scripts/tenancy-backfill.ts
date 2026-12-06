import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { backfillBusinessWorkspaces, summarizeBackfill } from "../src/lib/tenancy/backfill";

// Operator command: assign pre-workspace records to Quick Pass and print an ownership report.
// Safe to rerun. Run it after Publish has applied the business-workspace schema.
async function main() {
  const client = new PrismaClient();
  try {
    const report = await backfillBusinessWorkspaces(client, process.env);
    console.log(summarizeBackfill(report));
    console.log(JSON.stringify(report, null, 2));
    if (
      Object.keys(report.unassigned).length ||
      Object.keys(report.crossBusinessReferences).length ||
      Object.keys(report.unverifiedStationRows).length
    )
      process.exitCode = 2;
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
