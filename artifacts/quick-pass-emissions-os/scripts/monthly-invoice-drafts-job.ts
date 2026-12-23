import "dotenv/config";
import "./managed-job-guard";
import { db, systemDb } from "../src/lib/db";
import { checkStorage } from "../src/lib/storage";
import { dispatchDueJobs } from "../src/modules/schedules/dispatcher";

async function run() {
  try {
    if (!process.env.EXPECTED_DATABASE_ID) throw new Error("Storage pin required.");
    await checkStorage(db, process.env.EXPECTED_DATABASE_ID);
    const { results } = await dispatchDueJobs(new Date(), "INVOICES");
    console.log(results);
    if (results.some(({ status }) => status === "FAILED")) process.exitCode = 1;
  } catch {
    console.error(
      "Monthly invoice job failed. Check storage, schedule authorization and protected billing settings. No email was sent.",
    );
    process.exitCode = 1;
  } finally {
    await Promise.all([db.$disconnect(), systemDb.$disconnect()]);
  }
}
void run();
