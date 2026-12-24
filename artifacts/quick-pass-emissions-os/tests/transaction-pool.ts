// Called only on a disposable, policy-installed Phase 2/3 fixture.
// Never forward an installer or production credential to a pooler.
import { PrismaClient } from "@prisma/client";
import { expect } from "vitest";
import { Client } from "pg";
import { tenantClient } from "../src/lib/tenancy/runtime";
import { runInScope, type TenantScope } from "../src/lib/tenancy/context";

export async function verifyTransactionPool(
  login: URL,
  scope: TenantScope,
  other: { id: string; businessId: string; stationHash: string },
) {
  const port = process.env.QP_TEST_POOL_PORT;
  if (!port) return;
  if (
    process.env.NODE_ENV !== "test" ||
    process.env.REPLIT_DEPLOYMENT ||
    process.env.EXPECTED_DATABASE_ID ||
    login.username !== "qp_app" ||
    login.hostname !== "127.0.0.1" ||
    !/^\/drill_[a-f0-9]{32}_test$/.test(login.pathname) ||
    !/^[1-9]\d{3,4}$/.test(port) ||
    Number(port) > 65535 ||
    login.port === port
  )
    throw Error("Expected separate local pooler");
  const endpoint = new URL(login);
  endpoint.port = port;
  endpoint.search = "";
  const clients = [
    new Client({ connectionString: endpoint.href }),
    new Client({ connectionString: endpoint.href }),
  ];
  const prisma = new PrismaClient({
    datasourceUrl: endpoint.href + "?connection_limit=2&pgbouncer=true",
  });
  const scoped = tenantClient(prisma, true);
  const pids = new Set<number>();
  const clean = async (client: Client) => {
    const {
      rows: [check],
    } = await client.query(
      `SELECT pg_backend_pid() pid,session_user=current_user AND current_user='qp_app'
      AND current_database()=$1 AND inet_server_port()=$2 AND inet_server_addr()='127.0.0.1'::inet
      AND nullif(current_setting('qp.business',true),'') IS NULL
      AND nullif(current_setting('qp.station',true),'') IS NULL AS clean`,
      [login.pathname.slice(1), Number(login.port)],
    );
    expect(check.clean).toBe(true);
    pids.add(check.pid);
  };
  try {
    for (const client of clients) await client.connect();
    for (let i = 0; i < 12; i++) {
      const client = clients[i % 2];
      await clean(client);
      await client.query("BEGIN; SET LOCAL ROLE qp_tenant");
      await client.query("SELECT set_config('qp.business',$1,true)", [
        Buffer.from(scope.businessId).toString("hex"),
      ]);
      if (i % 3 === 0) {
        await expect(client.query("SELECT 1/0")).rejects.toMatchObject({
          code: "22012",
        });
        await client.query("ROLLBACK");
      } else await client.query(i % 3 === 1 ? "COMMIT" : "ROLLBACK");
      await clean(clients[1 - (i % 2)]);
    }
    const a = { ...scope, restrictedStations: true, owner: false };
    const b = {
      ...a,
      businessId: other.businessId,
      userId: null,
      activeStationHash: other.stationHash,
      activeStationId: other.id,
      stationHashes: [other.stationHash],
      businessStationHashes: [other.stationHash],
      environmentIntegrations: false,
    };
    await Promise.all(
      Array.from({ length: 16 }, async (_, i) => {
        const target = i % 2 ? a : b;
        await runInScope(target, async () => {
          const records = await scoped.$queryRawUnsafe<
            { pid: number; id: string; businessId: string }[]
          >('SELECT pg_backend_pid() pid,id,"businessId" FROM "Station"');
          expect(records).toHaveLength(1);
          expect(records[0].id).toBe(target.activeStationId);
          expect(records[0].businessId).toBe(target.businessId);
          pids.add(records[0].pid);
        });
      }),
    );
    await clean(clients[0]);
    expect(pids.size).toBe(1);
    console.log(
      "Verified one reused backend, 12 transaction outcomes and 16 concurrent Prisma station reads",
    );
  } finally {
    await prisma.$disconnect();
    for (const client of clients) await client.end();
  }
}
