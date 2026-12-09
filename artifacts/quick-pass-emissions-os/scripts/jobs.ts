import "dotenv/config";
import { db, systemDb } from "../src/lib/db";
import { dispatchDueJobs } from "../src/modules/schedules/dispatcher";

dispatchDueJobs()
  .then(({ results, weeklyBrief }) => {
    console.log({ results, weeklyBrief });
    if (
      results.some(({ status }) => status === "FAILED") ||
      ["failed", "incomplete"].includes(weeklyBrief.status)
    )
      process.exitCode = 1;
  })
  .catch(() => {
    console.error("Operations check failed.");
    process.exitCode = 1;
  })
  .finally(() => Promise.all([db.$disconnect(), systemDb.$disconnect()]));
