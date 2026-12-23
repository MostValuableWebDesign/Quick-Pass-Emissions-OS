import { digest } from "../src/modules/station/report";

// Use the real managed-station checks. Each caller supplies its own simulated
// report transport or email sink. The tenant test scope follows GA_STATION_ID.
export async function registerManagedStation(station: string) {
  const url = process.env.TEST_DATABASE_URL;
  if (
    !process.env.VITEST ||
    !url ||
    url !== process.env.DATABASE_URL ||
    !new URL(url).pathname.endsWith("_test") ||
    !station.endsWith("_FIXTURE")
  )
    throw Error("Synthetic managed station required");
  process.env.GA_STATION_ID = station;
  process.env.GA_DASHBOARD_USERNAME = "fixture";
  process.env.GA_DASHBOARD_PASSWORD = "fixture";
  const { systemDb } = await import("../src/lib/db");
  const key = { businessId: "quick-pass", stationHash: digest(station) };
  await systemDb.station.upsert({
    where: key,
    create: { ...key, name: "Synthetic", registeredNumber: true },
    update: { active: true, registeredNumber: true },
  });
}
