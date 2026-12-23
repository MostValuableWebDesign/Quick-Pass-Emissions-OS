// Bounded loopback HTTP + PostgreSQL benchmark. No managed connections or application tables written.
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { strict as assert } from "node:assert";
import { Client, Pool, type PoolClient } from "pg";
import { syntheticDatabase } from "../src/modules/gcaf/independent/boundary";
const now = () => performance.now();
const round = (n: number) => Math.round(n * 100) / 100;
function stats(samples: number[]) {
  const list = samples.slice().sort((a, b) => a - b);
  assert(list.length);
  return [
    list.length,
    ...[0.5, 0.95, 1].map((q) => round(list[Math.ceil(q * list.length) - 1])),
  ];
}
export async function capacity(
  admin: Client,
  dashboard: () => Promise<unknown>,
) {
  const uri = process.env.TEST_DATABASE_URL;
  assert(
    process.env.RUN_CAPACITY === "1" &&
      uri &&
      uri === process.env.DATABASE_URL &&
      syntheticDatabase(uri) &&
      /^\/drill_[a-f0-9]{32}_test$/.test(new URL(uri).pathname) &&
      !process.env.REPLIT_DEPLOYMENT &&
      !process.env.EXPECTED_DATABASE_ID,
  );

  const role = "qp_request";
  const auth = new URL(process.env.QP_REQUEST_URL!);
  assert(
    syntheticDatabase(auth.href) &&
      auth.username === role &&
      auth.host === new URL(uri).host &&
      auth.pathname === new URL(uri).pathname,
  );
  const ordinary = new Pool({
    connectionString: auth.href,
    max: 8,
    connectionTimeoutMillis: 5000,
  });
  const reserved = new Pool({
    connectionString: auth.href,
    max: 2,
    connectionTimeoutMillis: 5000,
  });
  const tokens = new Map<string, number>();
  let page: number[] = [],
    api: number[] = [],
    sql: number[] = [],
    wait: number[] = [],
    lag: number[] = [],
    critical: number[] = [],
    busy = 0,
    peak = 0,
    errors = 0;
  async function transaction<T>(
    tenant: number,
    work: (c: PoolClient) => Promise<T>,
  ) {
    const pool = tenant === 0 ? reserved : ordinary;
    const start = now(),
      c = await pool.connect();
    peak = Math.max(peak, ++busy);
    wait.push(now() - start);
    let failed = true;
    try {
      await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
      const old = await c.query(
        "SELECT current_setting('load.customer',true) prior, current_setting('transaction_isolation') level",
      );
      assert(!old.rows[0].prior && old.rows[0].level === "repeatable read");
      await c.query("SELECT set_config('load.customer',$1,true)", [
        String(tenant),
      ]);
      const t = now();
      const out = await work(c);
      sql.push(now() - t);
      await c.query("COMMIT");
      failed = false;
      return out;
    } finally {
      busy--;
      c.release(failed);
    }
  }
  const server = createServer(async (req, res) => {
    const tenant = tokens.get(req.headers.authorization ?? "");
    if (tenant === undefined) {
      res.writeHead(403).end();
      return;
    }
    try {
      const rows = await transaction(
        tenant,
        async (c) =>
          (
            await c.query(
              `SELECT "businessId",count(*)::int n,count(distinct "vinHash")::int vehicles,count(*) FILTER (WHERE outcome='Pass')::int passed FROM capacity.visit WHERE date>='2025-12-01' GROUP BY "businessId"`,
            )
          ).rows,
      );
      assert.equal(rows.length, 1);
      assert.equal(rows[0].businessId, String(tenant));
      res.setHeader("Cache-Control", "no-store");
      if (req.url === "/dashboard") {
        res.setHeader("Content-Type", "text/html");
        res.end(
          `<main><h1>Inspections</h1><p>${rows[0].n}</p><p>Vehicles ${rows[0].vehicles}</p><p>Passed ${rows[0].passed}</p></main>`,
        );
      } else res.end(JSON.stringify(rows[0]));
    } catch {
      errors++;
      res.writeHead(500).end();
    }
  });

  try {
    const check = await admin.query(
      "SELECT inet_server_addr()='127.0.0.1' AND inet_client_addr()='127.0.0.1' AND current_database()=$1 AND platform.pin()=$2 AND to_regnamespace('capacity') IS NULL ok",
      [auth.pathname.slice(1), process.env.QP_OPERATOR_PIN],
    );
    assert(check.rows[0].ok);
    await admin.query(`CREATE SCHEMA capacity;
 CREATE TABLE capacity.visit (LIKE public."GcafVisit" INCLUDING INDEXES);
 CREATE TABLE capacity.station ("businessId" text primary key,stock integer, seats integer, monthly integer);
 CREATE TABLE capacity.timesheet ("businessId" text,employee integer,minutes integer,cents integer);
 CREATE INDEX hours ON capacity.timesheet ("businessId");
 GRANT USAGE ON SCHEMA capacity TO ${role};
 GRANT SELECT ON ALL TABLES IN SCHEMA capacity TO ${role};
 GRANT INSERT ON capacity.visit TO ${role};`);
    for (const table of ["visit", "station", "timesheet"]) {
      await admin.query(`ALTER TABLE capacity.${table} ENABLE ROW LEVEL SECURITY;
 ALTER TABLE capacity.${table} FORCE ROW LEVEL SECURITY;
 CREATE POLICY boundary ON capacity.${table} TO ${role} USING ("businessId"=current_setting('load.customer',true)) WITH CHECK ("businessId"=current_setting('load.customer',true));`);
    }
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const address = server.address();
    assert(address && typeof address === "object");
    const source = "http://127.0.0.1:" + address.port;
    const keys = Array.from({ length: 501 }, (_, i) => {
      const token = randomUUID();
      tokens.set(token, i);
      return token;
    });
    assert.equal((await fetch(source)).status, 403);
    const size = async () =>
      Number(
        (await admin.query("SELECT pg_database_size(current_database()) n"))
          .rows[0].n,
      );
    const before = await size();
    const fields = `("businessId","stationId",identity,signature,"jobId",page,"rowNumber",date,minute,"vinHash",outcome,payment,retest,completion)`;
    async function read(i: number, isPage: boolean) {
      const t = now();
      const r = await fetch(source + (isPage ? "/dashboard" : "/api"), {
        headers: { Authorization: keys[i] },
      });
      assert.equal(r.status, 200);
      const data = await r.text();
      assert(data.length > 30);
      (i === 0 ? critical : isPage ? page : api).push(now() - t);
    }
    let first = 0;
    for (const n of process.env.STRESS_500 === "1"
      ? [10, 50, 100, 500]
      : [10, 50, 100]) {
      await admin.query(`INSERT INTO capacity.station SELECT b::text,200+b,b%4+1,9900 FROM generate_series(${first},${n}) b;
 INSERT INTO capacity.timesheet SELECT b::text,e,400+e,1900+e FROM generate_series(${first},${n}) b CROSS JOIN generate_series(1,8) e CROSS JOIN generate_series(1,14) d;
 INSERT INTO capacity.visit ${fields}
 SELECT b::text,'home',md5(r::text),md5((b+r)::text),'history',r/500,r%500,('2025-01-01'::date+(r%365))::text,540+r%480,repeat(md5((r%10500)::text),2),CASE WHEN r%8=0 THEN 'Fail' ELSE 'Pass' END,'PAID','UNKNOWN','DONE'
 FROM generate_series(${first},${n}) b CROSS JOIN generate_series(1,12000) r;
 ANALYZE capacity.visit;ANALYZE capacity.timesheet`);
      first = n + 1;
      await assert.rejects(
        transaction(1, (c) =>
          c.query(
            'INSERT INTO capacity.visit SELECT \'0\',"stationId",identity,signature,"jobId",page,"rowNumber",date,minute,"vinHash","plateHash",outcome,payment,retest,completion FROM capacity.visit LIMIT 1',
          ),
        ),
        { code: "42501" },
      );
      await transaction(1, async (c) =>
        assert.equal(
          (
            await c.query(
              "SELECT * FROM capacity.station WHERE \"businessId\"='2'",
            )
          ).rowCount,
          0,
        ),
      );
      critical = [];
      for (let i = 0; i < 32; i++) await read(0, true);
      const solo = stats(critical);
      const app = async () => {
        const times: number[] = [];
        for (let i = 0; i < 12; i++) {
          const start = now();
          assert(await dashboard());
          times.push(now() - start);
        }
        return stats(times);
      };
      const baseline = await app();
      let real: number[] = [];
      const reads = Math.max(2000, 16 * n);
      sql = [];
      wait = [];
      lag = [];
      critical = [];
      page = [];
      api = [];
      peak = 0;
      const cpu = process.cpuUsage(),
        start = now();
      let rss = process.memoryUsage().rss;
      const sample = setInterval(
        () => (rss = Math.max(rss, process.memoryUsage().rss)),
        10,
      );
      let index = 0,
        worker = 0;
      const browsing = Array.from({ length: Math.min(n, 24) }, async () => {
        while (index < reads) {
          const k = index++;
          await read(1 + (k % n), Math.floor(k / n) % 2 === 0);
        }
      });
      const jobs = Array.from({ length: 4 }, async () => {
        while (worker < n) {
          const id = ++worker;
          lag.push(now() - start);
          await transaction(id, async (c) => {
            const p = await c.query(
              `SELECT s."businessId",stock>50 AS safe,seats*monthly AS renewal,sum(round(t.minutes*t.cents/60.0)) gross FROM capacity.station s JOIN capacity.timesheet t USING ("businessId") GROUP BY s."businessId"`,
            );
            assert.equal(p.rowCount, 1);
            assert.equal(p.rows[0].businessId, String(id));
            assert(
              +p.rows[0].gross > 0 && p.rows[0].safe && p.rows[0].renewal > 0,
            );
            const insert = `INSERT INTO capacity.visit ${fields} SELECT $1,'home',$2||r,md5(r::text),'vir',1,r,'2026-01-01',600,md5(r::text),'Pass','PAID','UNKNOWN','DONE' FROM generate_series(1,$3::int) r ON CONFLICT DO NOTHING`;
            const batch = id === 1 ? 1000 : 100;
            assert.equal(
              (await c.query(insert, [String(id), "vir" + n + "-", batch]))
                .rowCount,
              batch,
            );
            assert.equal(
              (await c.query(insert, [String(id), "vir" + n + "-", batch]))
                .rowCount,
              0,
            );
          });
        }
      });
      const priority = async () => {
        for (let i = 0; i < 32; i++) await read(0, true);
      };
      try {
        await Promise.all([
          ...jobs,
          ...browsing,
          priority(),
          app().then((xs) => {
            real = xs;
          }),
        ]);
      } finally {
        clearInterval(sample);
      }
      const usage = process.cpuUsage(cpu),
        elapsed = now() - start;
      assert.equal(errors, 0);
      assert.equal(page.length, reads / 2);
      assert.equal(api.length, reads / 2);
      console.log(
        "QP_CAPACITY",
        JSON.stringify({
          businesses: n,
          history: n * 12000,
          ms: round(elapsed),
          solo,
          baseline,
          real,
          critical: stats(critical),
          page: stats(page),
          api: stats(api),
          sql: stats(sql),
          wait: stats(wait),
          lag: stats(lag),
          peak,
          cpuMs: round((usage.user + usage.system) / 1000),
          rssMiB: round(rss / 2 ** 20),
          growthMiB: round(((await size()) - before) / 2 ** 20),
        }),
      );
    }
  } finally {
    server.close();
    server.closeAllConnections();
    await Promise.all([reserved.end(), ordinary.end()]);
  }
}
