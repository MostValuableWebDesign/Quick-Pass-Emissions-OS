import type { Prisma, AccessMember } from "@prisma/client";
import { setupEnabled } from "../onboarding/boundary";
import { createHmac, randomUUID } from "node:crypto";
import { z } from "zod";
import { currentOperation } from "@/lib/tenancy/operation";
import { addDays, businessDate } from "@/lib/time";
import { audit, type Tx } from "../phase2";
import { requireAccess as check } from "../identity/boundary";
import { saveWorkspaceCompensation } from "../payroll/service";
import { isPayrollEligibleRole } from "../payroll/eligibility";
import { baseRateSummary } from "../payroll/calculations";
import {
  allowed,
  choice,
  effective,
  logoBytes,
  sections,
  stationSections,
  type Section,
} from "./contract";
import { editions, featureState, grants } from "./read";
import { rollup } from "./report";

const request = z.strictObject({
  change: choice,
  preview: z.string().length(64).optional(),
});
const range = z.strictObject({ start: z.iso.date(), end: z.iso.date() });

export async function settingsView(tx: Tx, b: string, s: string) {
  const today = businessDate();
  const rows = await editions(tx, b);
  const current = await tx.business.findFirstOrThrow({
    where: { id: b },
    select: {
      name: true,
      contactEmail: true,
      phone: true,
      address: true,
      brandTheme: true,
      testPriceCents: true,
      invoicePrefix: true,
      dealerRateCents: true,
      dealerTermsDays: true,
      dealerTaxBps: true,
    },
  });
  const legacy = await tx.businessSetting.findUnique({
    where: { businessId: b },
    select: {
      features: true,
      operatingHours: true,
      configured: true,
      operatingDays: true,
    },
  });
  const decisions = await grants(tx, b);
  const active = effective(rows, "features", null, today);
  const access = featureState(
    legacy?.features,
    b === "quick-pass",
    decisions,
    active?.value,
  );
  const addresses = (kind: string) =>
    decisions
      .filter((g) => g.kind === kind && allowed(decisions, kind, g.binding))
      .map((g) => g.binding);
  const employees = await tx.$queryRaw<
    {
      id: string;
      name: string;
      jobRole: string | null;
      payrollExcluded: boolean;
    }[]
  >`SELECT e.id,u.name,e."jobRole",e."payrollExcluded" FROM "Employee" e
 JOIN "User" u ON u.id=e."userId" AND u."businessId"=e."businessId" WHERE e."businessId"=${b} AND u.active ORDER BY u.name,e.id`;
  const dealers = await tx.dealership.findMany({
    where: { active: true },
    select: {
      id: true,
      name: true,
      termsDays: true,
      defaultRateCents: true,
      taxBps: true,
    },
    orderBy: { name: "asc" },
  });
  const runs = await tx.$queryRaw<
    { day: string; outcome: string }[]
  >`SELECT day,outcome FROM "ConfigurationRun"
 WHERE "businessId"=${b} AND "stationId"=${s} ORDER BY day DESC LIMIT 14`;
  const agreements = await tx.payArrangement.findMany({
    where: { effectiveDate: { lte: today } },
    orderBy: { effectiveDate: "desc" },
    distinct: ["employeeId"],
    select: {
      employeeId: true,
      kind: true,
      amountCents: true,
      scheduledDaysPerWeek: true,
      scheduledMinutesPerDay: true,
      effectiveDate: true,
    },
  });
  const commissions = await tx.commissionPolicy.findMany({
    where: { effectiveDate: { lte: today } },
    orderBy: { effectiveDate: "desc" },
    distinct: ["employeeId"],
    select: {
      employeeId: true,
      threshold: true,
      rateCents: true,
      volumeThreshold: true,
      volumeIncreaseCents: true,
      eligible: true,
      attribution: true,
      effectiveDate: true,
    },
  });
  return {
    today,
    rows,
    current,
    legacy,
    access,
    employees: employees.map(({ id, name, jobRole, payrollExcluded }) => ({
      id,
      name,
      eligible: !payrollExcluded && isPayrollEligibleRole(jobRole),
    })),
    agreements,
    commissions,
    dealers,
    senders: addresses("sender"),
    recipients: addresses("recipient"),
    runs,
  };
}
export type SettingsView = Awaited<ReturnType<typeof settingsView>>;

function cleaned(
  section: Section,
  station: string | null,
  settings: Record<string, unknown>,
) {
  if (station && settings.inherit === true && section !== "assignment")
    return z.strictObject({ inherit: z.literal(true) }).parse(settings);
  const parsed = sections[section].parse(settings);
  if ("logo" in parsed && parsed.logo !== null)
    check(Buffer.from(parsed.logo, "base64").length === logoBytes);
  return parsed;
}
export async function configure(
  tx: Tx,
  b: string,
  s: string,
  member: string,
  memberRevision: number,
  input: Record<string, unknown>,
  publish: boolean,
) {
  const op = currentOperation();
  check(
    op?.domain === "settings" &&
      op.actor.role === "OWNER" &&
      op.configuration?.businessId === b,
  );
  const today = businessDate();
  if (!publish) {
    if (!Object.keys(input).length) return settingsView(tx, b, s);
    if ("start" in input) {
      const r = range.parse(input);
      if (b.startsWith("trial-")) {
        const [permission] = await tx.$queryRaw<
          { ok: boolean }[]
        >`SELECT public.qp_subscription_access(${b},${s},'rollup') AS ok`;
        check(permission?.ok);
      }
      return rollup(tx, b, await editions(tx, b, true), r.start, r.end);
    }
  }
  const { change: c, preview } = request.parse(input);
  const {
    section,
    target,
    effectiveDate: day,
    expected,
    reason,
    requestId,
  } = c;
  const capability = (
    {
      billing: "dealershipBilling",
      dealer: "dealershipBilling",
      pay: "payrollTracking",
      digest: "dailyOwnerEmail",
    } as Record<string, string>
  )[section];
  if (b.startsWith("trial-") && capability) {
    const [allow] = await tx.$queryRaw<
      { ok: boolean }[]
    >`SELECT public.qp_subscription_access(${b},${s},${capability}) AS ok`;
    check(allow?.ok);
  }
  const station = c.level === "station" ? s : null;
  check(
    (!station || stationSections.includes(section)) &&
      (section !== "assignment" || station),
  );
  check(
    section === "pay" ||
      Boolean(target) === ["assignment", "dealer"].includes(section),
  );
  check(day >= today && day <= "9998-12-31");
  const managedTerms =
    b === "quick-pass" && ["billing", "dealer"].includes(section);
  if (managedTerms) check(c.confirmManagedTerms && day > today);
  const rows = op.configuration.rows;
  const prior = rows.find(
    (r) =>
      r.section === section && r.stationId === station && r.target === target,
  );
  const settings = cleaned(section, station, c.settings);
  const [existing] = await tx.$queryRaw<
    { id: string; revision: number; memberId: string; matches: boolean }[]
  >`
 SELECT id,revision,"memberId",("stationId" IS NOT DISTINCT FROM ${station}::text AND target=${target}
 AND section=${section} AND "effectiveDate"=${day} AND reason=${reason} AND revision=${expected + 1} AND settings=${JSON.stringify(settings)}::jsonb) AS matches
 FROM "ConfigurationRevision" WHERE "businessId"=${b} AND "requestId"=${requestId}`;
  if (existing) {
    check(publish && existing.matches && existing.memberId === member);
    return { id: existing.id, revision: existing.revision };
  }
  check((prior?.revision ?? 0) === expected);
  check(
    !prior ||
      day > prior.effectiveDate ||
      (day === prior.effectiveDate && day > today && section !== "pay"),
  );
  const parent = station ? effective(rows, section, null, day) : null;
  if ("inherit" in settings) check(parent);
  const decisions = await grants(tx, b);
  const requires =
    section === "dealer" || section === "billing"
      ? ["dealershipBilling" as const]
      : section === "pay"
        ? [
            "payrollTracking" as const,
            ...("eligible" in settings && settings.eligible
              ? ["commissions" as const]
              : []),
          ]
        : section === "assignment"
          ? ["employeeManagement" as const]
          : [];
  if (requires.length) {
    const legacy = await tx.businessSetting.findUnique({
      where: { businessId: b },
      select: { features: true },
    });
    const features = featureState(
      legacy?.features,
      b === "quick-pass",
      decisions,
      effective(rows, "features", null, day)?.value,
    );
    for (const key of requires) {
      check(features.eligible.includes(key));
      if (target) check(features.features[key]);
    }
  }
  if (section === "features") {
    const flags = sections.features.parse(settings);
    const { eligible } = featureState({}, b === "quick-pass", decisions);

    check(
      Object.entries(flags).every(
        ([k, v]) => !v || eligible.includes(k as keyof typeof flags),
      ),
    );
    check(!flags.commissions || flags.payrollTracking);
    check(!flags.staffScheduling || flags.employeeManagement);
  }
  if (section === "digest" && "sender" in settings) {
    check(
      allowed(decisions, "sender", settings.sender) &&
        allowed(decisions, "recipient", settings.recipient),
    );
    const feature = effective(rows, "features", null, day);
    const legacy = await tx.businessSetting.findUnique({
      where: { businessId: b },
      select: { features: true },
    });
    check(
      featureState(
        legacy?.features,
        b === "quick-pass",
        decisions,
        feature?.value,
      ).features.dailyOwnerEmail,
    );
  }
  if (section === "dealer")
    await tx.dealership.findFirstOrThrow({
      where: { id: target, active: true },
      select: { id: true },
    });
  if (target && ["pay", "assignment"].includes(section)) {
    const emp = await tx.employee.findFirstOrThrow({
      where: { id: target },
      select: {
        jobRole: true,
        payrollExcluded: true,
        user: { select: { active: true } },
      },
    });
    check(emp.user.active);
    if (section === "pay")
      check(!emp.payrollExcluded && isPayrollEligibleRole(emp.jobRole));
  }
  const pay = section === "pay" ? sections.pay.parse(settings) : null;
  if (pay) {
    check(baseRateSummary(pay).daily !== null);
    if (target) {
      if (publish) await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183503)`;
      check(
        !(await tx.payArrangement.count({
          where: { employeeId: target, effectiveDate: { gte: day } },
        })),
      );
      check(
        !(await tx.commissionPolicy.count({
          where: { employeeId: target, effectiveDate: { gte: day } },
        })),
      );
      check(
        !(await tx.payrollPeriod.count({
          where: {
            endDate: { gte: day },
            OR: [
              { status: "APPROVED" },
              { drafts: { some: { status: "DRAFT" } } },
            ],
          },
        })),
      );
    }
  }
  // Lock is held by authorize. Bind the preview to the exact approval, parent,
  // membership, decision set and date. Recheck all dependencies again on submit.
  const allSites =
    !station && stationSections.includes(section)
      ? await editions(tx, b, true)
      : rows;
  const affected =
    station || stationSections.includes(section)
      ? (
          await tx.station.findMany({
            where: { active: true, ...(station ? { id: station } : {}) },
            orderBy: { id: "asc" },
            select: { id: true, name: true },
          })
        )
          .filter(
            (site) =>
              station ||
              !effective(allSites, section, site.id, day)?.row.stationId,
          )
          .map((site) => site.name)
      : [];
  const token = createHmac("sha256", process.env.QP_IDENTITY_KEY!)
    .update(
      JSON.stringify([
        b,
        s,
        member,
        memberRevision,
        op.configuration.nonce,
        today,
        c,
        prior?.id,
        parent?.row.id,
        decisions,
        affected,
      ]),
    )
    .digest("hex");
  if (!publish)
    return {
      affected,
      preview: token,
      revision: expected + 1,
      effectiveDate: day,
      section,
      prior: prior?.revision ?? null,
      dailyCents: pay ? baseRateSummary(pay).daily : null,
      due: "termsDays" in settings ? addDays(day, settings.termsDays) : null,
      inherited: "inherit" in settings,
    };
  check(token === preview);
  const id = randomUUID();
  await tx.$executeRaw`INSERT INTO "ConfigurationRevision"(id,"businessId","stationId","memberId","memberRevision","requestId",section,target,revision,"effectiveDate","priorId",reason,settings)
 VALUES (${id},${b},${station},${member},${memberRevision},${requestId},${section},${target},${expected + 1},${day},${prior?.id ?? null},${reason},${JSON.stringify(settings)}::jsonb)`;
  if (pay && target) {
    const common = { employeeId: target, effectiveDate: day, reason };
    const {
      kind,
      amountCents,
      scheduledDaysPerWeek,
      scheduledMinutesPerDay,
      ...commission
    } = pay;
    await saveWorkspaceCompensation(
      tx,
      {
        ...common,
        kind,
        amountCents,
        scheduledDaysPerWeek,
        scheduledMinutesPerDay,
      },
      { ...common, ...commission, attribution: "PERSONAL_APPROVED_DAILY" },
    );
  }
  await audit(tx, op.actor.id, "CONFIGURATION_APPROVED", id, {
    section,
    revision: expected + 1,
    effectiveDate: day,
    managedTerms,
  });
  return { id, revision: expected + 1 };
}

// A setup approval is a fill-once business default. Never amend a current
// revision or outrank a future revision submitted from Business Settings.
export async function publishInitial(
  tx: Prisma.TransactionClient,
  member: AccessMember,
  section: Extract<
    Section,
    "profile" | "pricing" | "hours" | "pay" | "stock" | "features" | "billing"
  >,
  input: unknown,
) {
  const businessId = member.businessId;
  check(
    setupEnabled() &&
      member.role === "OWNER" &&
      member.state === "ACTIVE" &&
      businessId.startsWith("trial-"),
  );
  const draft = await tx.enrollmentDraft.findUniqueOrThrow({
    where: { business: businessId },
  });
  check(
    draft.state === "ACTIVE" &&
      draft.subject === member.subject &&
      draft.expires &&
      draft.expires > new Date(),
  );
  check(
    !(await tx.configurationRevision.count({
      where: { businessId, section, target: "", stationId: null },
    })),
  );
  const settings = cleaned(
    section,
    null,
    input as Record<string, unknown>,
  ) as Prisma.InputJsonObject;
  if (section === "features") {
    const { eligible } = featureState({}, false, await grants(tx, businessId));
    for (const [key, on] of Object.entries(settings))
      if (on) check(eligible.some((k) => k === key));
  }
  await tx.configurationRevision.create({
    data: {
      businessId,
      memberId: member.id,
      memberRevision: member.revision,
      section,
      effectiveDate: businessDate(),
      revision: 1,
      settings,
      requestId: randomUUID(),
      reason: "Initial owner approval during workspace setup",
    },
  });
}
