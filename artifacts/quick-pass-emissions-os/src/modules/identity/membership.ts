import { enqueue, mailEnabled } from "../integrations/mail";
import { billingEnabled } from "../subscription/boundary";
import type { State, Catalog } from "../subscription/policy";
import { preferences } from "../configuration/read";
import { capabilities, featureFor, available } from "../operations/permissions";
import { linkActor } from "../operations/actor";
import { operationalExtension } from "@/lib/tenancy/extension";
import { operationsEnabled } from "./boundary";
import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { scoped } from "@/lib/service-db";
const db = scoped("accounts");
import {
  authenticated,
  session,
  type Login,
  type Tx,
  digest,
  expires,
  mail,
  secondFactor,
  limit,
} from "./account";
import { allows, resolve, event, optionalRights, type Domain } from "./scope";
import { requireAccess as check } from "./boundary";

const operationalDb = () =>
  scoped("request").$extends(operationalExtension) as unknown as typeof db;
export const id = z.string().min(1).max(128);
export const role = z.enum(["OWNER", "MANAGER", "STATION"]);
export const secret = z.string().min(6).max(64);
export const request = z.object({ nonce: z.uuid() }).strict();
export const selection = request
  .extend({ memberId: id, stationId: id })
  .strict();
export const invite = request
  .extend({ email: z.email().max(254), role, code: secret })
  .strict();
export const change = request
  .extend({
    memberId: id,
    revision: z.number().int().positive(),
    operation: z.enum(["SUSPEND", "RESTORE", "REMOVE", "ASSIGN"]),
    role: role.optional(),
    rights: z.array(z.enum(optionalRights)).max(5).default([]),
    actions: z.array(z.enum(capabilities)).max(capabilities.length).default([]),
    expiresAt: z.iso.datetime().nullable().optional(),
    stations: z.array(id).max(50).default([]),
    code: secret,
  })
  .strict();

type Selected = Awaited<ReturnType<typeof resolve>>;
export async function authorize<T>(
  key: Login,
  nonce: string,
  domain: Domain,
  work: (
    tx: Tx,
    s: Selected & { authorizedFeatures?: Record<string, boolean> },
  ) => Promise<T>,
  proof?: string,
  operation = false,
) {
  if (proof !== undefined) await limit("factor:" + key.subject);
  if (operation) check(operationsEnabled());
  return (operation ? operationalDb() : db).$transaction(
    async (tx) => {
      if (operation) {
        await tx.$executeRawUnsafe("SET LOCAL ROLE qp_identity");
        await tx.$queryRaw`SELECT set_config('qp.session',${key.sessionId},true),set_config('qp.subject',${key.subject},true)`;
      }
      const { p, login } = await authenticated(tx, key);
      check(
        !p.platform &&
          login.nonce === nonce &&
          login.memberId &&
          login.stationId &&
          login.revision,
      );
      const s = await resolve(
        tx,
        key.subject,
        login.memberId,
        login.stationId,
        login.revision,
        operation || proof !== undefined,
      );
      check(allows(s.m, domain));
      const [access] = await tx.$queryRaw<
        { ok: boolean }[]
      >`SELECT public.qp_setup_ready(${s.m.businessId},${domain}) AS ok`;
      check(access?.ok);
      if (domain === "certificates") check(s.station.certificatePortal);
      // Suppress explicitly disabled business features even for owners. For the
      // independent pilot, staff and payroll require affirmative configuration.
      const feature = featureFor(domain);
      let authorizedFeatures;
      if (feature) {
        const settings = await tx.businessSetting.findUnique({
          where: { businessId: s.m.businessId },
          select: { features: true },
        });
        authorizedFeatures = (
          await preferences(tx, s.m.businessId, settings?.features ?? {})
        ).features;
        check(
          available(
            domain,
            s.m.businessId === "quick-pass",
            authorizedFeatures,
          ),
        );
      }
      if (proof !== undefined) {
        await secondFactor(tx, p, proof);
        await event(tx, s.m, "STEP_UP_" + domain.toUpperCase(), s.station.id);
      }
      s.scope.membership = {
        id: s.m.id,
        revision: s.m.revision,
        session: key.sessionId,
        nonce,
      };
      return work(tx, { ...s, authorizedFeatures });
    },
    { timeout: 30000, maxWait: 10000 },
  );
}
export function selectWorkspace(key: Login, input: unknown) {
  const { memberId, stationId, nonce } = selection.parse(input);
  return db.$transaction(async (tx) => {
    const { p, login } = await authenticated(tx, key);
    check(!p.platform && login.nonce === nonce);
    const { m } = await resolve(tx, p.userId, memberId, stationId);
    const row = await tx.accessLogin.update({
      where: { sessionId: key.sessionId, nonce },
      data: { memberId, stationId, revision: m.revision, nonce: randomUUID() },
    });
    await event(tx, m, "SELECT", stationId);
    return row.nonce;
  });
}
export function accountView(key: Login) {
  return db.$transaction(async (tx) => {
    const { p, login, verified } = await session(tx, key);
    const base = { email: p.user.email };
    if (!verified) return { ...base, stage: "verify" as const };
    if (!p.confirmedAt) return { ...base, stage: "enroll" as const };
    if (!login) return { ...base, stage: "challenge" as const };
    const sessions = await tx.session.findMany({
      where: { userId: p.userId, expiresAt: { gt: new Date() } },
      select: { createdAt: true, id: true },
      orderBy: { createdAt: "desc" },
    });
    const devices = sessions.map((r) => ({
      id: digest(r.id),
      current: r.id === key.sessionId,
      createdAt: r.createdAt.toISOString(),
    }));
    if (p.platform)
      return {
        ...base,
        stage: "platform" as const,
        devices,
        businesses: await tx.business.count(),
        sessions: await tx.session.count({
          where: { expiresAt: { gt: new Date() } },
        }),
      };
    const allMemberships = await tx.accessMember.findMany({
      where: {
        subject: p.userId,
        state: "ACTIVE",
        OR: [
          { authority: null },
          { authority: { expiresAt: null } },
          { authority: { expiresAt: { gt: new Date() } } },
        ],
        business: { ownershipVerifiedAt: { not: null } },
      },
      include: {
        grants: true,
        authority: true,
        business: {
          include: {
            tBusinessSetting: { select: { features: true } },
            stations: {
              where: { active: true },
              orderBy: [{ name: "asc" }, { id: "asc" }],
            },
          },
        },
      },
      orderBy: { businessId: "asc" },
    });
    const lifecycle = await tx.enrollmentDraft.findMany({
      where: { business: { in: allMemberships.map((m) => m.businessId) } },
      select: { business: true, state: true, expires: true, mode: true },
    });
    const billing = billingEnabled();
    const plans = await tx.subscriptionAccount.findMany({
      where: { business: { in: allMemberships.map((m) => m.businessId) } },
      select: {
        business: true,
        projection: true,
        catalog: true,
        stamp: true,
        deadline: true,
      },
    });
    const coverage = new Map(
      plans.map((p) => {
        const state = p.projection as State;
        return [
          p.business,
          {
            state,
            plan: (p.catalog as Catalog).plans[state.current.tier],
            open: (p.stamp || BigInt(Date.now())) < p.deadline,
          },
        ];
      }),
    );
    const payers = billing
      ? allMemberships
          .filter(
            (m) =>
              m.role === "OWNER" &&
              (coverage.has(m.businessId) || m.businessId === "quick-pass"),
          )
          .map((m) => ({
            member: m.id,
            revision: m.revision,
            business: m.business.name,
            internal: m.businessId === "quick-pass",
          }))
      : [];
    const holds = await tx.$queryRaw<
      { business: string; suspended: boolean; limited: boolean }[]
    >`SELECT business,suspended,pause_performance_until>clock_timestamp() AS limited FROM platform.control WHERE business=ANY(${allMemberships.map((m) => m.businessId)}::text[])`;
    const memberships = allMemberships.filter((m) => {
      if (holds.some((h) => h.business === m.businessId && h.suspended))
        return false;
      const d = lifecycle.find((d) => d.business === m.businessId);
      if (billing && d?.mode === "TRIAL" && !coverage.has(m.businessId))
        return false;
      return (
        !d || (d.state === "ACTIVE" && d.expires && d.expires > new Date())
      );
    });
    const profiles = await Promise.all(
      memberships.map((m) =>
        preferences(
          tx,
          m.businessId,
          m.business.tBusinessSetting?.features ?? {},
          true,
        ),
      ),
    );
    const choices = memberships.flatMap((m, index) =>
      m.business.stations
        .filter((s) => {
          const p = coverage.get(m.businessId);
          return (
            (!p || (p.open && p.state.current.sites.includes(s.id))) &&
            (m.role !== "STATION" || m.grants.some((g) => g.stationId === s.id))
          );
        })
        .map((s) => ({
          memberId: m.id,
          revision: m.revision,
          stationId: s.id,
          business: profiles[index].profile?.name ?? m.business.name,
          theme: profiles[index].profile?.theme,
          station: s.name,
          role: m.role,
          rights: m.rights,
          features: z
            .object({
              employeeManagement: z.boolean().optional(),
              payrollTracking: z.boolean().optional(),
              dealershipBilling: z.boolean().optional(),
              marketing: z.boolean().optional(),
            })
            .catch({})
            .parse(profiles[index].features),
          actions: m.authority?.actions ?? [],
          expiresAt: m.authority?.expiresAt?.toISOString() ?? null,
          certificate: s.certificatePortal,
          trialUntil: lifecycle
            .find((d) => d.business === m.businessId)
            ?.expires?.toISOString(),
          managed: m.businessId === "quick-pass",
          subscription: payers.some((p) => p.member === m.id),
          advanced:
            !holds.some((h) => h.business === m.businessId && h.limited) &&
            coverage.get(m.businessId)?.plan.advanced,
          consolidated: coverage.get(m.businessId)?.plan.consolidated,
          billingRevision: coverage.get(m.businessId)?.state.revision,
        })),
    );
    const selected =
      choices.find(
        (c) =>
          c.memberId === login.memberId &&
          c.stationId === login.stationId &&
          c.revision === login.revision,
      ) ?? null;
    return {
      ...base,
      stage: "ready" as const,
      nonce: login.nonce,
      devices,
      choices,
      payers,
      selected,
      logo: selected
        ? profiles[memberships.findIndex((m) => m.id === selected.memberId)]
            ?.profile?.logo
        : null,
    };
  });
}
export type View = Awaited<ReturnType<typeof accountView>>;
export function roster(key: Login, nonce: string) {
  return authorize(key, nonce, "members", async (tx, { m }) => {
    const rows = await tx.accessMember.findMany({
      where: { businessId: m.businessId },
      include: {
        identity: { select: { user: { select: { name: true } } } },
        grants: true,
        authority: true,
      },
    });
    return rows.map((v) => ({
      id: v.id,
      name: v.identity.user.name,
      role: v.role,
      revision: v.revision,
      state: v.state,
      rights: v.rights,
      actions: v.authority?.actions ?? [],
      expiresAt: v.authority?.expiresAt?.toISOString() ?? null,
      stations: v.grants.map((g) => g.stationId),
    }));
  });
}
export async function createInvite(key: Login, input: unknown) {
  const v = invite.parse(input);
  const email = v.email.toLowerCase();
  const token = randomBytes(32).toString("hex");
  await authorize(
    key,
    v.nonce,
    "members",
    async (tx, { m, station }) => {
      // Identity lookup and delivery stay private. No disclosure of whether an email exists.
      const identity = await tx.accessIdentity.findFirst({
        where: {
          verifiedEmail: email,
          platform: false,
          confirmedAt: { not: null },
          user: { email, role: { in: ["ADMIN", "OWNER"] }, active: true },
        },
      });
      if (!identity || identity.userId === key.subject) return;
      const [recipient] = await tx.$queryRaw<
        { unambiguous: boolean }[]
      >`SELECT count(*)=1 AS unambiguous FROM "User" WHERE lower(trim(email))=${email}`;
      if (!recipient.unambiguous) return;
      const target = { businessId: m.businessId, recipient: identity.userId };
      if (
        await tx.accessMember.findFirst({
          where: { businessId: m.businessId, subject: target.recipient },
        })
      )
        return;
      await tx.accessInvite.updateMany({
        where: { ...target, usedAt: null },
        data: { usedAt: new Date() },
      });
      await tx.accessInvite.create({
        data: {
          ...target,
          digest: digest(token),
          issuerId: m.id,
          revision: m.revision,
          role: v.role,
          stationId: station.id,
          email,
          expiresAt: expires(1440),
        },
      });
      if (mailEnabled() && m.businessId !== "quick-pass")
        await enqueue(tx, {
          business: m.businessId,
          purpose: "INVITE",
          kind: "INVITE",
          email,
          token,
        });
      await event(tx, m, "INVITE_" + v.role, station.id);
      return !mailEnabled() || m.businessId === "quick-pass";
    },
    v.code,
  ).then(async (issued) => {
    if (issued) await mail(email, "INVITE", token);
  });
}
export async function acceptInvite(
  key: Login,
  token: string,
  nonce: string,
  code: string,
) {
  await limit("accept:" + key.subject, 8);
  await limit("factor:" + key.subject);
  return db.$transaction(async (tx) => {
    const { p, login } = await authenticated(tx, key);
    check(!p.platform && login.nonce === nonce);
    const offer = await tx.accessInvite.findFirstOrThrow({
      where: {
        digest: digest(token),
        recipient: p.userId,
        email: p.user.email,
        usedAt: null,
      },
      include: { issuer: true },
    });
    const { m } = await resolve(
      tx,
      offer.issuer.subject,
      offer.issuerId,
      offer.stationId,
      offer.revision,
      true,
    );
    check(m.role === "OWNER" && m.businessId === offer.businessId);
    await secondFactor(tx, p, code);
    const count = await tx.accessInvite.updateMany({
      where: {
        digest: offer.digest,
        usedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: { usedAt: new Date() },
    });
    check(count.count === 1);
    const member = await tx.accessMember.create({
      data: { subject: p.userId, businessId: m.businessId, role: offer.role },
    });
    if (operationsEnabled()) await linkActor(tx, member, p.user.businessId);
    if (offer.role === "STATION")
      await tx.accessStation.create({
        data: {
          businessId: m.businessId,
          stationId: offer.stationId,
          memberId: member.id,
        },
      });
    await event(
      tx,
      await tx.accessMember.findUniqueOrThrow({ where: { id: member.id } }),
      "INVITATION_ACCEPTED",
      m.id,
    );
  });
}
export function changeMembership(key: Login, input: unknown) {
  const v = change.parse(input);
  check(operationsEnabled() || (!v.actions.length && !v.expiresAt));
  return authorize(
    key,
    v.nonce,
    "members",
    async (tx, { m }) => {
      const target = await tx.accessMember.findFirstOrThrow({
        where: {
          id: v.memberId,
          businessId: m.businessId,
          revision: v.revision,
          state: { not: "REMOVED" },
        },
        include: { authority: true },
      });
      const assigning = v.operation === "ASSIGN";
      check(
        v.operation === "REMOVE" ||
          (v.operation === "RESTORE") === (target.state === "SUSPENDED"),
      );
      if (assigning) {
        check(v.role && (v.role !== "OWNER" || target.id !== m.id));
        check(!v.rights.length || v.role === "MANAGER");
        check(
          !v.actions.length ||
            (v.role === "MANAGER" &&
              v.actions.every((a) =>
                a.startsWith("marketing")
                  ? v.actions.includes("marketing")
                  : v.rights.some((r) => a.startsWith(r + ".")),
              )),
        );
        check(
          !v.expiresAt ||
            (v.role !== "OWNER" && Date.parse(v.expiresAt) > Date.now()),
        );
        check((v.role === "STATION") === v.stations.length > 0);
        const count = await tx.station.count({
          where: {
            businessId: m.businessId,
            id: { in: v.stations },
            active: true,
          },
        });
        check(count === v.stations.length);
      }
      const state =
        v.operation === "SUSPEND"
          ? "SUSPENDED"
          : v.operation === "REMOVE"
            ? "REMOVED"
            : "ACTIVE";
      if (
        target.role === "OWNER" &&
        target.state === "ACTIVE" &&
        (state !== "ACTIVE" || (assigning && v.role !== "OWNER"))
      ) {
        // All membership changes take the same business row lock before counting.
        const owners = await tx.$queryRaw<
          { id: string }[]
        >`SELECT a.id FROM "AccessMember" a
 JOIN "AccessIdentity" i ON i."userId"=a.subject JOIN "User" u ON u.id=a.subject
 WHERE a."businessId"=${m.businessId} AND a.id<>${target.id} AND a.role='OWNER' AND a.state='ACTIVE'
 AND u.active AND u.role IN ('ADMIN','OWNER') AND NOT i.platform AND i."verifiedAt" IS NOT NULL AND i."verifiedEmail"=u.email AND i."confirmedAt" IS NOT NULL
 AND EXISTS(SELECT FROM "Account" c WHERE c."userId"=a.subject AND c."providerId"='credential' AND c.password IS NOT NULL)
 FOR SHARE OF a,u`;
        check(owners.length > 0);
      }
      await tx.accessMember.update({
        where: { id: target.id, revision: v.revision },
        data: {
          state,
          ...(assigning
            ? { role: v.role, rights: [...new Set(v.rights)] }
            : {}),
        },
      });
      if (assigning) {
        if (operationsEnabled() && !target.authority) {
          const user = await tx.user.findUniqueOrThrow({
            where: { id: target.subject },
            select: { businessId: true },
          });
          await linkActor(tx, target, user.businessId);
        }
        if (target.authority || v.actions.length || v.expiresAt) {
          const data = {
            actions: [...new Set(v.actions)],
            expiresAt: v.expiresAt ? new Date(v.expiresAt) : null,
          };
          await tx.accessAuthority.upsert({
            where: { memberId: target.id },
            create: { memberId: target.id, businessId: m.businessId, ...data },
            update: data,
          });
        }
        await tx.accessStation.deleteMany({ where: { memberId: target.id } });
        await tx.accessStation.createMany({
          data: v.stations.map((stationId) => ({
            businessId: m.businessId,
            memberId: target.id,
            stationId,
          })),
        });
      }
      await tx.accessInvite.updateMany({
        where: { issuerId: target.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      await event(
        tx,
        m,
        assigning ? "ASSIGN_" + v.role : v.operation,
        target.id,
      );
    },
    v.code,
  );
}
