import { randomUUID } from "node:crypto";
import type { AccessMember, Prisma } from "@prisma/client";
import { businessDate } from "@/lib/time";
import {
  sections,
  type Section as Policy,
} from "@/modules/configuration/contract";
import { BUSINESS_FEATURE_KEYS } from "@/modules/configuration/features";
import { expires, type Login, type Tx } from "@/modules/identity/account";
import { event } from "@/modules/identity/scope";
import { linkActor } from "@/modules/operations/actor";
import { check } from "../identity-design/principal";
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
import { available, claim } from "./wizard";

const granted = [
  "employeeManagement",
  "payrollTracking",
  "commissions",
  "dealershipBilling",
];
async function publish(
  tx: Tx,
  member: AccessMember,
  section: Policy,
  input: unknown,
) {
  const settings = sections[section].parse(input) as Prisma.InputJsonObject;
  await tx.configurationRevision.create({
    data: {
      businessId: member.businessId,
      memberId: member.id,
      memberRevision: member.revision,
      section,
      effectiveDate: businessDate(),
      revision: 1,
      settings,
      requestId: randomUUID(),
      reason: "Initial owner approval during isolated setup",
    },
  });
}

async function apply(tx: Tx, m: AccessMember, k: Section, answers: Answers) {
  const value = answers[k];
  if (!value) return;
  if (k === "team" && answers.team?.inspector) {
    // A staff record has no credential, invitation, membership or pay approval.
    const businessId = m.businessId;
    await tx.user.create({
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
    check(d.version === v.version && nextStep(d.answers) === "review");
    const c = await claim(tx, d.id);
    check(
      c?.state === "VERIFIED" &&
        c.expires > new Date() &&
        c.reviewer &&
        c.reviewer !== key.subject,
    );
    await tx.accessIdentity.findFirstOrThrow({
      where: {
        userId: c.reviewer,
        platform: true,
        confirmedAt: { not: null },
        user: { active: true },
      },
    });
    await available(tx, c.fingerprint);
    await principal(tx, key, v.code);
    const profile = sections.profile.parse(d.answers.profile);
    const businessId = d.business;
    const expiry = expires((d.mode === "TRIAL" ? 14 : 1) * 1440);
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
    const first = await tx.accessMember.create({
      data: { businessId, role: "OWNER", subject: d.subject },
    });
    await linkActor(tx, first, home);
    const m = await owner(tx, d);
    const station = await tx.station.create({
      data: {
        businessId,
        name: c.label,
        registeredNumber: true,
        stationHash: c.fingerprint,
        emissionsProgram: "GEORGIA",
        certificatePortal: true,
      },
    });
    // No opening stock, provider authority, import, email or credentials.
    check(
      (await tx.$executeRaw`UPDATE enrollment.claim SET state='BOUND' WHERE id=${c.id}::uuid AND state='VERIFIED' AND expires>clock_timestamp()`) ===
        1,
    );
    await tx.configurationGrant.createMany({
      data: granted.map((binding) => ({
        businessId,
        kind: "feature",
        binding,
        enabled: true,
        evidence: d.id,
        revision: 1,
        expiresAt: expiry,
      })),
    });
    await publish(tx, m, "features", enabled(d.answers));
    for (const key of Object.keys(d.answers) as Section[])
      await apply(tx, m, key, d.answers);
    interrupt?.();
    await event(tx, m, "ISOLATED_WORKSPACE_CREATED", station.id);
    await tx.$executeRaw`UPDATE enrollment.draft SET state='ACTIVE',expires=${expiry},version=version+1 WHERE id=${d.id}::uuid`;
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
    const next = { ...d.answers, [v.section]: value };
    await apply(tx, m, v.section, next);
    await tx.$executeRaw`UPDATE enrollment.draft SET version=version+1,answers=${JSON.stringify(next)}::jsonb WHERE id=${d.id}::uuid`;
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
    >`SELECT * FROM enrollment.draft WHERE state='ACTIVE'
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
      await tx.$executeRaw`UPDATE enrollment.draft SET state='EXPIRED',version=version+1 WHERE id=${d.id}::uuid`;
      await log(tx, d.id, null, "EXPIRED");
    }
    return rows.length;
  });
}
