import type { Tx } from "../phase2";
import { db } from "@/lib/db";
import { connectedGcafStationHash } from "./service";

type GeorgiaStationCandidate = {
  stationHash: string;
  emissionsProgram: string | null;
};

/** Georgia-specific surfaces accept explicit owner confirmation or verified GCAF evidence. */
export async function hasGeorgiaStation(candidates: readonly GeorgiaStationCandidate[]) {
  if (candidates.some((station) => station.emissionsProgram === "GEORGIA")) return true;
  if (!candidates.length) return false;

  const activeConnectedHash = await connectedGcafStationHash();
  if (
    activeConnectedHash &&
    candidates.some((station) => station.stationHash === activeConnectedHash)
  )
    return true;

  const connection = await db.stationGcafConnection.findFirst({
    where: {
      stationHash: { in: candidates.map(({ stationHash }) => stationHash) },
      status: { in: ["READY", "IMPORTING", "NEEDS_ATTENTION"] },
      verifiedAt: { not: null },
      verifiedStationNumber: { not: null },
    },
    select: { stationHash: true },
  });
  return Boolean(connection);
}

export async function readStationEmissionsProgram(tx: Tx, stationHash: string) {
  const [station, connectedHash] = await Promise.all([
    tx.station.findUnique({
      where: { stationHash },
      select: { emissionsProgram: true },
    }),
    connectedGcafStationHash(),
  ]);
  const verifiedByGcaf = connectedHash === stationHash;
  return {
    emissionsProgram: station?.emissionsProgram ?? null,
    verifiedByGcaf,
    isGeorgia: verifiedByGcaf || station?.emissionsProgram === "GEORGIA",
  };
}
