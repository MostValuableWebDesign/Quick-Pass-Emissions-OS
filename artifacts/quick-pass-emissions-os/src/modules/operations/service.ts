import { invoiceTerms } from "../configuration/billing";
import { editions } from "../configuration/read";
import { effective } from "../configuration/contract";
import { configure } from "../configuration/service";
import { location } from "../configuration/report";
import { currentOperation } from "@/lib/tenancy/operation";
import { visitPerformance, type Visit } from "../gcaf/retrieval/view";
import { businessDate } from "@/lib/time";
import { historyRange } from "../station/history/rules";
import { randomUUID } from "node:crypto";
import { open, unlink } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { runInScope, type TenantScope } from "@/lib/tenancy/context";
import { runOperation } from "@/lib/tenancy/operation";
import { localSettings } from "@/lib/tenancy/runtime";
import { digest, type Login } from "../identity/account";
import { fileRoot } from "../identity/resources";
import { event, allows, type Tx } from "../identity/scope";
import { authorize, request, secret, id } from "../identity/membership";
import { requireAccess as check } from "../identity/boundary";
import {
  operations,
  permitted,
  stepUp,
  featureFor,
  type Command,
} from "./permissions";
import { audit } from "../phase2";
import * as money from "../finance/service";
import * as pay from "../payroll/service";
import * as stock from "../certificates/service";
import { reviewRecord } from "../station/service";
import { addCollectionEvent } from "../collections/accounts";
import { saveCampaign, archiveCampaign } from "../marketing/service";
import { mutatePersonalWorkspace } from "../personal/service";
import { mutateExpenseWorkspace } from "../personal/expense-service";

const payload = request
  .extend({
    command: z.enum(Object.keys(operations) as Command[]),
    data: z.record(z.string(), z.unknown()).default({}),
    code: secret.optional(),
  })
  .strict();
const name = z.string().trim().min(1).max(100);
const latest = { take: 100, orderBy: { createdAt: "desc" as const } };
export async function operate(key: Login, input: unknown) {
  const { nonce, command, data, code } = payload.parse(input);
  const [domain] = operations[command];
  check(!stepUp(command) || code);
  check(
    !Object.keys(data).some((k) =>
      [
        "businessId",
        "actorId",
        "userId",
        "memberId",
        "role",
        "rights",
        "stationId",
        "stationHash",
        "stationHashes",
        "createdBy",
        "approvedBy",
        "op",
        "__proto__",
        "constructor",
      ].includes(k),
    ),
  );
  let created: string | undefined;
  try {
    return await authorize(
      key,
      nonce,
      domain,
      async (tx, { m, station, scope, authorizedFeatures }) => {
        check(
          permitted({ ...m, certificate: station.certificatePortal }, command),
        );
        if (m.businessId.startsWith("trial-") && command === "performance") {
          const [permit] = await tx.$queryRaw<
            { ok: boolean }[]
          >`SELECT public.qp_subscription_access(${m.businessId},${station.id},'performance') AS ok`;
          check(permit?.ok);
        }
        if (command === "receipt") check(allows(m, "export"));
        const home = m.identity.user.businessId === m.businessId;
        check(home || m.authority?.actorId);
        const actorId = home ? key.subject : m.authority!.actorId!;
        const wide = [
          "payroll",
          "staff",
          "finance",
          "billing",
          "marketing",
          "settings",
        ].includes(domain);
        const bound = { ...scope, userId: actorId, businessWideAccess: wide };
        await event(tx, m, "OP_" + command, station.id);
        check(
          (await tx.$executeRaw`UPDATE "AccessLogin" SET "readPermit"=pg_current_xact_id()::text||'/op/'||${command}
 WHERE "sessionId"=${key.sessionId} AND nonce=${nonce} AND "proofDigest"=${key.proofDigest}`) ===
            1,
        );
        await tx.$executeRawUnsafe("SET LOCAL ROLE qp_operations");
        for (const stmt of localSettings(bound))
          await tx.$executeRawUnsafe(stmt);
        await tx.$queryRaw`SELECT set_config('qp.choice',${nonce},true),set_config('qp.command',${command},true)`;
        const configuration = {
          nonce,
          businessId: m.businessId,
          stationId: station.id,
          features: authorizedFeatures,
          rows: await editions(tx, m.businessId),
        };
        const actor = {
          id: actorId,
          name: m.identity.user.name,
          role: m.role === "OWNER" ? ("OWNER" as const) : ("ADMIN" as const),
          active: true as const,
          employee: null,
          businessWideAccess: wide,
        };
        return runInScope(bound, () =>
          runOperation(
            { tx, domain, actor, feature: featureFor(domain), configuration },
            async () => {
              const value = await execute(
                tx,
                bound,
                actorId,
                command,
                data,
                key.subject,
                (path) => {
                  created = path;
                },
              );
              const [proof] = await tx.$queryRaw<
                { valid: boolean }[]
              >`SELECT public.qp_operation(${domain},false) AS valid`;
              check(proof.valid);
              return value;
            },
          ),
        );
      },
      stepUp(command) ? code : undefined,
      true,
    );
  } catch (e) {
    if (created) await unlink(created).catch(() => undefined);
    throw e;
  }
}

async function execute(
  tx: Tx,
  scope: TenantScope,
  actor: string,
  cmd: Command,
  d: Record<string, unknown>,
  subject: string,
  created: (path: string) => void,
): Promise<unknown> {
  const businessId = scope.businessId;
  const stationHash = scope.activeStationHash!;
  const mine = { userId: actor };
  const posted = { lte: businessDate() };
  const period = { endDate: posted };
  const rows = currentOperation()!.configuration!.rows;
  const stationId = scope.activeStationId!;
  switch (cmd) {
    case "dashboard":
    case "performance":
    case "inspections": {
      const today = businessDate();
      const range = historyRange(
        z
          .string()
          .default(today.slice(0, 7) + "-01")
          .parse(d.start),
        z.string().default(today).parse(d.end),
      );
      const visits = await tx.$queryRaw<
        Visit[]
      >`SELECT identity,date,minute,"vinHash","plateHash",outcome,payment,retest,completion
 FROM "GcafVisit" WHERE "businessId"=${businessId} AND "stationId"=${scope.activeStationId} AND date<=${range.end}
 ORDER BY date DESC, identity LIMIT 20001`;
      const stats = visitPerformance(visits, range, scope.businessName);
      const period = !visits.length
        ? [{ ...range, status: "No imported visits available." }]
        : stats
          ? [
              {
                ...stats.selected,
                inspections: stats.total,
                passes: stats.passes,
                fails: stats.fails,
                excludedRetests: stats.excluded,
              },
            ]
          : [{ status: "Over 20,000 visits. No partial ratios shown." }];
      if (cmd === "dashboard")
        return {
          operatingToday: [location(rows, stationId, today)],
          importedVisits: period,
          station: [
            {
              inspections: await tx.stationRecord.count({
                where: { stationHash },
              }),
              revisions: await tx.stationRevision.count({
                where: { stationHash },
              }),
            },
          ],
        };
      if (cmd === "performance")
        return {
          importedVisits: period,
          operatingToday: [location(rows, stationId, today)],
          sourceRevisions: await tx.stationRevision.groupBy({
            by: ["outcome"],
            where: { stationHash },
            _count: true,
          }),
        };
      return {
        importedVir: visits
          .filter((v) => v.date >= range.start)
          .slice(0, 100)
          .map(({ date, minute, outcome, completion, retest }) => ({
            date,
            minute,
            outcome,
            completion,
            retest,
          })),
        records: await tx.stationRecord.findMany({
          where: { stationHash },
          orderBy: { id: "asc" },
          take: 100,
          select: {
            id: true,
            state: true,
            version: true,
            disposition: true,
            historicalOnly: true,
          },
        }),
        revisions: await tx.stationRevision.findMany({
          where: { stationHash },
          take: 100,
          orderBy: { observedAt: "desc" },
          select: {
            recordId: true,
            businessDate: true,
            outcome: true,
            vehicleSuffix: true,
          },
        }),
      };
    }
    case "reviewInspection": {
      const recordId = id.parse(d.recordId);
      await tx.stationRecord.findFirstOrThrow({
        where: {
          id: recordId,
          stationHash,
          historicalOnly: false,
          dealerServiceId: null,
          financeEntryId: null,
        },
      });
      await reviewRecord(actor, {
        recordId,
        version: d.version,
        reason: d.reason,
        disposition: z
          .enum(["RETAIL", "EXCLUDED", "UNRESOLVED"])
          .parse(d.disposition),
        eligibility: "RULE",
        reattribute: false,
      });
      break;
    }
    case "certificates":
      return {
        purchasing: [
          effective(rows, "stock", stationId, businessDate())?.value ?? {
            status: "Legacy settings or unconfigured",
          },
        ],
        stock: await tx.certificateStock.findMany({
          select: { balance: true, version: true, reconciledDate: true },
        }),
        movements: await tx.certificateMovement.findMany({
          ...latest,
          select: {
            kind: true,
            date: true,
            delta: true,
            balanceAfter: true,
            reference: true,
          },
        }),
        purchases: await tx.certificatePurchase.findMany({
          ...latest,
          select: { id: true, quantity: true, status: true },
        }),
      };
    case "useCertificates":
      await stock.recordUsage(actor, { ...d, kind: "USAGE" });
      break;
    case "reconcile":
      await stock.reconcileStock(actor, d);
      break;
    case "requestPurchase":
      await stock.requestPurchase(actor, d);
      break;
    case "order":
      await stock.recordOrder(actor, d);
      break;
    case "receive":
      await stock.receivePurchase(actor, d);
      break;
    case "reviewPurchase":
      await stock.reviewPurchase(actor, d);
      break;
    case "employees":
      return {
        stationAssignments: rows
          .filter(
            (r) =>
              r.section === "assignment" &&
              effective(rows, "assignment", stationId, businessDate(), r.target)
                ?.row.id === r.id &&
              r.settings.assigned,
          )
          .map((r) => ({ employeeId: r.target, from: r.effectiveDate })),
        staff: [{ profiles: await tx.employee.count() }],
      };
    case "staffPhone": {
      const v = z
        .strictObject({
          id,
          previous: z.string().max(80),
          phone: z
            .string()
            .trim()
            .regex(/^[+() 0-9.-]{7,32}$/),
        })
        .parse(d);
      check(
        (
          await tx.employee.updateMany({
            where: { id: v.id, phone: v.previous },
            data: { phone: v.phone },
          })
        ).count === 1,
      );
      await audit(tx, actor, "EMPLOYEE_PHONE", v.id, { changed: true });
      break;
    }
    case "payroll":
      return {
        periods: await tx.payrollPeriod.findMany({
          where: period,
          ...latest,
          select: {
            id: true,
            label: true,
            startDate: true,
            endDate: true,
            status: true,
          },
        }),
        inputs: await tx.payrollInput.findMany({
          where: { period },
          take: 100,
          orderBy: { id: "asc" },
          select: {
            id: true,
            employeeId: true,
            periodId: true,
            paidDays: true,
            version: true,
            approvedAt: true,
          },
        }),
        drafts: await tx.payrollDraft.findMany({
          where: { period },
          ...latest,
          select: {
            id: true,
            periodId: true,
            revision: true,
            totalCents: true,
            status: true,
          },
        }),
      };
    case "period":
      check(z.iso.date().parse(d.endDate) <= posted.lte);
      await pay.createPeriod(actor, d);
      break;
    case "time":
      check(d.minutes === undefined && d.paidDays === undefined);
      await pay.savePayrollInput(actor, d);
      break;
    case "approveTime":
      await pay.approvePayrollInput(actor, d);
      break;
    case "draft":
      await pay.generateDraft(actor, id.parse(d.periodId));
      break;
    case "reviewDraft":
      await pay.reviewDraft(actor, d);
      break;
    case "finance":
      return {
        entries: await tx.financeEntry.findMany({
          where: { date: posted },
          ...latest,
          select: {
            id: true,
            direction: true,
            basis: true,
            amountCents: true,
            category: true,
            date: true,
            reference: true,
            evidence: true,
            description: true,
            version: true,
            verifiedAt: true,
            voidDate: true,
          },
        }),
      };
    case "entry":
      await money.recordEntry(actor, d);
      break;
    case "reviewEntry":
      await money.reviewEntry(actor, d);
      break;
    case "dealerships":
      return {
        dealers: (
          await tx.dealership.findMany({
            ...latest,
            select: {
              id: true,
              code: true,
              name: true,
              version: true,
              defaultRateCents: true,
              termsDays: true,
              taxBps: true,
              termsReference: true,
            },
          })
        ).map((dealer) => {
          const terms = invoiceTerms(businessDate(), dealer);
          return {
            id: dealer.id,
            code: dealer.code,
            name: dealer.name,
            version: dealer.version,
            defaultRateCents: terms.unitCents,
            termsDays: terms.termsDays,
            taxBps: terms.taxBps,
          };
        }),
        services: await tx.dealerService.findMany({
          where: { date: posted },
          ...latest,
          select: {
            id: true,
            dealershipId: true,
            date: true,
            quantity: true,
            unitCents: true,
            reference: true,
            invoiceId: true,
          },
        }),
      };
    case "dealer": {
      check(!d.id);
      if (
        businessId !== "quick-pass" &&
        !effective(rows, "billing", null, businessDate())
      )
        await tx.business.findFirstOrThrow({
          where: {
            id: businessId,
            dealerRateCents: { not: null },
            dealerTermsDays: { not: null },
            dealerTaxBps: { not: null },
          },
        });
      await money.saveDealer(actor, { ...d, version: 0 });
      break;
    }
    case "service": {
      const dealer = await tx.dealership.findFirstOrThrow({
        where: { id: id.parse(d.dealershipId), active: true },
      });
      const day = z.iso.date().parse(d.date);
      const terms = invoiceTerms(day, dealer);
      const configured =
        effective(rows, "dealer", null, day, dealer.id) ||
        effective(rows, "billing", null, day);
      if (configured)
        check(
          terms.unitCents !== null &&
            (!d.unitCents || Number(d.unitCents) === terms.unitCents),
        );
      await money.recordService(actor, {
        dealershipId: d.dealershipId,
        date: d.date,
        description: d.description,
        quantity: d.quantity,
        unitCents: configured ? terms.unitCents : d.unitCents,
        reference: d.reference,
        evidence: d.evidence,
      });
      break;
    }
    case "invoices":
      return {
        invoices: await tx.dealerInvoice.findMany({
          where: { issueDate: posted },
          ...latest,
          select: {
            id: true,
            number: true,
            dealershipId: true,
            version: true,
            state: true,
            issueDate: true,
            dueDate: true,
            totalCents: true,
          },
        }),
      };
    case "invoice":
      check(!d.creditOverrideReason);
      check(z.iso.date().parse(d.issueDate) <= posted.lte);
      await money.createInvoice(actor, d);
      break;
    case "reviewInvoice":
      check(!d.creditOverrideReason);
      await money.reviewInvoice(actor, d);
      break;
    case "collections":
      return {
        events: await tx.dealerCollectionEvent.findMany({
          ...latest,
          select: {
            dealershipId: true,
            detail: true,
            kind: true,
            createdAt: true,
          },
        }),
      };
    case "collection":
      await addCollectionEvent(actor, {
        dealershipId: d.dealershipId,
        kind: "NOTE",
        detail: d.detail,
        pause: false,
      });
      break;
    case "payments":
    case "receipt": {
      const rows = await tx.dealerPayment.findMany({
        ...latest,
        where: {
          date: posted,
          ...(cmd === "receipt" ? { id: id.parse(d.id) } : {}),
        },
        select: {
          id: true,
          date: true,
          method: true,
          amountCents: true,
          invoiceId: true,
          reference: true,
          reversesId: true,
          reversal: { select: { id: true } },
        },
      });
      if (cmd === "receipt") check(rows.length === 1);
      return { payments: rows };
    }
    case "payment": {
      await tx.dealerInvoice.findFirstOrThrow({
        where: {
          id: id.parse(d.invoiceId),
          stripePaymentLink: null,
          stripePaymentToken: null,
        },
        select: { id: true },
      });
      await money.recordManualDealerPayment(actor, d);
      break;
    }
    case "personal":
      return {
        notes: await tx.personalNote.findMany({
          ...latest,
          where: { ...mine, deletedAt: null, archivedAt: null },
          select: { id: true, version: true, title: true, body: true },
        }),
        tasks: await tx.personalTask.findMany({
          ...latest,
          where: mine,
          select: {
            id: true,
            version: true,
            title: true,
            status: true,
            dueDate: true,
          },
        }),
        expenses: await tx.personalExpense.findMany({
          ...latest,
          where: { ...mine, archivedAt: null },
          select: {
            id: true,
            version: true,
            title: true,
            date: true,
            amountCents: true,
          },
        }),
      };
    case "note":
    case "task":
    case "expense": {
      const generated = randomUUID();
      if (cmd === "expense") {
        const saved = await mutateExpenseWorkspace(actor, {
          op: "expense.create",
          id: generated,
          title: d.title,
          amountCents: d.amountCents,
          date: d.date,
        });
        check(!saved.duplicateOf);
      } else
        await mutatePersonalWorkspace(actor, {
          op: cmd + ".create",
          id: generated,
          title: name.parse(d.title),
          dueDate: d.dueDate,
        });
      return { id: generated };
    }
    case "saveNote": {
      const prior = await tx.personalNote.findFirstOrThrow({
        where: { ...mine, id: id.parse(d.id), deletedAt: null },
      });
      await mutatePersonalWorkspace(actor, {
        op: "note.save",
        id: prior.id,
        version: d.version,
        title: d.title,
        body: d.body,
        pinned: prior.pinned,
        folderId: prior.folderId,
        checklist: prior.checklist,
      });
      break;
    }
    case "complete": {
      const prior = await tx.personalTask.findFirstOrThrow({
        where: { ...mine, id: id.parse(d.id) },
      });
      await mutatePersonalWorkspace(actor, {
        ...prior,
        op: "task.save",
        version: d.version,
        status: "COMPLETED",
        completionNote: d.completionNote,
      });
      break;
    }
    case "attach": {
      const v = z
        .strictObject({
          expenseId: id,
          filename: z.string().regex(/^[\w -]{1,100}\.(txt|pdf|png|jpe?g)$/i),
          content: z.base64().min(4).max(536000),
        })
        .parse(d);
      await tx.personalExpense.findFirstOrThrow({
        where: { ...mine, id: v.expenseId, archivedAt: null },
      });
      const bytes = Buffer.from(v.content, "base64");
      check(bytes.length > 0 && bytes.length <= 400000);
      const ext = v.filename.toLowerCase().split(".").pop();
      const mimeType =
        ext === "pdf"
          ? "application/pdf"
          : ext === "png"
            ? "image/png"
            : ext === "txt"
              ? "text/plain"
              : "image/jpeg";
      if (ext === "txt")
        check(
          !bytes.includes(0) &&
            new TextDecoder("utf8", { fatal: true }).decode(bytes).trim(),
        );
      else
        check(
          bytes
            .subarray(0, 8)
            .toString("hex")
            .startsWith(
              ext === "pdf"
                ? "255044462d"
                : ext === "png"
                  ? "89504e470d0a1a0a"
                  : "ffd8ff",
            ),
        );
      const objectPath = [
        "fixture",
        businessId,
        subject,
        "expense",
        randomUUID() + ".sha256-" + digest(bytes.toString("base64")),
      ].join("/");
      const path = join(await fileRoot(), digest(objectPath));
      const file = await open(path, "wx", 0o600);
      created(path);
      try {
        await file.writeFile(bytes);
        await file.sync();
      } finally {
        await file.close();
      }
      const row = await tx.personalExpenseAttachment.create({
        data: {
          id: randomUUID(),
          expenseId: v.expenseId,
          objectPath,
          uploadedAt: new Date(),
          filename: v.filename,
          mimeType,
          byteSize: bytes.length,
        },
        select: { id: true },
      });
      return row;
    }
    case "campaigns":
      return {
        campaigns: await tx.marketingCampaign.findMany({
          ...latest,
          select: {
            id: true,
            name: true,
            channel: true,
            startDate: true,
            endDate: true,
            status: true,
            budgetCents: true,
            version: true,
          },
        }),
      };
    case "campaign":
      check(!d.id);
      await saveCampaign(actor, {
        ...d,
        version: 0,
        stationHashes: [stationHash],
        status: "DRAFT",
      });
      break;
    case "archive":
      await archiveCampaign(actor, d);
      break;
    case "settings":
    case "publishSettings":
      return configure(
        tx,
        businessId,
        stationId,
        scope.membership!.id,
        scope.membership!.revision,
        d,
        cmd === "publishSettings",
      );
  }
  return { saved: true };
}
