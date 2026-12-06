import "dotenv/config";
import { forEachBusiness } from "../src/lib/tenancy/scope";
import { db } from "../src/lib/db";
import { checkStorage } from "../src/lib/storage";
import { prepareMonthlyInvoiceDrafts } from "../src/modules/finance/monthly-billing";

async function run() {
  try {
    if (!process.env.EXPECTED_DATABASE_ID) throw new Error("Storage pin required.");
    await checkStorage(db, process.env.EXPECTED_DATABASE_ID);
    const results = await forEachBusiness(() => prepareMonthlyInvoiceDrafts());
    console.log(JSON.stringify(results.map((r) => r.result)));
    if (results.some((r) => r.result.failed)) process.exitCode = 1;
  } catch {
    console.error(
      "Monthly invoice job failed. Check storage, schedule authorization and protected billing settings. No email was sent.",
    );
    process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}
void run();
