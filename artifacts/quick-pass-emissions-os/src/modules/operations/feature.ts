import { currentOperation } from "@/lib/tenancy/operation";
import { requireEnabledBusinessFeature } from "../business-features/policy";
import { requireRule } from "../phase2";
type Args = Parameters<typeof requireEnabledBusinessFeature>;
export async function requireOperationFeature(
  client: Args[0],
  key: Args[1],
  now = new Date(),
) {
  // The operational transaction already checked the exact stored feature
  // under the business lock. Avoid reading unrelated staff or pay configuration.
  const operation = currentOperation();
  if (operation) {
    requireRule(operation.feature === key, "Business feature unavailable.");
    return;
  }
  await requireEnabledBusinessFeature(client, key, now);
}
