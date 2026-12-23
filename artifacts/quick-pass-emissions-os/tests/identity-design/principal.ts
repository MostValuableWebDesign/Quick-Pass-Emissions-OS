// Review harness only. No route, startup hook, fallback identity or production role grants.
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { systemDb } from "@/lib/system-db";
import { runInScope, type TenantScope } from "@/lib/tenancy/context";
import { localSettings } from "@/lib/tenancy/runtime";
import { syntheticEnabled } from "@/modules/gcaf/independent/boundary";

export type Tx = Prisma.TransactionClient;
export function requireTrial() {
  if (
    process.env.NODE_ENV !== "test" ||
    process.env.RUN_IDENTITY_REHEARSAL !== "1" ||
    !syntheticEnabled() ||
    !/^\/drill_[0-9a-f]{32}_test$/.test(
      new URL(process.env.DATABASE_URL!).pathname,
    )
  )
    throw Error("Dedicated identity drill required");
}
export function check(value: unknown): asserts value {
  if (!value) throw Error("Access denied");
}
export const target = z
  .object({
    business: z.string().min(1),
    station: z.string().min(1),
    prior: z.uuid().nullable(),
  })
  .strict();
export const action = z.enum([
  "emissions",
  "payroll",
  "finance",
  "billing",
  "settings",
  "members",
  "integrations",
]);
export type Purpose = z.infer<typeof action>;
type Principal = { subject: string; login: string; email: string };
type Member = {
  subject: string;
  business: string;
  station: string;
  version: number;
  kind: "OWNER" | "MANAGER" | "STATION";
  rights: string[];
  name: string;
  businessName: string;
  stationHash: string;
  registeredNumber: boolean;
  certificatePortal: boolean;
  active: boolean;
};
export type Selected = Member & { nonce: string };

export async function authenticated<T>(
  headers: Headers,
  work: (tx: Tx, p: Principal) => Promise<T>,
) {
  requireTrial();
  const identity = await auth.api.getSession({ headers }).catch(() => null);
  check(identity);
  return systemDb.$transaction(async (tx) => {
    // Lock the exact current session before checking the selector. No cross-session global preference.
    const [p] = await tx.$queryRaw<Principal[]>`
      SELECT u.id AS subject,s.id AS login,u.email
      FROM public."Session" s JOIN public."User" u ON u.id=s."userId"
      JOIN identity_trial.verified v ON v.subject=u.id AND v.email=u.email
      WHERE s.id=${identity.session.id} AND u.id=${identity.user.id}
        AND s."expiresAt">clock_timestamp() AT TIME ZONE 'UTC'
        AND u.active AND u.role IN ('ADMIN','OWNER') AND u."emailVerified"
      FOR UPDATE OF s FOR SHARE OF u,v`;
    check(p);
    return work(tx, p);
  });
}

export async function member(
  tx: Tx,
  subject: string,
  business: string,
  station: string,
) {
  // The broker, worker and request use the same fresh authorization query.
  const [m] = await tx.$queryRaw<Member[]>`
    SELECT m.business,m.subject,m.version,m.kind,m.rights,s.id AS station,s.name,
      b.name AS "businessName",s.active,s."stationHash",s."registeredNumber",s."certificatePortal"
    FROM identity_trial.member m
    JOIN public."Business" b ON b.id=m.business AND b."ownershipVerifiedAt" IS NOT NULL
    JOIN public."Station" s ON s."businessId"=b.id AND s.active
    JOIN public."User" u ON u.id=m.subject AND u.active AND u.role IN ('OWNER','ADMIN')
    JOIN identity_trial.verified v ON v.subject=u.id AND v.email=u.email AND u."emailVerified"
    WHERE m.business=${business} AND m.subject=${subject} AND s.id=${station} AND m.state='ACTIVE'
      AND (m.kind<>'STATION' OR EXISTS (SELECT FROM identity_trial.assignment a
        WHERE (a.business,a.subject,a.station)=(m.business,m.subject,s.id)))
      AND (m.legacy_all IS NULL OR (u."businessId"=b.id
        AND (m.kind='OWNER')=(u.role='OWNER') AND u."allStations"=m.legacy_all
        AND u."businessWideAccess"=m.legacy_wide
        AND (m.kind<>'STATION' OR EXISTS (SELECT FROM public."UserStationAccess" a
          WHERE a."userId"=u.id AND a."stationId"=s.id))))
    FOR SHARE OF m,b,s,u,v`;
  check(m);
  return m;
}

export async function audit(
  tx: Tx,
  m: Member,
  verb: string,
  resource: string | null = null,
) {
  await tx.$executeRaw`INSERT INTO identity_trial.event (business,subject,station,version,action,resource)
    VALUES (${m.business},${m.subject},${m.station},${m.version},${verb},${resource})`;
}
export function switchTo(headers: Headers, raw: unknown) {
  const { business, station, prior } = target.parse(raw);
  return authenticated(headers, async (tx, { login, subject }) => {
    const [prev] = await tx.$queryRaw<{ nonce: string }[]>`
      SELECT nonce FROM identity_trial.choice WHERE login=${login} FOR UPDATE`;
    check((prev?.nonce ?? null) === prior);
    const m = await member(tx, subject, business, station);
    // Cascade discards assurance for this login only. Any failed switch rolls back.
    await tx.$executeRaw`DELETE FROM identity_trial.choice WHERE login=${login}`;
    const [selected] = await tx.$queryRaw<{ nonce: string }[]>`
      INSERT INTO identity_trial.choice(login,subject,business,station,version)
      VALUES (${login},${subject},${business},${station},${m.version}) RETURNING nonce`;
    await audit(tx, m, "SWITCH");
    return selected.nonce;
  });
}
async function current(tx: Tx, p: Principal, nonce: string): Promise<Selected> {
  const [row] = await tx.$queryRaw<
    Pick<Member, "business" | "station" | "version">[]
  >`
    SELECT business,station,version FROM identity_trial.choice
    WHERE login=${p.login} AND subject=${p.subject} AND nonce=${z.uuid().parse(nonce)}::uuid FOR UPDATE`;
  check(row);
  const m = await member(tx, p.subject, row.business, row.station);
  check(m.version === row.version);
  return { ...m, nonce };
}

export function permits(m: Pick<Member, "kind" | "rights">, op: Purpose) {
  return (
    m.kind === "OWNER" ||
    op === "emissions" ||
    (m.kind === "MANAGER" &&
      ["payroll", "finance", "billing"].includes(op) &&
      m.rights.includes(op))
  );
}

// Models a completed, server-verified ceremony. Only the test harness is a verifier.
// No real factor enrollment, codes, secret or bypass endpoint.
export function attestFixture(
  headers: Headers,
  nonce: string,
  purpose: Purpose,
) {
  return authenticated(headers, async (tx, p) => {
    const m = await current(tx, p, nonce);
    check(permits(m, action.parse(purpose)));
    await tx.$executeRaw`INSERT INTO identity_trial.assurance(nonce,purpose,expires)
      VALUES (${nonce}::uuid,${purpose},clock_timestamp()+interval '5 minutes')
      ON CONFLICT(nonce) DO UPDATE SET purpose=excluded.purpose,expires=excluded.expires`;
    await audit(tx, m, "FIXTURE_ASSURANCE", purpose);
  });
}

export function authorized<T>(
  headers: Headers,
  nonce: string,
  purpose: Purpose,
  work: (tx: Tx, m: Selected) => Promise<T>,
) {
  return authenticated(headers, async (tx, p) => {
    const m = await current(tx, p, nonce);
    check(permits(m, action.parse(purpose)));
    if (purpose !== "emissions") {
      const consumed = await tx.$executeRaw`DELETE FROM identity_trial.assurance
        WHERE nonce=${nonce}::uuid AND purpose=${purpose} AND expires>clock_timestamp()`;
      check(consumed === 1);
    }
    await audit(tx, m, "AUTHORIZED", purpose);
    return work(tx, m);
  });
}

// Bind only the selected station. A manager's individual financial permission must
// never translate into the Phase 2 coarse "wide" switch.
export async function scoped<T>(
  tx: Tx,
  m: Member,
  broker: boolean,
  work: (scope: TenantScope) => Promise<T>,
) {
  const scope: TenantScope = {
    userId: m.subject,
    businessId: m.business,
    businessName: m.businessName,
    activeStationId: m.station,
    activeStationHash: m.stationHash,
    stationHashes: [m.stationHash],
    businessStationHashes: [m.stationHash],
    restrictedStations: true,
    owner: m.kind === "OWNER",
    businessWideAccess: false,
    environmentIntegrations: false,
    certificateAccess: m.certificatePortal,
    source: "request",
  };
  if (broker) {
    check(scope.owner && m.business !== "quick-pass");
    await tx.$executeRawUnsafe("SET LOCAL ROLE qp_gcaf");
  } else await tx.$executeRawUnsafe("SET LOCAL ROLE qp_tenant");
  for (const sql of localSettings(scope)) await tx.$executeRawUnsafe(sql);
  return runInScope(scope, () => work(scope));
}
