import type { Tx } from "../phase2";

type Count = {
  id: string;
  employeeId: string;
  count: number;
  version: number;
  approvedAt: Date | null;
};

/** Attendance includes physical free retests, while commission retains eligible-car counts. */
export async function employeeTestActivity(tx: Tx, counts: Count[]) {
  const activity = new Map(counts.map((count) => [count.id, count.count]));
  if (!counts.length) return activity;
  const reconciliations = await tx.stationReconciliation.findMany({
    where: { dailyEmissionId: { in: counts.map((count) => count.id) } },
    select: { dailyEmissionId: true, countVersion: true, evidence: true },
  });
  const byId = new Map(counts.map((count) => [count.id, count]));
  for (const reconciliation of reconciliations) {
    const count = byId.get(reconciliation.dailyEmissionId);
    if (
      !count ||
      reconciliation.countVersion !== count.version - (count.approvedAt ? 1 : 0) ||
      !Array.isArray(reconciliation.evidence)
    )
      continue;
    const physicalTests = reconciliation.evidence.filter(
      (entry) =>
        entry !== null &&
        typeof entry === "object" &&
        !Array.isArray(entry) &&
        entry.employeeId === count.employeeId,
    ).length;
    activity.set(count.id, Math.max(count.count, physicalTests));
  }
  return activity;
}
