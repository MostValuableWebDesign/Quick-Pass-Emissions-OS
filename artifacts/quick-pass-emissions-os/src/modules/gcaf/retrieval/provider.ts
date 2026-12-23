import { randomUUID } from "node:crypto";
import type { GcafWork } from "@prisma/client";
import { monthWindows } from "../../station/history/rules";
import {
  portalHistoryExport,
  PortalSession,
  PortalRetryError,
} from "../../station/portal-client";
import { fetchCertificateBalance } from "../../certificates/portal-source";
import { fetchCertificateOrderHistory } from "../../certificates/order-history-source";
import { createGcafTestProviderTransport } from "../test-provider";
import { syntheticEnabled } from "../independent/boundary";
import { fixtureCustody } from "../independent/custody";
import { ensure, type grant } from "./access";

export type Access = Awaited<ReturnType<typeof grant>>;
export class RetryLater extends Error {
  constructor(
    readonly delay: number,
    readonly providerWide = false,
  ) {
    super("Provider cooldown");
  }
}

// Only the explicit fixture transport is reachable, even on retry. Each page
// gets fresh cookie jars. Account for login, form and export requests as a unit.
export async function retrieve(
  job: GcafWork,
  access: Access,
  signal: AbortSignal,
  reauthorize: () => Promise<void>,
) {
  const { version, analyzer, number } = access;
  ensure(
    syntheticEnabled() &&
      !job.manualId &&
      job.businessId !== "quick-pass" &&
      job.businessId === version.businessId &&
      job.stationId === access.stationId &&
      job.kind === access.operation &&
      job.generation === version.generation &&
      job.permitId === version.permitId &&
      job.state === "RUNNING",
  );
  const permit = async () => {
    signal.throwIfAborted();
    await reauthorize();
    signal.throwIfAborted();
    ensure(
      access.expires > Date.now() &&
        job.leaseUntil &&
        job.leaseUntil.getTime() > Date.now(),
    );
  };
  await permit();
  let providerWide = false;
  return fixtureCustody
    .use(
      {
        businessId: job.businessId,
        permitId: job.permitId,
        generation: job.generation,
      },
      version,
      async (secret) => {
        let requests = 0;
        const session = (balance = false, orders = false) => {
          const synthetic = createGcafTestProviderTransport({
            stationNumber: number,
            stationName: "Synthetic",
            analyzer,
            scenario: "success",
            attemptScopeKey: randomUUID(),
            retrieval: true,
          });
          const limited: typeof fetch = async (url, init) => {
            signal.throwIfAborted();
            ensure(++requests <= 18);
            // Authorization is re-read before each outbound step, even inside
            // a multi-request portal login. Never retry with a shared jar.
            await permit();
            const response = await synthetic(url, init);
            // Let PortalSession parse Retry-After from the response. A thrown
            // transport exception would be sanitized as a generic network failure.
            providerWide =
              response.headers.get("x-synthetic-limit-scope") === "provider";
            return response;
          };
          return new PortalSession(limited, balance, orders, signal);
        };
        const connection = {
          stationId: number,
          stationLabel: number + " - SYNTHETIC",
          analyzer,
        };
        if (job.kind === "CERTIFICATES") {
          const balance = await fetchCertificateBalance(
            secret,
            connection,
            session(true),
          );
          const { orders } = await fetchCertificateOrderHistory(
            secret,
            connection,
            session(false, true),
          );
          ensure(orders.every((o) => o.analyzer === analyzer));
          // Use the existing order parser's minimized fields. No purchase or stock write.
          return { type: "certificates" as const, balance, orders };
        }
        const range = monthWindows(job.start, job.end)[job.cursor];
        const report = await portalHistoryExport(
          range.start,
          range.end,
          { ...secret, station: number },
          session(),
        );
        return { type: "visits" as const, ...range, ...report };
      },
    )
    .catch((error: unknown) => {
      if (error instanceof PortalRetryError)
        throw new RetryLater(Math.max(error.retryAfterMs, 5000), providerWide);
      throw error;
    });
}
export type ResponsePage = Awaited<ReturnType<typeof retrieve>>;
