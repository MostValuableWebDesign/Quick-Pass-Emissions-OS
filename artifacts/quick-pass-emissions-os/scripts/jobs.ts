import "dotenv/config";
import { forEachBusiness } from "../src/lib/tenancy/scope";
import { db } from "../src/lib/db";
import { runJobs } from "../src/modules/tasks/jobs";
import { runWeeklyBriefJob } from "../src/modules/georgia-brief/service";
Promise.allSettled([forEachBusiness(() => runJobs()), runWeeklyBriefJob()])
  .then(([operations, brief]) => {
    console.log(
      "Georgia Weekly Brief",
      brief.status === "fulfilled" ? brief.value : { status: "failed" },
    );
    if (operations.status === "rejected") throw operations.reason;
    console.log(operations.value.map((r) => r.result));
    if (brief.status === "rejected" || brief.value.status === "incomplete") process.exitCode = 1;
  })
  .catch(() => {
    console.error("Operations check failed");
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
