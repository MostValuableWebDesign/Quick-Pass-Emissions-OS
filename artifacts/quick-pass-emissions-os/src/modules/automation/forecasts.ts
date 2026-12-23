import { addDays } from "@/lib/time";
import { type Tx } from "../phase2";
import { depletion } from "./rules";
import { sumCents } from "../finance/rules";
export async function forecasts(tx: Tx, today: string) {
  const policies = await tx.forecastPolicy.findMany({
    where: { key: "certificates" },
    orderBy: { revision: "desc" },
  });
  const policy = (key: string) => policies.find((p) => p.key === key);
  const stock = await tx.certificateStock.findUnique({ where: { id: "certificates" } });
  const settings = await tx.certificateSetting.findUnique({ where: { id: "certificates" } });
  const cp = policy("certificates");
  const configuredSettings =
    settings &&
    settings.windowDays !== null &&
    settings.leadDays !== null &&
    settings.reorderPoint !== null
      ? {
          ...settings,
          windowDays: settings.windowDays,
          leadDays: settings.leadDays,
          reorderPoint: settings.reorderPoint,
        }
      : null;
  const certificateConfig =
    cp ??
    (configuredSettings
      ? { ...configuredSettings, minimumDays: configuredSettings.windowDays }
      : null);
  const result = [];
  if (certificateConfig) {
    const start = [stock?.openingDate ?? today, addDays(today, 1 - certificateConfig.windowDays)]
      .sort()
      .at(-1)!;
    const movements = await tx.certificateMovement.findMany({
      where: {
        date: { gte: start, lte: today },
        kind: { in: ["USAGE", "VOID"] },
      },
    });
    result.push({
      key: "certificates",
      name: "Certificates",
      unit: "ITEM",
      configured: !!cp,
      ...depletion({
        today,
        openingDate: stock?.openingDate ?? null,
        balance: stock?.balance ?? null,
        ...certificateConfig,
        threshold: cp?.threshold ?? configuredSettings!.reorderPoint,
        used: sumCents(movements.map((m) => -m.delta)),
      }),
      lastPhysicalCountDate: stock?.reconciledDate ?? null,
      limits:
        "USAGE and consumed VOID certificates count as depletion. Physical reconciliations and receipts do not. Missing entries are not evidence of zero official usage; subsequent counts do not prove earlier completeness.",
    });
  } else
    result.push({
      key: "certificates",
      name: "Certificates",
      unit: "ITEM",
      configured: false,
      ...depletion({
        today,
        openingDate: stock?.openingDate ?? null,
        balance: stock?.balance ?? null,
        windowDays: 7,
        minimumDays: 7,
        used: 0,
        leadDays: 0,
        threshold: 0,
      }),
      state: "UNCONFIGURED",
      limits: "Owner must configure observation, minimum coverage and planning threshold.",
    });
  return result;
}
