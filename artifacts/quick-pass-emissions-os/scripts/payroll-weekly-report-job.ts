import "dotenv/config";
import { db } from "../src/lib/db";
import { generateScheduledPayrollReport } from "../src/modules/payroll/weekly-report";

async function run() {
  try {
    const result = await generateScheduledPayrollReport();
    if (result.reason === "no-active-owner") {
      console.error(
        "Weekly payroll report was not generated because no active owner account exists.",
      );
      process.exitCode = 1;
    } else if (result.reason === "not-due") {
      console.log("No report generated; schedule this job for Sunday at or after 6:30 PM Eastern.");
    } else {
      console.log(`Weekly payroll report saved for ${result.weekStart}. No email was sent.`);
    }
  } catch {
    console.error(
      "Weekly payroll report job failed. Review protected payroll report history and job logs.",
    );
    process.exitCode = 1;
  } finally {
    await db.$disconnect().catch(() => {
      console.error("Weekly payroll report job could not close its database connection.");
      process.exitCode = 1;
    });
  }
}

void run();
