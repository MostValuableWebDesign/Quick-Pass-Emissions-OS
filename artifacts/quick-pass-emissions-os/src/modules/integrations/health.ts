import type { Tx } from "../identity/account";
import { stripeMode } from "./stripe";

// Called only after the subscription owner and current membership are checked.
export async function health(tx: Tx, b: string) {
  const signals = await tx.$queryRaw<
    {
      channel: string;
      success: Date | null;
      problem: string | null;
      stale: boolean;
    }[]
  >`SELECT channel,success,problem,observed<now()-interval '24 hours' stale FROM integration.signal WHERE business=${b}`;
  const [connection] = await tx.$queryRaw<{ active: number; total: number }[]>`
 SELECT count(*)::int AS total,count(*) FILTER (WHERE c.status='ACTIVE' AND p.provider='TEST_PROVIDER' AND p."revokedAt" IS NULL AND p."expiresAt">now()
 AND EXISTS(SELECT FROM "GcafCredentialVersion" v JOIN "GcafStationGrant" g USING ("businessId","permitId",generation)
 JOIN "GcafStationAuthority" a USING ("businessId","permitId","stationId")
 WHERE v."businessId"=c."businessId" AND v."permitId"=c."permitId" AND v.generation=c.generation AND v."retiredAt" IS NULL AND v."expiresAt">now()
 AND g."endedAt" IS NULL AND a."revokedAt" IS NULL AND a."expiresAt">now()))::int active
 FROM "GcafConnection" c JOIN "GcafProviderPermit" p ON p."businessId"=c."businessId" AND p.id=c."permitId" WHERE c."businessId"=${b}`;
  const last = await tx.gcafWork.findFirst({
    where: { businessId: b, manualId: null, state: "DONE" },
    select: { updatedAt: true },
    orderBy: { updatedAt: "desc" },
  });
  const failed = await tx.gcafWork.findFirst({
    where: { businessId: b, manualId: null, reason: { not: null } },
    orderBy: { updatedAt: "desc" },
    select: { updatedAt: true },
  });

  return [
    {
      name: "GCAF · synthetic",
      status:
        failed && (!last || failed.updatedAt > last.updatedAt)
          ? "Review recent activity"
          : connection.active + " of " + connection.total + " active",
      success: last?.updatedAt.toISOString(),
      setup: "Review station permissions in Connections or use manual import.",
    },
    ...["STRIPE", "EMAIL"].map((channel) => {
      const billing = channel === "STRIPE",
        row = signals.find((s) => s.channel === channel);
      return {
        name: billing
          ? stripeMode()
            ? "Stripe · test"
            : "Billing · synthetic"
          : "Transactional email · isolated",
        status:
          row?.problem ??
          (row?.stale ? "Stale" : row?.success ? "Healthy" : "No observation"),
        success: row?.success?.toISOString(),
        setup: billing
          ? "Confirm checkout or refresh billing status."
          : "Verify the sender and allowed recipients before delivery.",
      };
    }),
  ];
}
