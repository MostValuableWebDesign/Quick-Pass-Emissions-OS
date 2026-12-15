import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { systemDb } from "@/lib/db";
import { publishedBrief, runWeeklyBriefJob } from "@/modules/georgia-brief/service";

const url = process.env.TEST_DATABASE_URL;
const first = new Date("2028-02-07T13:05:00Z");
const next = new Date("2028-02-14T13:05:00Z");
const indexes = [
  "https://cleanairforce.com/verify-stations",
  "https://epd.georgia.gov/verify-emissions",
];
const links = ["https://cleanairforce.com/verify-bulletin", "https://epd.georgia.gov/verify-copy"];
const html = (body: string) =>
  new Response(`<main>${body}</main>`, { headers: { "content-type": "text/html" } });

describe.skipIf(!url)("automatic Georgia brief in isolated PostgreSQL", () => {
  beforeAll(() => {
    if (!new URL(url!).pathname.endsWith("_test") || process.env.DATABASE_URL !== url)
      throw new Error("The weekly brief requires the protected isolated database.");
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
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await systemDb.$disconnect();
  });

  it("publishes one deduplicated issue without an actor, preserves it through failure, then publishes a verified quiet week", async () => {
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
    expect(await systemDb.georgiaBriefIssue.count({ where: { week: "2028-02-07" } })).toBe(1);
    expect((await publishedBrief(undefined, first)).issue?.items).toHaveLength(1);
    expect((await publishedBrief(undefined, first)).currentStatus).toBeNull();

    fail = true;
    expect(await runWeeklyBriefJob(next, provider)).toMatchObject({
      status: "incomplete",
      failedSources: 1,
    });
    const incomplete = await publishedBrief(undefined, next);
    expect(incomplete.currentStatus).toBe("incomplete");
    expect(incomplete.issue?.week).toBe("2028-02-07");
    expect((await publishedBrief("2028-02-14", next)).issue).toBeNull();
    const attempt = await systemDb.georgiaBriefIssue.findUniqueOrThrow({
      where: { week: "2028-02-14" },
    });
    expect(attempt.checkedAt).toEqual(next);
    expect(attempt.sourceChecks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ state: "FAILED", diagnostic: expect.stringContaining("503") }),
      ]),
    );

    fail = false;
    const retry = new Date("2028-02-15T13:05:00Z");
    expect(await runWeeklyBriefJob(retry, provider)).toEqual({ status: "published", items: 0 });
    const current = await publishedBrief(undefined, retry);
    expect(current.issue).toMatchObject({
      week: "2028-02-14",
      coverageStart: "2028-02-07",
      coverageEnd: "2028-02-15",
      items: [],
    });
    expect(current.archive.map(({ week }) => week)).toEqual(["2028-02-14", "2028-02-07"]);
    expect(await runWeeklyBriefJob(retry, provider)).toEqual({ status: "already-published" });
    expect((await publishedBrief("2028-02-07", retry)).issue?.items).toHaveLength(1);
  });
});
