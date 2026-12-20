import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db, systemDb } from "@/lib/db";
import { timeString } from "@/lib/validation";
import { currentBusinessId, currentScope } from "@/lib/tenancy/scope";
import { readAsActor } from "@/lib/read-as-actor";
import { automation } from "../automation/transaction";
import { audit, requireRule } from "../phase2";
import {
  briefItemSchema,
  briefVisibilityKind,
  coverageFor,
  dueEdition,
  monday,
  orderedItems,
  sourceCheckSchema,
  type SourceCheck,
} from "./rules";
import { collectBrief, configuredBriefSources } from "./sources";
import { SourceError } from "./public-content";

const itemsSchema = z.array(briefItemSchema);
const visibleIssue = {
  week: true,
  coverageStart: true,
  coverageEnd: true,
  publishedAt: true,
} as const;
const byWeek = { week: "desc" } as const;
const leaseMs = 180_000;
export class BriefError extends Error {}

export function isBriefOperator(userId: string) {
  return (
    !!userId &&
    (process.env.GEORGIA_BRIEF_OPERATOR_USER_IDS ?? "")
      .split(",")
      .some((value) => value.trim() === userId)
  );
}

async function requireBriefOperator() {
  const scope = await currentScope();
  const actor =
    scope.userId && isBriefOperator(scope.userId)
      ? await db.user.findUnique({
          where: { id: scope.userId },
          select: { active: true, role: true },
        })
      : null;
  if (!actor?.active || !["OWNER", "ADMIN"].includes(actor.role))
    throw new BriefError("Platform operator access is required.");
}

export async function briefCollectionTiming(tx: Prisma.TransactionClient = systemDb) {
  return (
    (await tx.georgiaBriefCollectionSchedule.findUnique({
      where: { id: "georgia" },
    })) ?? {
      id: "georgia",
      time: "08:00",
      weekday: 1,
      enabled: true,
      version: 0,
    }
  );
}

export async function saveBriefCollectionTiming(raw: unknown) {
  await requireBriefOperator();
  const { version, ...timing } = z
    .object({
      version: z.number().int().nonnegative(),
      weekday: z.number().int().min(1).max(7),
      time: timeString,
      enabled: z.boolean(),
    })
    .parse(raw);
  if (version === 0) {
    const saved = await systemDb.georgiaBriefCollectionSchedule.createMany({
      data: { id: "georgia", ...timing, version: 1 },
      skipDuplicates: true,
    });
    if (saved.count) return;
  }
  const saved = await systemDb.georgiaBriefCollectionSchedule.updateMany({
    where: { id: "georgia", version },
    data: { ...timing, version: { increment: 1 } },
  });
  if (!saved.count)
    throw new BriefError("The shared publication schedule changed. Reload and try again.");
}

function savedChecks(value: unknown): SourceCheck[] {
  if (!Array.isArray(value)) return [];
  // Historical issues retain their old editorial checks. Only completed automatic
  // checks can establish a document baseline.
  return value.flatMap((entry) => {
    const check = sourceCheckSchema.safeParse(entry);
    return check.success ? [check.data] : [];
  });
}

export async function setBriefVisibility(actorId: string, raw: unknown) {
  const { enabled, version } = z
    .object({
      enabled: z.boolean(),
      version: z.number().int().nonnegative(),
    })
    .parse(raw);
  return automation(actorId, ["OWNER"], async (tx) => {
    // Serialize the archive cutoff with shared publication. When pausing, the
    // workspace retains exactly the editions published by this point.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183517)`;
    const businessId = await currentBusinessId();
    const where = {
      businessId_kind: { businessId, kind: briefVisibilityKind },
    };
    const current = await tx.workspaceJobSchedule.findUnique({ where });
    requireRule(
      (current?.version ?? 0) === version,
      "The brief setting changed. Reload and try again.",
    );
    if ((current?.enabled ?? true) === enabled) return;
    const latest = !enabled
      ? await tx.georgiaBriefIssue.findFirst({
          where: { publishedAt: { not: null } },
          orderBy: byWeek,
          select: { week: true },
        })
      : null;
    const deliveredWeek = enabled ? (current?.deliveredWeek ?? null) : (latest?.week ?? null);
    const state = {
      enabled,
      deliveredWeek,
      nextDueAt: null,
      leaseToken: null,
      leaseUntil: null,
    };
    const timing = await briefCollectionTiming(tx);
    await tx.workspaceJobSchedule.upsert({
      where,
      create: {
        businessId,
        kind: briefVisibilityKind,
        ...state,
        time: timing.time,
        weekdays: [timing.weekday],
        intervalMinutes: 0,
        businessDay: 1,
        version: 1,
      },
      update: { ...state, version: { increment: 1 } },
    });
    await audit(tx, actorId, "GEORGIA_BRIEF_VISIBILITY_CHANGED", briefVisibilityKind, {
      enabled,
      deliveredWeek,
    });
  });
}

export async function briefScheduleOverview(now = new Date()) {
  const [collection, latest] = await Promise.all([
    briefCollectionTiming(),
    systemDb.georgiaBriefIssue.findFirst({
      where: { publishedAt: { not: null } },
      orderBy: byWeek,
      select: visibleIssue,
    }),
  ]);
  const due = collection.enabled ? dueEdition(now, collection) : null;
  return {
    collection,
    due: due && (!latest || latest.week < due) ? due : null,
    latest,
  };
}

export async function publishedBrief(actorId: string, requestedWeek?: string, now = new Date()) {
  // Use the same read snapshot for the permission, workspace preference and
  // shared issues. A paused workspace cannot follow a direct link to a new issue.
  return readAsActor(actorId, ["OWNER", "ADMIN"], async (tx) => {
    const preference = await tx.workspaceJobSchedule.findUnique({
      where: {
        businessId_kind: {
          businessId: await currentBusinessId(),
          kind: briefVisibilityKind,
        },
      },
      select: { deliveredWeek: true, enabled: true },
    });
    const paused = preference?.enabled === false;
    const collection = await briefCollectionTiming(tx);
    const week = !paused && collection.enabled ? dueEdition(now, collection) : null;
    const where = {
      publishedAt: { not: null },
      ...(paused ? { week: { lte: preference.deliveredWeek ?? "" } } : {}),
    };
    const [issue, archive, current] = await Promise.all([
      tx.georgiaBriefIssue.findFirst({
        where: {
          ...where,
          ...(requestedWeek ? { AND: { week: monday.parse(requestedWeek) } } : {}),
        },
        orderBy: byWeek,
        select: { ...visibleIssue, items: true },
      }),
      tx.georgiaBriefIssue.findMany({
        where,
        orderBy: byWeek,
        select: visibleIssue,
      }),
      !requestedWeek && week
        ? tx.georgiaBriefIssue.findUnique({
            where: { week },
            select: { checkedAt: true, publishedAt: true, leaseUntil: true },
          })
        : null,
    ]);
    return {
      issue: issue && {
        ...issue,
        items: orderedItems(itemsSchema.parse(issue.items)),
      },
      archive,
      paused,
      currentStatus:
        !week || requestedWeek || current?.publishedAt
          ? null
          : current?.leaseUntil && current.leaseUntil > now
            ? "running"
            : current?.checkedAt
              ? "incomplete"
              : "waiting",
    };
  });
}

export async function briefDiagnostics(now = new Date()) {
  await requireBriefOperator();
  const collection = await briefCollectionTiming();
  const due = collection.enabled ? dueEdition(now, collection) : null;
  const [lastRun, publication] = await Promise.all([
    systemDb.georgiaBriefIssue.findFirst({
      where: { checkedAt: { not: null } },
      orderBy: byWeek,
      select: {
        ...visibleIssue,
        checkedAt: true,
        leaseUntil: true,
        sourceChecks: true,
      },
    }),
    systemDb.georgiaBriefIssue.findFirst({
      where: { publishedAt: { not: null } },
      orderBy: byWeek,
      select: visibleIssue,
    }),
  ]);
  return {
    lastRun: lastRun && {
      ...lastRun,
      sourceChecks: savedChecks(lastRun.sourceChecks),
    },
    publication,
    collection,
    due,
    running: !!lastRun?.leaseUntil && lastRun.leaseUntil > now,
    canRetry:
      !!due && publication?.week !== due && !(lastRun?.leaseUntil && lastRun.leaseUntil > now),
  };
}

export async function retryWeeklyBrief() {
  await requireBriefOperator();
  return runWeeklyBriefJob();
}

export async function runWeeklyBriefJob(now = new Date(), fetchPage?: typeof fetch) {
  const collection = await briefCollectionTiming();
  const week = collection.enabled ? dueEdition(now, collection) : null;
  if (!week) return { status: "not-due" as const };

  const prior = await systemDb.georgiaBriefIssue.findFirst({
    where: { publishedAt: { not: null } },
    orderBy: byWeek,
    select: { week: true, coverageEnd: true, sourceChecks: true },
  });
  if (prior && prior.week >= week) return { status: "already-published" as const };

  const coverage = coverageFor(week, now, prior?.coverageEnd);
  await systemDb.georgiaBriefIssue.createMany({
    data: { week, ...coverage },
    skipDuplicates: true,
  });
  const leaseUntil = new Date(now.getTime() + leaseMs);
  const claim = await systemDb.georgiaBriefIssue.updateMany({
    where: {
      week,
      publishedAt: null,
      OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
    },
    data: {
      ...coverage,
      checkedAt: now,
      leaseUntil,
      version: { increment: 1 },
    },
  });
  if (!claim.count) return { status: "already-running" as const };

  const where = { week, leaseUntil, publishedAt: null };
  const markIncomplete = async (checks: SourceCheck[]) => {
    const saved = await systemDb.georgiaBriefIssue.updateMany({
      where,
      data: {
        sourceChecks: checks,
        leaseUntil: null,
        version: { increment: 1 },
      },
    });
    return saved.count
      ? {
          status: "incomplete" as const,
          failedSources: checks.filter(({ state }) => state === "FAILED").length,
        }
      : { status: "lease-lost" as const };
  };
  const started = Date.now();
  try {
    const previous = savedChecks(prior?.sourceChecks).filter(({ state }) => state === "COMPLETE");
    const { checks, candidates } = await collectBrief(
      configuredBriefSources(),
      previous,
      coverage,
      fetchPage,
    );
    if (checks.some(({ state }) => state === "FAILED")) return await markIncomplete(checks);

    const history = await systemDb.georgiaBriefIssue.findMany({
      where: { publishedAt: { not: null } },
      orderBy: byWeek,
      take: 26,
      select: { items: true },
    });
    const evidence = new Set(
      history.flatMap(({ items }) =>
        itemsSchema.parse(items).flatMap(({ evidenceKey }) => (evidenceKey ? [evidenceKey] : [])),
      ),
    );
    const copies = new Set<string>();
    const links = new Set<string>();
    const items = itemsSchema.parse(
      candidates
        .sort(
          (a, b) =>
            b.item.sourceDate.localeCompare(a.item.sourceDate) ||
            a.item.sourceUrl.localeCompare(b.item.sourceUrl),
        )
        .flatMap(({ item, dedupeKey, fingerprint }) => {
          if (
            !item.evidenceKey ||
            evidence.has(item.evidenceKey) ||
            copies.has(dedupeKey) ||
            copies.has(fingerprint) ||
            links.has(item.sourceUrl)
          )
            return [];
          evidence.add(item.evidenceKey);
          copies.add(dedupeKey);
          copies.add(fingerprint);
          links.add(item.sourceUrl);
          return [item];
        }),
    );

    return await systemDb.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183517)`;
      const latest = await tx.georgiaBriefIssue.findFirst({
        where: { publishedAt: { not: null } },
        orderBy: byWeek,
        select: { week: true },
      });
      if (latest?.week !== prior?.week)
        throw new SourceError(
          "The published coverage changed during this run. The next check will retry.",
        );
      const finishedAt = new Date(now.getTime() + Math.max(0, Date.now() - started));
      const saved = await tx.georgiaBriefIssue.updateMany({
        where,
        data: {
          items: orderedItems(items),
          sourceChecks: checks,
          publishedAt: finishedAt,
          leaseUntil: null,
          version: { increment: 1 },
        },
      });
      return saved.count
        ? { status: "published" as const, items: items.length }
        : { status: "lease-lost" as const };
    });
  } catch (error) {
    return markIncomplete([
      {
        id: "brief-run",
        name: "Weekly brief verification",
        url: "https://cleanairforce.com/stations/owners-managers/station-notices",
        state: "FAILED",
        diagnostic:
          error instanceof SourceError
            ? error.message
            : "The run could not verify and save a complete issue.",
      },
    ]);
  }
}
