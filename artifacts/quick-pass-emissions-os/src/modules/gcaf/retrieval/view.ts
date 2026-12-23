import { businessDate } from "@/lib/time";
import { historyRange } from "../../station/history/rules";
import { createRetentionModel } from "../../station/vehicle-retention";
import { syntheticEnabled } from "../independent/boundary";
import { asBroker } from "../independent/service";
import { grant, manual, station, Unavailable } from "./access";
import { original, type Summary, type Review } from "./evidence";
import { active } from "./jobs";

export function independentReports(user: {
  role: string;
  businessId?: string | null;
}) {
  return (
    syntheticEnabled() &&
    user.role === "OWNER" &&
    !!user.businessId &&
    user.businessId !== "quick-pass"
  );
}
type Filter = { stationId?: string; start?: string; end?: string };
async function allowed(check: Promise<unknown>) {
  try {
    await check;
    return true;
  } catch (error) {
    if (error instanceof Unavailable) return false;
    throw error;
  }
}
export function reportView(actor: string, filter: Filter = {}) {
  return asBroker(actor, async (ctx) => {
    const { businessId, tx } = ctx;
    const stations = ctx.stations
      .filter((s) => s.active && s.registeredNumber)
      .map(({ id, name, certificatePortal }) => ({
        id,
        name,
        certificatePortal,
      }));
    const today = businessDate();
    const selected = filter.stationId
      ? stations.find((s) => s.id === filter.stationId)
      : (stations.find((s) => s.id === ctx.activeStationId) ?? stations[0]);
    if (!selected) return null;
    const stationId = selected.id;
    const defaultRange = { start: today.slice(0, 7) + "-01", end: today };
    let range = defaultRange,
      dateError = false;
    try {
      range = historyRange(
        filter.start ?? defaultRange.start,
        filter.end ?? today,
      );
    } catch {
      dateError = true;
    }
    const key = { businessId, stationId };
    const currentGrant = await grant(ctx, stationId, "PERFORMANCE").catch(
      (error) => {
        if (error instanceof Unavailable) return null;
        throw error;
      },
    );
    const connected = !!currentGrant;
    const manualAccess = await allowed(manual(ctx, stationId));
    const latest = await tx.gcafWork.findMany({
      where: key,
      orderBy: { updatedAt: "desc" },
      take: 25,
      include: {
        reports: {
          select: {
            page: true,
            parsed: true,
            total: true,
            summary: true,
            capturedAt: true,
          },
          orderBy: { page: "desc" },
          take: 120,
        },
        events: { orderBy: { createdAt: "desc" }, take: 5 },
      },
    });
    const schedules = await tx.gcafSchedule.findMany({ where: key });
    const jobs = latest
      .filter((j) => j.kind !== "CERTIFICATES" || selected.certificatePortal)
      .map((j) => {
        const report = j.reports[0];
        return {
          id: j.id,
          kind: j.kind,
          state: j.state,
          reason: j.reason,
          attempt: j.attempt,
          start: j.start,
          end: j.end,
          scheduled: j.scheduled,
          updated: j.updatedAt.toISOString(),
          readyAt: j.readyAt.toISOString(),
          cursor: j.cursor,
          steps: j.steps,
          accepted: j.accepted,
          held: j.held,
          duplicates: j.duplicates,
          active: active(j),
          mine: j.actorId === actor,
          events: j.events.map((e) => ({
            id: e.id,
            state: e.state,
            reason: e.reason,
            at: e.createdAt.toISOString(),
            cursor: e.cursor,
          })),
          preview:
            j.kind === "MANUAL" && report
              ? {
                  summary: report.summary as Summary,
                  parsed: report.parsed,
                  total: report.total,
                }
              : null,
          sources:
            j.kind === "CERTIFICATES"
              ? []
              : j.reports.map((r) => ({
                  page: r.page,
                  rows: r.parsed,
                  total: r.total,
                  issues:
                    j.kind === "MANUAL" && j.cursor > 0
                      ? (j.review as Review[])
                      : (r.summary as Summary).issues,
                })),
        };
      });
    const certificate = selected.certificatePortal
      ? await tx.gcafReport.findFirst({
          where: { ...key, work: { kind: "CERTIFICATES", state: "DONE" } },
          orderBy: { capturedAt: "desc" },
          select: { summary: true, capturedAt: true },
        })
      : null;
    const visits = await tx.gcafVisit.findMany({
      where: { ...key, date: { lte: range.end } },
      orderBy: [{ date: "desc" }, { identity: "asc" }],
      take: 20001,
    });
    return {
      stationId,
      stations,
      dateError,
      today,
      ...range,
      connected,
      manualAccess,
      designated: selected.certificatePortal,
      jobs,
      schedules: schedules.map((s) => ({
        kind: s.kind,
        enabled: s.enabled,
        status: s.status,
        stale:
          s.enabled &&
          (s.permitId !== currentGrant?.version.permitId ||
            s.generation !== currentGrant?.version.generation),
        nextAt: s.nextAt.toISOString(),
      })),
      certificates: certificate
        ? {
            ...(certificate.summary as Summary),
            at: certificate.capturedAt.toISOString(),
          }
        : null,
      performance: visitPerformance(visits, range, selected.name),
    };
  });
}
export type View = NonNullable<Awaited<ReturnType<typeof reportView>>>;
export function sourceText(actor: string, jobId: string, page: number) {
  return asBroker(actor, async (ctx) => {
    const source = await ctx.tx.gcafReport.findFirstOrThrow({
      where: {
        businessId: ctx.businessId,
        jobId,
        page,
        work: { kind: { not: "CERTIFICATES" } },
      },
    });
    station(ctx, source.stationId);
    return original(source);
  });
}

export type Visit = Pick<
  import("@prisma/client").GcafVisit,
  | "identity"
  | "date"
  | "minute"
  | "vinHash"
  | "plateHash"
  | "outcome"
  | "payment"
  | "retest"
  | "completion"
>;
export function visitPerformance(
  visits: Visit[],
  range: { start: string; end: string },
  label: string,
) {
  // Never publish a ratio from a truncated set. This bound is for the local pilot.
  const overflow = visits.length > 20000;
  const current = visits.filter((v) => v.date >= range.start);
  const report = overflow
    ? null
    : createRetentionModel(
        visits.map((v) => ({
          ...v,
          invalidVin: false,
          identityStatus: "VALID_VIN",
          source: "GA_DASHBOARD",
          sourceId: v.identity,
          id: v.identity,
          key: v.identity,
          inspector: "",
          sourceKind: "VIR",
          sourceUrl: null,
          suffix: "",
        })),
        {
          ...range,
          totalDates: 0,
          loadedDates: 0,
          missingPeriods: [],
          incompletePeriods: [],
          unprocessedPeriods: [],
          recordsNeedingReview: 0,
          unrepresentedRecords: 0,
        },
        { inspector: null, label: label },
        range,
      ).report;
  return report
    ? {
        total: current.length,
        passes: current.filter((v) => v.outcome.toUpperCase() === "PASS")
          .length,
        fails: current.filter((v) => v.outcome.toUpperCase() === "FAIL").length,
        selected: report.selectedPeriod,
        excluded: report.classifications.inferredFreeRetestsExcluded,
      }
    : null;
}
