import { certificatePortalLogin } from "@/lib/tenancy/integrations";
import { z } from "zod";
import { db } from "@/lib/db";
import { businessDate } from "@/lib/time";
import { approvalRoles, audit, BusinessError, phase2, type Tx } from "../phase2";
import {
  CERTIFICATE_PORTAL_SCOPE,
  readCertificatePortalStatusFrom,
  refreshCertificateBalance,
} from "./portal";
import { fetchCertificateOrderHistory } from "./order-history-source";
import { certificateOrderInsights } from "./order-insights";
import type { SourceRefreshStatus } from "@/lib/source-refresh";
import { certificatePortalConnection } from "./connection";

export const CERTIFICATE_HISTORY_ACTION = "CERTIFICATE_ORDER_HISTORY_CACHED";
const FAILURE = "CERTIFICATE_ORDER_HISTORY_FAILED";
const ATTEMPT = "CERTIFICATE_ORDER_HISTORY_STARTED";
const snapshotSchema = z.object({
  checkedAt: z.string().datetime(),
  orders: z
    .array(
      z.object({
        transactionId: z.string(),
        analyzer: z.string(),
        quantity: z.number().int().min(-2_000_000_000).max(2_000_000_000),
        saleDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        saleTime: z.string(),
        analyzerFlag: z.string(),
      }),
    )
    .max(10000),
});

export async function readCertificateInsightsFrom(
  client: Pick<Tx, "auditLog" | "certificateSetting">,
  now = new Date(),
) {
  const today = businessDate(now);
  const portal = await readCertificatePortalStatusFrom(client, now);
  const settings = await client.certificateSetting.findUnique({ where: { id: "certificates" } });
  if (!portal.connected)
    return {
      checkedAt: null,
      orders: [],
      metrics: certificateOrderInsights([], portal, today, settings),
      portal,
      error: null,
    };
  const [snapshot, failed] = await Promise.all([
    client.auditLog.findFirst({
      where: { entityId: CERTIFICATE_PORTAL_SCOPE, action: CERTIFICATE_HISTORY_ACTION },
      orderBy: { createdAt: "desc" },
    }),
    client.auditLog.findFirst({
      where: { entityId: CERTIFICATE_PORTAL_SCOPE, action: FAILURE },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  const parsed = snapshotSchema.safeParse(snapshot?.details);
  const history = parsed.success ? parsed.data : { checkedAt: null, orders: [] };
  return {
    ...history,
    metrics: certificateOrderInsights(history.orders, portal, today, settings),
    portal,
    error:
      failed && (!snapshot || failed.createdAt >= snapshot.createdAt)
        ? "Order report refresh failed. Any saved history is still shown and may be out of date."
        : null,
  };
}
export async function readCertificateInsights(now = new Date()) {
  return readCertificateInsightsFrom(db, now);
}
export type CertificateInsightsData = Awaited<ReturnType<typeof readCertificateInsights>>;

export async function refreshCertificateInsights(actorId: string, force: boolean) {
  if (!(await certificatePortalConnection())) {
    const data = await readCertificateInsights();
    return {
      ...data,
      sourceStatuses: { orders: "blocked" as const, balance: "blocked" as const },
    };
  }
  let ordersStatus: SourceRefreshStatus = await phase2(actorId, approvalRoles, async (tx) => {
    const recent = await tx.auditLog.findFirst({
      where: {
        entityId: CERTIFICATE_PORTAL_SCOPE,
        action: { in: [CERTIFICATE_HISTORY_ACTION, ATTEMPT] },
      },
      orderBy: { createdAt: "desc" },
    });
    if (
      recent &&
      Date.now() - recent.createdAt.getTime() <
        (recent.action === ATTEMPT ? 60000 : force ? 60000 : 3600000)
    )
      return recent.action === CERTIFICATE_HISTORY_ACTION && !force ? "cached" : "blocked";
    await audit(tx, actorId, ATTEMPT, CERTIFICATE_PORTAL_SCOPE, { station: "GA102539" });
    return "checking";
  });
  if (ordersStatus === "checking") {
    try {
      const connection = await certificatePortalConnection();
      if (!connection) throw new BusinessError("GCAF not connected.");
      const snapshot = await fetchCertificateOrderHistory(
        await certificatePortalLogin(),
        undefined,
        connection,
      );
      await phase2(actorId, approvalRoles, (tx) =>
        audit(tx, actorId, CERTIFICATE_HISTORY_ACTION, CERTIFICATE_PORTAL_SCOPE, snapshot),
      );
      ordersStatus = "source";
    } catch (error) {
      ordersStatus = "failed";
      await phase2(actorId, approvalRoles, (tx) =>
        audit(tx, actorId, FAILURE, CERTIFICATE_PORTAL_SCOPE, {
          message:
            error instanceof BusinessError
              ? error.message
              : "Certificate history could not be loaded.",
        }),
      );
    }
  }
  const balance = await refreshCertificateBalance(actorId, force);
  return {
    ...(await readCertificateInsights()),
    sourceStatuses: { orders: ordersStatus, balance: balance.sourceStatus },
  };
}
