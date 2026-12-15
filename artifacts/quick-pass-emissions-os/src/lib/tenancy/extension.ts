import { Prisma } from "@prisma/client";
import { TenantScopeError, type TenantScope } from "./context";
import { BUSINESS_WIDE_DENIED, CERTIFICATE_DENIED, currentScope } from "./scope";

/**
 * Business/station isolation for every Prisma model operation.
 *
 * - Reads, updates and deletes are filtered to the verified business (and active station for
 *   station-level records), so another workspace's IDs behave as "not found".
 * - Creates are stamped with the verified business/station; supplying another one is refused.
 * - Nested creates/connects are stamped or filtered the same way. A database trigger
 *   separately refuses foreign keys that point into another business.
 * Raw SQL is not intercepted; raw queries must filter by business explicitly.
 */
type Json = Record<string, unknown>;
type Field = Prisma.DMMF.Field;

const models = new Map(Prisma.dmmf.datamodel.models.map((m) => [m.name, m]));
const tenantModels = new Set(
  [...models.values()]
    .filter((m) => m.fields.some((f) => f.name === "businessId" && f.kind === "scalar"))
    .map((m) => m.name),
);
/** Station-level records, keyed by the existing station hash column. */
export const STATION_MODELS: Record<string, "hash" | "hashes"> = {
  StationAuthorization: "hash",
  StationImport: "hash",
  StationRecord: "hash",
  StationRevision: "hash",
  StationInspectionEvidence: "hash",
  StationVehiclePlate: "hash",
  InspectionHistoryJob: "hashes",
  InspectionHistoryWindow: "hash",
  StationMapping: "hash",
  StationRule: "hash",
  StationSetting: "hash",
  StationReconciliation: "hash",
  StationTestExportState: "hash",
  StationGcafConnection: "hash",
  AnalyticsStation: "hash",
};
/**
 * Business-wide records (invoices and dealership billing, payroll and pay, finance, marketing).
 * Managers need the business-wide grant for every read and write of these, including nested
 * includes and nested writes. Owners, jobs, webhooks and token links always have it.
 */
export const BUSINESS_WIDE_MODELS = new Set([
  "Dealership",
  "DealerContact",
  "DealerService",
  "DealerVirUpload",
  "DealerVirChunk",
  "DealerVirRecord",
  "DealerInvoice",
  "DealerCollectionPolicy",
  "DealerCollectionAccount",
  "DealerCollectionInvoicePause",
  "DealerCollectionEvent",
  "DealerCollectionMail",
  "DealerInvoiceLine",
  "DealerPayment",
  "DealerInvoicePaymentLink",
  "DealerInvoiceEmailResend",
  "MonthlyInvoiceSchedule",
  "MonthlyInvoicePreparation",
  "FinanceEntry",
  "PayArrangement",
  "CommissionPolicy",
  "PayrollPeriod",
  "PayrollInput",
  "PayrollDraft",
  "PayrollLine",
  "PayrollWeeklyReport",
  "PayrollWeeklyReportDelivery",
  "MarketingCampaign",
  "MarketingExpense",
  "MarketingPromo",
  "MarketingObservation",
  "MarketingRedemption",
  "MarketingAction",
  "MarketingMaterial",
  "MarketingAttribution",
]);
function requireBusinessWide(model: string, scope: TenantScope) {
  if (BUSINESS_WIDE_MODELS.has(model) && !scope.businessWideAccess) refuse(BUSINESS_WIDE_DENIED);
}

/**
 * Certificate records (stock ledger, settings, purchases, alert schedule and emails). They
 * belong to the station with the certificate portal connection: members without that station
 * find none and cannot write any. Portal balances and order history are cached in the audit
 * log under `CERTIFICATE_*` actions and are hidden the same way.
 */
export const CERTIFICATE_MODELS = new Set([
  "CertificateSetting",
  "CertificateStock",
  "CertificateMovement",
  "CertificatePurchase",
  "CertificateEmailIncident",
  "CertificateAlertSchedule",
  "CertificateAlertEmail",
]);
export const CERTIFICATE_AUDIT_PREFIX = "CERTIFICATE_";
const NONE: Json = { id: { in: [] } };
const NO_CERTIFICATE_AUDIT: Json = { NOT: { action: { startsWith: CERTIFICATE_AUDIT_PREFIX } } };
const hidesCertificates = (model: string, scope: TenantScope) =>
  CERTIFICATE_MODELS.has(model) && !scope.certificateAccess;
function refuseCertificateWrite(model: string, scope: TenantScope) {
  if (hidesCertificates(model, scope)) refuse(CERTIFICATE_DENIED);
}
function refuseCertificateAudit(data: unknown, scope: TenantScope) {
  if (scope.certificateAccess) return;
  for (const row of list(data as Json | Json[] | undefined))
    if (
      isObject(row) &&
      typeof row.action === "string" &&
      row.action.startsWith(CERTIFICATE_AUDIT_PREFIX)
    )
      refuse(CERTIFICATE_DENIED);
}

/**
 * One-row-per-business settings. Existing code addresses them by a fixed ID; inside a scope
 * that fixed ID is translated to the business's unique row, so each business has its own.
 */
const SINGLETON_IDS: Record<string, string> = {
  BusinessSetting: "business",
  ManagerBankPolicy: "business",
  CertificateSetting: "certificates",
  CertificateStock: "certificates",
  MonthlyInvoiceSchedule: "monthly",
  CertificateAlertSchedule: "certificate-alerts",
  OwnerEmailSetting: "daily",
  PersonalSummaryRunner: "personal",
};
function singletonWhere(model: string, where: unknown, scope: TenantScope) {
  const fixed = SINGLETON_IDS[model];
  if (!fixed || !isObject(where) || where.id !== fixed) return where;
  return { ...where, id: singletonId(fixed, scope.businessId) };
}
/** Quick Pass keeps its original fixed IDs; other businesses get a deterministic own ID. */
export function singletonId(fixed: string, businessId: string) {
  return businessId === "quick-pass" ? fixed : `${fixed}:${businessId}`;
}
function singletonData(model: string, data: unknown, scope: TenantScope) {
  const fixed = SINGLETON_IDS[model];
  // Always the business's own row, whether or not the caller supplied the fixed ID.
  if (!fixed || !isObject(data)) return data;
  return { ...data, id: singletonId(fixed, scope.businessId) };
}
// Matches no station hash (hashes are 64 hex characters).
const NO_STATION = "no-authorized-station";

function relationFields(model: string) {
  const fields = new Map<string, Field>();
  for (const f of models.get(model)?.fields ?? []) if (f.kind === "object") fields.set(f.name, f);
  return fields;
}
const relationCache = new Map<string, Map<string, Field>>();
function relations(model: string) {
  let found = relationCache.get(model);
  if (!found) relationCache.set(model, (found = relationFields(model)));
  return found;
}
const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const list = <T>(v: T | T[] | undefined): T[] =>
  v === undefined ? [] : Array.isArray(v) ? v : [v];

export function scopeWhere(model: string, scope: TenantScope): Json | null {
  if (model === "Business") return { id: scope.businessId };
  if (model === "UserStationAccess") return { user: { businessId: scope.businessId } };
  if (!tenantModels.has(model)) return null;
  const where: Json = { businessId: scope.businessId };
  const station = STATION_MODELS[model];
  const active = scope.activeStationHash ?? NO_STATION;
  // Registered stations are visible only through the active station; unregistered hashes
  // (analytics-only stations) remain business-level records.
  if (station === "hash")
    where.OR = [{ stationHash: active }, { stationHash: { notIn: scope.businessStationHashes } }];
  if (station === "hashes")
    where.OR = [
      { stationHashes: { has: active } },
      { NOT: { stationHashes: { hasSome: scope.businessStationHashes } } },
    ];
  return where;
}

/** Add a condition while keeping top-level unique fields (required by findUnique). */
function andWhere(where: unknown, extra: Json) {
  const base = isObject(where) ? where : {};
  return { ...base, AND: [...list(base.AND as Json | Json[] | undefined), extra] };
}

function withScope(model: string, where: unknown, scope: TenantScope) {
  const extra = scopeWhere(model, scope);
  if (!extra) return where;
  const base = isObject(where) ? where : {};
  return { ...base, AND: [...list(base.AND as Json | Json[] | undefined), extra] };
}

function refuse(message: string): never {
  throw new TenantScopeError(message);
}

function checkStation(model: string, data: Json, scope: TenantScope, creating: boolean) {
  const kind = STATION_MODELS[model];
  if (!kind) return;
  if (kind === "hash") {
    if (data.stationHash === undefined) {
      if (!creating) return;
      if (!scope.activeStationHash) refuse("Choose an authorized station first.");
      data.stationHash = scope.activeStationHash;
    } else if (
      data.stationHash !== scope.activeStationHash &&
      scope.businessStationHashes.includes(data.stationHash as string)
    )
      refuse("That station is outside your authorized station.");
  } else if (data.stationHashes !== undefined) {
    const hashes = isObject(data.stationHashes)
      ? list((data.stationHashes as Json).set as string[])
      : list(data.stationHashes as string[]);
    if (
      hashes.some(
        (h) => !scope.stationHashes.includes(h) && scope.businessStationHashes.includes(h),
      )
    )
      refuse("That station is outside your authorized stations.");
  }
}

function stampCreate(model: string, data: unknown, scope: TenantScope, unchecked = false): unknown {
  if (!isObject(data)) return data;
  const out: Json = { ...data };
  if (tenantModels.has(model)) {
    if (out.businessId !== undefined && out.businessId !== scope.businessId)
      refuse("Records cannot be created in another business.");
    if (out.business !== undefined) refuse("Business ownership is assigned automatically.");
    const rel = relations(model);
    // "Checked" Prisma input sets foreign keys through relation objects (e.g. `period: {...}`);
    // only then must the business be connected as a relation instead of a scalar.
    const checked =
      !unchecked && Object.keys(out).some((k) => (rel.get(k)?.relationFromFields?.length ?? 0) > 0);
    if (checked) {
      delete out.businessId;
      out.business = { connect: { id: scope.businessId } };
    } else out.businessId = scope.businessId;
    checkStation(model, out, scope, true);
  }
  return walkNested(model, out, scope);
}

function stampUpdate(model: string, data: unknown, scope: TenantScope): unknown {
  if (!isObject(data)) return data;
  const out: Json = { ...data };
  if (tenantModels.has(model)) {
    if (out.businessId !== undefined && out.businessId !== scope.businessId)
      refuse("Records cannot be moved to another business.");
    if (out.business !== undefined) refuse("Business ownership cannot be changed.");
    checkStation(model, out, scope, false);
  }
  return walkNested(model, out, scope);
}

/** Stamp nested creates and scope nested connects for every relation in write data. */
function walkNested(model: string, data: Json, scope: TenantScope) {
  const rel = relations(model);
  for (const [key, value] of Object.entries(data)) {
    const field = rel.get(key);
    if (!field || !isObject(value) || key === "business") continue;
    const target = field.type;
    requireBusinessWide(target, scope);
    refuseCertificateWrite(target, scope);
    const op: Json = { ...value };
    if (op.create !== undefined) {
      const items = list(op.create).map((c) => stampCreate(target, c, scope));
      op.create = Array.isArray(op.create) ? items : items[0];
    }
    if (isObject(op.createMany))
      op.createMany = {
        ...op.createMany,
        data: list((op.createMany as Json).data).map((c) => stampCreate(target, c, scope, true)),
      };
    for (const name of ["connect", "set", "disconnect", "delete"] as const) {
      if (op[name] === undefined || typeof op[name] === "boolean") continue;
      const items = list(op[name]).map((w) => withScope(target, w, scope));
      op[name] = Array.isArray(op[name]) ? items : items[0];
    }
    if (op.connectOrCreate !== undefined) {
      const items = list(op.connectOrCreate as Json | Json[]).map((c) => ({
        ...c,
        where: withScope(target, c.where, scope),
        create: stampCreate(target, c.create, scope),
      }));
      op.connectOrCreate = Array.isArray(op.connectOrCreate) ? items : items[0];
    }
    if (op.upsert !== undefined) {
      const items = list(op.upsert as Json | Json[]).map((u) => ({
        ...u,
        ...(u.where ? { where: withScope(target, u.where, scope) } : {}),
        create: stampCreate(target, u.create, scope),
        update: stampUpdate(target, u.update, scope),
      }));
      op.upsert = Array.isArray(op.upsert) ? items : items[0];
    }
    if (op.update !== undefined) {
      const items = list(op.update as Json | Json[]).map((u) =>
        field.isList || ("data" in u && "where" in u)
          ? { ...u, data: stampUpdate(target, u.data, scope) }
          : isObject(u.data) && Object.keys(u).every((k) => k === "data" || k === "where")
            ? { ...u, data: stampUpdate(target, u.data, scope) }
            : stampUpdate(target, u, scope),
      );
      op.update = Array.isArray(op.update) ? items : items[0];
    }
    if (op.updateMany !== undefined)
      op.updateMany = list(op.updateMany as Json | Json[]).map((u) => ({
        ...u,
        data: stampUpdate(target, u.data, scope),
      }));
    data[key] = op;
  }
  return data;
}

/** Filter included station-level lists to the active station. */
function scopeSelection(model: string, selection: unknown, scope: TenantScope): unknown {
  if (!isObject(selection)) return selection;
  const rel = relations(model);
  const out: Json = { ...selection };
  for (const [key, value] of Object.entries(out)) {
    const field = rel.get(key);
    if (!field || value === false) continue;
    const target = field.type;
    requireBusinessWide(target, scope);
    const hidden = hidesCertificates(target, scope);
    // A single related certificate record cannot be filtered away; refuse instead.
    if (hidden && !field.isList) refuse(CERTIFICATE_DENIED);
    const stationLevel = Boolean(STATION_MODELS[target]);
    if (value === true) {
      if (hidden) out[key] = { where: NONE };
      else if (field.isList && stationLevel) out[key] = { where: scopeWhere(target, scope) };
      continue;
    }
    if (!isObject(value)) continue;
    const next: Json = { ...value };
    if (hidden) next.where = andWhere(next.where, NONE);
    else if (field.isList && stationLevel) next.where = withScope(target, next.where, scope);
    if (next.include) next.include = scopeSelection(target, next.include, scope);
    if (next.select) next.select = scopeSelection(target, next.select, scope);
    out[key] = next;
  }
  return out;
}

const reads = new Set([
  "findUnique",
  "findUniqueOrThrow",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "count",
  "aggregate",
  "groupBy",
]);
const filtered = new Set([
  "findUnique",
  "findUniqueOrThrow",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "count",
  "aggregate",
  "groupBy",
  "update",
  "updateMany",
  "updateManyAndReturn",
  "delete",
  "deleteMany",
  "upsert",
]);

export const tenancyExtension = Prisma.defineExtension({
  name: "business-workspace-isolation",
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        if (!tenantModels.has(model) && model !== "Business" && model !== "UserStationAccess")
          return query(args);
        const scope = await currentScope();
        requireBusinessWide(model, scope);
        if (hidesCertificates(model, scope) && !reads.has(operation)) refuse(CERTIFICATE_DENIED);
        const next = { ...(args as Json) };
        if (filtered.has(operation))
          next.where = withScope(model, singletonWhere(model, next.where, scope), scope);
        // Members without the certificate station find no certificate records.
        if (reads.has(operation) && hidesCertificates(model, scope))
          next.where = andWhere(next.where, NONE);
        if (model === "AuditLog" && !scope.certificateAccess) {
          if (filtered.has(operation)) next.where = andWhere(next.where, NO_CERTIFICATE_AUDIT);
          if (operation === "upsert") refuseCertificateAudit(next.create, scope);
          else refuseCertificateAudit(next.data, scope);
        }
        if (operation === "create")
          next.data = stampCreate(model, singletonData(model, next.data, scope), scope);
        if (operation === "createMany" || operation === "createManyAndReturn")
          next.data = list(next.data).map((d) => stampCreate(model, d, scope, true));
        if (
          operation === "update" ||
          operation === "updateMany" ||
          operation === "updateManyAndReturn"
        )
          next.data = stampUpdate(model, next.data, scope);
        if (operation === "upsert") {
          next.create = stampCreate(model, singletonData(model, next.create, scope), scope);
          next.update = stampUpdate(model, next.update, scope);
        }
        if (
          model === "Business" &&
          ["create", "createMany", "createManyAndReturn"].includes(operation)
        )
          refuse(
            "Businesses are created by the workspace setup flow, not inside another business.",
          );
        if (next.include) next.include = scopeSelection(model, next.include, scope);
        if (next.select) next.select = scopeSelection(model, next.select, scope);
        return query(next as typeof args);
      },
    },
  },
});
