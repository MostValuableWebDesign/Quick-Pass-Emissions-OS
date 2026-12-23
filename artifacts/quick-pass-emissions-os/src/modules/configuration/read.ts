import type { Prisma } from "@prisma/client";
import { businessDate } from "@/lib/time";
import { effective, allowed, type Edition, type Grant } from "./contract";
import { BUSINESS_FEATURE_KEYS, type BusinessFeatures } from "./features";
import { operationsEnabled } from "../identity/boundary";

type Tx = Prisma.TransactionClient;
export async function grants(tx: Tx, b: string) {
  return tx.$queryRaw<
    Grant[]
  >`SELECT DISTINCT ON(kind,binding) kind,binding,revision,enabled,"expiresAt"
 FROM "ConfigurationGrant" WHERE "businessId"=${b} ORDER BY kind,binding,revision DESC`;
}
// Before any platform plan is installed the existing workspace contract remains
// in force. Once installed it is an allow-list, including after expiry/revocation.
export function featureState(
  legacy: unknown,
  managed: boolean,
  grants: Grant[],
  edition?: BusinessFeatures,
) {
  const previous =
    legacy && typeof legacy === "object"
      ? (legacy as Record<string, unknown>)
      : {};
  const hasPlan = grants.some((g) => g.kind === "feature");
  const eligible = BUSINESS_FEATURE_KEYS.filter(
    (k) => !hasPlan || allowed(grants, "feature", k),
  );
  const requested = Object.fromEntries(
    BUSINESS_FEATURE_KEYS.map((k) => {
      const raw = edition?.[k] ?? previous[k];
      const fallback =
        k === "dealershipBilling" ||
        (managed &&
          [
            "employeeManagement",
            "commissions",
            "payrollTracking",
            "staffScheduling",
            "inspectorCertification",
            "dailyOwnerEmail",
            "inbox",
            "doorAccess",
            "cameraViewing",
          ].includes(k));
      return [k, raw === undefined ? fallback : raw === true];
    }),
  ) as BusinessFeatures;
  const features = { ...requested };
  for (const k of BUSINESS_FEATURE_KEYS) features[k] &&= eligible.includes(k);
  return { features, eligible, requested };
}
export async function preferences(
  tx: Tx,
  b: string,
  legacy: unknown,
  brand = false,
) {
  if (!operationsEnabled())
    return { features: legacy as Record<string, boolean>, profile: undefined };
  const rows = await tx.$queryRaw<
    Edition[]
  >`SELECT DISTINCT ON(section) section,settings,"effectiveDate","stationId",target
 FROM "ConfigurationRevision" WHERE "businessId"=${b} AND "stationId" IS NULL AND "effectiveDate"<=${businessDate()}
 AND (section='features' OR (${brand} AND section='profile')) ORDER BY section,"effectiveDate" DESC,revision DESC`;
  const profile = effective(rows, "profile", null, businessDate())?.value;
  const selected = effective(rows, "features", null, businessDate())?.value;
  return {
    ...featureState(legacy, b === "quick-pass", await grants(tx, b), selected),
    profile,
  };
}

// RLS independently limits these rows by operation domain and station.
export function editions(tx: Tx, b: string, allStations = false) {
  return tx.$queryRaw<
    Edition[]
  >`SELECT id,section,target,"stationId","memberId","effectiveDate",settings,revision,reason,"createdAt"
 FROM "ConfigurationRevision" WHERE "businessId"=${b} AND (${allStations} OR "stationId" IS NULL
 OR encode(convert_to("stationId",'UTF8'),'hex')=current_setting('qp.station_id',true))
 ORDER BY "effectiveDate" DESC,revision DESC,id`;
}
