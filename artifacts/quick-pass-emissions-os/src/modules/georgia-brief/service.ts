import { z } from "zod";
import { db, systemDb } from "@/lib/db";
import { currentScope } from "@/lib/tenancy/scope";
import {
  briefItemSchema,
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

function savedChecks(value: unknown): SourceCheck[] {
  if (!Array.isArray(value)) return [];
  // Historical issues retain their old editorial checks. Only completed automatic
  // checks can establish a document baseline.
  return value.flatMap((entry) => {
    const check = sourceCheckSchema.safeParse(entry);
    return check.success ? [check.data] : [];
  });
}

export async function publishedBrief(requestedWeek?: string, now = new Date()) {
  const week = dueEdition(now);
  const where = { publishedAt: { not: null } };
  const [issue, archive, current] = await Promise.all([
    systemDb.georgiaBriefIssue.findFirst({
      where: { ...where, ...(requestedWeek ? { week: monday.parse(requestedWeek) } : {}) },
      orderBy: byWeek,
      select: { ...visibleIssue, items: true },
    }),
    systemDb.georgiaBriefIssue.findMany({ where, orderBy: byWeek, select: visibleIssue }),
    !requestedWeek && week
      ? systemDb.georgiaBriefIssue.findUnique({
          where: { week },
          select: { checkedAt: true, publishedAt: true, leaseUntil: true },
        })
      : null,
  ]);
  return {
    issue: issue && { ...issue, items: orderedItems(itemsSchema.parse(issue.items)) },
    archive,
    currentStatus:
      !week || requestedWeek || current?.publishedAt
        ? null
        : current?.leaseUntil && current.leaseUntil > now
          ? "running"
          : current?.checkedAt
            ? "incomplete"
            : "waiting",
  };
}

export async function briefDiagnostics(now = new Date()) {
  await requireBriefOperator();
  const due = dueEdition(now);
  const [lastRun, publication] = await Promise.all([
    systemDb.georgiaBriefIssue.findFirst({
      where: { checkedAt: { not: null } },
      orderBy: byWeek,
      select: { ...visibleIssue, checkedAt: true, leaseUntil: true, sourceChecks: true },
    }),
    systemDb.georgiaBriefIssue.findFirst({
      where: { publishedAt: { not: null } },
      orderBy: byWeek,
      select: visibleIssue,
    }),
  ]);
  return {
    lastRun: lastRun && { ...lastRun, sourceChecks: savedChecks(lastRun.sourceChecks) },
    publication,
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
  const week = dueEdition(now);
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
    where: { week, publishedAt: null, OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }] },
    data: { ...coverage, checkedAt: now, leaseUntil, version: { increment: 1 } },
  });
  if (!claim.count) return { status: "already-running" as const };

  const where = { week, leaseUntil, publishedAt: null };
  const markIncomplete = async (checks: SourceCheck[]) => {
    const saved = await systemDb.georgiaBriefIssue.updateMany({
      where,
      data: { sourceChecks: checks, leaseUntil: null, version: { increment: 1 } },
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
