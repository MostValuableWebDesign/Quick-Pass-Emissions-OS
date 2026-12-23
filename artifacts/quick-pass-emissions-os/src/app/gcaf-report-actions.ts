"use server";
import { requireRole } from "@/lib/require-role";
import {
  changeSchedule,
  requestJob,
  previewManual,
  decide,
} from "@/modules/gcaf/retrieval/jobs";
import { independentReports } from "@/modules/gcaf/retrieval/view";
import { businessDate } from "@/lib/time";

export async function reportAction(data: FormData) {
  const owner = await requireRole(["OWNER"]);
  if (!independentReports(owner)) return false;
  try {
    const action = data.get("action"),
      stationId = data.get("station"),
      kind = data.get("kind");
    const start = data.get("start"),
      end = data.get("end");
    if (action === "preview") {
      const file = data.get("file"),
        reported = data.get("total");
      if (
        !(file instanceof File) ||
        file.size > 500000 ||
        !file.name.toLowerCase().endsWith(".csv") ||
        data.get("ack") !== "on"
      )
        return false;
      const body = new TextDecoder("utf-8", {
        fatal: true,
        ignoreBOM: true,
      }).decode(await file.arrayBuffer());
      await previewManual(owner.id, {
        stationId,
        start,
        end,
        body,
        total: reported ? Number(reported) : null,
      });
    } else if (action === "queue") {
      const today = businessDate();
      await requestJob(owner.id, {
        stationId,
        kind,
        start: kind === "HISTORY" ? start : today,
        end: kind === "HISTORY" ? end : today,
      });
    } else if (action === "enable" || action === "disable") {
      await changeSchedule(owner.id, {
        stationId,
        kind,
        enabled: action === "enable",
      });
    } else await decide(owner.id, { action, jobId: data.get("job") });
    return true;
  } catch {
    return false;
  }
}
