import "dotenv/config";
import "./managed-job-guard";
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

    const [{ db, systemDb }, { dispatchDueJobs }] = await Promise.all([
      import("../src/lib/db"),
      import("../src/modules/schedules/dispatcher"),
    ]);
    disconnect = async () => {
      await Promise.all([db.$disconnect(), systemDb.$disconnect()]);
    };
    await checkStorage(db, process.env.EXPECTED_DATABASE_ID);

    const { results } = await dispatchDueJobs(new Date(), "PAYROLL");
    console.log("Weekly payroll review", results);
    if (results.some(({ status }) => status === "FAILED")) process.exitCode = 1;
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
