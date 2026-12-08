import { createHash, randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { addDays, businessDate } from "../src/lib/time";

export async function georgiaBriefBrowserFixtures(
  db: PrismaClient,
  env: NodeJS.ProcessEnv,
  directory: string,
  ownerId: string,
  managerId: string,
) {
  const owner = await db.user.findUniqueOrThrow({
    where: { id: ownerId },
    select: { businessId: true },
  });
  const businessId = owner.businessId!;
  await db.business.update({ where: { id: businessId }, data: { environmentIntegrations: false } });
  env.GA_DASHBOARD_USERNAME = "";
  env.GA_DASHBOARD_PASSWORD = "";
  env.GEORGIA_BRIEF_OPERATOR_USER_IDS = ownerId;
  const source = {
    id: "fixture-gcaf",
    name: "Georgia’s Clean Air Force · Station Notices",
    url: "https://cleanairforce.com/stations/owners-managers/station-notices",
    mode: "AUTO",
    expectedHeading: "Station Notices",
  };
  env.GEORGIA_BRIEF_SOURCES = JSON.stringify([source]);
  const [georgia, other] = await Promise.all(
    (["GEORGIA", null] as const).map((emissionsProgram) =>
      db.station.create({
        data: {
          businessId,
          name:
            emissionsProgram === "GEORGIA"
              ? "Georgia preview station"
              : "Other program preview station",
          stationHash: createHash("sha256").update(randomUUID()).digest("hex"),
          emissionsProgram,
        },
      }),
    ),
  );
  await db.user.update({
    where: { id: managerId },
    data: { allStations: false, businessWideAccess: false },
  });
  await db.userStationAccess.create({ data: { userId: managerId, stationId: georgia.id } });
  const today = businessDate();
  const daysSinceMonday = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7;
  const draft = addDays(today, -daysSinceMonday);
  const latest = addDays(draft, -7);
  const archive = addDays(draft, -14);
  const time = (week: string) => new Date(week + "T14:00:00Z");
  const coverage = (week: string) => ({
    week,
    coverageStart: addDays(week, -7),
    coverageEnd: addDays(week, -1),
  });
  await db.georgiaBriefIssue.createMany({
    data: [
      { ...coverage(archive), publishedAt: time(archive) },
      {
        ...coverage(latest),
        publishedAt: time(latest),
        items: [
          {
            id: randomUUID(),
            headline: "Preview · Kiosk reference",
            summary: "Sample article for the kiosk-only label.",
            audience: "Station teams that handle tag renewal questions",
            sourceUrl: "https://dor.georgia.gov/mvd-self-service-tag-kiosk-faq",
            sourceDate: "",
            effectiveDate: "",
            action: "",
            topic: "KIOSK",
            priority: "INFORMATION",
          },
          {
            id: randomUUID(),
            headline: "Preview · Inspector renewal deadline",
            summary: "Sample article for an urgent deadline.",
            audience: "Georgia inspectors",
            sourceUrl: source.url,
            sourceDate: addDays(latest, -3),
            effectiveDate: addDays(draft, 14),
            deadline: addDays(draft, 28),
            action: "Check the official source for help.",
            topic: "INSPECTOR",
            priority: "DEADLINE",
          },
        ],
      },
      {
        ...coverage(draft),
        checkedAt: time(draft),
        sourceChecks: [
          {
            id: source.id,
            name: source.name,
            url: source.url,
            state: "FAILED",
            fingerprint: null,
            diagnostic: "The official site returned HTTP 503.",
          },
        ],
      },
    ],
  });
  await writeFile(
    path.join(directory, "georgia-brief.json"),
    JSON.stringify({
      latest,
      archive,
      draft,
      managerId,
      georgia: georgia.id,
      other: other.id,
      sourceUrl: source.url,
    }),
    { mode: 0o600 },
  );
}
