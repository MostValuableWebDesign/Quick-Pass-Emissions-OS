import type { Tx } from "../phase2";
import { connectedGcafStationHash } from "./service";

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
