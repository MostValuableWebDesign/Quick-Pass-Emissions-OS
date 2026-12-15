import { z } from "zod";
import { activeStationHash } from "./service";
import { automation } from "../automation/transaction";
import { reconcileReminders } from "../automation/reminders";
import { audit, requireRule } from "../phase2";

const inputSchema = z.object({
  program: z.enum(["UNCONFIRMED", "GEORGIA"]),
});

export async function saveStationEmissionsProgram(
  actorId: string,
  input: unknown,
  now = new Date(),
) {
  const data = inputSchema.parse(input);
  return automation(actorId, ["OWNER"], async (tx, actor) => {
    const stationHash = await activeStationHash();
    const station = await tx.station.findUnique({
      where: { stationHash },
      select: { id: true, emissionsProgram: true },
    });
    requireRule(station, "No active station is available for your account.");

    const nextProgram = data.program === "GEORGIA" ? "GEORGIA" : null;
    if (station.emissionsProgram === nextProgram) return;

    await tx.station.update({
      where: { id: station.id },
      data: { emissionsProgram: nextProgram },
    });
    await audit(tx, actor.id, "STATION_EMISSIONS_PROGRAM_UPDATED", station.id, {
      previousProgram: station.emissionsProgram ?? "UNCONFIRMED",
      newProgram: nextProgram ?? "UNCONFIRMED",
    });
    await reconcileReminders(tx, now, ["CERTIFICATION"]);
  });
}
