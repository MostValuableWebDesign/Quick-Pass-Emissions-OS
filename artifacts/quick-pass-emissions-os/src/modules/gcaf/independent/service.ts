import { enabled as identityMode } from "../../identity/boundary";
import { recheckBroker } from "../../identity/scope";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { scoped, isolatedRoles } from "@/lib/service-db";
const systemDb = scoped("provider");
import { currentScope } from "@/lib/tenancy/scope";
import { localSettings } from "@/lib/tenancy/runtime";
import { digest } from "@/modules/station/report";
import { verifyGcafStationConnection } from "../provider";
import { createGcafTestProviderTransport } from "../test-provider";
import { syntheticEnabled } from "./boundary";
import { fixtureCustody } from "./custody";
import type { ConnectionView } from "./contract";

// Simulated upstream entitlements are a different source from local claims.
// Only the operator fixture can provision them. Never derive a provider
// response from station or analyzer values in a browser request.
export const entitlements = z
  .array(
    z.object({
      number: z.string().regex(/^GA[0-9]{6}$/),
      analyzer: z.string().regex(/^[A-Z0-9-]{1,32}$/),
    }),
  )
  .max(20);
const input = z
  .object({
    action: z.enum(["connect", "rotate", "revoke", "disconnect", "check"]),
    permitId: z.string().min(1).max(100),
    generation: z.number().int().nonnegative(),
    stations: z.array(z.string().min(1).max(100)).min(1).max(20).optional(),
  })
  .strict();

function deny(): never {
  throw Error("Connection unavailable");
}
type Tx = Prisma.TransactionClient;
type Station = {
  id: string;
  name: string;
  stationHash: string;
  active: boolean;
  registeredNumber: boolean;
  certificatePortal: boolean;
};
export type Context = {
  tx: Tx;
  actorId: string;
  businessId: string;
  stations: Station[];
  activeStationId: string | null;
  membership?: { id: string; revision: number };
};

// The provider broker locks identity and entitlements. All subsequent
// connection reads and writes run under the restricted, transaction-local role.
export async function asBroker<T>(
  actorId: string,
  work: (ctx: Context) => Promise<T>,
): Promise<T> {
  if (!syntheticEnabled()) deny();
  const requested = await currentScope();
  const { businessId } = requested;
  if (
    !requested.owner ||
    requested.source !== "request" ||
    requested.userId !== actorId ||
    businessId === "quick-pass" ||
    requested.environmentIntegrations
  )
    deny();
  const target = new URL(process.env.DATABASE_URL!);
  return systemDb.$transaction(async (tx) => {
    if (isolatedRoles()) {
      if (!requested.membership) deny();
      await tx.$queryRaw`SELECT set_config('qp.service_business',${businessId},true),set_config('qp.subject',${actorId},true),set_config('qp.session',${requested.membership.session ?? ""},true)`;
    }
    const scope =
      requested.membership || identityMode()
        ? await recheckBroker(tx, requested)
        : requested;
    if (scope.membership) {
      const [local] = await tx.$queryRaw<
        { ok: boolean }[]
      >`SELECT current_database()=${target.pathname.slice(1)} AND inet_server_addr()='127.0.0.1'::inet
        AND inet_server_port()=${Number(target.port)} AS ok`;
      if (!local?.ok) deny();
    } else {
      const owner = await tx.$queryRaw`
      SELECT b.id FROM "Business" b JOIN "User" u ON u."businessId"=b.id
      WHERE b.id=${businessId} AND u.id=${actorId} AND u.active AND u.role='OWNER'
        AND NOT b."environmentIntegrations" AND b."ownershipVerifiedAt" IS NOT NULL
        AND current_database()=${target.pathname.slice(1)} AND inet_server_addr()='127.0.0.1'::inet
        AND inet_server_port()=${Number(target.port)}
      FOR UPDATE OF b FOR SHARE OF u`;
      if (!Array.isArray(owner) || owner.length !== 1) deny();
    }
    const stations = await tx.$queryRaw<Station[]>`
      SELECT id,name,"stationHash",active,"registeredNumber","certificatePortal" FROM "Station"
      WHERE "businessId"=${businessId} ORDER BY id FOR SHARE`;
    if (businessId.startsWith("trial-")) {
      const eligible = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM "Station"
        WHERE "businessId"=${businessId} AND public.qp_subscription_access("businessId",id,'seat')`;
      const seats = new Set(eligible.map((s) => s.id));
      for (const site of stations) if (!seats.has(site.id)) site.active = false;
    }
    await tx.$queryRaw`SELECT id FROM "GcafProviderPermit" WHERE "businessId"=${businessId} ORDER BY id FOR SHARE`;
    await tx.$queryRaw`SELECT "stationId" FROM "GcafStationAuthority" WHERE "businessId"=${businessId} ORDER BY "stationId" FOR SHARE`;
    await tx.$queryRaw`SELECT id FROM "GcafManualApproval" WHERE "businessId"=${businessId} ORDER BY id FOR SHARE`;
    await tx.$executeRawUnsafe("SET LOCAL ROLE qp_gcaf");
    for (const setting of localSettings(scope))
      await tx.$executeRawUnsafe(setting);
    if (scope.membership) {
      await tx.$queryRaw`SELECT set_config('qp.membership',${scope.membership.id},true),set_config('qp.revision',${String(scope.membership.revision)},true)`;
    }
    return work({
      membership: scope.membership,
      tx,
      businessId,
      actorId,
      stations,
      activeStationId: scope.activeStationId,
    });
  });
}

const include = {
  authorities: { orderBy: { stationNumber: "asc" } },
  connection: {
    include: {
      versions: {
        where: { retiredAt: null },
        select: {
          generation: true,
          expiresAt: true,
          grants: {
            where: { endedAt: null },
            select: { stationId: true },
            orderBy: { stationId: "asc" },
          },
        },
      },
    },
  },
  events: { take: 8, orderBy: { createdAt: "desc" } },
} satisfies Prisma.GcafProviderPermitInclude;
type Permit = Prisma.GcafProviderPermitGetPayload<{ include: typeof include }>;
function describe(p: Permit, stations: Station[]): ConnectionView {
  const now = new Date();
  const allowed =
    p.provider === "TEST_PROVIDER" &&
    !p.revokedAt &&
    p.approvedAt <= now &&
    p.expiresAt > now;
  const c = p.connection;
  const version = c?.versions[0];
  const assigned = version?.grants.map((g) => g.stationId) ?? [];
  const options = p.authorities.map((a) => {
    const s = stations.find((s) => s.id === a.stationId);
    const eligible = Boolean(
      allowed &&
      !a.revokedAt &&
      a.approvedAt <= now &&
      a.expiresAt > now &&
      s?.active &&
      s.registeredNumber &&
      s.stationHash === digest(a.stationNumber),
    );
    return {
      id: a.stationId,
      name: s?.name ?? "Unavailable station",
      eligible,
      assigned: assigned.includes(a.stationId),
    };
  });
  const connected = c?.status === "ACTIVE";
  let status = c?.status ?? "PENDING";
  if (
    connected &&
    (!allowed ||
      !assigned.length ||
      version?.generation !== c?.generation ||
      assigned.some((id) => !options.some((s) => s.id === id && s.eligible)))
  )
    status = "REVOKED";
  else if (connected && version && version.expiresAt <= now) status = "EXPIRED";
  else if (p.events[0]?.event === "FAILED") status = "NEEDS_ATTENTION";
  return {
    id: p.id,
    generation: c?.generation ?? 0,
    status,
    connected,
    allowed,
    checkedAt: c?.checkedAt.toISOString() ?? null,
    expiresAt: version?.expiresAt.toISOString() ?? null,
    stations: options,
    history: p.events.map((e) => ({
      id: e.id,
      event: e.event,
      at: e.createdAt.toISOString(),
      generation: e.generation,
    })),
  };
}
export function connections(actorId: string) {
  return asBroker(actorId, async ({ tx, businessId, stations }) =>
    (
      await tx.gcafProviderPermit.findMany({
        where: { businessId },
        include,
        orderBy: { id: "asc" },
      })
    ).map((p) => describe(p, stations)),
  );
}

type Command = z.infer<typeof input>;
async function load(ctx: Context, cmd: Command) {
  const { tx, businessId, stations } = ctx;
  const permit = await tx.gcafProviderPermit.findUnique({
    where: { businessId_id: { businessId, id: cmd.permitId } },
    include,
  });
  if (!permit) deny();
  const view = describe(permit, stations);
  if (view.generation !== cmd.generation) deny();
  const old = view.stations.filter((s) => s.assigned).map((s) => s.id);
  const selected = cmd.action === "connect" ? cmd.stations : old;
  if (
    !selected?.length ||
    new Set(selected).size !== selected.length ||
    (cmd.action === "connect") === view.connected ||
    (cmd.action !== "connect" && cmd.stations)
  )
    deny();
  const stop = cmd.action === "disconnect" || cmd.action === "revoke";
  const lost =
    view.connected && (view.status === "EXPIRED" || view.status === "REVOKED");
  if (
    !stop &&
    !lost &&
    selected.some((id) => !view.stations.some((s) => s.id === id && s.eligible))
  )
    deny();
  const assignments = permit.authorities.filter((a) =>
    selected.includes(a.stationId),
  );
  if (assignments.length !== selected.length) deny();
  return {
    view,
    assignments,
    stop,
    lost,
    providerScope: permit.providerScope,
    identity: JSON.stringify([
      permit.approvedAt,
      permit.expiresAt,
      permit.providerScope,
      assignments,
    ]),
  };
}

async function audit(
  ctx: Context,
  permitId: string,
  generation: number,
  event: string,
) {
  const { tx, businessId, actorId } = ctx;
  await tx.gcafConnectionEvent.create({
    data: { businessId, actorId, permitId, generation, event },
  });
}
async function retire(
  ctx: Context,
  permitId: string,
  generation: number,
  now: Date,
) {
  const where = { businessId: ctx.businessId, permitId, generation };
  await ctx.tx.gcafStationGrant.updateMany({
    where: { ...where, endedAt: null },
    data: { endedAt: now },
  });
  const retired = await ctx.tx.gcafCredentialVersion.updateMany({
    where: { ...where, retiredAt: null },
    data: { retiredAt: now },
  });
  if (retired.count !== 1) deny();
}

export async function manageConnection(actorId: string, request: unknown) {
  const cmd = input.parse(request);
  const { permitId, action, generation } = cmd;
  const first = await asBroker(actorId, async (ctx) => {
    const { tx, businessId } = ctx;
    const current = await load(ctx, cmd);
    const where = { businessId_permitId: { businessId, permitId } };
    if (current.stop || current.lost) {
      const status = current.lost
        ? current.view.status
        : action === "disconnect"
          ? "DISCONNECTED"
          : "REVOKED";
      const now = new Date();
      await retire(ctx, permitId, generation, now);
      await tx.gcafConnection.update({
        where,
        data: { generation: generation + 1, status, checkedAt: now },
      });
      await audit(ctx, permitId, generation + 1, status);
      return { finished: true as const, event: status };
    }
    const binding = {
      businessId,
      permitId,
      generation: action === "check" ? generation : generation + 1,
    };
    const sealed =
      action === "check"
        ? await tx.gcafCredentialVersion.findFirstOrThrow({
            where: { ...binding, retiredAt: null },
            select: { envelope: true, keyVersion: true },
          })
        : fixtureCustody.issue(binding);
    return { finished: false as const, binding, sealed, ...current };
  });
  if (first.finished) return first.event;

  // No DB lock during verification. A new synthetic transport and cookie jar
  // per station and attempt. Provider messages and labels never cross the broker.
  let verified = false;
  try {
    verified = await fixtureCustody.use(
      first.binding,
      first.sealed,
      async (secret) => {
        const returned = entitlements.parse(first.providerScope);
        for (const { stationNumber, analyzer } of first.assignments) {
          const matches = returned.filter((s) => s.number === stationNumber);
          if (matches.length !== 1) return false;
          const result = await verifyGcafStationConnection({
            ...secret,
            stationNumber,
            analyzer,
            transport: createGcafTestProviderTransport({
              stationNumber: matches[0].number,
              analyzer: matches[0].analyzer,
              stationName: "Synthetic",
              attemptScopeKey: randomUUID(),
              scenario: "success",
            }),
          });
          if (
            !result.ok ||
            result.verified.stationNumber !== stationNumber ||
            result.verified.analyzer !== analyzer
          )
            return false;
        }
        return true;
      },
    );
  } catch {
    verified = false;
  }

  return asBroker(actorId, async (ctx) => {
    const { tx, businessId } = ctx;
    const fresh = await load(ctx, cmd);
    if (
      fresh.lost ||
      businessId !== first.binding.businessId ||
      fresh.identity !== first.identity
    )
      deny();
    if (!verified) {
      if (fresh.view.connected)
        await tx.gcafConnection.update({
          where: { businessId_permitId: { businessId, permitId } },
          data: { checkedAt: new Date() },
        });
      await audit(ctx, permitId, generation, "FAILED");
      return "FAILED";
    }
    const now = new Date();
    const key = { businessId, permitId };
    const where = { businessId_permitId: key };
    if (action === "check") {
      await tx.gcafConnection.update({ where, data: { checkedAt: now } });
      await audit(ctx, permitId, generation, "VERIFIED");
      return "VERIFIED";
    }
    if (fresh.view.connected) await retire(ctx, permitId, generation, now);
    const next = {
      generation: generation + 1,
      status: "ACTIVE",
      checkedAt: now,
    };
    await tx.gcafConnection.upsert({
      where,
      create: { ...key, ...next },
      update: next,
    });
    await tx.gcafCredentialVersion.create({
      data: {
        ...first.binding,
        ...first.sealed,
        expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
      },
    });
    await tx.gcafStationGrant.createMany({
      data: first.assignments.map((a) => ({
        ...first.binding,
        stationId: a.stationId,
      })),
    });
    const event =
      action === "rotate"
        ? "ROTATED"
        : generation
          ? "RECONNECTED"
          : "ACTIVATED";
    await audit(ctx, permitId, next.generation, event);
    return event;
  });
}
