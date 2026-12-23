import "dotenv/config";
import "./managed-job-guard";
import { forEachBusiness } from "../src/lib/tenancy/scope";
import { dispatchDueJobs } from "../src/modules/schedules/dispatcher";
import { db, systemDb } from "../src/lib/db";
import { executeStaffingJob } from "../src/modules/automation/staffing-job";

async function main() {
  try {
    if (!process.argv.slice(2).length) {
      const { results } = await dispatchDueJobs(new Date(), "STAFFING");
      console.log("Staffing schedule", results);
      if (results.some(({ status }) => status === "FAILED")) process.exitCode = 1;
      return;
    }

    // Staffing alerts use the environment's station portal and email connection.
    const [{ result }] = await forEachBusiness(
      () => executeStaffingJob(db, process.env, process.argv.slice(2)),
      { onlyEnvironmentIntegrations: true },
    );
    // Deliberately excludes recipient addresses, source rows and provider responses.
    console.log(JSON.stringify(result));
    if (!result.ok) process.exitCode = 1;
  } catch {
    console.error(
      "Staffing check failed. Review the protected alert status, storage identity and scheduler configuration.",
    );
    process.exitCode = 1;
  } finally {
    await Promise.all([db.$disconnect(), systemDb.$disconnect()]);
  }
}

void main();
