import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { syntheticDatabase } from "@/modules/gcaf/independent/boundary";
import { requireAccess as check } from "@/modules/identity/boundary";
import { catalog } from "@/modules/subscription/policy";
import { initial } from "@/modules/platform/policy";
// Explicit setup on the privileged drill connection. Never loaded by the dashboard.
export async function install() {
  const url = process.env.TEST_DATABASE_URL;
  check(
    url &&
      url === process.env.DATABASE_URL &&
      syntheticDatabase(url) &&
      /^\/drill_[a-f0-9]{32}_test$/.test(new URL(url).pathname) &&
      process.env.QP_OPERATOR_PIN &&
      process.env.QP_PLATFORM === "isolated" &&
      (process.env.NODE_ENV === "test" ||
        process.env.NODE_ENV === "development") &&
      !process.env.REPLIT_DEPLOYMENT &&
      !process.env.EXPECTED_DATABASE_ID,
  );
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("SELECT set_config('qp.trial_pin',$1,false)", [
      process.env.QP_OPERATOR_PIN,
    ]);
    await client.query(await readFile("review/platform-runtime.sql", "utf8"));
    const terms = process.env.QP_SUBSCRIPTION_CATALOG
      ? catalog.parse(JSON.parse(process.env.QP_SUBSCRIPTION_CATALOG))
      : initial.terms;
    await client.query(
      "INSERT INTO platform.release(version,effective,terms,days,promo) VALUES(1,$1,$2,$3,$4)",
      [
        initial.effective,
        terms,
        Number(process.env.QP_TRIAL_DAYS ?? initial.days),
        Number(process.env.QP_PROMO_DAYS ?? initial.promo),
      ],
    );
  } finally {
    await client.end();
  }
}
