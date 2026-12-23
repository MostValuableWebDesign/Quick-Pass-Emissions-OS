import "./managed-job-guard";
import { db, systemDb } from "../src/lib/db";
import { dispatchDueJobs } from "../src/modules/schedules/dispatcher";

dispatchDueJobs(new Date(), "CERTIFICATES")
  .then(({ results }) => {
    console.log("Certificate schedule", results);
    if (results.some(({ status }) => status === "FAILED")) process.exitCode = 1;
  })
  .catch(() => {
    console.error("Certificate checker failed.");
    process.exitCode = 1;
  })
  .finally(() => Promise.all([db.$disconnect(), systemDb.$disconnect()]));
