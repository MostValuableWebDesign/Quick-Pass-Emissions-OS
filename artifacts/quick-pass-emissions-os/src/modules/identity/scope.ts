import type { AccessMember, Prisma } from "@prisma/client";
import { scoped } from "@/lib/service-db";
const systemDb = scoped("queue");
import { TenantScopeError, type TenantScope } from "@/lib/tenancy/context";
import { operationsEnabled, enabled, requireAccess as check } from "./boundary";

export type Tx = Prisma.TransactionClient;
export const optionalRights = [
  "payroll",
  "finance",
  "billing",
  "staff",
  "export",
] as const;
export type Domain =
  | (typeof optionalRights)[number]
  | "emissions"
  | "certificates"
  | "members"
  | "settings"
  | "integrations"
  | "activity"
  | "private"
  | "personal"
  | "marketing";
export function allows(
  member: Pick<AccessMember, "role" | "rights"> & {
    authority?: { actions: string[] } | null;
  },
  domain: Domain,
) {
  if (!["OWNER", "MANAGER", "STATION"].includes(member.role)) return false;
  if (domain === "emissions" || domain === "certificates") return true;
  if (member.role === "OWNER") return true;
  if (domain === "personal" || domain === "private")
    return operationsEnabled() && member.role === "MANAGER";
  if (domain === "marketing")
    return (
      member.role === "MANAGER" &&
      !!member.authority?.actions.includes("marketing")
    );
  return (
    member.role === "MANAGER" &&
    optionalRights.some((r) => r === domain && member.rights.includes(r))
  );
}
export async function event(
  tx: Tx,
  m: AccessMember,
  action: string,
  resource?: string,
) {
  await tx.accessEvent.create({
    data: {
      actorId: m.id,
      businessId: m.businessId,
      revision: m.revision,
      action,
      resource,
    },
  });
}

// Order membership writers by business. Re-read after the lock, including
// credential and grant changes. The caller must never supply role flags.
export async function resolve(
  tx: Tx,
  actor: string,
  id: string,
  stationId: string,
  revision?: number,
  write = false,
) {
  check(enabled());
  const first = await tx.accessMember.findFirstOrThrow({
    where: { id, subject: actor },
    select: { businessId: true },
  });
  if (write)
    await tx.$queryRaw`SELECT id FROM "Business" WHERE id=${first.businessId} FOR UPDATE`;
  else
    await tx.$queryRaw`SELECT id FROM "Business" WHERE id=${first.businessId} FOR SHARE`;
  await tx.$queryRaw`SELECT id FROM "AccessMember" WHERE id=${id} FOR SHARE`;
  await tx.$queryRaw`SELECT id FROM "Station" WHERE id=${stationId} AND "businessId"=${first.businessId} FOR SHARE`;
  const m = await tx.accessMember.findFirstOrThrow({
    where: { id, subject: actor, state: "ACTIVE", revision },
    include: {
      business: true,
      authority: true,
      identity: {
        select: {
          userId: true,
          platform: true,
          verifiedAt: true,
          verifiedEmail: true,
          confirmedAt: true,
          user: {
            select: {
              active: true,
              role: true,
              email: true,
              businessId: true,
              name: true,
            },
          },
        },
      },
      grants: true,
    },
  });
  const [life] = await tx.$queryRaw<
    { open: boolean }[]
  >`SELECT public.qp_workspace_open(${m.businessId}) AS open`;
  check(life?.open);
  if (m.businessId.startsWith("trial-")) {
    const [seat] = await tx.$queryRaw<
      { ok: boolean }[]
    >`SELECT public.qp_subscription_access(${m.businessId},${stationId},'seat') AS ok`;
    check(seat?.ok);
  }
  const user = m.identity.user;
  check(!m.authority?.expiresAt || m.authority.expiresAt > new Date());
  check(
    !m.identity.platform &&
      user.active &&
      ["ADMIN", "OWNER"].includes(user.role) &&
      m.identity.verifiedAt &&
      m.identity.verifiedEmail === user.email &&
      m.identity.confirmedAt &&
      m.business.ownershipVerifiedAt,
  );
  const station = await tx.station.findFirstOrThrow({
    where: { id: stationId, businessId: m.businessId, active: true },
  });
  check(
    m.role !== "STATION" || m.grants.some((g) => g.stationId === stationId),
  );
  const scope: TenantScope = {
    businessId: m.businessId,
    businessName: m.business.name,
    userId: actor,
    owner: m.role === "OWNER",
    restrictedStations: true,
    stationHashes: [station.stationHash],
    businessStationHashes: [station.stationHash],
    activeStationHash: station.stationHash,
    activeStationId: stationId,
    environmentIntegrations: false,
    certificateAccess: station.certificatePortal,
    businessWideAccess: false,
    source: "request",
    membership: { id: m.id, revision: m.revision },
  };
  return { m, station, scope };
}

type Principal = {
  businessId: string;
  stationId: string;
  actorId: string;
  id?: string;
  kind: string;
};
export function bindingKey(p: Pick<Principal, "id" | "kind">) {
  return p.id ? "job:" + p.id : "schedule:" + p.kind;
}
export async function workerScope(p: Principal) {
  const { businessId, stationId, actorId } = p;
  const key = bindingKey(p);
  const read = (tx: Tx) =>
    tx.accessBinding.findUnique({
      where: { businessId_stationId_key: { businessId, stationId, key } },
    });
  const bound = operationsEnabled()
    ? await systemDb.$transaction(async (tx) => {
        await tx.$executeRawUnsafe("SET LOCAL ROLE qp_dispatch");
        return read(tx);
      })
    : await read(systemDb);
  if (!bound && !enabled()) return null;
  if (!bound || !enabled()) throw new TenantScopeError();
  return {
    businessId,
    businessName: "",
    userId: actorId,
    owner: true,
    restrictedStations: true,
    stationHashes: [],
    businessStationHashes: [],
    activeStationHash: null,
    activeStationId: stationId,
    environmentIntegrations: false,
    certificateAccess: false,
    businessWideAccess: false,
    source: "request",
    membership: { id: bound.memberId, revision: bound.revision, binding: key },
  } satisfies TenantScope;
}
// Called in every Phase 3 transaction, including the commit after provider I/O.
export async function recheckBroker(tx: Tx, requested: TenantScope) {
  const claim = requested.membership;
  if (!enabled() || !claim || !requested.userId || !requested.activeStationId)
    throw new TenantScopeError();
  try {
    if (claim.session) {
      const ok = await tx.$queryRaw<
        unknown[]
      >`SELECT s.id FROM "Session" s JOIN "AccessLogin" a ON a."sessionId"=s.id
 WHERE s.id=${claim.session} AND s."userId"=${requested.userId} AND a.nonce=${claim.nonce}
 AND a."memberId"=${claim.id} AND a.revision=${claim.revision} AND a."stationId"=${requested.activeStationId}
 AND s."expiresAt">clock_timestamp() AT TIME ZONE 'UTC' AND s."createdAt">(clock_timestamp() AT TIME ZONE 'UTC')-interval '12 hours' FOR SHARE OF s,a`;
      check(ok.length === 1);
    } else {
      check(claim.binding);
      check(
        await tx.accessBinding.findFirst({
          where: {
            businessId: requested.businessId,
            stationId: requested.activeStationId,
            key: claim.binding,
            memberId: claim.id,
            revision: claim.revision,
          },
        }),
      );
    }
    const { scope, m } = await resolve(
      tx,
      requested.userId,
      claim.id,
      requested.activeStationId,
      claim.revision,
      true,
    );
    check(
      scope.owner &&
        m.businessId === requested.businessId &&
        !m.business.environmentIntegrations &&
        m.businessId !== "quick-pass",
    );
    return { ...scope, membership: claim };
  } catch {
    throw new TenantScopeError();
  }
}
