import { z } from "zod";
import type { GcafWork } from "@prisma/client";
import { digest } from "../../station/report";
import { entitlements, type Context } from "../independent/service";

export const kind = z.enum(["PERFORMANCE", "HISTORY", "CERTIFICATES"]);
export const scheduleKind = z.enum(["PERFORMANCE", "CERTIFICATES"]);
export class Unavailable extends Error {}
export function ensure(test: unknown): asserts test {
  if (!test) throw new Unavailable("Station access unavailable");
}
export function station(ctx: Context, id: string) {
  ensure(!ctx.membership || ctx.activeStationId === id);
  const s = ctx.stations.find((s) => s.id === id);
  ensure(s?.active && s.registeredNumber);
  return s;
}
export async function manual(ctx: Context, stationId: string, id?: string) {
  const s = station(ctx, stationId);
  const permission = await ctx.tx.gcafManualApproval.findFirst({
    where: {
      businessId: ctx.businessId,
      stationId,
      id,
      stationHash: s.stationHash,
      withdrawnAt: null,
      expiresAt: { gt: new Date() },
    },
    orderBy: { expiresAt: "desc" },
  });
  ensure(permission);
  return permission;
}
export async function grant(
  ctx: Context,
  stationId: string,
  operation: string,
) {
  const s = station(ctx, stationId);
  if (ctx.businessId.startsWith("trial-")) {
    const [permit] = await ctx.tx.$queryRaw<
      { ok: boolean }[]
    >`SELECT public.qp_subscription_access(${ctx.businessId},${stationId},'provider') AS ok`;
    ensure(permit?.ok);
  }
  ensure(operation !== "CERTIFICATES" || s.certificatePortal);
  const item = await ctx.tx.gcafStationGrant.findFirst({
    where: { businessId: ctx.businessId, stationId, endedAt: null },
    include: {
      authority: { include: { permit: true } },
      version: { include: { connection: true } },
    },
  });
  ensure(item);
  const { version: v, authority: a } = item,
    p = a.permit,
    now = new Date();
  ensure(
    p.provider === "TEST_PROVIDER" &&
      !p.revokedAt &&
      !a.revokedAt &&
      p.approvedAt <= now &&
      p.expiresAt > now &&
      a.approvedAt <= now &&
      a.expiresAt > now &&
      !v.retiredAt &&
      v.expiresAt > now &&
      v.connection.status === "ACTIVE" &&
      v.connection.generation === v.generation &&
      digest(a.stationNumber) === s.stationHash,
  );
  const match = entitlements
    .parse(p.providerScope)
    .filter((e) => e.number === a.stationNumber);
  ensure(match.length === 1 && match[0].analyzer === a.analyzer);
  ensure(
    v.businessId === ctx.businessId &&
      v.permitId === p.id &&
      a.businessId === ctx.businessId &&
      a.stationId === stationId,
  );
  return {
    stationId,
    operation,
    expires: Math.min(
      p.expiresAt.getTime(),
      a.expiresAt.getTime(),
      v.expiresAt.getTime(),
    ),
    version: v,
    number: a.stationNumber,
    analyzer: a.analyzer,
  };
}
export async function permission(ctx: Context, job: GcafWork) {
  ensure(job.businessId === ctx.businessId && job.actorId === ctx.actorId);
  if (job.manualId) {
    ensure(job.approvedBy === ctx.actorId && job.approvedAt);
    await manual(ctx, job.stationId, job.manualId);
    return null;
  }
  const access = await grant(ctx, job.stationId, job.kind);
  ensure(
    access.version.generation === job.generation &&
      access.version.permitId === job.permitId,
  );
  if (job.scheduled)
    ensure(
      await ctx.tx.gcafSchedule.findFirst({
        where: {
          businessId: ctx.businessId,
          stationId: job.stationId,
          kind: job.kind,
          actorId: ctx.actorId,
          enabled: true,
          generation: access.version.generation,
          permitId: access.version.permitId,
        },
      }),
    );
  return access;
}
export async function record(ctx: Context, job: GcafWork, reason = job.reason) {
  const { businessId, stationId, id: jobId, state, cursor } = job;
  await ctx.tx.gcafWorkEvent.create({
    data: {
      businessId,
      stationId,
      jobId,
      actorId: ctx.actorId,
      state,
      cursor,
      reason,
    },
  });
}
