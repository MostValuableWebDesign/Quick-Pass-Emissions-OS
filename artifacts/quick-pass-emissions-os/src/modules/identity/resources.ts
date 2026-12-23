import { historyRange } from "../station/history/rules";
import { businessDate } from "@/lib/time";
import { constants } from "node:fs";
import { open, lstat, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, isAbsolute } from "node:path";
import { z } from "zod";
import { runInScope, type TenantScope } from "@/lib/tenancy/context";
import { localSettings } from "@/lib/tenancy/runtime";
import { connections, manageConnection } from "../gcaf/independent/service";
import {
  decide,
  requestJob,
  previewManual,
  changeSchedule,
} from "../gcaf/retrieval/jobs";
import { reportView, sourceText } from "../gcaf/retrieval/view";
import { digest, type Login, type Tx } from "./account";
import { authorize, request, id, secret } from "./membership";
import { event, allows, type Domain } from "./scope";
import { requireAccess as check } from "./boundary";
import { reports } from "./reports";
const domain = z.enum(Object.keys(reports) as (keyof typeof reports)[]);
export const reader = request.extend({ domain }).strict();
export const download = reader
  .extend({
    code: secret,
    range: z.object({ start: z.string(), end: z.string() }).strict().optional(),
  })
  .strict();
export const attachment = request
  .extend({ id, kind: z.enum(["note", "expense"]), code: secret })
  .strict();

// Never pass this transaction back to privileged queries. Authorization holds
// the session and membership locks until the read and audit have committed.
export async function restrict(
  tx: Tx,
  key: Login,
  scope: TenantScope,
  nonce: string,
  purpose: Domain,
  localActor = key.subject,
) {
  // A separate qp_app connection cannot replay even genuine previous selectors.
  const issued =
    await tx.$executeRaw`UPDATE "AccessLogin" SET "readPermit"=pg_current_xact_id()::text||'/'||${purpose}
 WHERE "sessionId"=${key.sessionId} AND nonce=${nonce} AND "proofDigest"=${key.proofDigest}`;
  check(issued === 1);
  await tx.$executeRawUnsafe("SET LOCAL ROLE qp_tenant");
  for (const setting of localSettings({
    ...scope,
    businessWideAccess: ["payroll", "finance", "billing", "staff"].includes(
      purpose,
    ),
  }))
    await tx.$executeRawUnsafe(setting);
  await tx.$queryRaw`SELECT set_config('qp.local_actor',${Buffer.from(localActor).toString("hex")},true),set_config('qp.choice',${nonce},true),set_config('qp.purpose',${purpose},true)`;
}

const projection = { id: true, filename: true, byteSize: true };
export function report(key: Login, input: unknown, exporting = false) {
  const {
    nonce,
    domain,
    code: proof,
    range,
  } = exporting
    ? download.parse(input)
    : { ...reader.parse(input), code: undefined, range: undefined };
  check(!range || domain === "visits");
  const purpose = reports[domain];
  return authorize(
    key,
    nonce,
    purpose,
    async (tx, { m, scope, station }) => {
      const businessId = m.businessId;
      const query = {
        where: { businessId },
        take: exporting ? undefined : 100,
        orderBy: { id: "asc" as const },
      };
      if (exporting) check(allows(m, "export") && domain !== "private");
      await event(
        tx,
        m,
        (exporting ? "EXPORT_" : "VIEW_") + domain.toUpperCase(),
        station.id,
      );
      if (domain === "activity")
        return tx.accessEvent.findMany({
          ...query,
          orderBy: { createdAt: "desc" },
          select: {
            action: true,
            createdAt: true,
            actorId: true,
            resource: true,
          },
        });
      if (domain === "settings")
        return [
          {
            business: scope.businessName,
            station: station.name,
            certificates: station.certificatePortal,
          },
        ];
      const posted = { lte: businessDate() };
      const period = { businessId, endDate: posted };
      const byStation = {
        ...query,
        where: { businessId, stationHash: station.stationHash },
      };
      await restrict(
        tx,
        key,
        scope,
        nonce,
        purpose,
        m.authority?.actorId ?? key.subject,
      );
      switch (domain) {
        case "visits": {
          const dates = range && historyRange(range.start, range.end);
          // Only accepted inspections, including imports without a live connection.
          // A preview may be partial. Never return a truncated export.
          // Use an explicit projection. Prisma can include primary key columns
          // in a paged query and the tenant role cannot read source identities.
          const visits = await tx.$queryRaw<
            {
              date: string;
              minute: number | null;
              outcome: string;
              payment: string;
              retest: string;
              completion: string;
            }[]
          >`SELECT date,minute,outcome,payment,retest,completion
             FROM "GcafVisit"
             WHERE "businessId"=${businessId} AND "stationId"=${station.id}
               AND date BETWEEN ${dates?.start ?? "2000-01-01"} AND ${dates?.end ?? businessDate()}
             ORDER BY date DESC,minute DESC NULLS LAST,outcome,payment,retest,completion
             LIMIT ${exporting ? 10001 : 100}`;
          check(visits.length <= 10000);
          return visits;
        }
        case "inspections":
          return tx.stationRevision.findMany({
            ...byStation,
            select: {
              id: true,
              recordId: true,
              businessDate: true,
              outcome: true,
              vehicleSuffix: true,
            },
          });
        case "history":
          return tx.stationInspectionEvidence.findMany({
            ...byStation,
            select: {
              recordId: true,
              businessDate: true,
              sourceKind: true,
              identityStatus: true,
              completion: true,
            },
          });
        case "windows":
          return tx.inspectionHistoryWindow.findMany({
            ...byStation,
            select: {
              id: true,
              startDate: true,
              endDate: true,
              status: true,
              fetched: true,
              sourceTotal: true,
            },
          });
        case "stock":
          return tx.certificateStock.findMany({
            ...query,
            select: { balance: true, reconciledDate: true },
          });
        case "time":
          return tx.payrollInput.findMany({
            ...query,
            where: { businessId, period },
            select: {
              id: true,
              employeeId: true,
              minutes: true,
              periodId: true,
              approvedAt: true,
            },
          });
        case "payments":
          return tx.dealerPayment.findMany({
            ...query,
            where: { businessId, date: posted },
            select: {
              id: true,
              invoiceId: true,
              amountCents: true,
              date: true,
              reversesId: true,
            },
          });
        case "emissions":
          return tx.stationRecord.findMany({
            ...byStation,
            select: { id: true, state: true, disposition: true },
          });
        case "certificates":
          return tx.certificateMovement.findMany({
            ...query,
            select: {
              id: true,
              date: true,
              kind: true,
              delta: true,
              balanceAfter: true,
            },
          });
        case "payroll":
          return tx.payrollDraft.findMany({
            ...query,
            where: { businessId, period },
            select: {
              id: true,
              periodId: true,
              status: true,
              totalCents: true,
            },
          });
        case "billing":
          return tx.dealerInvoice.findMany({
            ...query,
            where: { businessId, issueDate: posted },
            select: {
              id: true,
              state: true,
              number: true,
              issueDate: true,
              totalCents: true,
            },
          });
        case "finance":
          return tx.financeEntry.findMany({
            ...query,
            where: { businessId, date: posted },
            select: {
              id: true,
              date: true,
              category: true,
              amountCents: true,
              direction: true,
            },
          });
        case "staff":
          return [
            { profiles: await tx.employee.count({ where: { businessId } }) },
          ];
        case "private": {
          const parent = {
              businessId,
              userId: m.authority?.actorId ?? key.subject,
            },
            where = { businessId, uploadedAt: { not: null } };
          const notes = await tx.personalNoteImage.findMany({
            ...query,
            where: { ...where, note: parent },
            select: projection,
          });
          const expenses = await tx.personalExpenseAttachment.findMany({
            ...query,
            where: { ...where, expense: parent },
            select: projection,
          });
          return [
            ...notes.map((r) => ({ ...r, kind: "note" })),
            ...expenses.map((r) => ({ ...r, kind: "expense" })),
          ];
        }
      }
    },
    proof,
  );
}
export function readFile(key: Login, input: unknown) {
  const v = attachment.parse(input);
  return authorize(
    key,
    v.nonce,
    "private",
    async (tx, { m, scope }) => {
      await event(tx, m, "DOWNLOAD_" + v.kind.toUpperCase(), v.id);
      await restrict(
        tx,
        key,
        scope,
        v.nonce,
        "private",
        m.authority?.actorId ?? key.subject,
      );
      const parent = {
        businessId: m.businessId,
        userId: m.authority?.actorId ?? key.subject,
      };
      const where = {
        id: v.id,
        businessId: m.businessId,
        uploadedAt: { not: null },
      };
      const row =
        v.kind === "note"
          ? await tx.personalNoteImage.findFirstOrThrow({
              where: { ...where, note: parent },
            })
          : await tx.personalExpenseAttachment.findFirstOrThrow({
              where: { ...where, expense: parent },
            });
      check(
        row.objectPath.startsWith(
          "fixture/" + m.businessId + "/" + key.subject + "/" + v.kind + "/",
        ),
      );
      const root = await fileRoot();
      const file = await open(
        join(root, digest(row.objectPath)),
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
      try {
        const stat = await file.stat();
        check(
          stat.isFile() &&
            stat.nlink === 1 &&
            stat.size === row.byteSize &&
            stat.size <= 5_000_000,
        );
        const content = (await file.readFile()).toString("base64");
        const expected = row.objectPath.match(/[.]sha256-([0-9a-f]{64})$/);
        if (expected) check(digest(content) === expected[1]);
        return content;
      } finally {
        await file.close();
      }
    },
    v.code,
  );
}
const command = request
  .extend({
    operation: z.enum([
      "connections",
      "manage",
      "activity",
      "schedule",
      "queue",
      "preview",
      "decide",
      "source",
    ]),
    data: z.record(z.string(), z.unknown()).default({}),
    code: secret.optional(),
  })
  .strict();
export async function provider(key: Login, input: unknown) {
  const { nonce, operation, code, data } = command.parse(input);
  const sensitive = ["manage", "schedule", "decide", "source"].includes(
    operation,
  );
  check(!sensitive || code);
  const scope = await authorize(
    key,
    nonce,
    "integrations",
    async (tx, s) => {
      if (
        s.m.businessId.startsWith("trial-") &&
        ["schedule", "manage", "queue"].includes(operation)
      ) {
        const [permit] = await tx.$queryRaw<
          { ok: boolean }[]
        >`SELECT public.qp_subscription_access(${s.m.businessId},${s.station.id},'provider') AS ok`;
        check(permit?.ok);
      }
      return s.scope;
    },
    sensitive ? code : undefined,
  );
  const actor = key.subject,
    stationId = scope.activeStationId!;
  check(!("stationId" in data));
  return runInScope<unknown>(scope, async () => {
    switch (operation) {
      case "connections":
        return connections(actor);
      case "manage":
        return manageConnection(actor, data);
      case "activity":
        return reportView(actor, { stationId });
      case "queue":
        return requestJob(actor, { ...data, stationId });
      case "preview":
        return previewManual(actor, { ...data, stationId });
      case "decide":
        return decide(actor, data);
      case "schedule":
        return changeSchedule(actor, { ...data, stationId });
      case "source": {
        const { jobId, page } = z
          .object({ jobId: id, page: z.number().int().nonnegative() })
          .strict()
          .parse(data);
        return sourceText(actor, jobId, page);
      }
    }
  });
}

export async function fileRoot() {
  const dir = process.env.QP_TEST_FILES;
  check(dir && isAbsolute(dir));
  const root = await realpath(dir);
  const info = await lstat(dir);
  check(
    root.startsWith((await realpath(tmpdir())) + "/") &&
      info.isDirectory() &&
      info.uid === process.getuid?.() &&
      !(info.mode & 0o077) &&
      root !== process.cwd() &&
      !root.startsWith(process.cwd() + "/"),
  );
  return root;
}
