import { setTestTenantScope, type TenantScope } from "../src/lib/tenancy/context";
import { environmentStationHash } from "../src/lib/tenancy/scope";
import { QUICK_PASS_BUSINESS_ID } from "../src/lib/tenancy/backfill";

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
