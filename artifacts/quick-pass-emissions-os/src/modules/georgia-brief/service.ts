import { randomUUID } from "node:crypto";
import { z } from "zod";
import { db, systemDb } from "@/lib/db";
import { currentScope } from "@/lib/tenancy/scope";
import { hasGeorgiaStation } from "@/modules/station/emissions-program";
import {
  briefItemSchema,
  coverageFor,
  dueEdition,
  monday,
  orderedItems,
  sourceCheckSchema,
} from "./rules";
import { checkBriefSources, configuredBriefSources } from "./sources";

const itemsSchema = z.array(briefItemSchema);
const checksSchema = z.array(sourceCheckSchema);
export class BriefError extends Error {}

export async function hasGeorgiaBriefAccess() {
  const { stationHashes, userId } = await currentScope();
  if (!userId) return false;
  const stations = await db.station.findMany({
    where: { active: true, stationHash: { in: stationHashes } },
    select: { stationHash: true, emissionsProgram: true },
  });
  return hasGeorgiaStation(stations);
}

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
          select: { id: true, active: true, role: true },
        })
      : null;
  if (!actor?.active || !["OWNER", "ADMIN"].includes(actor.role))
    throw new BriefError("Platform operator access is required.");
  return actor.id;
}

const readerSelect = {
  week: true,
  coverageStart: true,
  coverageEnd: true,
  publishedAt: true,
} as const;

export async function publishedBrief(requestedWeek?: string) {
  if (!(await hasGeorgiaBriefAccess())) return null;
  const where = { publishedAt: { not: null } };
  const [issue, archive] = await Promise.all([
    systemDb.georgiaBriefIssue.findFirst({
      where: { ...where, ...(requestedWeek ? { week: monday.parse(requestedWeek) } : {}) },
      orderBy: { week: "desc" },
      select: { ...readerSelect, items: true },
    }),
    systemDb.georgiaBriefIssue.findMany({ where, orderBy: { week: "desc" }, select: readerSelect }),
  ]);
  return {
    issue: issue && { ...issue, items: orderedItems(itemsSchema.parse(issue.items)) },
    archive,
  };
}

export async function editorialBrief(week?: string) {
  await requireBriefOperator();
  const [issue, drafts] = await Promise.all([
    systemDb.georgiaBriefIssue.findFirst({
      where: { publishedAt: null, ...(week ? { week: monday.parse(week) } : {}) },
      orderBy: { week: "desc" },
    }),
    systemDb.georgiaBriefIssue.findMany({
      where: { publishedAt: null },
      orderBy: { week: "desc" },
      select: { week: true },
    }),
  ]);
  return {
    issue: issue && {
      ...issue,
      items: orderedItems(itemsSchema.parse(issue.items)),
      sourceChecks: checksSchema.parse(issue.sourceChecks),
    },
    drafts,
  };
}

async function prepare(week: string, now: Date, retry: boolean, fetchPage?: typeof fetch) {
  const prior = await systemDb.georgiaBriefIssue.findFirst({
    where: { week: { lt: week }, publishedAt: { not: null } },
    orderBy: { week: "desc" },
    select: { coverageEnd: true, sourceChecks: true },
  });
  const period = coverageFor(week, prior?.coverageEnd);
  await systemDb.georgiaBriefIssue.createMany({ data: { week, ...period }, skipDuplicates: true });
  const leaseUntil = new Date(now.getTime() + 60_000);
  const claim = await systemDb.georgiaBriefIssue.updateMany({
    where: {
      week,
      publishedAt: null,
      ...(!retry ? { checkedAt: null } : {}),
      OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
    },
    data: { leaseUntil, version: { increment: 1 } },
  });
  if (!claim.count) return { status: "already-prepared" as const };

  try {
    const current = await systemDb.georgiaBriefIssue.findUniqueOrThrow({ where: { week } });
    const sources = configuredBriefSources();
    const checks = await checkBriefSources(
      sources,
      checksSchema.parse(prior?.sourceChecks ?? []),
      fetchPage,
      period,
    );
    const reviewed =
      current.coverageStart === period.coverageStart
        ? checksSchema.parse(current.sourceChecks)
        : [];
    const sourceChecks = checks.map((check) => {
      const same = reviewed.find(
        (previous) =>
          previous.id === check.id &&
          previous.url === check.url &&
          previous.state === check.state &&
          previous.fingerprint === check.fingerprint,
      );
      return same?.reviewedAt
        ? { ...check, reviewedAt: same.reviewedAt, evidence: same.evidence ?? "" }
        : check;
    });
    const saved = await systemDb.georgiaBriefIssue.updateMany({
      where: { week, leaseUntil, publishedAt: null },
      data: {
        ...period,
        checkedAt: now,
        sourceChecks,
        leaseUntil: null,
        version: { increment: 1 },
      },
    });
    if (!saved.count) return { status: "already-prepared" as const };
    return {
      status: "prepared" as const,
      failedSources: sourceChecks.filter(
        ({ state, reviewedAt }) => state === "FAILED" && !reviewedAt,
      ).length,
    };
  } catch (error) {
    await systemDb.georgiaBriefIssue.updateMany({
      where: { week, leaseUntil },
      data: { leaseUntil: null },
    });
    throw error;
  }
}

/** Runs once per scheduler tick, outside the business loop. The week and lease deduplicate workers. */
export async function runWeeklyBriefJob(now = new Date(), fetchPage?: typeof fetch) {
  const week = dueEdition(now);
  if (!week) return { status: "not-due" as const };
  const current = await systemDb.georgiaBriefIssue.findUnique({
    where: { week },
    select: { checkedAt: true, publishedAt: true, leaseUntil: true },
  });
  if (
    current?.checkedAt ||
    current?.publishedAt ||
    (current?.leaseUntil && current.leaseUntil > now)
  )
    return { status: "already-prepared" as const };
  return prepare(week, now, false, fetchPage);
}

export async function refreshBriefSources(requestedWeek?: string) {
  await requireBriefOperator();
  if (!requestedWeek) return runWeeklyBriefJob();
  const week = monday.parse(requestedWeek);
  const draft = await systemDb.georgiaBriefIssue.findUnique({
    where: { week },
    select: { publishedAt: true },
  });
  if (!draft || draft.publishedAt) throw new BriefError("Choose an unpublished draft.");
  return prepare(week, new Date(), true);
}

const editSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("item"), item: briefItemSchema }),
  z.object({ kind: z.literal("remove"), itemId: z.uuid() }),
  z.object({
    kind: z.literal("review"),
    sourceId: z.string().min(1).max(35),
    evidence: z.string().trim().max(250),
  }),
  z.object({ kind: z.literal("publish"), confirmQuiet: z.boolean() }),
]);

export async function editBrief(weekInput: string, version: number, input: unknown) {
  const actorId = await requireBriefOperator();
  const week = monday.parse(weekInput);
  const change = editSchema.parse(input);
  return db.$transaction(async (tx) => {
    if (change.kind === "publish") await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183517)`;
    const issue = await tx.georgiaBriefIssue.findUnique({ where: { week } });
    if (!issue || issue.version !== version || issue.publishedAt)
      throw new BriefError("The draft changed. Refresh it before continuing.");
    if (issue.leaseUntil)
      throw new BriefError("Source checks are in progress. Refresh and try again.");

    const items = itemsSchema.parse(issue.items);
    const checks = checksSchema.parse(issue.sourceChecks);
    const now = new Date();
    const data: { items?: typeof items; sourceChecks?: typeof checks; publishedAt?: Date } = {};
    switch (change.kind) {
      case "item": {
        const exists = items.some(({ id }) => id === change.item.id);
        if (!exists && items.length >= 12)
          throw new BriefError("Keep an issue to 12 items or fewer.");
        data.items = [...items.filter(({ id }) => id !== change.item.id), change.item];
        break;
      }
      case "remove":
        data.items = items.filter(({ id }) => id !== change.itemId);
        break;
      case "review": {
        const source = checks.find(({ id }) => id === change.sourceId);
        if (!source) throw new BriefError("Run the source checks first.");
        if (["FAILED", "MANUAL"].includes(source.state) && !change.evidence)
          throw new BriefError("Describe how you verified this official source manually.");
        data.sourceChecks = checks.map((check) =>
          check.id === change.sourceId
            ? { ...check, reviewedAt: now.toISOString(), evidence: change.evidence }
            : check,
        );
        break;
      }
      case "publish": {
        const latest = await tx.georgiaBriefIssue.findFirst({
          where: { publishedAt: { not: null } },
          orderBy: { week: "desc" },
          select: { week: true, coverageEnd: true },
        });
        if (latest && latest.week >= week)
          throw new BriefError("A newer edition is already published.");
        if (coverageFor(week, latest?.coverageEnd).coverageStart !== issue.coverageStart)
          throw new BriefError(
            "The coverage period changed. Recheck the sources before publishing.",
          );
        const required = configuredBriefSources();
        if (
          checks.length !== required.length ||
          !required.every((source) =>
            checks.some(
              (check) =>
                check.id === source.id &&
                check.url === source.url &&
                !!check.reviewedAt &&
                (source.mode === "MANUAL") === (check.state === "MANUAL"),
            ),
          )
        )
          throw new BriefError("Review each official source before publishing.");
        if (!items.length && !change.confirmQuiet)
          throw new BriefError("Confirm that the review found no significant changes.");
        data.publishedAt = now;
        break;
      }
    }
    const saved = await tx.georgiaBriefIssue.updateMany({
      where: { week, version, publishedAt: null, leaseUntil: null },
      data: { ...data, version: { increment: 1 } },
    });
    if (!saved.count) throw new BriefError("The draft changed. Refresh it before continuing.");
    await tx.auditLog.create({
      data: {
        actorId,
        entityId: week,
        action: `GEORGIA_BRIEF_${change.kind.toUpperCase()}`,
        details: change.kind === "publish" ? { itemCount: items.length } : {},
      },
    });
  });
}

export function newBriefItemId() {
  return randomUUID();
}
