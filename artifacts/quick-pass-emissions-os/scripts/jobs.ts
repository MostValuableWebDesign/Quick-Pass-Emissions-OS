import "dotenv/config";
import { forEachBusiness } from "../src/lib/tenancy/scope";
import { db } from "../src/lib/db";
import { runJobs } from "../src/modules/tasks/jobs";
forEachBusiness(() => runJobs())
  .then((results) => console.log(results.map((r) => r.result)))
  .catch(() => {
    console.error("Operations check failed");
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
