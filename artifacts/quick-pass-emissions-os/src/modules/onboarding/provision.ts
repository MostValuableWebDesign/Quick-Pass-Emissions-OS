import { offer } from "../platform/customer";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import type { AccessMember } from "@prisma/client";
import { duration } from "./boundary";
import { publishInitial as publish } from "../configuration/service";
import { sections } from "@/modules/configuration/contract";
import { BUSINESS_FEATURE_KEYS } from "@/modules/configuration/features";
import { billingEnabled } from "../subscription/boundary";
import { bindTrial } from "../subscription/broker";
import { audit as subscriptionCatalog, catalog } from "../subscription/policy";
import { expires, type Login, type Tx } from "@/modules/identity/account";
import { event } from "@/modules/identity/scope";
import { linkActor } from "@/modules/operations/actor";
import { requireAccess as check } from "../identity/boundary";
import {
  checkpoint,
  finish,
  nextStep,
  optional,
  validate,
  type Answers,
  type Draft,
  type Section,
} from "./contract";
import { locked, log, principal, transaction } from "./access";
import { available, claim, preview, verifyEvidence } from "./wizard";

const granted: readonly (typeof BUSINESS_FEATURE_KEYS)[number][] = [
  "employeeManagement",
  "payrollTracking",
  "commissions",
  "dealershipBilling",
];
async function apply(tx: Tx, m: AccessMember, k: Section, answers: Answers) {
  const value = answers[k];
  if (!value) return;
  if (k === "team" && answers.team?.inspector) {
    // A staff record has no credential, invitation, membership or pay approval.
    const businessId = m.businessId;
    const inspector = await tx.user.create({
      select: { employee: { select: { id: true } } },
      data: {
        businessId,
        name: answers.team.inspector,
        email: randomUUID() + "@staff.invalid",
        role: "EMPLOYEE",
        businessWideAccess: false,
        employee: {
          create: { businessId, jobRole: "Inspector", payrollExcluded: true },
        },
      },
    });
    check(inspector.employee);
    check(
      (await tx.$executeRaw`UPDATE "EnrollmentDraft" SET staff=${inspector.employee.id}
        WHERE business=${businessId} AND subject=${m.subject} AND state='ACTIVE' AND staff IS NULL`) ===
        1,
    );
  }
  if (k === "stock" && answers.stock) {
    // The proposed count remains a note. It cannot create balance or movements.
    const { minimumOrder, reorderPoint, leadDays, windowDays } = answers.stock;
    await publish(tx, m, k, {
      minimumOrder,
      reorderPoint,
      leadDays,
      windowDays,
    });
  }
  if (
    k === "profile" ||
    k === "hours" ||
    k === "pricing" ||
    k === "pay" ||
    k === "billing"
  )
    await publish(tx, m, k, value);
}
function enabled(answers: Answers) {
  return Object.fromEntries(
    BUSINESS_FEATURE_KEYS.map((k) => [
      k,
      k === "employeeManagement"
        ? !!answers.team
        : k === "payrollTracking"
          ? !!answers.pay
          : k === "commissions"
            ? !!answers.pay?.eligible
            : k === "dealershipBilling" && !!answers.billing,
    ]),
  );
}
async function owner(tx: Tx, d: Draft) {
  return tx.accessMember.findFirstOrThrow({
    where: {
      subject: d.subject,
      businessId: d.business,
      state: "ACTIVE",
      role: "OWNER",
    },
  });
}

// A test hook simulates a lost worker after real inserts but before commit.
// It is not a field on the request or otherwise controllable from the client.
export function activate(key: Login, raw: unknown, interrupt?: () => void) {
  const v = finish.parse(raw);
  return transaction(async (tx) => {
    const { d, home } = await locked(tx, key, v.id);
    if (d.state === "ACTIVE") return d.business;
    const terms = await offer(tx, d.mode);
    check(
      v.preview === preview(d, key, terms) &&
        d.version === v.version &&
        nextStep(d.answers) === "review" &&
        !d.scratch.section,
    );
    const c = await verified(tx, d, 0);
    await principal(tx, key, v.code);
    const profile = sections.profile.parse(d.answers.profile);
    const businessId = d.business;
    const expiry = expires((terms?.days ?? duration(d.mode)) * 1440);
    check(
      (
        await tx.business.updateMany({
          where: {
            id: businessId,
            slug: businessId,
            environmentIntegrations: false,
            setupRequired: true,
            ownershipVerifiedAt: { not: null },
            stations: { none: {} },
            memberships: { none: {} },
          },
          data: {
            name: profile.name,
            address: profile.address,
            phone: profile.phone,
            contactEmail: profile.email,
            brandTheme: profile.theme,
            setupRequired: false,
            setupCompletedAt: new Date(),
            invoicePrefix: d.answers.billing?.prefix ?? "INV",
          },
        })
      ).count === 1,
    );
    // All changes below are invisible until this transaction commits.
    await tx.$executeRaw`UPDATE "EnrollmentDraft" SET state='ACTIVE',expires=${expiry},activated=clock_timestamp(),scratch='{}',version=version+1 WHERE id=${d.id}::uuid`;
    const first = await tx.accessMember.create({
      data: { businessId, role: "OWNER", subject: d.subject },
    });
    await linkActor(tx, first, home);
    const m = await owner(tx, d);
    const station = await bind(tx, d, c);
    await tx.configurationGrant.createMany({
      data: (terms ? BUSINESS_FEATURE_KEYS : granted).map((binding) => ({
        businessId,
        kind: "feature",
        binding,
        enabled: terms
          ? terms.terms.plans.Professional.features.includes(binding)
          : true,
        evidence: d.id,
        revision: 1,
        expiresAt: expiry,
      })),
    });
    const preferences = enabled(d.answers);
    if (terms)
      for (const k of BUSINESS_FEATURE_KEYS)
        if (!terms.terms.plans.Professional.features.includes(k))
          preferences[k] = false;
    await publish(tx, m, "features", preferences);
    for (const key of Object.keys(d.answers) as Section[])
      await apply(tx, m, key, d.answers);
    if (d.mode === "TRIAL" && billingEnabled()) {
      const book =
        terms?.terms ??
        (process.env.QP_SUBSCRIPTION_CATALOG
          ? catalog.parse(JSON.parse(process.env.QP_SUBSCRIPTION_CATALOG))
          : subscriptionCatalog);
      await bindTrial(
        tx,
        d.id,
        book,
        terms?.promo ?? Number(process.env.QP_PROMO_DAYS ?? 0),
      );
    }
    interrupt?.();
    await event(tx, m, "ISOLATED_WORKSPACE_CREATED", station.id);
    await log(tx, d.id, key.subject, "ACTIVATED");
    return businessId;
  });
}

// Deferred setup is fill-once. Existing revisions (including future revisions)
// cannot be replaced. Further edits belong to Phase 5B Business settings.
export function completeLater(key: Login, raw: unknown) {
  const v = checkpoint.extend({ code: finish.shape.code }).parse(raw);
  const value = validate(v.section, v.value);
  check(optional(v.section) && value !== null);
  return transaction(async (tx) => {
    const { d } = await locked(tx, key, v.id);
    check(
      d.state === "ACTIVE" &&
        d.version === v.version &&
        d.answers[v.section] === null,
    );
    await principal(tx, key, v.code);
    const m = await owner(tx, d);
    if (
      v.section === "billing" ||
      v.section === "pay" ||
      v.section === "stock"
    ) {
      const primary = await claim(tx, d.id);
      check(primary?.state === "BOUND");
      const area =
        v.section === "billing"
          ? "dealershipBilling"
          : v.section === "pay"
            ? "payrollTracking"
            : "seat";
      const [permitted] = await tx.$queryRaw<
        { ok: boolean }[]
      >`SELECT public.qp_subscription_access(${d.business},s.id,${area}) AS ok
        FROM "Station" s WHERE s."businessId"=${d.business} AND s."stationHash"=${primary.fingerprint} AND s.active`;
      check(permitted?.ok);
    }
    const next = { ...d.answers, [v.section]: value };
    await apply(tx, m, v.section, next);
    if (v.section === "stock") {
      const primary = await claim(tx, d.id);
      check(primary?.state === "BOUND");
      check(
        (
          await tx.station.updateMany({
            where: {
              businessId: d.business,
              active: true,
              stationHash: primary.fingerprint,
            },
            data: { certificatePortal: true },
          })
        ).count === 1,
      );
    }
    await tx.$executeRaw`UPDATE "EnrollmentDraft" SET version=version+1,answers=${JSON.stringify(next)}::jsonb WHERE id=${d.id}::uuid`;
    await event(tx, m, "FINISHED_SETUP_ITEM", v.section);
    await log(tx, d.id, key.subject, "COMPLETED_" + v.section);
  });
}

// Fixture lifecycle job. Owners cannot be expired individually. Close the
// trial's stations and invalidate workspace permits, leaving historical owners.
export function retireDue() {
  return transaction(async (tx) => {
    const rows = await tx.$queryRaw<
      Draft[]
    >`SELECT * FROM "EnrollmentDraft" WHERE state='ACTIVE'
    AND NOT EXISTS(SELECT 1 FROM "SubscriptionAccount" a WHERE a.business="EnrollmentDraft".business AND a.sub IS NOT NULL)
    AND expires<=clock_timestamp() ORDER BY id LIMIT 20 FOR UPDATE SKIP LOCKED`;
    for (const d of rows) {
      const businessId = d.business;
      check(businessId.startsWith("trial-"));
      await tx.$queryRaw`SELECT id FROM "Business" WHERE id=${businessId} FOR UPDATE`;
      await tx.station.updateMany({
        where: { businessId },
        data: { active: false },
      });
      await tx.accessMember.updateMany({
        where: { businessId, state: "ACTIVE" },
        data: { revision: { increment: 1 } },
      });
      await tx.accessInvite.updateMany({
        where: { businessId, usedAt: null },
        data: { usedAt: new Date() },
      });
      await tx.$executeRaw`UPDATE "EnrollmentDraft" SET state='EXPIRED',version=version+1 WHERE id=${d.id}::uuid`;
      await log(tx, d.id, null, "EXPIRED");
    }
    return rows.length;
  });
}

async function verified(tx: Tx, d: Draft, slot: number) {
  const c = await claim(tx, d.id, slot);
  check(
    c?.state === "VERIFIED" &&
      c.expires > new Date() &&
      c.reviewer &&
      c.evidence &&
      c.reviewer !== d.subject,
  );
  await verifyEvidence(tx, c.id, c.fingerprint, c.evidence, c.reviewer);
  const valid = await tx.$queryRaw<
    unknown[]
  >`SELECT i."userId" FROM "AccessIdentity" i JOIN "User" u ON u.id=i."userId"
  WHERE i."userId"=${c.reviewer} AND i.platform AND u.active AND i."confirmedAt" IS NOT NULL
  AND i."verifiedAt" IS NOT NULL AND i."verifiedEmail"=u.email FOR SHARE OF i,u`;
  check(valid.length === 1);
  if (await offer(tx, d.mode)) {
    const [confirmed] = await tx.$queryRaw<
      unknown[]
    >`SELECT 1 FROM platform.decision x JOIN platform.operator o ON o.id=x.actor
    WHERE x.claim=${c.id}::uuid AND x.evidence=${c.evidence}::uuid AND x.accepted AND o.active AND o.duty IN ('Trust','Director') FOR SHARE`;
    check(confirmed);
  }
  await available(tx, c.fingerprint);
  return c;
}

async function bind(tx: Tx, d: Draft, c: Awaited<ReturnType<typeof verified>>) {
  // Bind exactly the reviewed claim, under a role with no station or account
  // CRUD. The independent evidence must still be valid inside this transaction.
  await tx.$queryRaw`SELECT set_config('qp.receipt',${d.id},true),set_config('qp.applicant',${d.subject},true)`;
  await tx.$executeRawUnsafe("SET LOCAL ROLE qp_provision");
  const changed =
    await tx.$executeRaw`UPDATE "EnrollmentClaim" SET state='BOUND'
  WHERE id=${c.id}::uuid AND state='VERIFIED' AND expires>clock_timestamp()`;
  check(changed === 1);
  await tx.$executeRawUnsafe("RESET ROLE");
  return tx.station.create({
    data: {
      businessId: d.business,
      name: c.label,
      registeredNumber: true,
      stationHash: c.fingerprint,
      emissionsProgram: "GEORGIA",
      certificatePortal: c.slot === 0 && !!d.answers.stock,
    },
  });
}

export function activateLocation(key: Login, input: unknown) {
  const v = finish.extend({ slot: z.int().min(1).max(99) }).parse(input);
  return transaction(async (tx) => {
    const { d } = await locked(tx, key, v.id);
    check(d.state === "ACTIVE");
    const existing = await claim(tx, d.id, v.slot);
    if (existing?.state === "BOUND") return;
    check(
      v.version === d.version &&
        v.preview === preview(d, key, await offer(tx, d.mode)),
    );
    await principal(tx, key, v.code);
    const station = await bind(tx, d, await verified(tx, d, v.slot));
    await tx.$executeRaw`UPDATE "EnrollmentDraft" SET version=version+1 WHERE id=${d.id}::uuid`;
    await event(tx, await owner(tx, d), "ACTIVATED_LOCATION", station.id);
    await log(tx, d.id, key.subject, "BOUND_LOCATION");
  });
}
