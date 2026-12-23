import { systemDb as db } from "@/lib/system-db";
import { linkActor } from "../operations/actor";
import { operationsEnabled, enabled, requireAccess } from "./boundary";

export async function highWaterMark() {
  requireAccess(enabled());
  return (
    (
      await db.user.findFirst({
        where: { role: { in: ["OWNER", "ADMIN"] } },
        orderBy: { id: "desc" },
        select: { id: true },
      })
    )?.id ?? ""
  );
}

// No fallback business or permission inference for unknown relationships.
export async function projectMemberships(
  after = "",
  limit = 100,
  through?: string,
) {
  requireAccess(
    enabled() && Number.isInteger(limit) && limit > 0 && limit <= 500,
  );
  return db.$transaction(
    async (tx) => {
      const users = await tx.user.findMany({
        where: {
          id: { gt: after, lte: through },
          role: { in: ["OWNER", "ADMIN"] },
        },
        include: {
          business: true,
          stationAccess: { include: { station: true } },
        },
        orderBy: { id: "asc" },
        take: limit,
      });
      // Refuse ambiguous normalized addresses even across different home businesses.
      const conflicts = await tx.$queryRaw<
        { email: string }[]
      >`SELECT lower(trim(email)) AS email FROM "User"
 GROUP BY lower(trim(email)) HAVING count(*)>1`;
      const ambiguous = new Set(conflicts.map((r) => r.email));
      let inserted = 0,
        unresolved = 0;
      for (const u of users) {
        const businessId = u.businessId;
        // An applicant's home exists for credential and audit custody only.
        if (
          businessId &&
          (await tx.enrollmentDraft.findUnique({
            where: { business: businessId },
            select: { id: true },
          }))
        )
          continue;
        if (
          ambiguous.has(u.email.trim().toLowerCase()) ||
          !businessId ||
          !u.business?.ownershipVerifiedAt ||
          u.stationAccess.some((a) => a.station.businessId !== businessId)
        ) {
          unresolved++;
          continue;
        }
        const identity = await tx.accessIdentity.upsert({
          where: { userId: u.id },
          create: { userId: u.id },
          update: {},
        });
        if (identity.platform) continue;
        const added = await tx.accessMember.createMany({
          data: [
            {
              businessId,
              subject: u.id,
              role:
                u.role === "OWNER"
                  ? "OWNER"
                  : u.allStations
                    ? "MANAGER"
                    : "STATION",
              state: u.active ? "ACTIVE" : "SUSPENDED",
              legacyAll: u.allStations,
              legacyWide: u.businessWideAccess,
            },
          ],
          skipDuplicates: true,
        });
        if (!added.count) continue;
        const member = await tx.accessMember.findUniqueOrThrow({
          where: { businessId_subject: { businessId, subject: u.id } },
        });
        await tx.accessStation.createMany({
          data: u.stationAccess.map((a) => ({
            businessId,
            memberId: member.id,
            stationId: a.stationId,
          })),
        });
        inserted++;
      }
      return {
        inserted,
        unresolved,
        next: users.length === limit ? users.at(-1)!.id : null,
      };
    },
    { timeout: 30000, isolationLevel: "RepeatableRead" },
  );
}
// Compare independently with the relational source. Never repair a mismatch by
// overwriting a later grant or converting a business-wide flag to every right.
export async function compareProjection() {
  requireAccess(enabled());
  const [r] = await db.$queryRaw<
    { profiles: number; stations: number; review: number }[]
  >`
 WITH expected AS (
   SELECT u."businessId",u.id,CASE WHEN u.role='OWNER' THEN 'OWNER' WHEN u."allStations" THEN 'MANAGER' ELSE 'STATION' END,
   u.active,u."allStations",u."businessWideAccess" FROM "User" u
   WHERE u.role IN ('OWNER','ADMIN') AND NOT EXISTS (SELECT FROM "AccessIdentity" i WHERE i."userId"=u.id AND i.platform)
 ), projected AS (
   SELECT "businessId",subject,role,state='ACTIVE',"legacyAll","legacyWide" FROM "AccessMember" WHERE "legacyAll" IS NOT NULL
 ), old_grants AS (
   SELECT u."businessId",u.id,a."stationId" FROM "User" u JOIN "UserStationAccess" a ON a."userId"=u.id JOIN expected e ON e.id=u.id
 ), new_grants AS (
   SELECT m."businessId",m.subject,a."stationId" FROM "AccessMember" m JOIN "AccessStation" a ON m.id=a."memberId" WHERE m."legacyAll" IS NOT NULL
 )
 SELECT (SELECT count(*)::int FROM ((TABLE expected EXCEPT TABLE projected) UNION ALL (TABLE projected EXCEPT TABLE expected)) p) AS profiles,
 (SELECT count(*)::int FROM ((TABLE old_grants EXCEPT TABLE new_grants) UNION ALL (TABLE new_grants EXCEPT TABLE old_grants)) s) AS stations,
 (SELECT count(*)::int FROM "AccessMember" WHERE "legacyAll" IS NOT NULL AND
 (cardinality(rights)>0 OR (role<>'OWNER' AND "legacyWide") OR subject IN
  (SELECT a.id FROM "User" a JOIN "User" b ON lower(trim(a.email))=lower(trim(b.email)) AND a.id<>b.id))) AS review`;
  return r;
}

// Run separately from home projection so a previous 4B membership can never
// fall back to its home User. Only active, verified business links qualify.
export async function projectAttribution(limit = 100) {
  requireAccess(
    operationsEnabled() && Number.isInteger(limit) && limit > 0 && limit <= 500,
  );
  return db.$transaction(
    async (tx) => {
      const batch = await tx.$queryRaw<{ id: string; home: string }[]>`
 SELECT m.id,u."businessId" AS home FROM "AccessMember" m
 JOIN "User" u ON u.id=m.subject AND u.active AND u."businessId"<>m."businessId"
 JOIN "AccessIdentity" i ON i."userId"=m.subject AND NOT i.platform
 JOIN "Business" b ON b.id=m."businessId" AND b."ownershipVerifiedAt" IS NOT NULL
 WHERE m.state='ACTIVE' AND NOT EXISTS(SELECT FROM "AccessAuthority" a WHERE a."memberId"=m.id)
 ORDER BY m.id LIMIT ${limit} FOR UPDATE OF m SKIP LOCKED`;
      for (const row of batch) {
        const member = await tx.accessMember.findUniqueOrThrow({
          where: { id: row.id },
          include: { authority: true },
        });
        if (!member.authority) await linkActor(tx, member, row.home);
      }
      return batch.length;
    },
    { timeout: 30000 },
  );
}
export async function verifyAttribution() {
  requireAccess(operationsEnabled());
  const [row] = await db.$queryRaw<
    { unlinked: number }[]
  >`SELECT count(*)::int AS unlinked FROM "AccessMember" m
 JOIN "User" u ON u.id=m.subject LEFT JOIN "AccessAuthority" a ON a."memberId"=m.id
 LEFT JOIN "User" p ON p.id=a."actorId" AND p."businessId"=m."businessId" AND NOT p.active AND p.role='BOOKKEEPER'
 AND p.email=m.id||'@attribution.invalid'
 WHERE m.state='ACTIVE' AND (u."businessId" IS NULL OR
 (u."businessId"<>m."businessId" AND p.id IS NULL) OR (u."businessId"=m."businessId" AND a."actorId" IS NOT NULL))`;
  return row.unlinked;
}
