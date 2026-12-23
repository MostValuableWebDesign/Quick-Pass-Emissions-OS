import { verifiedActor } from "@/lib/tenancy/operation";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { readAsActor } from "@/lib/read-as-actor";
import { requireBusinessWideAccess } from "@/lib/tenancy/scope";
import { addDays, businessDate, dueInstant } from "@/lib/time";
import { dateString, id } from "@/lib/validation";
import { hourlyAllowed, readHourlyControl } from "../automation/hourly-control";
import { followingHour } from "../automation/hourly-timing";
import { requireOperationFeature as requireEnabledBusinessFeature } from "../operations/feature";
import { audit, financeRoles, phase4, requireRule, type Tx } from "../phase4";
import { sumCents } from "../finance/rules";
import {
  checkDealerCredit,
  collectionBalances,
  collectionPolicy,
  ledgerTotals,
  type CollectionInvoice,
} from "./ledger";
import {
  accountStanding,
  agingIndex,
  collectionPaused,
  currentStage,
  localHour,
  nextStageDate,
  policySchema,
  type StageReceipt,
  type Standing,
} from "./rules";

export async function readCollections<T>(actorId: string, work: (tx: Tx) => Promise<T>) {
  await requireBusinessWideAccess();
  return readAsActor(actorId, financeRoles, async (tx) => {
    const actor = verifiedActor(actorId) ?? await tx.user.findUniqueOrThrow({
      where: { id: actorId },
      select: { role: true, businessWideAccess: true },
    });
    requireRule(
      actor.role === "OWNER" || actor.businessWideAccess,
      "Business-wide billing access is required.",
    );
    await requireEnabledBusinessFeature(tx, "dealershipBilling");
    return work(tx);
  });
}

export async function editCollections<T>(actorId: string, work: (tx: Tx) => Promise<T>) {
  await requireBusinessWideAccess();
  return phase4(actorId, financeRoles, async (tx) => {
    const actor = verifiedActor(actorId) ?? await tx.user.findUniqueOrThrow({
      where: { id: actorId },
      select: { role: true, businessWideAccess: true },
    });
    requireRule(
      actor.role === "OWNER" || actor.businessWideAccess,
      "Business-wide billing access is required.",
    );
    await requireEnabledBusinessFeature(tx, "dealershipBilling");
    return work(tx);
  });
}

export async function eligibleRecipients(tx: Tx) {
  return tx.user.findMany({
    where: { active: true, OR: [{ role: "OWNER" }, { role: "ADMIN", businessWideAccess: true }] },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}

export async function saveCollectionPolicy(actorId: string, input: unknown, now = new Date()) {
  const next = z
    .object({
      settings: policySchema,
      enabled: z.boolean(),
      version: z.number().int().nonnegative(),
    })
    .parse(input);
  return editCollections(actorId, async (tx) => {
    const { row, businessId } = await collectionPolicy(tx);
    requireRule(
      (row?.version ?? 0) === next.version,
      "The policy changed. Reload and review it before saving.",
    );
    const recipients = new Set((await eligibleRecipients(tx)).map((recipient) => recipient.id));
    requireRule(
      next.settings.recipients.every((value) => recipients.has(value)),
      "Select active owners or managers with business-wide billing access.",
    );
    requireRule(
      !(next.settings.notices.length || next.settings.weekly) || next.settings.recipients.length,
      "Choose recipients for internal notifications.",
    );
    const data = {
      enabled: next.enabled,
      enabledAt: next.enabled ? (row?.enabledAt ?? now) : null,
      settings: next.settings,
      version: next.version + 1,
    };
    const saved = await tx.dealerCollectionPolicy.upsert({
      where: { businessId },
      create: { businessId, ...data },
      update: data,
    });
    await audit(tx, actorId, "DEALER_COLLECTION_POLICY", businessId, {
      version: saved.version,
      enabled: saved.enabled,
      settings: next.settings,
    });
    return saved;
  });
}

const accountInput = z.object({
  dealershipId: id,
  version: z.number().int().nonnegative(),
  paused: z.boolean(),
  manualHold: z.boolean(),
  clearRetainedHold: z.boolean().default(false),
  reason: z.string().trim().max(500),
  creditLimitCents: z.number().int().min(1).max(2_000_000_000).nullable(),
});

export async function saveCollectionAccount(actorId: string, value: unknown) {
  const { dealershipId, version, reason, clearRetainedHold, ...data } = accountInput.parse(value);
  return editCollections(actorId, async (tx) => {
    const dealer = await tx.dealership.findUnique({
      where: { id: dealershipId },
      select: { id: true },
    });
    requireRule(dealer, "Dealership not found.");
    const old = await tx.dealerCollectionAccount.findUnique({ where: { dealershipId } });
    requireRule(
      (old?.version ?? 0) === version,
      "The account changed. Reload and review it before saving.",
    );
    const changedHold = (old?.manualHold ?? false) !== data.manualHold;
    requireRule(
      !(changedHold || clearRetainedHold) || reason,
      "Enter a reason to place or remove a manual credit hold.",
    );
    const { policy, businessId } = await collectionPolicy(tx);
    const totals = ledgerTotals(
      await collectionBalances(tx, businessDate(new Date(), policy.timeZone), dealershipId),
    );
    const standing = accountStanding(
      policy,
      {
        manualHold: data.manualHold,
        standing:
          (changedHold && !data.manualHold) || clearRetainedHold
            ? "GOOD"
            : (old?.standing ?? "GOOD"),
      },
      totals.oldestDays,
      totals.outstanding,
    );
    requireRule(
      !clearRetainedHold || (!data.manualHold && standing !== "HOLD"),
      "Remove the manual hold and resolve current credit-hold conditions before clearing a retained hold.",
    );
    const saved = await tx.dealerCollectionAccount.upsert({
      where: { dealershipId },
      create: { businessId, dealershipId, ...data, standing },
      update: { ...data, standing, version: { increment: 1 } },
    });
    const actor = verifiedActor(actorId) ?? await tx.user.findUniqueOrThrow({
      where: { id: actorId },
      select: { name: true },
    });
    await tx.dealerCollectionEvent.create({
      data: {
        businessId,
        dealershipId,
        actorId,
        actorName: actor.name,
        kind: changedHold || clearRetainedHold ? "CREDIT_HOLD" : "ACCOUNT_SETTINGS",
        detail: clearRetainedHold
          ? `Retained automatic hold cleared · ${reason}`
          : changedHold
            ? `${data.manualHold ? "Manual hold placed" : "Manual hold removed"} · ${reason}`
            : "Account reminder and credit settings saved.",
      },
    });
    await audit(tx, actorId, "DEALER_COLLECTION_ACCOUNT", dealershipId, {
      ...data,
      reason,
      clearRetainedHold,
      outstanding: totals.outstanding,
      standing,
    });
    if (changedHold && data.manualHold && policy.notices.includes("HOLD")) {
      const recipients = (await eligibleRecipients(tx)).filter((user) =>
        policy.recipients.includes(user.id),
      );
      const name = (await tx.dealership.findUniqueOrThrow({ where: { id: dealershipId } })).name;
      await tx.notification.createMany({
        data: recipients.map(({ id: userId }) => ({
          businessId,
          userId,
          key: `collections:hold:${dealershipId}:${saved.version}:${userId}`,
          title: `Collections · Credit hold placed for ${name}`,
        })),
        skipDuplicates: true,
      });
    }
    return saved;
  });
}

export async function addCollectionEvent(actorId: string, value: unknown, now = new Date()) {
  const data = z
    .object({
      dealershipId: id,
      kind: z.enum(["NOTE", "CALL", "PROMISE", "CLEAR_PROMISE"]),
      detail: z.string().trim().max(2000),
      promisedDate: dateString.optional(),
      pause: z.boolean(),
    })
    .parse(value);
  return editCollections(actorId, async (tx) => {
    const { businessId, policy } = await collectionPolicy(tx);
    const dealer = await tx.dealership.findUnique({
      where: { id: data.dealershipId },
      select: { id: true },
    });
    requireRule(dealer, "Dealership not found.");
    if (data.kind === "PROMISE" || data.kind === "CLEAR_PROMISE") {
      if (data.kind === "PROMISE")
        requireRule(
          data.promisedDate && data.promisedDate >= businessDate(now, policy.timeZone),
          "Choose today or a future promised date.",
        );
      const date = data.kind === "PROMISE" ? data.promisedDate! : null;
      const promise = { promisedDate: date, pauseUntilPromise: Boolean(date && data.pause) };
      await tx.dealerCollectionAccount.upsert({
        where: { dealershipId: dealer.id },
        create: { dealershipId: dealer.id, businessId, ...promise },
        update: { ...promise, version: { increment: 1 } },
      });
    } else requireRule(data.detail, "Enter a note for the record.");
    const actor = verifiedActor(actorId) ?? await tx.user.findUniqueOrThrow({
      where: { id: actorId },
      select: { name: true },
    });
    const event = await tx.dealerCollectionEvent.create({
      data: {
        businessId,
        dealershipId: dealer.id,
        actorId,
        actorName: actor.name,
        kind: data.kind,
        detail: [
          data.kind === "CLEAR_PROMISE" ? "Promise cleared." : data.promisedDate,
          data.detail,
        ]
          .filter(Boolean)
          .join(" · "),
      },
    });
    await audit(tx, actorId, "DEALER_COLLECTION_ACTIVITY", dealer.id, {
      eventId: event.id,
      kind: data.kind,
    });
    return event;
  });
}

export async function setInvoiceCollectionPause(
  actorId: string,
  invoiceId: string,
  paused: boolean,
) {
  return editCollections(actorId, async (tx) => {
    const invoice = await tx.dealerInvoice.findUnique({
      where: { id: id.parse(invoiceId) },
      select: { id: true, dealershipId: true, number: true },
    });
    requireRule(invoice, "Invoice not found.");
    const { businessId } = await collectionPolicy(tx);
    const change = paused
      ? await tx.dealerCollectionInvoicePause.createMany({
          data: { businessId, invoiceId },
          skipDuplicates: true,
        })
      : await tx.dealerCollectionInvoicePause.deleteMany({ where: { invoiceId } });
    if (!change.count) return;
    const actor = verifiedActor(actorId) ?? await tx.user.findUniqueOrThrow({
      where: { id: actorId },
      select: { name: true },
    });
    await tx.dealerCollectionEvent.create({
      data: {
        businessId,
        dealershipId: invoice.dealershipId,
        actorId,
        actorName: actor.name,
        kind: "INVOICE_REMINDERS",
        detail: `${paused ? "Paused" : "Resumed"} automated reminders for ${invoice.number}.`,
      },
    });
    await audit(tx, actorId, "DEALER_COLLECTION_INVOICE_PAUSE", invoice.id, { paused });
  });
}

export function stagesIn(value: unknown): StageReceipt[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (stage): stage is StageReceipt =>
      !!stage &&
      typeof stage.invoiceId === "string" &&
      typeof stage.dueDate === "string" &&
      typeof stage.name === "string" &&
      Number.isInteger(stage.days),
  );
}

export function groupInvoices(invoices: CollectionInvoice[]) {
  const groups = new Map<string, CollectionInvoice[]>();
  for (const invoice of invoices) {
    const bucket = groups.get(invoice.dealershipId);
    if (bucket) bucket.push(invoice);
    else groups.set(invoice.dealershipId, [invoice]);
  }
  return groups;
}

export async function collectionsDashboard(actorId: string, now = new Date()) {
  return readCollections(actorId, async (tx) => {
    const { policy, row, businessId } = await collectionPolicy(tx);
    const today = businessDate(now, policy.timeZone);
    const [invoices, dealers, payments, mail, control] = await Promise.all([
      collectionBalances(tx, today),
      tx.dealership.findMany({ include: { collectionAccount: true }, orderBy: { name: "asc" } }),
      tx.$queryRaw<{ dealershipId: string; date: string }[]>(Prisma.sql`
        SELECT i."dealershipId", MAX(p.date) AS date
        FROM "DealerPayment" p
        JOIN "DealerInvoice" i ON i.id = p."invoiceId" AND i."businessId" = ${businessId}
        WHERE p."businessId" = ${businessId} AND p.date <= ${today} AND p."amountCents" > 0
          AND NOT EXISTS (SELECT 1 FROM "DealerPayment" r
            WHERE r."businessId" = ${businessId} AND r."reversesId" = p.id AND r.date <= ${today})
        GROUP BY i."dealershipId"`),
      tx.dealerCollectionMail.findMany({
        where: { state: "ACCEPTED", kind: { in: ["AUTO", "REMINDER"] } },
        select: { dealershipId: true, acceptedAt: true, stages: true },
        orderBy: { acceptedAt: "desc" },
      }),
      readHourlyControl(tx),
    ]);
    const nextWeek = addDays(today, 7);
    const history = new Map<string, typeof mail>();
    for (const item of mail) {
      if (!history.has(item.dealershipId)) history.set(item.dealershipId, []);
      history.get(item.dealershipId)!.push(item);
    }
    const lastPayment = new Map(payments.map(({ dealershipId, date }) => [dealershipId, date]));
    const groups = groupInvoices(invoices);
    const rows = dealers.map((dealer) => {
      const items = groups.get(dealer.id) ?? [];
      const totals = ledgerTotals(items);
      const account = dealer.collectionAccount;
      const standing = accountStanding(policy, account, totals.oldestDays, totals.outstanding);
      const messages = history.get(dealer.id) ?? [];
      let next: Date | null = null;
      if (
        row?.enabled &&
        row.enabledAt &&
        hourlyAllowed(control, now) &&
        dealer.active &&
        !collectionPaused(account, today)
      ) {
        const used = messages.flatMap((message) => stagesIn(message.stages));
        for (const invoice of items) {
          if (invoice.state !== "SENT" || invoice.paused) continue;
          const lastDays = used
            .filter((entry) => entry.invoiceId === invoice.id && entry.dueDate === invoice.dueDate)
            .reduce((max, entry) => Math.max(max, entry.days), -Infinity);
          const current = currentStage(policy, invoice.dueDate, today, row.enabledAt);
          const nextHour = followingHour(now);
          const todayAt = dueInstant(today, localHour(policy.hour), policy.timeZone);
          const due =
            current &&
            current.days > lastDays &&
            now >= todayAt &&
            businessDate(nextHour, policy.timeZone) === today
              ? nextHour
              : nextStageDate(policy, invoice.dueDate, now, row.enabledAt, lastDays);
          if (due && (!next || due < next)) next = due;
        }
      }
      return {
        dealer,
        ...totals,
        standing,
        count: items.length,
        oldest: items.find((item) => item.days > 0),
        lastPayment: lastPayment.get(dealer.id),
        lastReminder: messages[0]?.acceptedAt,
        next,
      };
    });
    const aging = Array<number>(6).fill(0);
    for (const invoice of invoices)
      aging[agingIndex(invoice.days)] = sumCents([
        aging[agingIndex(invoice.days)],
        invoice.remainingCents,
      ]);
    return {
      today,
      rows,
      aging,
      ...ledgerTotals(invoices),
      timeZone: policy.timeZone,
      dueSoon: sumCents(
        invoices
          .filter((item) => item.dueDate >= today && item.dueDate <= nextWeek)
          .map((item) => item.remainingCents),
      ),
      delinquent: rows.filter((item) =>
        (["DELINQUENT", "HOLD"] as Standing[]).includes(item.standing),
      ).length,
      held: rows.filter((item) => item.standing === "HOLD").length,
    };
  });
}

export async function collectionDetail(actorId: string, dealerId: string, now = new Date()) {
  return readCollections(actorId, async (tx) => {
    const dealer = await tx.dealership.findUnique({
      where: { id: id.parse(dealerId) },
      include: { collectionAccount: true, contacts: { where: { active: true } } },
    });
    if (!dealer) return null;
    const { policy, row } = await collectionPolicy(tx);
    const today = businessDate(now, policy.timeZone);
    const [invoices, events, mail, payments, overrides] = await Promise.all([
      collectionBalances(tx, today, dealer.id),
      tx.dealerCollectionEvent.findMany({
        where: { dealershipId: dealer.id },
        take: 100,
        orderBy: { createdAt: "desc" },
      }),
      tx.dealerCollectionMail.findMany({
        where: { dealershipId: dealer.id },
        take: 100,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          kind: true,
          state: true,
          failure: true,
          actorName: true,
          stages: true,
          invoiceIds: true,
          invoiceSummary: true,
          createdAt: true,
          acceptedAt: true,
        },
      }),
      tx.dealerPayment.findMany({
        where: { invoice: { dealershipId: dealer.id } },
        take: 100,
        orderBy: [{ date: "desc" }, { createdAt: "desc" }],
        include: { invoice: { select: { number: true, id: true } } },
      }),
      tx.auditLog.findMany({
        where: { entityId: dealer.id, action: "DEALER_COLLECTION_CREDIT_OVERRIDE" },
        include: { actor: { select: { name: true } } },
        take: 100,
        orderBy: { createdAt: "desc" },
      }),
    ]);
    const paymentActors = new Map(
      (
        await tx.user.findMany({
          where: { id: { in: [...new Set(payments.map((payment) => payment.createdBy))] } },
          select: { id: true, name: true },
        })
      ).map((user) => [user.id, user.name]),
    );
    const totals = ledgerTotals(invoices);
    return {
      dealer,
      today,
      policy,
      enabled: row?.enabled ?? false,
      invoices,
      events,
      mail,
      payments: payments.map((payment) => ({
        ...payment,
        actorName: paymentActors.get(payment.createdBy),
      })),
      overrides,
      ...totals,
      standing: accountStanding(
        policy,
        dealer.collectionAccount,
        totals.oldestDays,
        totals.outstanding,
      ),
    };
  });
}

export async function authorizeDraftCredit(actorId: string, input: unknown) {
  const value = z.object({ invoiceId: id, reason: z.string().trim().min(1).max(500) }).parse(input);
  return editCollections(actorId, async (tx) => {
    const invoice = await tx.dealerInvoice.findUnique({ where: { id: value.invoiceId } });
    requireRule(invoice?.state === "DRAFT" && !invoice.archivedAt, "Choose an active draft.");
    await checkDealerCredit(tx, {
      dealershipId: invoice.dealershipId,
      totalCents: invoice.totalCents,
      excludeInvoiceId: invoice.id,
      actorId,
      overrideReason: value.reason,
    });
    return invoice.id;
  });
}

export async function collectionBusinessDate(actorId: string, now = new Date()) {
  return readCollections(actorId, async (tx) => {
    const { policy } = await collectionPolicy(tx);
    return businessDate(now, policy.timeZone);
  });
}
