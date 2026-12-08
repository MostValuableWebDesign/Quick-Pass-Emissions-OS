import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { systemDb } from "@/lib/db";
import { runInScope } from "@/lib/tenancy/context";
import { memberScope } from "@/lib/tenancy/scope";
import { stationChoices } from "@/lib/tenancy/stations";
import { navForRole } from "@/lib/navigation";
import {
  editBrief,
  editorialBrief,
  publishedBrief,
  runWeeklyBriefJob,
} from "@/modules/georgia-brief/service";

const url = process.env.TEST_DATABASE_URL;
const sources = [
  {
    id: "gcaf",
    name: "GCAF",
    url: "https://cleanairforce.com/stations/owners-managers/station-notices",
    mode: "AUTO",
    expectedHeading: "Station Notices",
  },
  {
    id: "kiosk",
    name: "Georgia DOR",
    url: "https://dor.georgia.gov/mvd-self-service-tag-kiosk-faq",
    mode: "AUTO",
    expectedHeading: "Kiosk",
  },
];
const owner = randomUUID();
const manager = randomUUID();
const otherManager = randomUUID();
const operator = randomUUID();
const secondOwner = randomUUID();
const tenant = "brief-" + randomUUID();
const otherTenant = "brief-" + randomUUID();
let unconfirmedStationId = "";
let unconfirmedStationHash = "";
const weeks = ["2028-02-07", "2028-02-14", "2028-02-21"];
const html = () =>
  new Response(
    `<main><h1>Station Notices and Kiosk</h1><p>${"Fixture source content. ".repeat(15)}</p></main>`,
    { headers: { "content-type": "text/html" } },
  );
async function as<T>(userId: string, work: () => Promise<T>) {
  return runInScope(await memberScope(userId, null), work);
}

describe.skipIf(!url)("shared Georgia Weekly Brief in isolated PostgreSQL", () => {
  beforeAll(async () => {
    if (!new URL(url!).pathname.endsWith("_test") || process.env.DATABASE_URL !== url)
      throw new Error("The weekly brief tests need the protected isolated database.");
    vi.stubEnv("GEORGIA_BRIEF_OPERATOR_USER_IDS", operator);
    vi.stubEnv("GEORGIA_BRIEF_SOURCES", JSON.stringify(sources));
    await systemDb.business.createMany({
      data: [
        { id: tenant, slug: tenant, name: "Georgia preview fixture" },
        { id: otherTenant, slug: otherTenant, name: "Second Georgia preview fixture" },
      ],
    });
    const [georgia, other] = await Promise.all([
      systemDb.station.create({
        data: {
          businessId: tenant,
          name: "Georgia fixture",
          stationHash: randomUUID(),
          emissionsProgram: "GEORGIA",
        },
      }),
      systemDb.station.create({
        data: {
          businessId: tenant,
          name: "Other program fixture",
          stationHash: randomUUID(),
          emissionsProgram: null,
        },
      }),
      systemDb.station.create({
        data: {
          businessId: otherTenant,
          name: "Second Georgia fixture",
          stationHash: randomUUID(),
          emissionsProgram: "GEORGIA",
        },
      }),
    ]);
    unconfirmedStationId = other.id;
    unconfirmedStationHash = other.stationHash;
    await systemDb.user.createMany({
      data: [
        {
          id: owner,
          role: "OWNER",
          businessId: tenant,
          name: "Owner",
          email: owner + "@example.test",
        },
        {
          id: manager,
          role: "ADMIN",
          businessId: tenant,
          name: "Manager",
          email: manager + "@example.test",
          allStations: false,
          businessWideAccess: false,
        },
        {
          id: otherManager,
          role: "ADMIN",
          businessId: tenant,
          name: "Other Manager",
          email: otherManager + "@example.test",
          allStations: false,
        },
        {
          id: operator,
          role: "OWNER",
          businessId: tenant,
          name: "Operator",
          email: operator + "@example.test",
        },
        {
          id: secondOwner,
          role: "OWNER",
          businessId: otherTenant,
          name: "Second Owner",
          email: secondOwner + "@example.test",
        },
      ],
    });
    await systemDb.userStationAccess.createMany({
      data: [
        { stationId: georgia.id, userId: manager },
        { stationId: other.id, userId: otherManager },
      ],
    });
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await systemDb.$disconnect();
  });

  it("deduplicates Monday preparation, gates publication on review, archives across workspaces and never publishes a failed or incomplete quiet week", async () => {
    const now = new Date(weeks[0] + "T13:05:00Z");
    const fetcher = vi.fn(async () => html());
    const preparations = await Promise.all(
      Array.from({ length: 4 }, () => runWeeklyBriefJob(now, fetcher)),
    );
    expect(preparations.filter(({ status }) => status === "prepared")).toHaveLength(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(await systemDb.georgiaBriefIssue.count({ where: { week: weeks[0] } })).toBe(1);
    expect((await as(owner, publishedBrief))?.issue).toBeNull();
    expect((await as(manager, publishedBrief))?.issue).toBeNull();
    expect(await as(otherManager, publishedBrief)).toBeNull();
    await expect(as(owner, editorialBrief)).rejects.toThrow("Platform operator access");
    await expect(
      as(manager, () => editBrief(weeks[0], 2, { kind: "publish", confirmQuiet: true })),
    ).rejects.toThrow("Platform operator access");

    const edit = async (week: string, change: unknown) => {
      const draft = (await as(operator, () => editorialBrief(week))).issue!;
      return as(operator, () => editBrief(week, draft.version, change));
    };
    const review = async (week: string, sourceId: string, evidence = "") =>
      edit(week, { kind: "review", sourceId, evidence });
    const publish = async (week: string, confirmQuiet = false) =>
      edit(week, { kind: "publish", confirmQuiet });

    const item = {
      id: randomUUID(),
      headline: "Fixture analyzer notice",
      summary: "Preview-only change.",
      audience: "Georgia inspectors",
      sourceDate: "2028-02-05",
      effectiveDate: "",
      deadline: "",
      action: "Review the official notice.",
      sourceUrl: sources[0].url,
      topic: "PORTAL",
      priority: "OPERATIONS",
    };
    await edit(weeks[0], { kind: "item", item });
    await expect(publish(weeks[0])).rejects.toThrow("Review each official source");
    await review(weeks[0], "gcaf");
    await review(weeks[0], "kiosk");
    await publish(weeks[0]);

    for (const actorId of [owner, manager, secondOwner]) {
      const feed = await as(actorId, publishedBrief);
      expect(feed?.issue?.items).toEqual([item]);
      expect(feed?.archive.map(({ week }) => week)).toEqual([weeks[0]]);
      expect(feed?.issue).not.toHaveProperty("sourceChecks");
    }
    const second = await runWeeklyBriefJob(new Date(weeks[1] + "T13:05:00Z"), async (input) =>
      String(input) === sources[1].url ? new Response(null, { status: 503 }) : html(),
    );
    expect(second).toEqual({ status: "prepared", failedSources: 1 });
    await review(weeks[1], "gcaf");
    await expect(review(weeks[1], "kiosk")).rejects.toThrow("verified this official source");
    await expect(publish(weeks[1], true)).rejects.toThrow("Review each official source");
    expect((await as(manager, publishedBrief))?.issue?.week).toBe(weeks[0]);
    expect((await as(manager, () => publishedBrief(weeks[1])))?.issue).toBeNull();

    await review(
      weeks[1],
      "kiosk",
      "Reviewed the alternate official DOR notice archive for the dates.",
    );
    await expect(publish(weeks[1])).rejects.toThrow("no significant changes");
    await publish(weeks[1], true);
    const latest = await as(manager, publishedBrief);
    expect(latest?.issue).toMatchObject({ week: weeks[1], coverageStart: weeks[0], items: [] });
    expect(latest?.archive.map(({ week }) => week)).toEqual([weeks[1], weeks[0]]);
    expect((await as(manager, () => publishedBrief(weeks[0])))?.issue?.items).toEqual([item]);
    expect(await systemDb.stationGcafConnection.count({ where: { businessId: tenant } })).toBe(0);
  });

  it("shows the brief to admins with a verified GCAF station even without a saved program flag", async () => {
    expect(await as(otherManager, publishedBrief)).toBeNull();
    expect((await as(otherManager, stationChoices)).georgiaBrief).toBe(false);

    await systemDb.stationGcafConnection.create({
      data: {
        businessId: tenant,
        stationId: unconfirmedStationId,
        stationHash: unconfirmedStationHash,
        status: "READY",
        verifiedAt: new Date("2028-02-01T12:00:00.000Z"),
        verifiedStationNumber: "GA-TEST-0042",
      },
    });

    const workspace = await as(otherManager, stationChoices);
    expect(workspace.georgiaBrief).toBe(true);
    const emissionsLinks = navForRole("ADMIN", { georgiaBrief: workspace.georgiaBrief })
      .filter((section) => section.id === "emissions")
      .flatMap((section) => section.items)
      .map((item) => item.href);
    expect(emissionsLinks).toContain("/emissions/georgia-weekly-brief");
    expect(await as(otherManager, publishedBrief)).not.toBeNull();
  });

  it("shows the brief for Quick Pass's verified environment-managed GCAF station", async () => {
    const stationNumber = "BRIEF-ENV-TEST";
    const stationHash = createHash("sha256").update(stationNumber).digest("hex");
    vi.stubEnv("GA_STATION_ID", stationNumber);
    await systemDb.stationGcafConnection.deleteMany({
      where: { stationId: unconfirmedStationId },
    });
    await systemDb.business.update({
      where: { id: tenant },
      data: { environmentIntegrations: true },
    });
    await systemDb.station.update({
      where: { id: unconfirmedStationId },
      data: { stationHash, emissionsProgram: null },
    });

    const workspace = await as(otherManager, stationChoices);
    expect(workspace.georgiaBrief).toBe(true);
    expect(
      navForRole("ADMIN", { georgiaBrief: workspace.georgiaBrief })
        .filter((section) => section.id === "emissions")
        .flatMap((section) => section.items)
        .map((item) => item.href),
    ).toContain("/emissions/georgia-weekly-brief");
    expect(await as(otherManager, publishedBrief)).not.toBeNull();
  });
});
