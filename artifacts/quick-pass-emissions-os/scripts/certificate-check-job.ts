import { db } from "../src/lib/db";
import { runScheduledCertificateChecks } from "../src/modules/automation/certificate-emails";

async function main() {
  try {
    const result = await runScheduledCertificateChecks();
    console.log(`Certificate background job: ${JSON.stringify(result)}`);
    if (result.enabled && (result.refresh === "failed" || result.refresh === "no-active-owner"))
      process.exitCode = 1;
  } catch {
    console.error("Certificate background job failed. Check the saved schedule status.");
    process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}

void main();
