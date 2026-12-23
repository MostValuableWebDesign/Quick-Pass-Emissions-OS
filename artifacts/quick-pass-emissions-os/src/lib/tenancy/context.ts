import { AsyncLocalStorage } from "node:async_hooks";

/** Verified business and station scope for one request, job or webhook. */
export type TenantScope = {
  businessId: string;
  businessName: string;
  /** Signed-in member, or null for jobs, webhooks and public token links. */
  userId: string | null;
  /** Stations this scope may read or write. */
  stationHashes: string[];
  /** Only a fresh owner membership may administer stations and grants. */
  owner?: boolean;
  membership?: {
    id: string;
    revision: number;
    session?: string;
    nonce?: string;
    binding?: string;
  };
  restrictedStations?: boolean;
  /**
   * All station hashes in the business, including inactive ones. This is
   * inventory only. It never grants access to an unknown or inactive station.
   */
  businessStationHashes: string[];
  /** Station that station-level records are read from and written to. */
  activeStationHash: string | null;
  activeStationId: string | null;
  /** True only for the workspace that owns this environment's configured integrations. */
  environmentIntegrations: boolean;
  /**
   * May read and write business-wide records (invoices, payroll, finance, marketing).
   * Owners, jobs, webhooks and token links always may; Managers need the grant.
   */
  businessWideAccess: boolean;
  /**
   * May see certificate records (balances, forecasts, order history, alerts). Certificates
   * belong to the station with the certificate portal connection, so this follows station
   * access, not the business-wide grant.
   */
  certificateAccess: boolean;
  source: "request" | "job" | "token";
};

export class TenantScopeError extends Error {
  constructor(message = "Your business workspace could not be verified. Sign in again.") {
    super(message);
    this.name = "TenantScopeError";
  }
}

// One store per process. Next can load this module more than once (separate route and page
// bundles), while the development Prisma client is reused from globalThis; a per-module store
// would leave that client unable to see scopes entered by a later-loaded route.
const shared = globalThis as unknown as { tenantScopeStorage?: AsyncLocalStorage<TenantScope> };
const storage = (shared.tenantScopeStorage ??= new AsyncLocalStorage<TenantScope>());

export function explicitScope() {
  return storage.getStore() ?? null;
}

/** Run work inside one business. Station-level records follow `activeStationHash`. */
export function runInScope<T>(scope: TenantScope, work: () => Promise<T>): Promise<T> {
  // Await inside the scope: Prisma queries are lazy and would otherwise execute after
  // the scope ends (for example `() => db.model.findMany()`).
  return storage.run(scope, async () => await work());
}

// Database tests run outside Next requests. Only Vitest may install a fallback scope.
let testScope: TenantScope | null = null;
export function setTestTenantScope(scope: TenantScope | null) {
  if (!process.env.VITEST) throw new Error("Test tenant scopes are only available in Vitest.");
  testScope = scope;
}
export function testTenantScope() {
  return process.env.VITEST ? testScope : null;
}
