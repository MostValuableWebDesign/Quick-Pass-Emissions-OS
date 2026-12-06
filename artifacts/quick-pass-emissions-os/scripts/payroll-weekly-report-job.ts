import "dotenv/config";
import { databaseUrl } from "../src/lib/database-maintenance";
import { checkStorage, StorageError } from "../src/lib/storage";

async function run() {
  let disconnect: (() => Promise<void>) | undefined;
  try {
    const reportDatabaseUrl = process.env.PAYROLL_REPORT_DATABASE_URL;
    if (!reportDatabaseUrl) {
      throw new StorageError(
        "Set PAYROLL_REPORT_DATABASE_URL to the existing production database in this scheduler project's secrets.",
      );
    }
    if (!process.env.EXPECTED_DATABASE_ID) {
      throw new StorageError(
        "Set EXPECTED_DATABASE_ID to the existing production storage ID before running this job.",
      );
    }
    process.env.DATABASE_URL = databaseUrl(reportDatabaseUrl).toString();

    const [{ db }, { generateScheduledPayrollReport }, { forEachBusiness }] = await Promise.all([
      import("../src/lib/db"),
      import("../src/modules/payroll/weekly-report"),
      import("../src/lib/tenancy/scope"),
    ]);
    disconnect = () => db.$disconnect();
    await checkStorage(db, process.env.EXPECTED_DATABASE_ID);

    // Each business gets its own report; payroll never mixes workspaces.
    for (const { result } of await forEachBusiness(() => generateScheduledPayrollReport())) {
      if (result.reason === "no-active-owner") {
        console.error(
          "Weekly payroll report was not generated because no active owner account exists.",
        );
        process.exitCode = 1;
      } else if (result.reason === "not-due") {
        console.log(
          "No report generated; schedule this job for Sunday at or after 6:30 AM Eastern.",
        );
      } else {
        console.log(`Weekly payroll report saved for ${result.weekStart}. No email was sent.`);
      }
    }
  } catch (error) {
    console.error(
      error instanceof StorageError
        ? error.message
        : "Weekly payroll report job failed. Review protected job logs.",
    );
    process.exitCode = 1;
  } finally {
    if (disconnect) {
      await disconnect().catch(() => {
        console.error("Weekly payroll report job could not close its database connection.");
        process.exitCode = 1;
      });
    }
  }
}

void run();
