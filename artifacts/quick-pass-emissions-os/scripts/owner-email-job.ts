import "dotenv/config";
import "./managed-job-guard";
import { db, systemDb } from "../src/lib/db";
import { dispatchDueJobs } from "../src/modules/schedules/dispatcher";

dispatchDueJobs(new Date(), "OWNER_EMAIL")
  .then(({ results }) => {
    console.log("Owner email schedule", results);
    if (results.some(({ status }) => status === "FAILED")) process.exitCode = 1;
  })
  .catch(() => {
    console.error("Owner email job failed. Review the protected history.");
    process.exitCode = 1;
  })
  .finally(() => Promise.all([db.$disconnect(), systemDb.$disconnect()]));
