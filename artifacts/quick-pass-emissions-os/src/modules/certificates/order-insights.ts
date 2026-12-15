import { Temporal } from "@js-temporal/polyfill";
import { addDays } from "@/lib/time";
import { CERTIFICATE_ANALYZER, type CertificatePortalStatus } from "./portal-types";
import type { CertificateOrderRecord } from "./order-history-source";

export function certificateOrderInsights(
  orders: CertificateOrderRecord[],
  portal: CertificatePortalStatus,
  today: string,
  settings: {
    windowDays: number | null;
    leadDays: number | null;
    reorderPoint: number | null;
  } | null,
) {
  const windowDays = settings?.windowDays ?? 30;
  const start = addDays(today, 1 - windowDays);
  const byDate = new Map<string, number>();
  for (const order of orders) {
    if (order.analyzer !== CERTIFICATE_ANALYZER || order.quantity <= 0 || order.saleDate > today)
      continue;
    byDate.set(order.saleDate, (byDate.get(order.saleDate) ?? 0) + order.quantity);
  }
  const allDates = [...byDate.keys()].sort();
  const recentDates = allDates.filter((date) => date >= start);
  // Until two order dates fall in the configured window, use the most recent
  // completed interval from saved history instead of showing no estimate.
  const sampleMode = recentDates.length >= 2 ? "recent" : "history";
  const dates = sampleMode === "recent" ? recentDates : allDates.slice(-2);
  const first = dates.at(0) ?? null;
  const last = dates.at(-1) ?? null;
  const days = first && last ? Temporal.PlainDate.from(first).until(last).days : 0;
  // Replenishment cadence is a planning proxy, not proof of actual consumption.
  // Exclude the final purchase: there is no following order interval for it yet.
  const quantity = dates.slice(0, -1).reduce((sum, date) => sum + byDate.get(date)!, 0);
  const averageOrderIntervalDays = days > 0 && dates.length > 1 ? days / (dates.length - 1) : null;
  const averageDailyRate = days > 0 ? quantity / days : null;
  const reorderAt = Math.max(
    portal.threshold,
    settings?.reorderPoint ?? 0,
    averageDailyRate === null || settings?.leadDays == null
      ? 0
      : Math.ceil(averageDailyRate * settings.leadDays),
  );
  const daysRemaining =
    averageDailyRate !== null && averageDailyRate > 0 && portal.balance !== null
      ? Math.ceil(portal.balance / averageDailyRate)
      : null;
  return {
    balance: portal.balance,
    averageOrderIntervalDays,
    averageDailyRate,
    sampleQuantity: quantity,
    reorderAt,
    daysRemaining,
    depletionDate: daysRemaining === null ? null : addDays(today, daysRemaining),
    sampleStart: first,
    sampleEnd: last,
    sampleDays: days,
    sampleMode,
    windowDays,
    leadDays: settings?.leadDays ?? null,
  };
}
