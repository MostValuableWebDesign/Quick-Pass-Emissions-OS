import { bindingKey } from "../../identity/scope";
import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import type { GcafWork } from "@prisma/client";
import { businessDate, TIMEZONE } from "@/lib/time";
import { digest } from "../../station/report";
import { historyRange, monthWindows } from "../../station/history/rules";
import { asBroker, type Context } from "../independent/service";
import {
  ensure,
  grant,
  manual,
  station,
  kind,
  record,
  scheduleKind,
  permission,
} from "./access";
import { readCsv, classify, batchSize, storeReport } from "./evidence";

const id = z.string().min(1).max(128);
const range = z.object({ stationId: id, start: z.string(), end: z.string() });
const request = range.extend({ kind }).strict();
const preview = range
  .extend({
    body: z.string().max(500000),
    total: z.number().int().min(0).max(500).nullable(),
  })
  .strict();
const decision = z
  .object({ jobId: id, action: z.enum(["APPROVE", "DECLINE", "RETRY"]) })
  .strict();
const schedule = z
  .object({ stationId: id, kind: scheduleKind, enabled: z.boolean() })
  .strict();

async function bind(
  ctx: Context,
  stationId: string,
  operation: { id?: string; kind: string },
) {
  if (!ctx.membership) return;
  const key = {
    businessId: ctx.businessId,
    stationId,
    key: bindingKey(operation),
  };
  const data = {
    memberId: ctx.membership.id,
    revision: ctx.membership.revision,
  };
  if (operation.id)
    await ctx.tx.accessBinding.create({ data: { ...key, ...data } });
  else
    await ctx.tx.accessBinding.upsert({
      where: { businessId_stationId_key: key },
      create: { ...key, ...data },
      update: data,
    });
}
export class QueueFull extends Error {}
async function room(ctx: Context, operation: string) {
  const history = ["HISTORY", "MANUAL"].includes(operation);
  const count = await ctx.tx.gcafWork.count({
    where: {
      businessId: ctx.businessId,
      kind: {
        in: history ? ["HISTORY", "MANUAL"] : ["PERFORMANCE", "CERTIFICATES"],
      },
      state: { in: ["PREVIEW", "READY", "RUNNING", "RETRY"] },
    },
  });
  if (count >= (history ? 16 : 8)) throw new QueueFull("Queue at capacity");
}

export async function enqueue(
  ctx: Context,
  command: z.infer<typeof request>,
  scheduled = false,
) {
  const { businessId, actorId, tx } = ctx;
  const { stationId, start, end, kind } = request.parse(command);
  historyRange(start, end);
  const steps = monthWindows(start, end).length;
  ensure(steps <= 120 && (kind === "HISTORY" || start === end));
  const {
    version: { permitId, generation },
  } = await grant(ctx, stationId, kind);
  const key = { businessId, stationId, kind, permitId, generation, start, end };
  const slot = scheduled
    ? "daily"
    : kind === "HISTORY"
      ? "history"
      : Math.floor(Date.now() / 60000);
  const dedupe = digest(JSON.stringify([key, slot]));
  const prior = await tx.gcafWork.findFirst({
    where: {
      ...key,
      OR: [{ dedupe }, { state: { in: ["READY", "RETRY", "RUNNING"] } }],
    },
  });
  if (prior) return prior.id;
  await room(ctx, kind);
  const job = await tx.gcafWork.create({
    data: { ...key, actorId, dedupe, scheduled, steps, state: "READY" },
  });
  await bind(ctx, stationId, job);
  await record(ctx, job);
  return job.id;
}

export function requestJob(actor: string, command: unknown) {
  return asBroker(actor, (ctx) => enqueue(ctx, request.parse(command)));
}
export function previewManual(actor: string, command: unknown) {
  return asBroker(actor, async (ctx) => {
    const { stationId, start, end, body, total } = preview.parse(command);
    historyRange(start, end);
    const { businessId, actorId, tx } = ctx;
    const { id: manualId } = await manual(ctx, stationId);
    const rows = readCsv(body);
    const key = { businessId, stationId, start, end, manualId };
    const dedupe = digest(JSON.stringify([key, digest(body), total]));
    const prior = await tx.gcafWork.findFirst({
      where: { businessId, stationId, dedupe },
    });
    if (prior) return prior.id;
    await room(ctx, "MANUAL");
    const { summary } = await classify(ctx, key, rows, true);
    const job = await tx.gcafWork.create({
      data: {
        ...key,
        actorId,
        dedupe,
        steps: Math.ceil(rows.length / batchSize),
        state: "PREVIEW",
        kind: "MANUAL",
      },
    });
    await bind(ctx, stationId, job);
    await storeReport(ctx, job, body, total, rows.length, summary);
    await record(ctx, job);
    return job.id;
  });
}
export function decide(actor: string, command: unknown) {
  return asBroker(actor, async (ctx) => {
    const { jobId, action } = decision.parse(command);
    const { businessId, actorId, tx } = ctx;
    const job = await tx.gcafWork.findFirstOrThrow({
      where: { businessId, id: jobId },
    });
    station(ctx, job.stationId);
    if (ctx.membership)
      ensure(
        await tx.accessBinding.findFirst({
          where: {
            businessId,
            stationId: job.stationId,
            key: bindingKey(job),
            memberId: ctx.membership.id,
            revision: ctx.membership.revision,
          },
        }),
      );
    let data;
    if (action === "RETRY") {
      ensure(job.state === "REVIEW" && job.actorId === actorId);
      await permission(ctx, job);
      await room(ctx, job.kind);
      data = { state: "READY", attempt: 0, readyAt: new Date(), reason: null };
    } else {
      ensure(
        job.state === "PREVIEW" && job.manualId && job.actorId === actorId,
      );
      if (action === "APPROVE") await manual(ctx, job.stationId, job.manualId);
      data =
        action === "APPROVE"
          ? { state: "READY", approvedAt: new Date(), approvedBy: actorId }
          : { state: "DECLINED" };
    }
    const next = await tx.gcafWork.update({
      where: { id: jobId, businessId, state: job.state },
      data,
    });
    await record(ctx, next, action);
    return jobId;
  });
}
export function nextDaily(now: Date) {
  const local = Temporal.Instant.from(now.toISOString()).toZonedDateTimeISO(
    TIMEZONE,
  );
  const proposed = local.withPlainTime({ hour: 8 });
  return new Date(
    (proposed.epochMilliseconds > now.getTime()
      ? proposed
      : proposed.add({ days: 1 })
    ).epochMilliseconds,
  );
}
export function changeSchedule(actor: string, command: unknown) {
  return asBroker(actor, async (ctx) => {
    const { stationId, kind, enabled } = schedule.parse(command);
    const { tx, businessId, actorId } = ctx;
    const key = { businessId, stationId, kind };
    station(ctx, stationId);
    if (enabled) {
      const {
        version: { permitId, generation },
      } = await grant(ctx, stationId, kind);
      const data = {
        enabled,
        status: "ENABLED",
        actorId,
        generation,
        permitId,
        nextAt: nextDaily(new Date()),
      };
      await bind(ctx, stationId, { kind });
      await tx.gcafSchedule.upsert({
        where: { businessId_stationId_kind: key },
        create: { ...key, ...data },
        update: data,
      });
    } else {
      await tx.gcafSchedule.updateMany({
        where: key,
        data: { enabled: false, actorId, status: "DISABLED" },
      });
    }
    // Invalidate every outstanding occurrence across disable/re-enable cycles.
    const jobs = await tx.gcafWork.findMany({
      where: {
        ...key,
        scheduled: true,
        state: { in: ["READY", "RETRY", "RUNNING", "REVIEW"] },
      },
    });
    for (const job of jobs) {
      const stopped = await tx.gcafWork.update({
        where: { id: job.id, businessId },
        data: {
          state: "STOPPED",
          reason: "SCHEDULE_CHANGED",
          leaseUntil: null,
        },
      });
      await record(ctx, stopped);
    }
    return stationId;
  });
}
export function dailyCommand(stationId: string, operation: string, now: Date) {
  const today = businessDate(now);
  const day =
    operation === "PERFORMANCE"
      ? Temporal.PlainDate.from(today).subtract({ days: 1 }).toString()
      : today;
  return {
    stationId,
    kind: scheduleKind.parse(operation),
    start: day,
    end: day,
  };
}
export function active(job: GcafWork) {
  return ["RETRY", "READY", "RUNNING"].includes(job.state);
}
