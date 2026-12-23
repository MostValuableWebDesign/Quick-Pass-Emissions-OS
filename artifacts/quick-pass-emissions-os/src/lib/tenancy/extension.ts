import { subscriptionModels } from "../../modules/subscription/register";
import { onboardingModels } from "../../modules/onboarding/register";
import { configurationModels } from "../../modules/configuration/register";
import { currentOperation } from "./operation";
import { identityModels } from "../../modules/identity/boundary";
import { connectionModels } from "../../modules/gcaf/independent/boundary";
import { Prisma } from "@prisma/client";
import { testTenantScope, TenantScopeError, type TenantScope } from "./context";
import { BUSINESS_WIDE_DENIED, CERTIFICATE_DENIED, currentScope, ownsConnections } from "./scope";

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
const protectedModels = [...connectionModels, ...identityModels, ...configurationModels, ...onboardingModels, ...subscriptionModels];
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
  "ManagerFinancialEvidence",
  "ManagerBankPolicy",
  "DailyEmission",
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
  if (protectedModels.includes(model)) refuse("Use the isolated GCAF broker or identity service.");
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
  GoogleBusinessConnection: "business",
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

// Walk Prisma operations and relations only. Never interpret business JSON,
// file bytes or scalar evidence as a query on the credential register.
const operators = new Set([
  "where", "include", "select", "_count", "orderBy", "having", "AND", "OR", "NOT",
  "some", "every", "none", "is", "isNot", "data", "create", "update", "upsert",
  "connect", "connectOrCreate", "disconnect", "set", "delete", "deleteMany", "updateMany",
]);
function brokerRelation(model: string, args: unknown): boolean {
  if (Array.isArray(args)) return args.some((a) => brokerRelation(model, a));
  if (!isObject(args)) return false;
  const fields = relations(model);
  return Object.entries(args).some(([key, value]) => {
    const field = fields.get(key);
    if (field) return protectedModels.includes(field.type) || brokerRelation(field.type, value);
    return operators.has(key) && brokerRelation(model, value);
  });
}

export function scopeWhere(model: string, scope: TenantScope): Json | null {
  if (model === "Business") return { id: scope.businessId };
  const businessId = scope.businessId;
  const restricted = scope.restrictedStations;
  const granted = {
    businessId,
    ...(restricted ? { stationHash: { in: scope.stationHashes } } : {}),
  };
  if (model === "Session" || model === "Account") return { user: { businessId } };
  if (model === "Station") return granted;
  if (model === "UserStationAccess") return { user: { businessId }, station: granted };
  if (!tenantModels.has(model)) return null;
  const where: Json = { businessId };
  const active = scope.activeStationHash ?? NO_STATION;
  // Legacy unit fixtures supply an environment station without registering a Station.
  // Every verified member, token and job uses an explicit allowlist.
  const hash =
    scope === testTenantScope()
      ? { OR: [{ stationHash: active }, { stationHash: { notIn: scope.businessStationHashes } }] }
      : { stationHash: { in: scope.activeStationHash ? [scope.activeStationHash] : [] } };
  // Payroll counts are business-wide. Reconcile employees across every
  // station, even when the operator last viewed just one station.
  if (
    model === "StationReconciliation" &&
    currentOperation()?.domain === "payroll" &&
    scope.businessWideAccess
  ) return where;
  if (STATION_MODELS[model] === "hash") return { ...where, ...hash };
  if (model === "InspectionHistoryJob" && scope !== testTenantScope())
    return {
      ...where,
      stationHashes: { equals: scope.activeStationHash ? [active] : [NO_STATION] },
    };
  if (model === "InspectionHistoryRow") return { ...where, window: hash };
  if (model === "InspectionHistoryDecision") return { ...where, row: { window: hash } };
  if (model === "CertificationRenewalHistory")
    return { ...where, OR: [{ stationAuthorizationId: null }, { stationAuthorization: hash }] };
  if (
    [
      "AnalyticsStationGrant",
      "GoogleBusinessLocation",
      "AnalyticsAction",
      "MarketingAttribution",
    ].includes(model)
  )
    return { ...where, station: hash };
  if (model === "GoogleBusinessSync" || model === "GoogleBusinessCache")
    return { ...where, location: { station: hash } };
  if (model === "AuditLog") {
    if (!scope.certificateAccess) Object.assign(where, NO_CERTIFICATE_AUDIT);
    if (restricted) {
      where.entityId = { notIn: scope.businessStationHashes.filter((h) => h !== active) };
      where.OR = [
        { entityId: active },
        { actorId: scope.userId },
        ...(scope.certificateAccess ? [{ action: { startsWith: CERTIFICATE_AUDIT_PREFIX } }] : []),
      ];
    }
  }
  if (restricted) {
    const campaign = { stationHashes: { equals: [active] } };
    if (model === "MarketingCampaign" || model === "MarketingPromo")
      return { ...where, ...campaign };
    if (["MarketingExpense", "MarketingObservation", "MarketingRedemption"].includes(model))
      return { ...where, ...hash };
    if (model === "MarketingAction" || model === "MarketingMaterial") return { ...where, campaign };
    const equipment = { OR: [{ stationId: null }, { stationId: scope.activeStationId }] };
    const linked = { OR: [{ equipmentId: null }, { equipment }] };
    if (model === "Equipment") return { ...where, ...equipment };
    if (
      ["MaintenanceTicket", "MaintenancePlan", "DowntimeEvent", "SupportAssociation"].includes(
        model,
      )
    )
      return { ...where, ...linked };
    if (model === "MaintenanceEvent") return { ...where, ticket: linked };
    if (model === "SupportContactHistory")
      return { ...where, AND: [linked, { OR: [{ ticketId: null }, { ticket: linked }] }] };
    if (model === "Notification")
      return { ...where, OR: [{ maintenance: null }, { maintenance: linked }] };
  }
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
  if (
    model === "Equipment" &&
    scope.restrictedStations &&
    creating &&
    data.stationId === undefined
  ) {
    if (!scope.activeStationId) refuse("Choose an authorized station first.");
    data.stationId = scope.activeStationId;
  }
  if (
    model === "Equipment" &&
    scope.restrictedStations &&
    (data.station !== undefined ||
      (data.stationId !== undefined && (data.stationId !== scope.activeStationId || !creating)))
  )
    refuse("Station assignment requires an owner.");
  if (
    model === "StationGcafConnection" &&
    data.stationId !== undefined &&
    data.stationId !== scope.activeStationId
  )
    refuse("Station credential binding mismatch.");
  if (scope.restrictedStations && model.startsWith("Marketing")) {
    if (
      data.stationHashes !== undefined &&
      (!Array.isArray(data.stationHashes) ||
        data.stationHashes.length !== 1 ||
        data.stationHashes[0] !== scope.activeStationHash)
    )
      refuse("Choose the authorized station.");
    if (data.stationHash !== undefined && data.stationHash !== scope.activeStationHash)
      refuse("Choose the authorized station.");
  }
  const kind = STATION_MODELS[model];
  if (!kind) return;
  if (kind === "hash") {
    if (data.stationHash === undefined) {
      if (!creating) return;
      if (!scope.activeStationHash) refuse("Choose an authorized station first.");
      data.stationHash = scope.activeStationHash;
    } else if (
      data.stationHash !== scope.activeStationHash &&
      (scope !== testTenantScope() ||
        scope.businessStationHashes.includes(data.stationHash as string))
    )
      refuse("That station is outside your authorized station.");
  } else if (data.stationHashes !== undefined) {
    const hashes = isObject(data.stationHashes)
      ? list((data.stationHashes as Json).set as string[])
      : list(data.stationHashes as string[]);
    if (
      scope !== testTenantScope() &&
      (!scope.activeStationHash || hashes.length !== 1 || hashes[0] !== scope.activeStationHash)
    )
      refuse("That station is outside your authorized stations.");
  }
}

function protectIdentity(model: string, data: Json, scope: TenantScope, creating: boolean) {
  if (
    model === "Business" &&
    (creating ||
      ["id", "ownershipVerifiedAt", "environmentIntegrations", "stations"].some((k) => k in data))
  )
    refuse("Workspace identity and connections cannot be changed.");
  if (model === "Station") {
    if (
      !scope.owner ||
      "id" in data ||
      (creating
        ? data.registeredNumber !== false ||
          !/^provisional:[a-f0-9]{64}$/.test(String(data.stationHash))
        : "stationHash" in data || "registeredNumber" in data)
    )
      refuse("Station registration requires independent verification.");
  }
  if (
    model === "User" &&
    scope.source === "request" &&
    !scope.owner &&
    ("allStations" in data ||
      "businessWideAccess" in data ||
      ("role" in data && (!creating || data.role === "OWNER" || data.role === "ADMIN")))
  )
    refuse("Only owners can change management privileges.");
  if (model === "UserStationAccess") {
    if (!scope.owner) refuse("Only owners can change station access.");
    if (!creating || typeof data.userId !== "string" || typeof data.stationId !== "string")
      refuse("Grant one member and station at a time.");
  }
  if (
    (model === "StationGcafConnection" || model === "AnalyticsStationGrant") &&
    scope.source === "request" &&
    !scope.owner
  )
    refuse("Only owners can administer station connections.");
  if (model === "AuditLog") refuseCertificateAudit(data, scope);
}
function stampCreate(model: string, data: unknown, scope: TenantScope, unchecked = false): unknown {
  if (!isObject(data)) return data;
  const out: Json = { ...data };
  protectIdentity(model, out, scope, true);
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
  protectIdentity(model, out, scope, false);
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
    if (
      ["Station", "UserStationAccess", "Business", "Session", "Account"].includes(target) ||
      (scope.restrictedStations && ("set" in op || op.delete === true || op.disconnect === true))
    )
      refuse("Use an authorized direct operation to change this relationship.");
    if (op.deleteMany !== undefined)
      op.deleteMany = list(op.deleteMany).map((w) => withScope(target, w, scope));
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
          ? {
              ...u,
              where: withScope(target, u.where, scope),
              data: stampUpdate(target, u.data, scope),
            }
          : isObject(u.data) && Object.keys(u).every((k) => k === "data" || k === "where")
            ? {
                ...u,
                where: withScope(target, u.where, scope),
                data: stampUpdate(target, u.data, scope),
              }
            : stampUpdate(target, u, scope),
      );
      op.update = Array.isArray(op.update) ? items : items[0];
    }
    if (op.updateMany !== undefined)
      op.updateMany = list(op.updateMany as Json | Json[]).map((u) => ({
        ...u,
        where: withScope(target, u.where, scope),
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
    if (key === "_count" && value) {
      const selected =
        isObject(value) && isObject(value.select)
          ? value.select
          : Object.fromEntries(
              [...rel].filter(([, f]) => f.isList && !protectedModels.includes(f.type)).map(([k]) => [k, true]),
            );
      out[key] = { select: scopeSelection(model, selected, scope) };
      continue;
    }
    const field = rel.get(key);
    if (!field || value === false) continue;
    const target = field.type;
    requireBusinessWide(target, scope);
    const hidden = hidesCertificates(target, scope);
    // A single related certificate record cannot be filtered away; refuse instead.
    if (hidden && !field.isList) refuse(CERTIFICATE_DENIED);
    if (target === "Session" || target === "Account")
      refuse("Authentication records require the identity service.");
    const stationLevel = Boolean(scopeWhere(target, scope));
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

export const tenancyExtension = tenantQueries(false);
export const operationalExtension = tenantQueries(true);
function tenantQueries(conditional: boolean) {
  return Prisma.defineExtension({
    name: "business-workspace-isolation",
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          if (conditional && !currentOperation()) return query(args);
          // Relation filters can disclose existence even without selecting the row.
          if (protectedModels.includes(model) || brokerRelation(model, args)) refuse("Use the isolated GCAF broker or identity service.");
          if (model === "Account" || model === "Session") {
            const scope = await currentScope();
            const next = { ...(args as Json) };
            // Personnel operations need activation status and session revocation only.
            if (operation === "count" || (operation === "deleteMany" && model === "Session")) {
              next.where = withScope(model, next.where, scope);
              return query(next as typeof args);
            }
            if (
              model === "Account" &&
              operation === "create" &&
              scope.source === "token" &&
              isObject(next.data)
            ) {
              const { userId, providerId, accountId, password, id } = next.data;
              if (typeof userId !== "string" || userId !== accountId || providerId !== "credential")
                refuse("Invalid credential binding.");
              return query({
                data: {
                  id,
                  accountId,
                  providerId,
                  password,
                  user: { connect: { id: userId, businessId: scope.businessId } },
                },
                select: { id: true },
              } as typeof args);
            }
            refuse("Authentication records require the identity service.");
          }
          if (model === "Verification")
            refuse("Authentication records require the identity service.");
          if (model === "SharedGcafCredential") {
            const scope = await currentScope();
            if (
              !ownsConnections(scope) ||
              (!reads.has(operation) && scope.source === "request" && !scope.owner)
            )
              refuse("Managed connection access denied.");
          }
          if (!tenantModels.has(model) && model !== "Business" && model !== "UserStationAccess")
            return query(args);
          const scope = await currentScope();
          if ((model === "Business" || model === "Station") && operation.startsWith("delete"))
            refuse("Workspace identities cannot be deleted.");
          if (model === "UserStationAccess" && !reads.has(operation)) {
            if (!scope.owner) refuse("Only owners can change station access.");
            if (operation === "create" && "data" in args && isObject(args.data)) {
              protectIdentity(model, args.data, scope, true);
              const { userId, stationId } = args.data;
              const { businessId } = scope;
              // Checked connects verify both parents in the same transaction, including
              // users created moments earlier by the invitation workflow.
              return query({
                data: {
                  user: { connect: { id: userId, businessId, role: "ADMIN" } },
                  station: { connect: { id: stationId, businessId, active: true } },
                },
              } as typeof args);
            }
            if (operation !== "delete" && operation !== "deleteMany")
              refuse("Revoke and recreate grants explicitly.");
          }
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
}
