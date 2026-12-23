import { readFile } from "node:fs/promises";
import { randomBytes, randomUUID } from "node:crypto";
import { Client } from "pg";
import { betterAuth } from "better-auth";
import { hashPassword } from "better-auth/crypto";
import { auth } from "@/lib/auth";
import { POST } from "@/app/api/sign-in/route";
import { systemDb as db } from "@/lib/system-db";
import { digest } from "@/modules/station/report";
import { memberScope } from "@/lib/tenancy/scope";
import { runInScope } from "@/lib/tenancy/context";
import { manageConnection } from "@/modules/gcaf/independent/service";
import { migrateIsolatedClone } from "../../review/tenant-boundaries";
import { installGcafPolicies } from "../../review/gcaf-role";
import { approveFixture } from "../../review/gcaf-fixtures";
import { check, requireTrial } from "./principal";

export const home = "quick-pass",
  second = "east",
  third = "west";
export const password = randomBytes(28).toString("hex");
export const email = (name: string) => name.toLowerCase() + "@example.test";
export const users = [
  [home, "original", "OWNER"],
  [home, "limited", "ADMIN"],
  [home, "staff", "EMPLOYEE"],
  [home, "archive", "BOOKKEEPER"],
  [home, "inactive", "ADMIN"],
  [home, "legacy", "ADMIN"],
  [second, "eastOwner", "OWNER"],
  [third, "westOwner", "OWNER"],
  [third, "delegate", "ADMIN"],
  [third, "newManager", "ADMIN"],
  [third, "removeMe", "ADMIN"],
  [third, "recover", "ADMIN"],
  [third, "unverified", "ADMIN"],
  [third, "reduced", "ADMIN"],
] as const;
const stations = [
  [home, "q1", "GA440001"],
  [home, "q2", "GA440002"],
  [second, "e1", "GA440003"],
  [second, "e2", "GA440004"],
  [third, "w1", "GA440005"],
] as const;

export const mailbox = new Map<string, string>();
// Same adapter, password policy, hooks and signed cookies. No real outbound delivery.
export function trialAuth() {
  requireTrial();
  return betterAuth({
    ...auth.options,
    logger: { disabled: true },
    verification: { storeIdentifier: "hashed" },
    emailVerification: {
      sendVerificationEmail: async ({ user, token }) => {
        mailbox.set("verify:" + user.id, token);
      },
      afterEmailVerification: async (user) => {
        await db.$executeRaw`INSERT INTO identity_trial.verified(subject,email) VALUES(${user.id},${user.email})
          ON CONFLICT(subject) DO UPDATE SET email=excluded.email, verified_at=clock_timestamp()`;
      },
    },
    emailAndPassword: {
      ...auth.options.emailAndPassword,
      enabled: true,
      resetPasswordTokenExpiresIn: 900,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, token }) => {
        const [eligible] = await db.$queryRaw<{ ok: number }[]>`
          SELECT 1 AS ok FROM "User" u JOIN "Account" a ON a."userId"=u.id
          JOIN identity_trial.verified v ON v.subject=u.id AND v.email=u.email
          WHERE u.active AND u.id=${user.id} AND u."emailVerified" AND u.role IN ('ADMIN','OWNER')
          AND a."providerId"='credential' AND a.password IS NOT NULL`;
        if (eligible) mailbox.set("recover:" + user.id, token);
      },
    },
  });
}

let address = 0;
export async function native(
  name: string,
  secret = password,
  ip = "192.0.2." + ++address,
) {
  requireTrial();
  const origin = process.env.BETTER_AUTH_URL!;
  return POST(
    new Request(origin + "/api/sign-in", {
      method: "POST",
      headers: { origin, "x-forwarded-for": ip },
      body: new URLSearchParams({ email: email(name), password: secret }),
    }),
  );
}
export async function login(name: string, secret = password) {
  const result = await native(name, secret);
  check(result.headers.get("location") === "/dashboard");
  return new Headers({
    cookie: result.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; "),
  });
}

// Digest only in memory, including sensitive rows. Never serialize the source or hashes to a report.
export async function legacyDigest(originalAuditIds?: string[]) {
  const tables = [
    "Business",
    "Station",
    "User",
    "UserStationAccess",
    "Employee",
    "Account",
    "Session",
    "AuditLog",
    "StationRecord",
    "PayrollPeriod",
    "PayrollInput",
    "Dealership",
    "DealerInvoice",
  ];
  const digests = [];
  for (const table of tables) {
    // A drill that expects new security events must reconcile the additions separately.
    const rows =
      table === "AuditLog" && originalAuditIds
        ? await db.$queryRaw<
            { row: string }[]
          >`SELECT to_jsonb(p)::text AS row FROM "AuditLog" p WHERE id=ANY(${originalAuditIds}::text[]) ORDER BY 1`
        : await db.$queryRawUnsafe<{ row: string }[]>(
            `SELECT to_jsonb(p)::text AS row FROM "${table}" p ORDER BY 1`,
          );
    check(rows.length > 0);
    digests.push(digest(JSON.stringify(rows)));
  }
  return digest(JSON.stringify(digests));
}

// Only return a checkpoint after the batch transaction commits. Replays never update
// an existing subject, reactivate a grant or synchronize a legacy change.
export async function shadow(after: string, limit: number) {
  requireTrial();
  return db.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT u.id FROM "User" u JOIN "Business" b ON b.id=u."businessId"
      WHERE u.id>${after} AND u.role IN ('ADMIN','OWNER') AND b."ownershipVerifiedAt" IS NOT NULL
      AND NOT EXISTS (SELECT FROM "UserStationAccess" a JOIN "Station" s ON s.id=a."stationId"
        WHERE a."userId"=u.id AND s."businessId"<>b.id)
      ORDER BY u.id LIMIT ${limit} FOR SHARE OF u,b`;
    for (const { id } of rows) {
      const inserted = await tx.$executeRaw`
        INSERT INTO identity_trial.member (business,subject,kind,state,legacy_all,legacy_wide)
        SELECT "businessId",id,CASE WHEN role='OWNER' THEN 'OWNER' WHEN "allStations" THEN 'MANAGER' ELSE 'STATION' END,
          CASE WHEN active THEN 'ACTIVE' ELSE 'SUSPENDED' END,"allStations","businessWideAccess"
        FROM "User" WHERE id=${id} ON CONFLICT DO NOTHING`;
      if (inserted)
        await tx.$executeRaw`INSERT INTO identity_trial.assignment
        SELECT u."businessId",u.id,a."stationId" FROM "User" u JOIN "UserStationAccess" a ON a."userId"=u.id
        WHERE u.id=${id}`;
    }
    return rows.at(-1)?.id;
  });
}

export async function install(
  runtime?: (admin: Client, pin: string) => Promise<void>,
) {
  requireTrial();
  const url = process.env.DATABASE_URL!;
  const parsed = new URL(url);
  const origin = new URL(process.env.BETTER_AUTH_URL!);
  check(
    origin.protocol === "http:" &&
      origin.hostname === "127.0.0.1" &&
      !!origin.port &&
      !origin.username &&
      !origin.password &&
      origin.href === origin.origin + "/" &&
      !!process.env.BETTER_AUTH_SECRET,
  );
  const admin = new Client({ connectionString: url });
  await admin.connect();
  try {
    const { rows } = await admin.query(
      `SELECT "instanceId" AS pin FROM "DataStore" WHERE id='business'
      AND current_database()=$1 AND inet_server_addr()='127.0.0.1'::inet AND inet_server_port()=$2
      AND NOT EXISTS(SELECT FROM "User") AND NOT EXISTS(SELECT FROM "Session")
      AND (SELECT count(*) FROM "Business")=1 AND NOT EXISTS(SELECT FROM "Station")
      AND NOT EXISTS(SELECT FROM "Account")`,
      [parsed.pathname.slice(1), Number(parsed.port)],
    );
    check(rows.length === 1);
    const pin = rows[0].pin;
    const current = await db.dataStore.findFirstOrThrow();
    check(current.instanceId === pin);
    for (const id of [second, third]) {
      await db.business.create({ data: { id, name: id, slug: id } });
    }
    for (const [businessId, id, number] of stations) {
      const stationHash = digest(number);
      await db.station.create({
        data: {
          businessId,
          id,
          name: id,
          stationHash,
          registeredNumber: true,
          certificatePortal: id.endsWith("1"),
        },
      });
      await db.stationRecord.create({
        data: { businessId, id: "record-" + id, stationHash },
      });
    }
    const hashed = await hashPassword(password);
    for (const [businessId, id, role] of users) {
      await db.user.create({
        data: {
          id,
          businessId,
          name: id,
          email: email(id),
          emailVerified: id !== "unverified",
          role,
          allStations: role === "OWNER" || id !== "limited",
          businessWideAccess: id !== "limited",
          active: id !== "inactive",
          employee: { create: { businessId, id: "employee-" + id } },
          accounts: {
            create: {
              id: randomUUID(),
              providerId: "credential",
              accountId: id,
              password: hashed,
            },
          },
        },
      });
    }
    await db.userStationAccess.create({
      data: { userId: "limited", stationId: "q2" },
    });
    await db.auditLog.create({
      data: {
        actorId: "original",
        businessId: home,
        action: "FIXTURE",
        entityId: "q1",
        details: {},
      },
    });
    const period = await db.payrollPeriod.create({
      data: {
        businessId: home,
        startDate: "2025-01-01",
        endDate: "2025-01-07",
        label: "January",
        createdBy: "limited",
      },
    });
    const approval = {
      businessId: home,
      createdBy: "limited",
      approvedBy: "original",
      approvedAt: new Date(),
    };
    await db.payrollInput.create({
      data: {
        ...approval,
        periodId: period.id,
        employeeId: "employee-staff",
        minutes: 240,
        emissionsComplete: true,
        reason: "Fixture",
      },
    });
    const dealer = await db.dealership.create({
      data: {
        businessId: home,
        code: "SYN",
        name: "Synthetic",
        billingAddress: "Test",
      },
    });
    await db.dealerInvoice.create({
      data: {
        ...approval,
        dealershipId: dealer.id,
        number: "SYN-1",
        issueDate: "2025-01-10",
        dueDate: "2025-02-10",
        state: "APPROVED",
        subtotalCents: 5000,
        taxBps: 0,
        taxCents: 0,
        totalCents: 5000,
        snapshot: { frozen: true },
        notes: "",
      },
    });
    const preexisting = await login("original");
    const before = await legacyDigest();
    await migrateIsolatedClone(admin, pin);
    await installGcafPolicies(admin, url);
    if (runtime) {
      await runtime(admin, pin);
      check(before === (await legacyDigest()));
      return { preexisting, permitId: "" };
    }
    await admin.query("SELECT set_config('qp.trial_pin',$1,false)", [pin]);
    await admin.query(await readFile("review/identity-trial.sql", "utf8"));
    const cursor = await shadow("", 3);
    check(cursor);
    await shadow(cursor, 100);
    await shadow("", 100);
    check(before === (await legacyDigest()));
    const diff = await admin.query(`
      WITH expected AS (
        SELECT u."businessId",u.id,CASE WHEN u.role='OWNER' THEN 'OWNER'
          WHEN u."allStations" THEN 'MANAGER' ELSE 'STATION' END AS kind,
          u.active,u."allStations",u."businessWideAccess" FROM "User" u WHERE u.role IN ('OWNER','ADMIN')
      ), actual AS (
        SELECT business,subject,kind,state='ACTIVE',legacy_all,legacy_wide FROM identity_trial.member
      ), allowed AS (
        SELECT u."businessId",u.id,a."stationId" FROM "User" u
        JOIN "UserStationAccess" a ON u.id=a."userId" WHERE u.role IN ('OWNER','ADMIN')
      )
      SELECT 1 FROM (
        (TABLE expected EXCEPT TABLE actual) UNION ALL (TABLE actual EXCEPT TABLE expected)
      ) memberships
      UNION ALL SELECT 1 FROM (
        (TABLE allowed EXCEPT TABLE identity_trial.assignment)
        UNION ALL (TABLE identity_trial.assignment EXCEPT TABLE allowed)
      ) stations`);
    check(diff.rowCount === 0);
    // Out-of-band confirmations only for the named fixture subjects.
    await admin.query(
      `INSERT INTO identity_trial.verified(subject,email)
      SELECT id,email FROM "User" WHERE id=ANY($1::text[])`,
      [
        users
          .map(([, id]) => id)
          .filter((id) => id !== "legacy" && id !== "unverified"),
      ],
    );
    await admin.query(`INSERT INTO identity_trial.member (business,subject,kind,rights) VALUES
      ('east','original','OWNER','{}'),('east','delegate','MANAGER','{billing}'),
      ('east','removeMe','STATION','{}'),('east','reduced','MANAGER','{}');
      INSERT INTO identity_trial.assignment VALUES('east','removeMe','e1')`);
    const east = stations
      .filter(([b]) => b === second)
      .map(([, id, number]) => ({
        id,
        number,
        analyzer: "UNIT" + id.toUpperCase(),
      }));
    const permitId = await approveFixture(db, second, east);
    const scope = await memberScope("eastOwner", "e1");
    await runInScope(scope, () =>
      manageConnection("eastOwner", {
        action: "connect",
        generation: 0,
        permitId,
        stations: ["e1", "e2"],
      }),
    );
    return { preexisting, permitId };
  } finally {
    await admin.end();
  }
}
