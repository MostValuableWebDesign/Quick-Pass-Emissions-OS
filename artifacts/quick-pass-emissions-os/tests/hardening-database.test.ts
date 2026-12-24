import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import { it, expect, vi } from "vitest";
import { businessDate } from "@/lib/time";
import {
  database,
  budgets,
  drainServices,
  type Service,
} from "@/lib/service-db";
import { systemDb as fixture } from "@/lib/system-db";
import { capacity } from "../review/capacity";
import { inspectReplitShape } from "../review/replit-models";
import { businesses } from "./platform-design/fixtures";
import { install } from "../review/install-platform";
import { memberScope } from "@/lib/tenancy/scope";
import { workspace } from "./identity-design/operations";
import { stop } from "./configuration-design/fixtures";
import { provider } from "@/modules/identity/resources";
import { claim, processClaim } from "@/modules/gcaf/retrieval/worker";
import { allowManualFixture } from "../review/gcaf-fixtures";
import { login, email } from "./identity-design/fixture";
import { signed } from "@/modules/identity/account";
import { dispatchDigests } from "@/modules/configuration/worker";
import { mine } from "@/modules/onboarding/access";
import { dispatchMail, notice } from "@/modules/integrations/mail";
import { overview } from "@/modules/subscription/service";

it.skipIf(process.env.RUN_HARDENING_DB !== "1")(
  "keeps broker requests off the installer and enforces role, session and tenant boundaries",
  async () => {
    const reference = new Client({
      connectionString: process.env.TEST_DATABASE_URL,
    });
    await reference.connect();
    try {
      await inspectReplitShape(reference, "migrated");
    } finally {
      await reference.end();
    }
    const { a, b, actors } = await businesses();
    vi.stubEnv("QP_OPERATOR_PIN", process.env.QP_ENROLL_PIN);
    vi.stubEnv("QP_OPERATOR_KEY", randomBytes(32).toString("hex"));
    vi.stubEnv("QP_PLATFORM", "isolated");
    await install();
    const stationId = a.sites[0];
    await allowManualFixture(fixture, a.b, stationId);
    const admin = new Client({
      connectionString: process.env.TEST_DATABASE_URL,
    });
    await admin.connect();
    let applied = false;
    try {
      await admin.query("SELECT set_config('qp.trial_pin',$1,false)", [
        process.env.QP_OPERATOR_PIN,
      ]);
      await admin.query(await readFile("review/service-grants.sql", "utf8"));
      applied = true;
      const footprint = await inspectReplitShape(admin, "restricted");
      // Prove the release check catches changes even when the object counts
      // stay constant. Only this pinned synthetic clone is ever modified.
      const manifest = await readFile("review/replit-host.sql", "utf8");
      await admin.query("BEGIN");
      try {
        await admin.query(`SET LOCAL search_path=pg_catalog,public;
          ALTER TABLE public."DealerCollectionPolicy" DISABLE TRIGGER business_scope_guard;
          ALTER POLICY qp_scope ON public."Station" USING (false);
          ALTER FUNCTION public.notify_emissions_schedule() SET search_path=pg_catalog;
          REVOKE UPDATE ON public."Business" FROM qp_tenant`);
        const changed = (await admin.query(manifest)).rows;
        for (const category of ["trigger", "policy", "routine", "table"]) {
          const before = footprint.find((row) => row.category === category);
          const after = changed.find((row) => row.category === category);
          expect(after.objects).toBe(before.objects);
          expect(after.fingerprint).not.toEqual(before.fingerprint);
        }
      } finally {
        await admin.query("ROLLBACK");
      }
      expect(await inspectReplitShape(admin, "restricted")).toEqual(footprint);
      const roles = Object.keys(budgets) as Service[];
      for (const role of roles) {
        const url = new URL(process.env.TEST_DATABASE_URL!);
        url.username = "qp_" + role;
        url.password = createHash("sha256")
          .update(process.env.QP_FIXTURE_APP_PASSWORD + url.username)
          .digest("hex");
        vi.stubEnv("QP_" + role.toUpperCase() + "_URL", url.href);
      }
      vi.stubEnv("DATABASE_URL", process.env.QP_LOGIN_URL);
      vi.stubEnv("TEST_DATABASE_URL", process.env.QP_LOGIN_URL);
      const tenant = new URL(process.env.QP_LOGIN_URL!);
      tenant.username = "qp_app";
      tenant.password = process.env.QP_FIXTURE_APP_PASSWORD!;
      // Run the actual operator diagnostic as each login. No SET ROLE or
      // installer connection can establish the host's initial runtime rights.
      const diagnostic = await readFile("review/host-preflight.sql", "utf8");
      for (const name of [...roles, "console", "sampler", "app"]) {
        const url = new URL(tenant);
        url.username = "qp_" + name;
        if (roles.includes(name as Service))
          url.password = new URL(
            process.env["QP_" + name.toUpperCase() + "_URL"]!,
          ).password;
        const probe = new Client({ connectionString: url.href });
        await probe.connect();
        try {
          const results = await probe.query(diagnostic);
          if (!Array.isArray(results))
            throw Error("Expected multiple diagnostic results");
          const reports = Object.assign(
            {},
            ...results.flatMap((result) => result.rows),
          );
          expect(reports).toMatchObject({
            read_only: true,
            consistent_read: true,
            session_rls: true,
            initial_role: true,
            bypass: false,
            elevated: false,
            inherits: false,
            database_owner: false,
            owns_objects: false,
            can_create_public: false,
            service_logins: 11,
            unsafe_logins: 0,
            service_session: true,
            private_schemas: 2,
            collection_guards: 5,
          });
          expect(Number(reports.with_rls)).toBeGreaterThan(0);
          expect(Number(reports.truncatable)).toBe(0);
        } finally {
          await probe.end();
        }
      }
      vi.stubEnv("TENANT_DATABASE_URL", tenant.href);
      vi.stubEnv("QP_SERVICE_MODE", "restricted");
      for (const role of roles) {
        const db = database(role);
        const [row] = await db.$queryRaw<
          { name: string; denied: boolean }[]
        >`SELECT current_user AS name,NOT (rolsuper OR rolbypassrls OR rolinherit OR has_table_privilege('"PayrollInput"','SELECT') OR has_table_privilege((SELECT oid FROM pg_class WHERE relname='operator' AND relnamespace=(SELECT oid FROM pg_namespace WHERE nspname='platform')),'UPDATE') OR has_column_privilege('"Employee"','managerNotes','SELECT') OR has_column_privilege('"GcafCredentialVersion"','envelope','SELECT')) AS denied FROM pg_roles WHERE rolname=current_user`;
        expect(row).toEqual({ name: "qp_" + role, denied: true });
      }
      expect((await signed(await login("Avery"))).subject).toEqual(
        a.key.subject,
      );
      expect(await dispatchDigests()).toBeGreaterThanOrEqual(0);
      expect(
        (await memberScope(actors.home.key.subject, null)).businessId,
      ).toBe("quick-pass");
      await expect(memberScope(a.key.subject, null)).rejects.toThrow();
      const w = await workspace(a.key, stationId);
      const other = await workspace(b.key, b.sites[0]);
      const timings: number[] = [];
      await Promise.all(
        Array.from({ length: 12 }, async (_, i) => {
          const start = performance.now();
          const result = await (i % 2 ? w : other).run("dashboard");
          timings.push(Math.ceil(performance.now() - start));
          expect(JSON.stringify(result)).not.toContain(i % 2 ? b.b : a.b);
        }),
      );
      console.log(
        "Restricted dashboard ms",
        timings.sort((a, b) => a - b).join(","),
      );
      await expect(
        provider(b.key, { nonce: w.nonce, operation: "preview", data: {} }),
      ).rejects.toThrow();
      await expect(actors.home.run("dashboard")).resolves.toBeDefined();
      if (process.env.RUN_CAPACITY === "1")
        await capacity(admin, () => actors.home.run("dashboard"));
      const date = businessDate();
      const jobId = await provider(a.key, {
        nonce: w.nonce,
        operation: "preview",
        data: {
          start: date,
          end: date,
          total: 1,
          body:
            "Station ID,Inspection ID,Test Date,VIN,Result,Payment\r\nGA881001,SYNTH0," +
            date +
            ",1HGCM82633A004352,Pass,PAID",
        },
      });
      await provider(a.key, {
        nonce: w.nonce,
        operation: "decide",
        data: { jobId, action: "APPROVE" },
        code: a.code(),
      });
      const job = await claim("history");
      expect(job).toBeTruthy();
      // Abandon a real lease. A new process has no installer, billing, email,
      // operator or customer application grants and no memory of the old job.
      const workerEnv: NodeJS.ProcessEnv = {
        NODE_ENV: process.env.NODE_ENV,
        PATH: process.env.PATH,
        TMPDIR: process.env.TMPDIR,
        QP_QUEUE_URL: process.env.QP_QUEUE_URL,
        QP_PROVIDER_URL: process.env.QP_PROVIDER_URL,
        QP_SERVICE_MODE: process.env.QP_SERVICE_MODE,
        QP_IDENTITY_MODE: process.env.QP_IDENTITY_MODE,
        QP_IDENTITY_KEY: process.env.QP_IDENTITY_KEY,
        QP_OPERATIONS: process.env.QP_OPERATIONS,
        GCAF_FIXTURE_KEY: process.env.GCAF_FIXTURE_KEY,
        GCAF_SYNTHETIC_ONLY: process.env.GCAF_SYNTHETIC_ONLY,
        BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
        BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
        QP_RECOVERY_QUARANTINE: process.env.QP_RECOVERY_QUARANTINE,
        REPLIT_DEPLOYMENT: process.env.REPLIT_DEPLOYMENT,
        EXPECTED_DATABASE_ID: process.env.EXPECTED_DATABASE_ID,
      };
      // The base URL pins the fixture endpoint. Never pass the login password.
      const anchor = new URL(process.env.QP_LOGIN_URL!);
      anchor.password = "";
      workerEnv.DATABASE_URL = workerEnv.TEST_DATABASE_URL = anchor.href;
      const restart = () =>
        promisify(execFile)(
          process.execPath,
          ["--import", "tsx", "scripts/gcaf-worker.ts", "history", "--once"],
          { env: workerEnv, timeout: 20000 },
        );
      await fixture.gcafWork.update({
        where: { id: job!.id },
        data: { leaseUntil: new Date(0) },
      });
      await restart();
      expect(
        await fixture.gcafWork.findUniqueOrThrow({ where: { id: job!.id } }),
      ).toMatchObject({ state: "DONE", cursor: 1, epoch: job!.epoch + 1 });
      expect(await processClaim(job!)).toBe("STALE");
      await restart();
      expect(
        await fixture.gcafVisit.count({ where: { jobId: String(jobId) } }),
      ).toBe(1);
      await overview(a.key, {
        member: w.memberId,
        nonce: w.nonce,
        revision: 1,
      });
      expect((await mine(a.key)).length).toBeGreaterThan(0);
      vi.stubEnv("QP_TRANSACTIONAL_MAIL", "isolated");
      vi.stubEnv("QP_MAIL_KEY", randomBytes(32).toString("hex"));
      expect(await dispatchMail()).toBe("IDLE");
      const business = a.b,
        from = "fixture@example.test",
        to = email("Avery");
      vi.stubEnv(
        "QP_MAIL_ROUTES",
        JSON.stringify([
          {
            business,
            from,
            to,
            station: null,
            purpose: "BILLING",
            expires: new Date(Date.now() + 60000).toISOString(),
          },
        ]),
      );
      const source = {
        business,
        station: null,
        purpose: "BILLING" as const,
        source: "1",
      };
      await expect(notice(source)).rejects.toThrow();
      for (const [kind, binding] of [
        ["sender", from],
        ["recipient", to],
      ])
        await fixture.configurationGrant.create({
          data: {
            businessId: business,
            kind,
            binding,
            revision: 1,
            enabled: true,
            evidence: "isolated service test",
          },
        });
      const ids = await Promise.all([notice(source), notice(source)]);
      expect(ids[0]).toBe(ids[1]);
      expect(
        (await Promise.all([dispatchMail(), dispatchMail()])).sort(),
      ).toEqual(["DELIVERED", "IDLE"]);
      for (const role of roles)
        await expect(
          database(role).$queryRaw`SELECT 1 FROM "PayrollInput" LIMIT 1`,
        ).rejects.toThrow();
      vi.stubEnv("QP_RECOVERY_QUARANTINE", "1");
      await expect(w.run("dashboard")).rejects.toThrow();
      await expect(claim("history")).rejects.toThrow();
      await expect(dispatchMail()).rejects.toThrow();
    } finally {
      await drainServices();
      if (applied)
        await admin.query(
          "REVOKE qp_tenant,qp_operations,qp_identity FROM qp_request; REVOKE qp_tenant FROM qp_accounts; REVOKE qp_gcaf FROM qp_provider; REVOKE qp_dispatch FROM qp_queue; REVOKE qp_enroll,qp_provision FROM qp_setup; REVOKE qp_subscription FROM qp_payer",
        );
      await admin.end();
      await stop();
      vi.unstubAllEnvs();
    }
  },
  300000,
);
