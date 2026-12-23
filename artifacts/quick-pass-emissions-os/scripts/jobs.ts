import "dotenv/config";
import "./managed-job-guard";
import { db, systemDb } from "../src/lib/db";
import { hourlyRunnerKind } from "../src/modules/automation/hourly-timing";
import { dispatchDueJobs } from "../src/modules/schedules/dispatcher";

const hourly = process.argv[2] === "--hourly-automation";

async function run() {
  if (process.argv.length > (hourly ? 3 : 2)) throw new Error("Unknown jobs argument.");
  return dispatchDueJobs(undefined, hourly ? hourlyRunnerKind : undefined);
}

run()
  .then(({ results, weeklyBrief }) => {
    console.log({ results, weeklyBrief });
    if (
      results.some(({ status }) => status === "FAILED") ||
      ["failed", "incomplete"].includes(weeklyBrief.status)
    )
      process.exitCode = 1;
  })
  .catch(() => {
    console.error(hourly ? "Hourly automation check failed." : "Operations check failed.");
    process.exitCode = 1;
  })
  .finally(() => Promise.all([db.$disconnect(), systemDb.$disconnect()]));
