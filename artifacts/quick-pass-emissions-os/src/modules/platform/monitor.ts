import { z } from "zod";
import { Client, type PoolClient } from "pg";
import { requireAccess as check } from "@/modules/identity/boundary";
import { syntheticDatabase } from "@/modules/gcaf/independent/boundary";
import { monitoring, type Signals } from "./metrics";
const count = z.int().min(0).max(2147483647).nullable();
const measurement = z.strictObject({
  observed: z.coerce.date(),
  app: z.boolean().nullable(),
  db: z.boolean().nullable(),
  cpu: z.number().min(0).max(100).nullable(),
  storage: count,
  mail: count,
  lag: count,
});
// Single sample from a local collector. Missing probes must stay null.
export async function observe(raw: unknown) {
  const url = process.env.QP_MONITOR_URL;
  check(
    url &&
      syntheticDatabase(url) &&
      !process.env.REPLIT_DEPLOYMENT &&
      !process.env.EXPECTED_DATABASE_ID &&
      (process.env.NODE_ENV === "test" ||
        process.env.NODE_ENV === "development") &&
      process.env.QP_PLATFORM === "isolated" &&
      /^\/drill_[0-9a-f]{32}_test$/.test(new URL(url).pathname) &&
      new URL(url).username === "qp_sampler",
  );
  const v = measurement.parse(raw);
  const tx = new Client({ connectionString: url });
  await tx.connect();
  try {
    await tx.query("BEGIN");
    await tx.query("SET LOCAL ROLE qp_operator_monitor");
    const r = await tx.query(
      `INSERT INTO platform.observation(observed,app,db,cpu,storage,mail,lag)
  SELECT $1,$2,$3,$4,$5,$6,$7 WHERE platform.pin()=$8 AND inet_client_addr()='127.0.0.1'::inet AND inet_server_addr()='127.0.0.1'::inet`,
      [
        v.observed,
        v.app,
        v.db,
        v.cpu,
        v.storage,
        v.mail,
        v.lag,
        process.env.QP_OPERATOR_PIN,
      ],
    );
    check(r.rowCount === 1);
    await tx.query("SELECT platform.sample_alerts()");
    await tx.query("COMMIT");
  } finally {
    await tx.end();
  }
}
export async function healthReport(tx: Pick<PoolClient, "query">) {
  const {
    rows: [s],
  } = await tx.query<Signals>("SELECT * FROM platform.signals");
  const {
    rows: [p],
  } = await tx.query<
    z.infer<typeof measurement> & { prior: number | null; fresh: boolean }
  >(`SELECT o.*,
 (SELECT storage FROM platform.observation WHERE observed BETWEEN o.observed-interval '25 hours' AND o.observed-interval '24 hours' ORDER BY observed DESC LIMIT 1) AS prior,
 observed>clock_timestamp()-interval '5 minutes' AS fresh FROM platform.observation o ORDER BY observed DESC LIMIT 1`);
  const services = monitoring(s, s.drift, undefined);
  const set = (name: string, value: string, failed: boolean | undefined) => {
    const item = services.find((i) => i.name === name)!;
    item.status =
      failed === undefined
        ? "Unavailable"
        : !p?.fresh
          ? "Stale"
          : failed
            ? "Review"
            : "Healthy";
    item.value = failed === undefined ? "No observation" : value;
  };
  set(
    "Application",
    p?.app ? "Available" : "Unavailable",
    p?.app == null ? undefined : !p.app,
  );
  set(
    "Database",
    p?.db ? "Available" : "Unavailable",
    p?.db == null ? undefined : !p.db,
  );
  set(
    "Workers",
    s.running + " running · " + s.waiting + " queued · " + p?.lag + "s lag",
    p?.lag == null ? undefined : p.lag > 60,
  );
  if (p?.lag == null)
    services.find((i) => i.name === "Workers")!.value =
      s.running + " running · " + s.waiting + " queued · Lag unavailable";
  set(
    "Email delivery",
    p?.mail + " failed",
    p?.mail == null ? undefined : p.mail > 0,
  );
  set(
    "CPU utilization",
    p?.cpu + "%",
    p?.cpu == null ? undefined : p.cpu >= 85,
  );
  set(
    "Private storage",
    p?.storage +
      " MiB · " +
      (p?.prior == null || p.storage == null
        ? "Daily change unavailable"
        : p.storage - p.prior + " MiB / day"),
    p?.storage == null
      ? undefined
      : p.prior != null && p.storage > p.prior * 1.25,
  );
  const { rows } = await tx.query<{
    channel: string;
    connections: number;
    issues: number;
    stale: number;
  }>(
    "SELECT channel,connections,issues,stale FROM integration.summary ORDER BY channel",
  );
  for (const r of rows)
    services.push({
      next: "Check isolated integration retries and authorizations.",
      name:
        r.channel === "STRIPE"
          ? "Stripe test reconciliation"
          : "Transactional mail",
      value:
        r.connections +
        " observed · " +
        r.issues +
        " issues · " +
        r.stale +
        " stale",
      status: r.issues ? "Review" : r.stale ? "Stale" : "Healthy",
    });
  const guidance: Record<string, string> = {
    "Access denials":
      "Review operator audit events and revoke compromised sessions.",
    "Worker delay":
      "Check overdue leases and delivery retries before adding capacity.",
    "Provider and imports":
      "Inspect provider cooldowns and import checkpoints.",
    Availability: "Verify the independent application and database probes.",
    Collector: "Restore the sampler and check the last observation time.",
    Delivery: "Review mail receipts and failed automations.",
    Reconciliation:
      "Check the oldest inbox event against Stripe test evidence.",
    "Storage growth":
      "Verify the daily baseline and private evidence retention.",
    "Processor load": "Reduce background concurrency before scaling.",
  };
  const alerts = await tx.query<{
    signal: string;
    state: string;
    changed: Date | null;
  }>(`SELECT c.*,a.observed changed FROM platform.conditions c
 LEFT JOIN LATERAL (SELECT * FROM platform.alert WHERE signal=c.signal ORDER BY observed DESC LIMIT 1) a ON a.state=c.state
 WHERE c.state<>'CLEAR' ORDER BY c.signal`);
  for (const a of alerts.rows)
    services.push({
      name: a.signal,
      status: a.state === "UNKNOWN" ? "Unavailable" : "Review",
      value: a.changed
        ? "Since " +
          a.changed.toISOString().slice(0, 16).replace("T", " ") +
          " UTC"
        : "Awaiting sample",
      next: guidance[a.signal],
    });
  for (const item of services)
    if (item.status === "Unknown") item.status = "Unavailable";
  return {
    services,
    pending: s.pending,
    setup: s.setup,
    observed: p?.observed as Date | undefined,
  };
}
