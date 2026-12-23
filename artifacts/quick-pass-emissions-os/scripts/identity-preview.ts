// Operator entry point only. It refuses populated, unpinned or non-loopback databases.
import { systemDb as db } from "../src/lib/system-db";
import { installIdentityPolicies } from "../review/identity-policies";
import { approveFixture, allowManualFixture } from "../review/gcaf-fixtures";
import {
  install,
  email,
  password,
  second,
} from "../tests/identity-design/fixture";
import { requireTrial } from "../tests/identity-design/principal";
import {
  enabled,
  requireAccess as check,
} from "../src/modules/identity/boundary";
import { mail } from "../src/modules/identity/account";
import {
  projectMemberships,
  compareProjection,
} from "../src/modules/identity/backfill";

async function main() {
  requireTrial();
  check(enabled() && process.env.QP_IDENTITY_PIN);
  const pin = process.env.QP_IDENTITY_PIN;
  check(
    (await db.dataStore.findUniqueOrThrow({ where: { id: "business" } }))
      .instanceId === pin,
  );
  await install(async (admin, instance) => {
    check(instance === pin);
    await installIdentityPolicies(admin, pin);
    await projectMemberships();
    const diff = await compareProjection();
    check(!diff.profiles && !diff.stations);
    console.info("Synthetic membership comparison", diff);
  });
  await approveFixture(db, second, [
    { id: "e1", number: "GA440003", analyzer: "UNITE1" },
    { id: "e2", number: "GA440004", analyzer: "UNITE2" },
  ]);
  await allowManualFixture(db, second, "e1");
  await mail(email("original"), "FIXTURE_PASSWORD", password);
  console.info(
    "Synthetic logins prepared. Retrieve the disposable fixture password from the private test inbox.",
  );
}
main()
  .catch(() => {
    console.error(
      "Preview preparation stopped. Verify the empty drill, storage pin, roles and private mailbox.",
    );
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
