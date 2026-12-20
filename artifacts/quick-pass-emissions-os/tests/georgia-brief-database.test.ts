import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db, systemDb } from "@/lib/db";
import { runInBusiness } from "@/lib/tenancy/scope";
import {
  publishedBrief,
  runWeeklyBriefJob,
  setBriefVisibility,
} from "@/modules/georgia-brief/service";
import { briefVisibilityKind } from "@/modules/georgia-brief/rules";
import { dispatchWorkspaceJob } from "@/modules/schedules/dispatch-workspace";
import { saveWorkspaceSchedule } from "@/modules/schedules/workspace";

const url = process.env.TEST_DATABASE_URL;
const first = new Date("2028-02-07T13:05:00Z");
const next = new Date("2028-02-14T13:05:00Z");
const indexes = [
  "https://cleanairforce.com/verify-stations",
  "https://epd.georgia.gov/verify-emissions",
];
const links = [
  "https://cleanairforce.com/verify-bulletin",
  "https://epd.georgia.gov/verify-copy",
];
const html = (body: string) =>
  new Response(`<main>${body}</main>`, {
    headers: { "content-type": "text/html" },
  });

describe.skipIf(!url)("automatic Georgia brief in isolated PostgreSQL", () => {
  const businesses = [randomUUID(), randomUUID()];
  const [primary, secondary] = businesses;
  let owners: string[], manager: string;
  const scope = <T>(businessId: string, fn: () => Promise<T>) =>
    runInBusiness(businessId, fn);
  const visibility = (businessId: string) =>
    scope(businessId, () =>
      db.workspaceJobSchedule.findUniqueOrThrow({
        where: { businessId_kind: { businessId, kind: briefVisibilityKind } },
      }),
    );
  const read = (index: number, now: Date, week?: string) =>
    scope(businesses[index], () => publishedBrief(owners[index], week, now));
  const toggle = async (index: number, enabled: boolean) => {
    const businessId = businesses[index];
    const { version } = await visibility(businessId);
    await scope(businessId, () =>
      setBriefVisibility(owners[index], { enabled, version }),
    );
  };

  beforeAll(async () => {
    if (
      !new URL(url!).pathname.endsWith("_test") ||
      process.env.DATABASE_URL !== url
    )
      throw new Error(
        "The weekly brief requires the protected isolated database.",
      );
    vi.stubEnv(
      "GEORGIA_BRIEF_SOURCES",
      JSON.stringify(
        indexes.map((url, i) => ({
          id: `fixture-${i}`,
          name: "Official Notices",
          url,
          expectedHeading: "Official Notices",
        })),
      ),
    );
    await systemDb.$transaction(async (tx) => {
      const prior = await tx.business.findMany({
        where: { ownershipVerifiedAt: null },
        select: { id: true },
      });
      const where = { id: { in: prior.map(({ id }) => id) } };
      await tx.business.updateMany({
        where,
        data: { ownershipVerifiedAt: first },
      });
      await tx.business.createMany({
        data: businesses.map((id) => ({
          id,
          slug: id,
          name: "Weekly brief fixture",
          ownershipVerifiedAt: first,
        })),
      });
      await tx.business.updateMany({
        where,
        data: { ownershipVerifiedAt: null },
      });
    });
    owners = await Promise.all(
      businesses.map((id) =>
        scope(
          id,
          async () =>
            (
              await db.user.create({
                data: {
                  role: "OWNER",
                  name: "Brief owner",
                  email: `${id}@example.test`,
                },
              })
            ).id,
        ),
      ),
    );
    manager = await scope(
      primary,
      async () =>
        (
          await db.user.create({
            data: {
              role: "ADMIN",
              name: "Brief manager",
              email: `manager-${primary}@example.test`,
            },
          })
        ).id,
    );
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    const businessId = { in: businesses };
    await systemDb.$transaction(async (tx) => {
      await tx.workspaceJobRun.deleteMany({ where: { businessId } });
      await tx.workspaceJobSchedule.deleteMany({ where: { businessId } });
      await tx.auditLog.deleteMany({ where: { businessId } });
      await tx.user.deleteMany({ where: { businessId } });
      await tx.business.deleteMany({ where: { id: businessId } });
      await tx.georgiaBriefIssue.deleteMany({
        where: { week: { in: ["2028-01-31", "2028-02-07", "2028-02-14"] } },
      });
    });
    await systemDb.$disconnect();
  });

  it("upgrades old release schedules and publishes one shared issue, with independent visibility, failure recovery and no duplicate publication", async () => {
    const previousWeek = "2028-01-31";
    await systemDb.georgiaBriefIssue.create({
      data: {
        week: previousWeek,
        coverageStart: "2028-01-24",
        coverageEnd: "2028-02-01",
        publishedAt: new Date("2028-02-01T13:00:00Z"),
      },
    });
    const client = new Client({ connectionString: url });
    const migration = await readFile(
      new URL(
        "../prisma/migrations/202612200002_consolidate_georgia_weekly_brief/migration.sql",
        import.meta.url,
      ),
      "utf8",
    );
    await client.connect();
    let stale;
    try {
      await client.query(
        'ALTER TABLE "WorkspaceJobSchedule" DROP CONSTRAINT "WorkspaceJobSchedule_brief_visibility_only"',
      );
      stale = await scope(primary, () =>
        db.workspaceJobSchedule.create({
          data: {
            businessId: primary,
            kind: briefVisibilityKind,
            enabled: true,
            time: "14:30",
            weekdays: [4],
            intervalMinutes: 0,
            version: 4,
            deliveredWeek: previousWeek,
            nextDueAt: first,
            leaseToken: randomUUID(),
            leaseUntil: new Date(first.getTime() + 60_000),
          },
        }),
      );
      await scope(secondary, () =>
        db.workspaceJobSchedule.create({
          data: {
            businessId: secondary,
            kind: briefVisibilityKind,
            enabled: false,
            time: "10:30",
            weekdays: [2],
            intervalMinutes: 0,
            version: 3,
            deliveredWeek: previousWeek,
          },
        }),
      );
      await scope(primary, () =>
        db.workspaceJobRun.createMany({
          data: [
            {
              businessId: primary,
              kind: briefVisibilityKind,
              dueAt: new Date(first.getTime() - 7 * 86400000),
              startedAt: first,
              completedAt: first,
              status: "SUCCESS",
            },
            {
              businessId: primary,
              kind: briefVisibilityKind,
              dueAt: first,
              startedAt: first,
              status: "RUNNING",
            },
          ],
        }),
      );
      await client.query(migration);
      await client.query(migration);
    } finally {
      await client.query(migration);
      await client.end();
    }
    expect(await visibility(primary)).toMatchObject({
      enabled: true,
      deliveredWeek: previousWeek,
      nextDueAt: null,
      leaseToken: null,
      leaseUntil: null,
      version: 5,
    });
    expect(await visibility(secondary)).toMatchObject({
      enabled: false,
      deliveredWeek: previousWeek,
      nextDueAt: null,
      version: 3,
    });
    expect(
      await scope(primary, () =>
        db.workspaceJobRun.findMany({
          where: { kind: briefVisibilityKind },
          orderBy: { dueAt: "asc" },
          select: { status: true },
        }),
      ),
    ).toEqual([{ status: "SUCCESS" }, { status: "SKIPPED" }]);
    expect(await dispatchWorkspaceJob(stale!, first)).toBeNull();
    await expect(
      scope(primary, () =>
        db.workspaceJobSchedule.update({
          where: {
            businessId_kind: { businessId: primary, kind: briefVisibilityKind },
          },
          data: { nextDueAt: first },
        }),
      ),
    ).rejects.toThrow();
    await expect(
      scope(primary, () =>
        saveWorkspaceSchedule(owners[0], {
          kind: briefVisibilityKind,
          enabled: true,
          version: 5,
          time: "10:00",
          weekdays: [1],
          businessDay: 1,
        }),
      ),
    ).rejects.toThrow();
    await expect(
      scope(primary, () =>
        setBriefVisibility(manager, { enabled: false, version: 5 }),
      ),
    ).rejects.toThrow(/permission/i);
    await expect(
      scope(primary, () =>
        setBriefVisibility(owners[1], { enabled: false, version: 5 }),
      ),
    ).rejects.toThrow(/permission/i);
    expect((await read(1, first)).archive.map(({ week }) => week)).toEqual([
      previousWeek,
    ]);
    await toggle(1, true);

    let fail = false;
    const provider = vi.fn(async (url: URL | RequestInfo) => {
      const resource = String(url);
      const index = indexes.indexOf(resource);
      if (index >= 0) {
        if (fail && index === 1) return new Response(null, { status: 503 });
        return html(
          `<h1>Official Notices</h1><p>Public coverage for Georgia stations.</p><p><a href="${links[index]}">Georgia analyzer notice</a> (Feb. 3, 2028)</p>`,
        );
      }
      return html(
        "<h1>Georgia analyzer notice</h1><p>Certified inspectors will receive a new analyzer update for vehicle inspections.</p><p>Effective date: February 9, 2028.</p>",
      );
    });
    const concurrent = await Promise.all(
      Array.from({ length: 4 }, () => runWeeklyBriefJob(first, provider)),
    );
    expect(concurrent.filter(({ status }) => status === "published")).toEqual([
      { status: "published", items: 1 },
    ]);
    expect(
      await systemDb.georgiaBriefIssue.count({ where: { week: "2028-02-07" } }),
    ).toBe(1);
    for (const index of indexes)
      expect(
        provider.mock.calls.filter(([url]) => String(url) === index),
      ).toHaveLength(1);
    for (const index of [0, 1]) {
      expect((await read(index, first)).issue?.items).toHaveLength(1);
      expect((await read(index, first)).issue?.week).toBe("2028-02-07");
      expect((await read(index, first)).currentStatus).toBeNull();
      expect((await visibility(businesses[index])).nextDueAt).toBeNull();
    }
    expect(
      (await scope(primary, () => publishedBrief(manager, undefined, first)))
        .issue?.week,
    ).toBe("2028-02-07");
    await toggle(1, false);
    expect(await visibility(secondary)).toMatchObject({
      enabled: false,
      deliveredWeek: "2028-02-07",
    });

    fail = true;
    expect(await runWeeklyBriefJob(next, provider)).toMatchObject({
      status: "incomplete",
      failedSources: 1,
    });
    const incomplete = await read(0, next);
    expect(incomplete.currentStatus).toBe("incomplete");
    expect(incomplete.issue?.week).toBe("2028-02-07");
    expect((await read(0, next, "2028-02-14")).issue).toBeNull();
    expect((await read(1, next)).currentStatus).toBeNull();
    const attempt = await systemDb.georgiaBriefIssue.findUniqueOrThrow({
      where: { week: "2028-02-14" },
    });
    expect(attempt.checkedAt).toEqual(next);
    expect(attempt.sourceChecks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          state: "FAILED",
          diagnostic: expect.stringContaining("503"),
        }),
      ]),
    );

    fail = false;
    const retry = new Date("2028-02-15T13:05:00Z");
    const retried = await Promise.all(
      Array.from({ length: 3 }, () => runWeeklyBriefJob(retry, provider)),
    );
    expect(retried.filter(({ status }) => status === "published")).toEqual([
      { status: "published", items: 0 },
    ]);
    const current = await read(0, retry);
    expect(current.issue).toMatchObject({
      week: "2028-02-14",
      coverageStart: "2028-02-07",
      coverageEnd: "2028-02-15",
      items: [],
    });
    expect(current.archive.map(({ week }) => week)).toEqual([
      "2028-02-14",
      "2028-02-07",
      previousWeek,
    ]);
    expect((await read(1, retry)).archive.map(({ week }) => week)).toEqual([
      "2028-02-07",
      previousWeek,
    ]);
    expect((await read(1, retry, "2028-02-14")).issue).toBeNull();
    await toggle(1, false);
    expect(await visibility(secondary)).toMatchObject({
      enabled: false,
      deliveredWeek: "2028-02-07",
    });
    expect((await read(1, retry, "2028-02-07")).issue?.items).toHaveLength(1);
    const requests = provider.mock.calls.length;
    await toggle(1, true);
    expect((await read(1, retry)).archive.map(({ week }) => week)).toEqual(
      current.archive.map(({ week }) => week),
    );
    expect((await read(1, retry)).issue?.week).toBe("2028-02-14");
    expect(await runWeeklyBriefJob(retry, provider)).toEqual({
      status: "already-published",
    });
    expect(provider).toHaveBeenCalledTimes(requests);
    expect(
      await systemDb.georgiaBriefIssue.count({ where: { week: "2028-02-14" } }),
    ).toBe(1);
    expect(
      await systemDb.workspaceJobRun.count({
        where: { businessId: { in: businesses }, kind: briefVisibilityKind },
      }),
    ).toBe(2);
  }, 30000);
});
