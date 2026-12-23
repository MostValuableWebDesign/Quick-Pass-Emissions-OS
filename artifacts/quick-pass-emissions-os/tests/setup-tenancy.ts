import {
  setTestTenantScope,
  type TenantScope,
} from "../src/lib/tenancy/context";
import { environmentStationHash } from "../src/lib/tenancy/scope";
import { QUICK_PASS_BUSINESS_ID } from "../src/lib/tenancy/backfill";

// Individual suites can truncate tables. Reject deployment secrets and ambiguous
// connections before any fixture module (including opt-in recovery) is loaded.
const target = process.env.TEST_DATABASE_URL;
if (
  process.env.REPLIT_DEPLOYMENT ||
  process.env.TENANT_DATABASE_URL ||
  (process.env.RUN_WORKSPACE_RECOVERY_DB_TEST === "1" && !target) ||
  (target &&
    (!/^\/[a-zA-Z0-9_-]+_test$/.test(new URL(target).pathname) ||
      new URL(target).searchParams.has("host") ||
      (process.env.DATABASE_URL && target !== process.env.DATABASE_URL) ||
      process.env.EXPECTED_DATABASE_ID))
) {
  throw new Error(
    "Run fixtures in a clean environment with only an isolated _test connection.",
  );
}
if (target) process.env.DATABASE_URL = target;

/**
 * Database tests run outside Next requests, so they act as the Quick Pass workspace.
 * The active station follows each test's GA_STATION_ID, matching the connected station.
 * Isolation tests replace this with their own scopes through runInScope.
 */
const scope: TenantScope = {
  businessId: QUICK_PASS_BUSINESS_ID,
  businessName: "Quick Pass",
  userId: null,
  get stationHashes() {
    const hash = environmentStationHash();
    return hash ? [hash] : [];
  },
  get businessStationHashes() {
    const hash = environmentStationHash();
    return hash ? [hash] : [];
  },
  get activeStationHash() {
    return environmentStationHash();
  },
  activeStationId: null,
  environmentIntegrations: true,
  businessWideAccess: true,
  certificateAccess: true,
  source: "job",
};
setTestTenantScope(scope);
