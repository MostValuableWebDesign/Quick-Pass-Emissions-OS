import { z } from "zod";
import { db } from "../db";
import { id } from "../validation";
import { currentScope } from "./scope";
import { hasGeorgiaStation } from "@/modules/station/emissions-program";

/** Validate a station selection against the signed-in business (scoped read). */
export async function verifiedStationIds(values: string[]) {
  const ids = z
    .array(id)
    .max(200)
    .parse([...new Set(values)]);
  if (!ids.length) return [];
  const stations = await db.station.findMany({
    where: { id: { in: ids }, active: true },
    select: { id: true },
  });
  if (stations.length !== ids.length) throw new Error("Choose stations in this business only.");
  return ids;
}

/** Stations the current member may switch between, with the active one marked. */
export async function stationChoices() {
  const scope = await currentScope();
  const stations = await db.station.findMany({
    where: { active: true, stationHash: { in: scope.stationHashes } },
    select: { id: true, name: true, stationHash: true, emissionsProgram: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return {
    businessName: scope.businessName,
    activeStationId: scope.activeStationId,
    stations: stations.map(({ id, name }) => ({ id, name })),
    georgiaBrief: await hasGeorgiaStation(stations),
  };
}
