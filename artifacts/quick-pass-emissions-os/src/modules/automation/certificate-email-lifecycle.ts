import type { Tx } from "../phase2";
import {
  certificateBalanceIsCurrent,
  type CertificatePortalStatus,
} from "../certificates/portal-types";

/** Runs in the same serialized transaction as a successful GCAF cache write.
 * This preserves a recovery even if the next background check happens after a later drop.
 */
export async function closeRecoveredCertificateIncidents(
  tx: Tx,
  scope: string,
  status: CertificatePortalStatus,
  now: Date,
) {
  if (!certificateBalanceIsCurrent(status, now)) return;
  const incidents = await tx.certificateEmailIncident.findMany({
    where: {
      scope,
      closedAt: null,
      kind: { in: status.balance! > status.threshold ? ["STALE", "REORDER"] : ["STALE"] },
    },
    select: { id: true },
  });
  const ids = incidents.map((incident) => incident.id);
  if (!ids.length) return;
  await tx.certificateEmailIncident.updateMany({
    where: { id: { in: ids }, closedAt: null },
    data: { closedAt: now },
  });
  await tx.certificateAlertEmail.updateMany({
    where: { incidentId: { in: ids }, status: { in: ["PENDING", "RUNNING", "FAILED"] } },
    data: {
      status: "CANCELLED",
      leaseToken: null,
      leaseUntil: null,
      failure: "Successful GCAF refresh resolved the incident.",
    },
  });
}
