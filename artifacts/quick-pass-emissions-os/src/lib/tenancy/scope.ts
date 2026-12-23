import { isApplicantHome } from "../../modules/onboarding/boundary";
import { createHash } from "node:crypto";
import { scoped } from "../service-db";
import {
  explicitScope,
  runInScope,
  testTenantScope,
  TenantScopeError,
  type TenantScope,
} from "./context";

const systemDb = scoped("accounts");

export function ownsConnections(scope: {
  id?: string;
  businessId?: string;
  environmentIntegrations: boolean;
}) {
  return (scope.businessId ?? scope.id) === "quick-pass" && scope.environmentIntegrations;
}
export const STATION_COOKIE = "eos-station";
const MANAGEMENT_ROLES = new Set(["OWNER", "ADMIN"]);

/** Hash of this environment's configured station portal ID (never the raw ID). */
export function environmentStationHash() {
  const station = process.env.GA_STATION_ID?.trim();
  return station ? createHash("sha256").update(station).digest("hex") : null;
}

type StationRow = { id: string; stationHash: string };
async function registeredStations(businessId: string) {
  const rows = await systemDb.station.findMany({
    where: { businessId },
    select: { stationHash: true, certificatePortal: true },
  });
  return {
    hashes: rows.map((r) => r.stationHash),
    designated: rows.find((r) => r.certificatePortal)?.stationHash ?? null,
  };
}
/**
 * The station that owns the business's certificate records: the registered station whose
 * portal connection supplies certificate balances and order history. A business onboarded
 * through setup designates its one GCAF station (still awaiting a connection). Null when the
 * business has no such station.
 */
export function certificateStationHash(
  environmentIntegrations: boolean,
  businessStationHashes: string[],
  designated: string | null = null,
) {
  const hash = environmentIntegrations ? environmentStationHash() : designated;
  return hash && businessStationHashes.includes(hash) ? hash : null;
}
/**
 * Certificates follow station access. Without a registered certificate station they stay
 * with members who have every station.
 */
function certificateAccessFor(
  certificateStation: string | null,
  grantedHashes: string[],
  everyStation: boolean,
) {
  return (
    everyStation || (certificateStation !== null && grantedHashes.includes(certificateStation))
  );
}
function pickStations(
  stations: StationRow[],
  allowedIds: Set<string> | null,
  preferredId: string | null,
) {
  const allowed = allowedIds ? stations.filter((s) => allowedIds.has(s.id)) : stations;
  const active = allowed.find((s) => s.id === preferredId) ?? allowed[0] ?? null;
  return { allowed, active };
}

/** Build a verified scope for a background job, webhook or token link. */
export async function businessScope(
  businessId: string,
  source: "job" | "token",
  options: { stationId?: string | null } = {},
): Promise<TenantScope> {
  if (isApplicantHome(businessId)) throw new TenantScopeError("Use a verified workspace membership.");
  const business = await systemDb.business.findUnique({
    where: { id: businessId },
    include: {
      stations: { where: { active: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
    },
  });
  if (!business) throw new TenantScopeError("The business for this request no longer exists.");
  const { allowed, active } = pickStations(business.stations, null, options.stationId ?? null);
  if (options.stationId && active?.id !== options.stationId)
    throw new TenantScopeError("The station for this request could not be verified.");
  return {
    businessId: business.id,
    businessName: business.name,
    userId: null,
    stationHashes: allowed.map((s) => s.stationHash),
    businessStationHashes: (await registeredStations(business.id)).hashes,
    activeStationHash: active?.stationHash ?? null,
    activeStationId: active?.id ?? null,
    environmentIntegrations: ownsConnections(business),
    businessWideAccess: true,
    certificateAccess: true,
    source,
  };
}

export async function runInBusiness<T>(
  businessId: string,
  work: () => Promise<T>,
  options: { stationId?: string | null; source?: "job" | "token" } = {},
) {
  const scope = await businessScope(businessId, options.source ?? "job", options);
  return runInScope(scope, work);
}

/** Run a job once per business, and once per station when `perStation` is set. */
export async function forEachBusiness<T>(
  work: (scope: TenantScope) => Promise<T>,
  options: { perStation?: boolean; onlyEnvironmentIntegrations?: boolean } = {},
) {
  const businesses = await systemDb.business.findMany({
    where: options.onlyEnvironmentIntegrations
      ? { id: "quick-pass", environmentIntegrations: true }
      : {},
    include: {
      stations: { where: { active: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  // Never report success when nothing ran (for example before the workspace backfill).
  if (!businesses.length)
    throw new TenantScopeError("No business workspace exists yet. Run the workspace backfill.");
  const results: { businessId: string; stationId: string | null; result: T }[] = [];
  for (const business of businesses) {
    if (isApplicantHome(business.id)) continue;
    const stationIds = options.perStation ? business.stations.map((s) => s.id) : [null];
    for (const stationId of stationIds.length ? stationIds : [null]) {
      const scope = await businessScope(business.id, "job", { stationId });
      results.push({
        businessId: business.id,
        stationId,
        result: await runInScope(scope, () => work(scope)),
      });
    }
  }
  return results;
}

// One resolution per Next request: `await headers()` returns the same object per request.
const requestScopes = new WeakMap<object, Promise<TenantScope>>();

function cookieValue(header: string | null, name: string) {
  for (const part of header?.split(";") ?? []) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

async function resolveRequestScope(): Promise<TenantScope> {
  if (process.env.QP_IDENTITY_MODE === "isolated" && process.env.NODE_ENV !== "production")
    throw new TenantScopeError("Explicit membership selection required.");
  let requestHeaders: Headers;
  try {
    const { headers } = await import("next/headers");
    requestHeaders = (await headers()) as unknown as Headers;
  } catch {
    throw new TenantScopeError(
      "This operation ran without a verified business. Jobs and scripts must choose a business explicitly.",
    );
  }
  const cached = requestScopes.get(requestHeaders);
  if (cached) return cached;
  const promise = (async () => {
    const { auth } = await import("../auth");
    const session = await auth.api.getSession({ headers: requestHeaders }).catch(() => null);
    if (!session) throw new TenantScopeError("Sign in to continue.");
    return memberScope(session.user.id, cookieValue(requestHeaders.get("cookie"), STATION_COOKIE));
  })();
  requestScopes.set(requestHeaders, promise);
  promise.catch(() => requestScopes.delete(requestHeaders));
  return promise;
}

/** Fresh membership check: active Owner/Manager of a business, with current station grants. */
export async function memberScope(userId: string, preferredStationId: string | null) {
  const user = await systemDb.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      active: true,
      role: true,
      allStations: true,
      businessWideAccess: true,
      businessId: true,
      stationAccess: { select: { stationId: true } },
    },
  });
  if (!user?.active || !MANAGEMENT_ROLES.has(user.role) || !user.businessId || isApplicantHome(user.businessId))
    throw new TenantScopeError("Your account is not a member of an active business workspace.");
  const business = await systemDb.business.findUnique({
    where: { id: user.businessId },
    include: {
      stations: { where: { active: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
    },
  });
  if (!business) throw new TenantScopeError("Your business workspace no longer exists.");
  const everyStation = user.role === "OWNER" || user.allStations;
  const { allowed, active } = pickStations(
    business.stations,
    everyStation ? null : new Set(user.stationAccess.map((a) => a.stationId)),
    preferredStationId,
  );
  const registered = await registeredStations(business.id);
  const businessStationHashes = registered.hashes;
  const stationHashes = allowed.map((s) => s.stationHash);
  return {
    businessId: business.id,
    businessName: business.name,
    owner: user.role === "OWNER",
    restrictedStations: !everyStation,
    userId: user.id,
    stationHashes,
    businessStationHashes,
    activeStationHash: active?.stationHash ?? null,
    activeStationId: active?.id ?? null,
    environmentIntegrations: ownsConnections(business),
    businessWideAccess: user.role === "OWNER" || user.businessWideAccess,
    certificateAccess: certificateAccessFor(
      certificateStationHash(
        ownsConnections(business),
        businessStationHashes,
        registered.designated,
      ),
      stationHashes,
      everyStation,
    ),
    source: "request",
  } satisfies TenantScope;
}

/** Current verified scope. Throws instead of guessing when none can be established. */
export async function currentScope(): Promise<TenantScope> {
  return explicitScope() ?? testTenantScope() ?? resolveRequestScope();
}

export async function currentBusinessId() {
  return (await currentScope()).businessId;
}

/**
 * Environment-configured providers (station portal, Gmail, Resend, Stripe, Seam, Google)
 * belong to one workspace. Other businesses start with no connections.
 */
export async function requireEnvironmentIntegrations(options: { station?: boolean } = {}) {
  const scope = await currentScope();
  if (!ownsConnections(scope))
    throw new TenantScopeError("This business has no connected integration for this feature yet.");
  if (options.station) {
    const hash = environmentStationHash();
    if (!hash || scope.activeStationHash !== hash)
      throw new TenantScopeError("The selected station has no station portal connection.");
  }
  return scope;
}

/** Business-wide records need the Manager grant (owners, jobs and token links always have it). */
export async function requireBusinessWideAccess() {
  const scope = await currentScope();
  if (!scope.businessWideAccess) throw new TenantScopeError(BUSINESS_WIDE_DENIED);
  return scope;
}

export const BUSINESS_WIDE_DENIED =
  "Your account does not have access to business-wide records. Ask an owner to grant it.";

/** For shared screens (dashboard, alerts) that leave out business-wide panels when not granted. */
export async function hasBusinessWideAccess() {
  try {
    return (await currentScope()).businessWideAccess;
  } catch {
    return false;
  }
}

export const CERTIFICATE_DENIED =
  "Certificate records belong to a station that is not assigned to your account.";

/** For shared screens that leave out certificate panels for members without that station. */
export async function hasCertificateAccess() {
  try {
    return (await currentScope()).certificateAccess;
  } catch {
    return false;
  }
}

export async function hasEnvironmentIntegrations() {
  try {
    return ownsConnections(await currentScope());
  } catch {
    return false;
  }
}

/**
 * Operator scripts act on one named business (`BUSINESS_SLUG`). Without it they only proceed
 * when exactly one business exists, so a second workspace is never guessed.
 */
export async function runAsOperator<T>(work: () => Promise<T>) {
  const slug = process.env.BUSINESS_SLUG?.trim();
  const businesses = await systemDb.business.findMany({
    where: slug ? { slug } : {},
    select: { id: true },
    take: 2,
  });
  if (businesses.length !== 1)
    throw new TenantScopeError(
      slug ? "No business has that BUSINESS_SLUG." : "Set BUSINESS_SLUG to choose a business.",
    );
  return runInBusiness(businesses[0].id, work);
}
