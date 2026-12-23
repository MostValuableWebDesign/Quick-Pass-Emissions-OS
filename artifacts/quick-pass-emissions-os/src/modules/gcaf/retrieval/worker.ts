import { operationsEnabled } from "../../identity/boundary";
import { workerScope } from "../../identity/scope";
import type { GcafWork, Prisma } from "@prisma/client";
import { randomInt } from "node:crypto";
import { scoped } from "@/lib/service-db";
const systemDb = scoped("queue");
import { memberScope } from "@/lib/tenancy/scope";
import { runInScope, TenantScopeError } from "@/lib/tenancy/context";
import { syntheticEnabled } from "../independent/boundary";
import { asBroker, type Context } from "../independent/service";
import { ensure, permission, grant, Unavailable, record } from "./access";
import { dailyCommand, enqueue, nextDaily, QueueFull } from "./jobs";
import { retrieve, RetryLater } from "./provider";
import { savePage } from "./evidence";

type Lane = "daily" | "history";
const budget = 4;
async function local(tx: Prisma.TransactionClient) {
  ensure(syntheticEnabled());
  const target = new URL(process.env.DATABASE_URL!);
  const [row] = await tx.$queryRaw<
    { ok: boolean }[]
  >`SELECT current_database()=${target.pathname.slice(1)}
 AND inet_server_addr()='127.0.0.1'::inet AND inet_server_port()=${Number(target.port)} AS ok`;
  ensure(row?.ok);
  if (operationsEnabled())
    await tx.$executeRawUnsafe("SET LOCAL ROLE qp_dispatch");
}

// Trusted fixture dispatcher touches only queue metadata. Never share its
// processes, locks or budget with the managed station's scheduler.
export async function claim(lane: Lane) {
  ensure(syntheticEnabled());
  return systemDb.$transaction(async (tx) => {
    await local(tx);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(67003899)`;
    const [candidate] = await tx.$queryRaw<
      { id: string; businessId: string; stationId: string; attempt: number }[]
    >`
 WITH turns AS (
 SELECT "businessId", "stationId",max("lastTurn") AS station,
 max(max("lastTurn")) OVER (PARTITION BY "businessId") AS tenant
 FROM "GcafWork" GROUP BY "businessId","stationId")
 SELECT w.id,w."businessId",w."stationId",w.attempt FROM "GcafWork" w
 JOIN turns t USING ("businessId","stationId")
 WHERE w."businessId"<>'quick-pass'
 AND (w.kind IN ('HISTORY','MANUAL'))=${lane === "history"}
 AND ((w.state IN ('READY','RETRY') AND w."readyAt"<=(clock_timestamp() AT TIME ZONE 'UTC'))
      OR (w.state='RUNNING' AND w."leaseUntil"<=(clock_timestamp() AT TIME ZONE 'UTC')))
 AND NOT EXISTS(SELECT FROM "GcafWork" x WHERE x."businessId"=w."businessId"
   AND x.state='RUNNING' AND x."leaseUntil">(clock_timestamp() AT TIME ZONE 'UTC')
   AND (x.kind IN ('HISTORY','MANUAL'))=${lane === "history"})
 AND (SELECT count(*) FROM "GcafWork" x WHERE x.state='RUNNING' AND x."leaseUntil">(clock_timestamp() AT TIME ZONE 'UTC')
   AND (x.kind IN ('HISTORY','MANUAL'))=${lane === "history"})<3
 AND (w.kind='MANUAL' OR (
   NOT EXISTS(SELECT FROM "GcafWork" x WHERE x.kind<>'MANUAL' AND
    ((x."businessId"=w."businessId" AND x."lastTurn">(clock_timestamp() AT TIME ZONE 'UTC')-interval '1 second')
     OR (x.cooldown>(clock_timestamp() AT TIME ZONE 'UTC') AND (x."businessId"=w."businessId" OR x."providerWide"))))
   AND (SELECT count(*) FROM "GcafWork" x WHERE x.kind<>'MANUAL'
     AND x."lastTurn">(clock_timestamp() AT TIME ZONE 'UTC')-interval '1 second')<6))
 ORDER BY t.tenant NULLS FIRST,t.station NULLS FIRST,w."lastTurn" NULLS FIRST,w."createdAt",w.id
 LIMIT 1 FOR UPDATE OF w SKIP LOCKED`;
    if (!candidate) return null;
    const { attempt, ...key } = candidate;
    const exhausted = attempt >= budget;
    const now = new Date();
    const job = await tx.gcafWork.update({
      where: key,
      data: {
        lastTurn: now,
        epoch: { increment: 1 },
        attempt: { increment: 1 },
        state: exhausted ? "REVIEW" : "RUNNING",
        reason: exhausted ? "INTERRUPTED" : null,
        leaseUntil: exhausted ? null : new Date(now.getTime() + 30000),
      },
    });
    await tx.gcafWorkEvent.create({
      data: {
        businessId: job.businessId,
        stationId: job.stationId,
        jobId: job.id,
        actorId: job.actorId,
        state: job.state,
        reason: job.reason,
        cursor: job.cursor,
      },
    });
    return exhausted ? null : job;
  });
}
type Principal = Pick<
  GcafWork,
  "businessId" | "actorId" | "stationId" | "kind"
> & { id?: string };
async function owner<T>(
  principal: Principal,
  work: (ctx: Context) => Promise<T>,
) {
  const { businessId, actorId, stationId } = principal;
  const scope =
    (await workerScope(principal)) ?? (await memberScope(actorId, stationId));
  ensure(
    scope.owner &&
      scope.businessId === businessId &&
      scope.activeStationId === stationId,
  );
  return runInScope(scope, () => asBroker(actorId, work));
}
function fence(job: GcafWork) {
  const { id, businessId, stationId, actorId, cursor, epoch } = job;
  return {
    id,
    businessId,
    stationId,
    actorId,
    cursor,
    epoch,
    state: "RUNNING",
    leaseUntil: { gt: new Date() },
  };
}
async function checked<T>(
  job: GcafWork,
  work: (
    ctx: Context,
    access: Awaited<ReturnType<typeof permission>>,
    current: GcafWork,
  ) => Promise<T>,
) {
  return owner(job, async (ctx) => {
    const current = await ctx.tx.gcafWork.findFirst({ where: fence(job) });
    ensure(
      current &&
        current.permitId === job.permitId &&
        current.generation === job.generation,
    );
    return work(ctx, await permission(ctx, current), current);
  });
}
async function failed(job: GcafWork, error: unknown) {
  const revoked =
    error instanceof Unavailable || error instanceof TenantScopeError;
  const limited = error instanceof RetryLater;
  const again = job.attempt < budget;
  const state = revoked ? "STOPPED" : again ? "RETRY" : "REVIEW";
  const reason = revoked
    ? "ACCESS_ENDED"
    : limited
      ? error.providerWide
        ? "PROVIDER_LIMIT"
        : "ACCOUNT_LIMIT"
      : "INTERRUPTED";
  const delay =
    Math.max(
      1000 * 2 ** job.attempt,
      limited && Number.isFinite(error.delay) ? error.delay : 0,
    ) + randomInt(250);
  const readyAt = new Date(Date.now() + delay);
  return systemDb.$transaction(async (tx) => {
    await local(tx);
    const changed = await tx.gcafWork.updateMany({
      where: fence(job),
      data: {
        state,
        reason,
        readyAt,
        leaseUntil: null,
        // Retrying or disabling a schedule can change its display reason.
        // Only the dispatcher controls the duration and scope of a pause.
        cooldown: limited ? readyAt : null,
        providerWide: limited && error.providerWide,
      },
    });
    if (!changed.count) return "STALE";
    await tx.gcafWorkEvent.create({
      data: {
        businessId: job.businessId,
        stationId: job.stationId,
        jobId: job.id,
        actorId: job.actorId,
        state,
        reason,
        cursor: job.cursor,
      },
    });
    return state;
  });
}
export async function processClaim(job: GcafWork) {
  ensure(syntheticEnabled());
  try {
    const { access, current } = await checked(
      job,
      async (_, access, current) => ({ access, current }),
    );
    const signal = AbortSignal.timeout(15000);
    const page = access
      ? await Promise.race([
          retrieve(current, access, signal, async () => {
            await checked(job, async (_, fresh) => {
              ensure(
                fresh &&
                  fresh.version.permitId === access.version.permitId &&
                  fresh.version.generation === access.version.generation &&
                  fresh.number === access.number &&
                  fresh.analyzer === access.analyzer,
              );
            });
          }),
          new Promise<never>((_, reject) =>
            signal.addEventListener(
              "abort",
              () => reject(new Error("timeout")),
              { once: true },
            ),
          ),
        ])
      : null;
    return await checked(job, async (ctx, fresh, currentJob) => {
      ensure(
        fresh?.number === access?.number &&
          fresh?.analyzer === access?.analyzer,
      );
      const counts = await savePage(ctx, currentJob, page);
      const cursor = job.cursor + 1;
      const state =
        cursor < currentJob.steps
          ? "READY"
          : counts.partial || currentJob.held > 0
            ? "PARTIAL"
            : "DONE";
      // A stale lease causes the whole evidence transaction to roll back.
      const next = await ctx.tx.gcafWork.update({
        where: fence(job),
        data: {
          cursor,
          state,
          attempt: 0,
          leaseUntil: null,
          reason: null,
          readyAt: new Date(),
          accepted: { increment: counts.accepted },
          duplicates: { increment: counts.duplicates },
          held: { increment: counts.held },
          review: counts.review,
        },
      });
      await record(ctx, next);
      return state;
    });
  } catch (error) {
    return failed(job, error);
  }
}
export async function workerStep(lane: Lane) {
  const job = await claim(lane);
  return job ? processClaim(job) : "IDLE";
}

// A single bounded catch-up occurrence per station, even after a long outage.
export async function dispatchDue() {
  ensure(syntheticEnabled());
  const schedules = await systemDb.$transaction(async (tx) => {
    await local(tx);
    return tx.gcafSchedule.findMany({
      where: { enabled: true, nextAt: { lte: new Date() } },
      orderBy: { nextAt: "asc" },
      take: 12,
    });
  });
  for (const schedule of schedules) {
    const { businessId, stationId, kind, changedAt, nextAt } = schedule;
    const match = {
      businessId,
      stationId,
      kind,
      changedAt,
      nextAt,
      enabled: true,
    };
    try {
      await owner(schedule, async (ctx) => {
        if (!(await ctx.tx.gcafSchedule.findFirst({ where: match }))) return;
        const { version } = await grant(ctx, stationId, kind);
        ensure(
          version.permitId === schedule.permitId &&
            version.generation === schedule.generation,
        );
        const now = new Date();
        await enqueue(ctx, dailyCommand(stationId, kind, now), true);
        await ctx.tx.gcafSchedule.updateMany({
          where: match,
          data: { nextAt: nextDaily(now), status: "QUEUED" },
        });
      });
    } catch (error) {
      if (error instanceof QueueFull) {
        await systemDb.$transaction(async (tx) => {
          await local(tx);
          return tx.gcafSchedule.updateMany({
            where: match,
            data: { nextAt: new Date(Date.now() + 60000), status: "DEFERRED" },
          });
        });
        continue;
      }
      if (!(error instanceof Unavailable || error instanceof TenantScopeError))
        throw error;
      await systemDb.$transaction(async (tx) => {
        await local(tx);
        return tx.gcafSchedule.updateMany({
          where: match,
          data: { enabled: false, status: "SUSPENDED" },
        });
      });
    }
  }
}
