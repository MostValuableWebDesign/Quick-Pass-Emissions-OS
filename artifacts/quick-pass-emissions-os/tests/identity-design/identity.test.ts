import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import { auth } from "@/lib/auth";
import { systemDb as db } from "@/lib/system-db";
import { memberScope } from "@/lib/tenancy/scope";
import { localSettings } from "@/lib/tenancy/runtime";
import { withdrawFixture } from "../../review/gcaf-fixtures";
import {
  install,
  home,
  second,
  third,
  login,
  email,
  native,
  mailbox,
  trialAuth,
  shadow,
  users,
} from "./fixture";
import { attestFixture, authorized, switchTo, type Purpose } from "./principal";
import {
  projection,
  manage,
  offer,
  accept,
  queue,
  workerCheck,
} from "./actions";

const choose = (
  h: Headers,
  business: string,
  station: string,
  prior: string | null = null,
) => switchTo(h, { business, station, prior });
const authorize = (h: Headers, n: string, op: Purpose) =>
  authorized(h, n, op, async () => true);
const status = async (business: string, subject: string) => {
  const [m] = await db.$queryRaw<
    { state: string; version: number }[]
  >`SELECT state,version FROM identity_trial.member
    WHERE business=${business} AND subject=${subject}`;
  return m;
};
describe.skipIf(process.env.RUN_IDENTITY_REHEARSAL !== "1")(
  "identity architecture on an empty pinned drill",
  () => {
    let original: Headers, permitId: string;
    beforeAll(async () => {
      vi.stubEnv("GCAF_SYNTHETIC_ONLY", "1");
      vi.stubEnv("GCAF_FIXTURE_KEY", randomBytes(32).toString("hex"));
      vi.stubGlobal(
        "fetch",
        vi.fn(() => {
          throw Error("Outbound traffic prohibited");
        }),
      );
      const installed = await install();
      original = installed.preexisting;
      permitId = installed.permitId;
    }, 30000);
    afterAll(() => {
      mailbox.clear();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    });

    it("preserves the pre-trial native login, shadow roles, grants, payroll and approval actors", async () => {
      const n = await choose(original, home, "q1");
      expect(await projection(original, n)).toEqual({
        business: home,
        station: "q1",
        owner: true,
        rows: [{ id: "record-q1" }],
      });
      expect((await memberScope("limited", null)).activeStationId).toBe("q2");
      expect(await db.payrollInput.findFirst()).toMatchObject({
        employeeId: "employee-staff",
        approvedBy: "original",
      });
      expect(await db.dealerInvoice.findFirst()).toMatchObject({
        approvedBy: "original",
        createdBy: "limited",
        totalCents: 5000,
      });
      const [{ count }] = await db.$queryRaw<
        { count: number }[]
      >`SELECT count(*)::int AS count FROM identity_trial.member WHERE legacy_all IS NOT NULL`;
      expect(count).toBe(users.length - 2);
      expect((await status(home, "inactive")).state).toBe("SUSPENDED");
      expect(await status(home, "staff")).toBeUndefined();
    });
    it("rejects forged scopes and unassigned stations with no fallback to the first station", async () => {
      const h = await login("limited");
      await expect(choose(h, home, "q1")).rejects.toThrow();
      await expect(choose(h, second, "e1")).rejects.toThrow();
      expect(() =>
        switchTo(h, {
          business: home,
          station: "q2",
          prior: null,
          owner: true,
        }),
      ).toThrow();
      const n = await choose(h, home, "q2");
      expect(await projection(h, n)).toMatchObject({
        owner: false,
        rows: [{ id: "record-q2" }],
      });
      await expect(
        projection(
          new Headers({ "x-user-id": "limited", "x-business-id": home }),
          n,
        ),
      ).rejects.toThrow();
      await expect(choose(h, home, "e1", n)).rejects.toThrow();
      for (const op of [
        "integrations",
        "members",
        "billing",
        "payroll",
        "settings",
        "finance",
      ] as const)
        await expect(attestFixture(h, n, op)).rejects.toThrow();
      await expect(
        manage(h, n, {
          operation: "REMOVE",
          recipient: "original",
          version: 1,
        }),
      ).rejects.toThrow();
      expect((await projection(h, n)).station).toBe("q2");
    });
    it("isolates concurrent logins, switches station and business, and fences a stale tab", async () => {
      const a = await login("original"),
        b = await login("original");
      const [x, y] = await Promise.all([
        choose(a, home, "q2"),
        choose(b, second, "e1"),
      ]);
      const [q, e] = await Promise.all([projection(a, x), projection(b, y)]);
      expect(q.rows).toEqual([{ id: "record-q2" }]);
      expect(e.rows).toEqual([{ id: "record-e1" }]);
      await expect(projection(a, y)).rejects.toThrow();
      await attestFixture(a, x, "settings");
      const z = await choose(a, second, "e2", x);
      await expect(projection(a, x)).rejects.toThrow();
      await expect(authorize(a, z, "settings")).rejects.toThrow();
      expect((await projection(a, z)).rows).toEqual([{ id: "record-e2" }]);
      expect((await projection(b, y)).station).toBe("e1");
      const attempts = await Promise.allSettled([
        choose(a, home, "q1", z),
        choose(a, second, "e1", z),
      ]);
      expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(1);
      await expect(
        choose(await login("westOwner"), second, "e1"),
      ).rejects.toThrow();
      await expect(
        choose(await login("eastOwner"), home, "q1"),
      ).rejects.toThrow();
      expect(
        (await db.user.findUniqueOrThrow({ where: { id: "original" } }))
          .businessId,
      ).toBe(home);
    });
    it("drops owner powers when that same person selects a station-only membership", async () => {
      const h = await login("eastOwner"),
        host = await login("westOwner");
      const x = await choose(h, second, "e1"),
        w = await choose(host, third, "w1");
      await attestFixture(host, w, "members");
      await accept(h, await offer(host, w, "eastOwner"));
      expect((await projection(h, x)).owner).toBe(true);
      await attestFixture(h, x, "settings");
      const y = await choose(h, third, "w1", x);
      h.set("x-platform-admin", "true");
      h.set("x-business-id", second);
      expect(await projection(h, y)).toEqual({
        business: third,
        station: "w1",
        owner: false,
        rows: [{ id: "record-w1" }],
      });
      await expect(choose(h, home, "q1", y)).rejects.toThrow();
      await expect(authorize(h, y, "settings")).rejects.toThrow();
      await expect(attestFixture(h, y, "members")).rejects.toThrow();
      await expect(projection(h, y, "integrations")).rejects.toThrow();
      const back = await choose(h, second, "e1", y);
      await expect(authorize(h, back, "settings")).rejects.toThrow();
      expect((await projection(h, back)).owner).toBe(true);
    });
    it("keeps the station receipt private even if the restricted login sets forged Phase 2 flags", async () => {
      const url = new URL(process.env.DATABASE_URL!);
      url.username = "qp_app";
      url.password = process.env.QP_FIXTURE_APP_PASSWORD!;
      const client = new Client({ connectionString: url.href });
      await client.connect();
      try {
        await client.query("BEGIN;SET LOCAL ROLE qp_tenant");
        for (const stmt of localSettings(await memberScope("eastOwner", "e1")))
          await client.query(stmt);
        expect(
          (await client.query('SELECT id FROM "StationRecord"')).rows,
        ).toEqual([]);
        expect(
          (await client.query('SELECT "stationId" FROM "GcafStationGrant"'))
            .rows,
        ).toEqual([]);
        for (const sql of [
          "SELECT * FROM identity_trial.member",
          "INSERT INTO identity_trial.member(business,subject,kind) VALUES('east','limited','OWNER')",
          "SELECT * FROM identity_trial.receipt",
          "SET LOCAL ROLE qp_gcaf",
        ]) {
          await client.query("SAVEPOINT denied");
          await expect(client.query(sql)).rejects.toThrow(/permission/);
          await client.query("ROLLBACK TO SAVEPOINT denied");
        }
        await client.query("ROLLBACK");
      } finally {
        await client.end();
      }
      await expect(
        db.$executeRaw`INSERT INTO identity_trial.assignment VALUES('east','delegate','q1')`,
      ).rejects.toThrow();
    });
    it("keeps business manager grants independent and consumes fresh purpose-bound assurance once", async () => {
      const h = await login("delegate");
      const x = await choose(h, second, "e2");
      expect((await projection(h, x)).owner).toBe(false);
      await expect(authorize(h, x, "billing")).rejects.toThrow();
      await attestFixture(h, x, "billing");
      await expect(authorize(h, x, "finance")).rejects.toThrow();
      expect(await authorize(h, x, "billing")).toBe(true);
      await expect(authorize(h, x, "billing")).rejects.toThrow();
      for (const op of [
        "integrations",
        "members",
        "payroll",
        "settings",
        "finance",
      ] as const)
        await expect(attestFixture(h, x, op)).rejects.toThrow();
      await attestFixture(h, x, "billing");
      await db.$executeRaw`UPDATE identity_trial.assurance SET expires=clock_timestamp() WHERE nonce=${x}::uuid`;
      await expect(authorize(h, x, "billing")).rejects.toThrow();
      expect(await choose(h, second, "e1", x)).toBeTruthy();
    });
    it("consumes a verified recipient's invitation once and refuses expired or wrong-account claims", async () => {
      const owner = await login("eastOwner"),
        recipient = await login("newManager");
      const n = await choose(owner, second, "e1");
      await expect(offer(owner, n, "newManager")).rejects.toThrow();
      await attestFixture(owner, n, "members");
      const expired = await offer(owner, n, "newManager");
      await db.$executeRaw`UPDATE identity_trial.invitation SET expires=clock_timestamp() WHERE recipient='newManager'`;
      await expect(accept(recipient, expired)).rejects.toThrow();
      await attestFixture(owner, n, "members");
      const fresh = await offer(owner, n, "newManager");
      await expect(accept(await login("delegate"), fresh)).rejects.toThrow();
      const results = await Promise.allSettled([
        accept(recipient, fresh),
        accept(recipient, fresh),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      await expect(choose(recipient, second, "e2")).rejects.toThrow();
      const active = await choose(recipient, second, "e1");
      expect((await projection(recipient, active)).owner).toBe(false);
      await expect(accept(recipient, fresh)).rejects.toThrow();
      await attestFixture(owner, n, "members");
      await expect(offer(owner, n, "staff")).rejects.toThrow();
      expect(await db.account.count({ where: { userId: "newManager" } })).toBe(
        1,
      );
    });
    it("revokes only the target membership, rejects stale updates and never resurrects terminated access", async () => {
      const h = await login("removeMe"),
        other = await login("removeMe"),
        admin = await login("eastOwner");
      const x = await choose(h, second, "e1"),
        y = await choose(other, third, "w1"),
        n = await choose(admin, second, "e2");
      const recipient = "removeMe";
      const change = async (operation: string, version: number) => {
        await attestFixture(admin, n, "members");
        return manage(admin, n, { operation, version, recipient });
      };
      const { version } = await status(second, recipient);
      await change("SUSPEND", version);
      await expect(projection(h, x)).rejects.toThrow();
      await expect(choose(h, second, "e1", x)).rejects.toThrow();
      await expect(change("RESTORE", version)).rejects.toThrow();
      await change("RESTORE", version + 1);
      await expect(projection(h, x)).rejects.toThrow();
      const next = await choose(h, second, "e1", x);
      await change("REMOVE", version + 2);
      await shadow("", 100);
      await expect(projection(h, next)).rejects.toThrow();
      await expect(change("RESTORE", version + 3)).rejects.toThrow();
      expect((await projection(other, y)).station).toBe("w1");
      expect((await status(second, recipient)).state).toBe("REMOVED");
    });
    it("invalidates a manager's active station and session selection on a role reduction", async () => {
      const h = await login("reduced"),
        admin = await login("eastOwner");
      const prior = await choose(h, second, "e2"),
        n = await choose(admin, second, "e1");
      await attestFixture(admin, n, "members");
      await manage(admin, n, {
        operation: "RESTRICT",
        recipient: "reduced",
        version: 1,
      });
      await expect(projection(h, prior)).rejects.toThrow();
      await expect(choose(h, second, "e2", prior)).rejects.toThrow();
      const next = await choose(h, second, "e1", prior);
      await db.$executeRaw`DELETE FROM identity_trial.assignment WHERE business='east' AND subject='reduced'`;
      await expect(projection(h, next)).rejects.toThrow();
    });

    it("requires real provider email confirmation and refuses to infer it from a historical flag", async () => {
      const provider = trialAuth();
      await expect(choose(await login("legacy"), home, "q1")).rejects.toThrow();
      const h = await login("unverified");
      await expect(choose(h, third, "w1")).rejects.toThrow();
      await provider.api.sendVerificationEmail({
        body: { email: email("unverified") },
      });
      const token = mailbox.get("verify:unverified")!;
      await provider.api.verifyEmail({ query: { token } });
      expect((await projection(h, await choose(h, third, "w1"))).station).toBe(
        "w1",
      );
    });
    it("exercises expiring, hashed Better Auth recovery and revokes every old login", async () => {
      const recovery = trialAuth();
      const h = await login("recover"),
        other = await login("recover");
      const n = await choose(h, third, "w1"),
        next = randomBytes(28).toString("hex");
      const request = (id: string) =>
        recovery.api.requestPasswordReset({ body: { email: email(id) } });
      const reset = (token: string) =>
        recovery.api.resetPassword({ body: { token, newPassword: next } });
      const result = await request("recover");
      expect(await request("missing")).toEqual(result);
      expect(await request("staff")).toEqual(result);
      expect(mailbox.has("recover:staff")).toBe(false);
      const old = mailbox.get("recover:recover")!;
      const row = await db.verification.findFirstOrThrow({
        where: { value: "recover" },
      });
      expect(!!old && !row.identifier.includes(old)).toBe(true);
      await db.verification.update({
        where: { id: row.id },
        data: { expiresAt: new Date(0) },
      });
      await expect(reset(old)).rejects.toThrow();
      await request("recover");
      const token = mailbox.get("recover:recover")!;
      await reset(token);
      await expect(reset(token)).rejects.toThrow();
      await expect(projection(h, n)).rejects.toThrow();
      expect(await auth.api.getSession({ headers: other })).toBeNull();
      expect((await native("recover")).headers.get("location")).not.toBe(
        "/dashboard",
      );
      await login("recover", next);
      expect(await db.session.count({ where: { userId: "recover" } })).toBe(1);
    });
    it("preserves management-only login and exercises the native sign-in throttle", async () => {
      for (const name of ["staff", "archive", "inactive"]) {
        expect((await native(name)).headers.get("location")).not.toBe(
          "/dashboard",
        );
        expect(await db.session.count({ where: { userId: name } })).toBe(0);
      }
      const attempts = [];
      for (let i = 0; i < 6; i++)
        attempts.push(
          (await native("missing", undefined, "198.51.100.9")).headers.get(
            "location",
          ),
        );
      expect(attempts[0]).toBe("/login?error=authentication");
      expect(attempts[5]).toBe("/login?error=rate_limit");
    });
    it("invalidates the signed-out session and its step-up without ending a concurrent login", async () => {
      const a = await login("original"),
        b = await login("original");
      const x = await choose(a, second, "e2"),
        y = await choose(b, home, "q1");
      await attestFixture(a, x, "members");
      await auth.api.signOut({ headers: a });
      await expect(offer(a, x, "limited")).rejects.toThrow();
      await expect(projection(a, x)).rejects.toThrow();
      expect((await projection(b, y)).station).toBe("q1");
      const [row] = await db.$queryRaw<
        { remaining: number }[]
      >`SELECT count(*)::int AS remaining FROM identity_trial.assurance WHERE nonce=${x}::uuid`;
      expect(row.remaining).toBe(0);
    });
    it("binds actual phase 3 jobs to the authorizing business and blocks stale authority at commit", async () => {
      const h = await login("original"),
        admin = await login("eastOwner");
      const n = await choose(h, second, "e2"),
        y = await choose(admin, second, "e1");
      await attestFixture(h, n, "integrations");
      expect((await projection(h, n, "integrations")).rows).toEqual([
        { stationId: "e2" },
      ]);
      await attestFixture(h, n, "integrations");
      const id = await queue(h, n, "2025-01-02");
      await attestFixture(h, n, "members");
      const outstanding = await offer(h, n, "limited");
      const q = await choose(h, home, "q1", n);
      expect(await workerCheck(id, "CLAIM")).toEqual({
        business: second,
        station: "e2",
      });
      await attestFixture(admin, y, "members");
      await manage(admin, y, {
        operation: "SUSPEND",
        recipient: "original",
        version: 1,
      });
      await expect(workerCheck(id, "COMMIT")).rejects.toThrow();
      await attestFixture(admin, y, "members");
      await manage(admin, y, {
        operation: "RESTORE",
        recipient: "original",
        version: 2,
      });
      await expect(workerCheck(id, "COMMIT")).rejects.toThrow();
      await expect(
        accept(await login("limited"), outstanding),
      ).rejects.toThrow();
      expect(await status(second, "limited")).toBeUndefined();
      expect((await projection(h, q)).station).toBe("q1");
      await attestFixture(h, q, "integrations");
      await expect(queue(h, q, "2025-02-04")).rejects.toThrow();
      await attestFixture(admin, y, "integrations");
      const valid = await queue(admin, y, "2025-02-01");
      expect(await workerCheck(valid, "COMMIT")).toEqual({
        business: second,
        station: "e1",
      });
      await withdrawFixture(db, second, permitId);
      await expect(workerCheck(valid, "COMMIT")).rejects.toThrow();
      expect(await db.gcafReport.count()).toBe(0);
      expect(await db.gcafWork.count({ where: { businessId: home } })).toBe(0);
    });
  },
);
