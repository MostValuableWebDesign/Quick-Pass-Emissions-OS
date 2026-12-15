import { z } from "zod";
import { db } from "@/lib/db";
import { currentBusinessId } from "@/lib/tenancy/scope";
import { readAsActor } from "@/lib/read-as-actor";
import { businessDate, dueInstant } from "@/lib/time";
import { audit, financeRoles, phase4, requireRule } from "../phase4";
import { createInvoiceInTransaction } from "./service";
import {
  businessFeaturePolicy,
  requireEnabledBusinessFeature,
} from "@/modules/business-features/policy";
import {
  billingMonthLabel,
  monthlyBillingPeriod,
  previousBillingMonth,
} from "./monthly-billing-calendar";

const month = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
  .refine((value) => value >= "2000-01" && value <= "9998-12");
const RETRY_MESSAGE =
  "Monthly drafts need attention. Check dealership terms, service history and the 5,000-service limit, then retry.";

export async function monthlyBillingOverview(actorId: string) {
  return readAsActor(actorId, financeRoles, async (tx) => {
    await requireEnabledBusinessFeature(tx, "dealershipBilling");
    return { schedule: await tx.monthlyInvoiceSchedule.findUnique({ where: { id: "monthly" } }) };
  });
}

export async function configureMonthlyBilling(actorId: string, input: unknown) {
  const data = z
    .object({
      enabled: z.literal(true).default(true),
      version: z.coerce.number().int().min(-1),
      firstMonth: month.optional(),
    })
    .parse(input);
  return phase4(actorId, ["OWNER"], async (tx) => {
    await requireEnabledBusinessFeature(tx, "dealershipBilling");
    const prior = await tx.monthlyInvoiceSchedule.findUnique({ where: { id: "monthly" } });
    requireRule(
      (prior?.version ?? -1) === data.version,
      "Monthly billing changed. Refresh and try again.",
    );
    const firstMonth = prior?.nextMonth ?? data.firstMonth ?? previousBillingMonth(businessDate());
    // Starting in the current preparation month avoids silently back-billing historical periods.
    if (!prior)
      requireRule(
        firstMonth >= previousBillingMonth(businessDate()),
        "Start with the previous month or a later month. Older services remain available for manual invoicing.",
      );
    const schedule = await tx.monthlyInvoiceSchedule.upsert({
      where: { id: "monthly" },
      create: {
        id: "monthly",
        enabled: true,
        nextMonth: firstMonth,
        authorizedBy: actorId,
      },
      update: { enabled: true, authorizedBy: actorId, version: { increment: 1 } },
    });
    await audit(tx, actorId, "MONTHLY_INVOICE_SCHEDULE_CHANGED", "monthly", {
      enabled: data.enabled,
      nextMonth: schedule.nextMonth,
      version: schedule.version,
    });
    return schedule;
  });
}

/** Independently triggered. No browser timer, email, Stripe call or automatic approval. */
export async function prepareMonthlyInvoiceDrafts(now = new Date(), requestedBy?: string) {
  const featurePolicy = await businessFeaturePolicy(db, now);
  if (!featurePolicy.features.dealershipBilling)
    return {
      status: "feature-disabled",
      prepared: 0,
      empty: 0,
      failed: 0,
      skipped: "Dealership billing is off for this business.",
    } as const;
  if (requestedBy) {
    await phase4(requestedBy, ["OWNER"], async (tx) => {
      await audit(tx, requestedBy, "MONTHLY_INVOICE_CHECK_REQUESTED", "monthly", {});
    });
  }
  const timing = await db.workspaceJobSchedule.findUnique({
    where: { businessId_kind: { businessId: await currentBusinessId(), kind: "INVOICES" } },
  });
  if (timing && !timing.enabled)
    return { status: "paused", prepared: 0, empty: 0, failed: 0 } as const;
  let initial = await db.monthlyInvoiceSchedule.findUnique({ where: { id: "monthly" } });
  // Monthly billing is the standing policy, not an optional switch. Initialize only in
  // this independently triggered job, never during a page read.
  if (!initial) {
    const owner = requestedBy
      ? await db.user.findUnique({ where: { id: requestedBy } })
      : await db.user.findFirst({ where: { active: true, role: "OWNER" }, orderBy: { id: "asc" } });
    requireRule(
      owner?.active && owner.role === "OWNER",
      "An active owner is required for monthly billing.",
    );
    await phase4(owner.id, ["OWNER"], async (tx) => {
      await tx.monthlyInvoiceSchedule.upsert({
        where: { id: "monthly" },
        create: {
          id: "monthly",
          enabled: true,
          nextMonth: previousBillingMonth(businessDate(now)),
          authorizedBy: owner.id,
        },
        update: {},
      });
    });
    initial = await db.monthlyInvoiceSchedule.findUniqueOrThrow({ where: { id: "monthly" } });
  }
  const period = monthlyBillingPeriod(initial.nextMonth, timing?.businessDay);
  if (now < dueInstant(period.issueDate, timing?.time ?? "09:00"))
    return { status: "not-due", prepared: 0, empty: 0, failed: 0 } as const;
  // A removed/demoted authorizer stops the job rather than borrowing someone else's authority.
  const actorId = requestedBy ?? initial.authorizedBy;
  const dealers = await db.dealership.findMany({
    where: { active: true },
    select: { id: true, name: true },
    orderBy: { id: "asc" },
  });
  let prepared = 0,
    empty = 0,
    failed = 0;
  const failedDealers: string[] = [];
  for (const dealer of dealers) {
    try {
      const outcome = await phase4(actorId, ["OWNER"], async (tx) => {
        const schedule = await tx.monthlyInvoiceSchedule.findUnique({ where: { id: "monthly" } });
        if (
          !schedule ||
          schedule.version !== initial.version ||
          schedule.nextMonth !== period.month
        )
          return "changed";
        // Always recheck the owner's continuing authority, including owner-triggered recovery.
        const owner = await tx.user.findUnique({ where: { id: schedule.authorizedBy } });
        requireRule(
          owner?.active && owner.role === "OWNER",
          "The monthly billing owner must reauthorize the schedule.",
        );
        const key = { dealershipId: dealer.id, billingMonth: period.month };
        if (
          await tx.monthlyInvoicePreparation.findUnique({
            where: { dealershipId_billingMonth: key },
          })
        )
          return "existing";
        const currentDealer = await tx.dealership.findUnique({ where: { id: dealer.id } });
        const services = currentDealer?.active
          ? await tx.dealerService.findMany({
              where: {
                dealershipId: dealer.id,
                invoiceId: null,
                voidDate: null,
                date: { gte: period.start, lte: period.end },
              },
              select: { id: true },
              orderBy: [{ date: "asc" }, { id: "asc" }],
              take: 5001,
            })
          : [];
        requireRule(
          services.length <= 5000,
          "Review this month's service count before preparing the invoice.",
        );
        const invoice = services.length
          ? await createInvoiceInTransaction(
              tx,
              actorId,
              {
                dealershipId: dealer.id,
                issueDate: period.issueDate,
                serviceIds: services.map((service) => service.id),
                notes: `Services for ${billingMonthLabel(period.month)} (${period.start} – ${period.end}).`,
              },
              { billingMonth: period.month },
            )
          : null;
        await tx.monthlyInvoicePreparation.create({
          data: {
            ...key,
            invoiceId: invoice?.id,
            outcome: invoice ? "PREPARED" : currentDealer?.active ? "EMPTY" : "INACTIVE",
          },
        });
        await audit(tx, actorId, "MONTHLY_INVOICE_PREPARED", invoice?.id ?? dealer.id, {
          billingMonth: period.month,
          invoiceId: invoice?.id ?? null,
          serviceCount: services.length,
        });
        return invoice ? "prepared" : "empty";
      });
      if (outcome === "prepared") prepared++;
      if (outcome === "empty") empty++;
    } catch {
      failed++;
      failedDealers.push(dealer.name.slice(0, 100));
    }
  }
  // Advance only after every currently active dealer has an atomic preparation/empty record.
  await phase4(actorId, ["OWNER"], async (tx) => {
    const schedule = await tx.monthlyInvoiceSchedule.findUnique({ where: { id: "monthly" } });
    if (!schedule || schedule.version !== initial.version || schedule.nextMonth !== period.month)
      return;
    const active = await tx.dealership.findMany({ where: { active: true }, select: { id: true } });
    const finished = await tx.monthlyInvoicePreparation.findMany({
      where: { billingMonth: period.month, dealershipId: { in: active.map((d) => d.id) } },
      select: { dealershipId: true },
    });
    const complete = failed === 0 && finished.length === active.length;
    await tx.monthlyInvoiceSchedule.update({
      where: { id: "monthly" },
      data: {
        lastCheckedAt: now,
        lastError: complete ? null : `${RETRY_MESSAGE} ${failedDealers.slice(0, 10).join(", ")}`,
        ...(complete ? { nextMonth: period.nextMonth } : {}),
      },
    });
  });
  return {
    status: failed ? "needs-attention" : "checked",
    prepared,
    empty,
    failed,
    billingMonth: period.month,
  };
}
