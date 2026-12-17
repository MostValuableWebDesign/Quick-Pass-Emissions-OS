import { Prisma } from "@prisma/client";
import { Temporal } from "@js-temporal/polyfill";
import { db } from "@/lib/db";
import { currentScope } from "@/lib/tenancy/scope";
import { addDays, businessDate } from "@/lib/time";
import { hourlyAllowed, readHourlyControl } from "../automation/hourly-control";
import { invoiceMoney } from "../finance/invoice-email";
import { sumCents } from "../finance/rules";
import { eligibleRecipients, groupInvoices, stagesIn } from "./accounts";
import { collectionBalances, collectionPolicy, ledgerTotals } from "./ledger";
import { cancellationRetryReason } from "./cancellation-policy";
import {
  collectionSenderReady,
  processCollectionMail,
  runQuickPassCollectionApprovals,
  sendCollectionApprovalNotices,
} from "./mail";
import { QUICK_PASS_BUSINESS_ID } from "../setup/branding";
import {
  accountStanding,
  automationHourReached,
  collectionPaused,
  currentStage,
  standingLabels,
  type NotificationKind,
} from "./rules";

async function prepare(now: Date, senderReady: boolean) {
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183504)`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(7183505)`;
      const { businessId, policy, row } = await collectionPolicy(tx);
      if (!row || !hourlyAllowed(await readHourlyControl(tx), now)) return false;
      const today = businessDate(now, policy.timeZone);
      if (!automationHourReached(policy, today, now)) return true;
      const [invoices, dealers, mail, recipients] = await Promise.all([
        collectionBalances(tx, today),
        tx.dealership.findMany({
          where: {
            OR: [
              { active: true },
              { collectionAccount: { isNot: null } },
              { invoices: { some: { state: { in: ["APPROVED", "SENT"] } } } },
            ],
          },
          include: { collectionAccount: true },
        }),
        tx.dealerCollectionMail.findMany({
          where: {
            kind: "AUTO",
            state: {
              in: [
                "ACCEPTED",
                "PENDING",
                "AWAITING_APPROVAL",
                "APPROVED",
                "SENDING",
                "RETRY",
                "REVIEW",
                "FAILED",
                "CANCELED",
              ],
            },
          },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: {
            id: true,
            dealershipId: true,
            stages: true,
            state: true,
            failure: true,
          },
        }),
        eligibleRecipients(tx),
      ]);
      const allowedRecipients = recipients.filter(({ id }) => policy.recipients.includes(id));
      const alerts: { key: string; title: string; userId: string; businessId: string }[] = [];
      const notify = (kind: NotificationKind, key: string, title: string) => {
        if (policy.notices.includes(kind)) addNotice(key, title);
      };
      const addNotice = (key: string, title: string) => {
        for (const user of allowedRecipients)
          alerts.push({
            businessId,
            userId: user.id,
            key: `collections:${businessId}:${key}:${user.id}`,
            title,
          });
      };
      const groups = groupInvoices(invoices);
      const queued: Prisma.DealerCollectionMailCreateManyInput[] = [];
      const prior = new Map<string, ReturnType<typeof stagesIn>>();
      const unsettled = new Set<string>();
      const canceledRetry = new Map<
        string,
        { id: string; reason: NonNullable<ReturnType<typeof cancellationRetryReason>> }
      >();
      for (const message of mail) {
        const retryReason = cancellationRetryReason(
          message.failure,
          businessId === QUICK_PASS_BUSINESS_ID,
        );
        if (message.state === "CANCELED" && retryReason) {
          canceledRetry.set(message.dealershipId, { id: message.id, reason: retryReason });
          continue;
        }
        const entries = prior.get(message.dealershipId) ?? [];
        entries.push(...stagesIn(message.stages));
        prior.set(message.dealershipId, entries);
        if (
          ["PENDING", "AWAITING_APPROVAL", "APPROVED", "SENDING", "RETRY"].includes(message.state)
        )
          unsettled.add(message.dealershipId);
      }

      const canEmail = row.enabled && row.enabledAt && senderReady;
      const accounts = [];
      for (const dealer of dealers) {
        const account = dealer.collectionAccount;
        const ledger = groups.get(dealer.id) ?? [];
        const totals = ledgerTotals(ledger);
        const standing = accountStanding(policy, account, totals.oldestDays, totals.outstanding);
        accounts.push({ dealer, ...totals, standing });
        if (standing !== (account?.standing ?? "GOOD")) {
          const saved = await tx.dealerCollectionAccount.upsert({
            where: { dealershipId: dealer.id },
            create: { businessId, dealershipId: dealer.id, standing },
            update: { standing, version: { increment: 1 } },
          });
          await tx.dealerCollectionEvent.create({
            data: {
              businessId,
              dealershipId: dealer.id,
              kind: "STANDING",
              detail: `${standingLabels[standing]} · ${invoiceMoney(totals.outstanding)} outstanding.`,
            },
          });
          if (standing === "HOLD" || standing === "DELINQUENT")
            notify(
              standing,
              `standing:${dealer.id}:${saved.version}`,
              `Collections · ${dealer.name} is now ${standingLabels[standing].toLowerCase()}`,
            );
        }
        for (const invoice of ledger)
          if (invoice.days > 0)
            notify(
              "OVERDUE",
              `overdue:${invoice.id}:${invoice.dueDate}`,
              `Collections · Invoice ${invoice.number} is overdue`,
            );
        if (totals.overdue > 0 && account?.promisedDate && account.promisedDate < today) {
          const paidSincePromise = await tx.dealerPayment.findFirst({
            where: {
              invoice: { dealershipId: dealer.id },
              date: { gte: account.promisedDate, lte: today },
              amountCents: { gt: 0 },
              reversal: null,
            },
            select: { id: true },
          });
          if (!paidSincePromise)
            notify(
              "PROMISE",
              `promise:${dealer.id}:${account.promisedDate}`,
              `Collections · Promised payment from ${dealer.name} is past due`,
            );
        }
        if (account?.creditLimitCents != null && totals.outstanding > account.creditLimitCents)
          notify(
            "LIMIT",
            `limit:${dealer.id}:${today}`,
            `Collections · ${dealer.name} is over its credit limit`,
          );
        if (totals.overdue >= policy.largeBalanceCents)
          notify(
            "LARGE_BALANCE",
            `large:${dealer.id}:${today}`,
            `Collections · ${dealer.name} has a large overdue balance`,
          );

        if (
          !canEmail ||
          !row.enabledAt ||
          !dealer.active ||
          unsettled.has(dealer.id) ||
          collectionPaused(account, today)
        )
          continue;
        const sent = ledger.filter((invoice) => invoice.state === "SENT" && !invoice.paused);
        const history = prior.get(dealer.id) ?? [];
        const stages = sent.flatMap((invoice) => {
          const stage = currentStage(policy, invoice.dueDate, today, row.enabledAt!);
          if (
            !stage ||
            history.some(
              (entry) =>
                entry.invoiceId === invoice.id &&
                entry.dueDate === invoice.dueDate &&
                (entry.name === stage.name || entry.days >= stage.days),
            )
          )
            return [];
          return [
            { invoiceId: invoice.id, dueDate: invoice.dueDate, name: stage.name, days: stage.days },
          ];
        });
        const makeMail = (key: string, invoiceIds: string[], selected: typeof stages) => ({
          businessId,
          dealershipId: dealer.id,
          requestKey: `auto:${dealer.id}:${today}${key}${
            canceledRetry.has(dealer.id)
              ? `:${canceledRetry.get(dealer.id)?.reason}:${canceledRetry.get(dealer.id)?.id}`
              : ""
          }`,
          kind: "AUTO",
          state: "AWAITING_APPROVAL",
          invoiceIds,
          stages: selected,
        });
        if (stages.length) {
          if (policy.consolidate)
            queued.push(
              makeMail(
                "",
                sent.map(({ id }) => id),
                stages,
              ),
            );
          else
            for (const stage of stages)
              queued.push(makeMail(`:${stage.invoiceId}`, [stage.invoiceId], [stage]));
        }
      }
      if (policy.weekly && allowedRecipients.length) {
        const weekday = Temporal.PlainDate.from(today).dayOfWeek;
        const start = addDays(today, -((weekday - policy.weeklyDay + 7) % 7));
        const previous = addDays(start, -7);
        const received = await tx.dealerPayment.aggregate({
          where: { date: { gte: previous, lt: start } },
          _sum: { amountCents: true },
        });
        const totals = ledgerTotals(invoices);
        const [{ count: overdueCount }] = await tx.$queryRaw<{ count: number }[]>(Prisma.sql`
        SELECT count(*)::int AS count
        FROM "DealerInvoice" i
        LEFT JOIN LATERAL (
          SELECT SUM(p."amountCents") AS paid FROM "DealerPayment" p
          WHERE p."invoiceId" = i.id AND p."businessId" = ${businessId}
            AND p.date <= ((i."dueDate"::date + 1)::text)
        ) p ON TRUE
        WHERE i."businessId" = ${businessId} AND i."approvedAt" IS NOT NULL AND i.state <> 'DRAFT'
          AND i."dueDate" >= ${addDays(previous, -1)} AND i."dueDate" < ${addDays(start, -1)}
          AND i."issueDate" <= ((i."dueDate"::date + 1)::text)
          AND (i."voidDate" IS NULL OR i."voidDate" > ((i."dueDate"::date + 1)::text))
          AND i."totalCents" > COALESCE(p.paid, 0)
      `);
        const mostDelinquent = accounts
          .filter((account) => account.overdue > 0)
          .sort((a, b) => b.oldestDays - a.oldestDays || b.overdue - a.overdue)
          .slice(0, 3)
          .map(({ dealer, oldestDays }) => `${dealer.name} (${oldestDays} days)`)
          .join(", ");
        addNotice(
          `weekly:${start}`,
          [
            `Weekly collections · ${invoiceMoney(totals.outstanding)} outstanding · ${invoiceMoney(totals.overdue)} overdue`,
            `${overdueCount} invoices became overdue last week`,
            `${invoiceMoney(sumCents([received._sum.amountCents ?? 0]))} net payments last week`,
            `${accounts.filter(({ standing }) => standing === "HOLD" || standing === "DELINQUENT").length} accounts need review`,
            mostDelinquent || "No overdue dealerships",
          ].join(" · "),
        );
      }
      if (policy.notices.includes("EMAIL_FAILED")) {
        const failed = await tx.dealerCollectionMail.findMany({
          where: { state: { in: ["FAILED", "REVIEW"] } },
          select: { id: true, dealership: { select: { name: true } } },
        });
        for (const item of failed)
          notify(
            "EMAIL_FAILED",
            `mail:${item.id}`,
            `Collections · Review email status for ${item.dealership.name}`,
          );
      }
      if (queued.length)
        await tx.dealerCollectionMail.createMany({ data: queued, skipDuplicates: true });
      if (alerts.length) await tx.notification.createMany({ data: alerts, skipDuplicates: true });
      return true;
    },
    { maxWait: 10_000, timeout: 30_000 },
  );
}

/** Called only by the existing workspace hourly runner. Bounded batches drain on subsequent hours. */
export async function runDealerCollections(now: Date) {
  const scope = await currentScope();
  const senderReady = await collectionSenderReady();
  if (!(await prepare(now, senderReady))) return { failed: 0 };
  if (!senderReady && scope.businessId !== QUICK_PASS_BUSINESS_ID) return { failed: 0 };
  const notices =
    scope.businessId === QUICK_PASS_BUSINESS_ID
      ? await runQuickPassCollectionApprovals(now)
      : await sendCollectionApprovalNotices(now);
  if (!senderReady) return { failed: notices.failed };
  const items = await db.dealerCollectionMail.findMany({
    where: {
      OR: [
        { kind: "AUTO", state: { in: ["APPROVED", "RETRY", "SENDING"] } },
        { kind: { not: "AUTO" }, state: { in: ["PENDING", "RETRY", "SENDING"] } },
      ],
    },
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take: 10,
    select: { id: true },
  });
  let failed = notices.failed;
  for (const item of items) {
    const status = await processCollectionMail(item.id, now);
    if (["FAILED", "RETRY", "REVIEW"].includes(status)) failed++;
  }
  return { failed };
}
