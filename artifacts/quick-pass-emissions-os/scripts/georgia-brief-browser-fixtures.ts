import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { PrismaClient } from "@prisma/client";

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
  await db.business.update({
    where: { id: owner.businessId! },
    data: { environmentIntegrations: false },
  });
  await db.user.update({
    where: { id: managerId },
    data: { allStations: false, businessWideAccess: false },
  });
  env.GA_DASHBOARD_USERNAME = "";
  env.GA_DASHBOARD_PASSWORD = "";
  env.CRON_SECRET = randomBytes(32).toString("hex");
  env.GEORGIA_BRIEF_OPERATOR_USER_IDS = ownerId;
  env.GEORGIA_BRIEF_SOURCES = JSON.stringify([
    {
      id: "preview-gcaf",
      name: "Preview GCAF",
      url: "https://cleanairforce.com/brief-preview/index",
      expectedHeading: "Official preview notices",
    },
    {
      id: "preview-epd",
      name: "Preview Georgia EPD",
      url: "https://epd.georgia.gov/brief-preview/index",
      expectedHeading: "Official preview notices",
    },
  ]);
  const clockFile = path.join(directory, "georgia-brief-clock.txt");
  env.E2E_PAYDAY_CLOCK_FILE = clockFile;
  await writeFile(clockFile, "2026-11-09T13:05:00Z", { mode: 0o600 });
  await writeFile(path.join(directory, "georgia-brief-source-state.txt"), "news", { mode: 0o600 });
  const script = (name: string) => pathToFileURL(path.join(process.cwd(), "scripts", name)).href;
  env.NODE_OPTIONS =
    `${env.NODE_OPTIONS ?? ""} --import=${script("payday-browser-clock.mjs")} --import=${script("georgia-brief-browser-provider.mjs")}`.trim();
  await db.georgiaBriefIssue.create({
    data: {
      week: "2026-11-02",
      coverageStart: "2026-10-26",
      coverageEnd: "2026-11-01",
      publishedAt: new Date("2026-11-02T13:00:00Z"),
    },
  });
}
