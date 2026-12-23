import { z } from "zod";
import { createHash } from "node:crypto";
import { businessDate } from "@/lib/time";
import { grants, editions, preferences } from "../configuration/read";
import { allowed, effective } from "../configuration/contract";
import { requireAccess as check } from "../identity/boundary";
import type { Tx } from "../identity/account";

const address = z.email().max(254).toLowerCase().endsWith(".test");
const channel = z.enum([
  "BILLING",
  "DIGEST",
  "CERTIFICATE",
  "INVOICE",
  "COLLECTION",
]);
export const routes = z
  .array(
    z.strictObject({
      business: z.string().min(1),
      purpose: channel,
      station: z.string().nullable(),
      from: address,
      to: address,
      expires: z.iso.datetime(),
      since: z.iso.datetime().optional(),
      invoice: z.string().min(1).optional(),
      approval: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
    }),
  )
  .max(200);
export type Notice = {
  business: string;
  purpose: z.infer<typeof channel>;
  source: string;
  station: string | null;
};
export type Challenge = {
  business: string | null;
  purpose: "VERIFY" | "RESET" | "INVITE" | "STAFF" | "ADMISSION";
  email: string;
  kind: string;
  token: string;
};
export type Source = Notice | Challenge;
export type Message = {
  from: string;
  to: string;
  subject: string;
  text: string;
  kind?: string;
  token?: string;
};
export const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const today = () => businessDate();
async function account(tx: Tx, s: Challenge): Promise<Message> {
  const { business: b, purpose: p, kind, email, token } = s;
  const digest = hash(
    z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .parse(token),
  );
  const now = new Date();
  check(address.parse(email) === email && email.endsWith("@example.test"));
  if (p === "ADMISSION") {
    check(
      !b &&
        (await tx.enrollmentPermit.findFirst({
          where: {
            digest,
            email,
            purpose: kind,
            used: null,
            expires: { gt: now },
          },
        })),
    );
  } else if (p === "INVITE") {
    const i = await tx.accessInvite.findFirst({
      where: {
        businessId: b!,
        digest,
        email,
        usedAt: null,
        expiresAt: { gt: now },
      },
      include: { issuer: true },
    });
    check(
      b && i && i.issuer.state === "ACTIVE" && i.issuer.revision === i.revision,
    );
  } else if (p === "STAFF") {
    const d = await tx.enrollmentDraft.findFirst({
      where: {
        business: b!,
        invite_hash: digest,
        invite_until: { gt: now },
        state: "ACTIVE",
        confirmed: null,
      },
    });
    check(
      b &&
        d &&
        z
          .object({ team: z.object({ contact: z.literal(email) }) })
          .safeParse(d.answers).success,
    );
  } else
    check(
      !b &&
        (await tx.accessToken.findFirst({
          where: {
            digest,
            kind: p,
            email,
            usedAt: null,
            expiresAt: { gt: now },
            identity: { user: { active: true, email } },
          },
        })),
    );
  if (b) {
    const [ok] = await tx.$queryRaw<
      unknown[]
    >`SELECT 1 WHERE public.qp_workspace_open(${b})`;
    check(ok);
  }
  // The broker owns identity mail. A tenant cannot redirect recovery codes.
  return {
    from: "identity@example.test",
    to: email,
    kind,
    token,
    subject:
      p === "RESET"
        ? "Password recovery"
        : p === "VERIFY"
          ? "Verify your email"
          : "Invitation",
    text:
      "Use this one-time code in the workspace. Do not forward it.\n" + token,
  };
}
export async function render(tx: Tx, s: Source): Promise<Message> {
  check(s.business !== "quick-pass");
  if ("token" in s) return account(tx, s);
  const { purpose, business: b, station, source } = s;
  const list = routes
    .parse(JSON.parse(process.env.QP_MAIL_ROUTES ?? "[]"))
    .filter(
      (x) =>
        x.business === b &&
        x.purpose === purpose &&
        x.station === station &&
        (!x.invoice || x.invoice === source) &&
        Date.parse(x.expires) > Date.now(),
    );
  check(list.length === 1);
  const { from, to, invoice: authorized, approval } = list[0];
  const permissions = await grants(tx, b);
  check(
    allowed(permissions, "sender", from) &&
      allowed(permissions, "recipient", to),
  );
  const [verified] = await tx.$queryRaw<
    unknown[]
  >`SELECT 1 FROM "Business" WHERE id=${b} AND "ownershipVerifiedAt" IS NOT NULL`;
  check(verified);
  const dealer = purpose === "INVOICE" || purpose === "COLLECTION";
  if (!dealer) {
    const [owner] = await tx.$queryRaw<
      unknown[]
    >`SELECT 1 FROM "AccessMember" m JOIN "User" u ON u.id=m.subject JOIN "AccessIdentity" a ON a."userId"=u.id
 WHERE m."businessId"=${b} AND m.role='OWNER' AND m.state='ACTIVE' AND u.email=${to} AND u.active AND NOT a.platform
 AND a."verifiedEmail"=u.email AND a."verifiedAt" IS NOT NULL AND a."confirmedAt" IS NOT NULL
 AND NOT EXISTS(SELECT FROM "AccessAuthority" h WHERE h."memberId"=m.id AND h."expiresAt"<=now())`;
    check(owner);
  }
  if (purpose === "BILLING") {
    check(!station);
    const row = await tx.subscriptionHistory.findFirstOrThrow({
      where: {
        business: b,
        revision: z.coerce.number().int().positive().parse(source),
      },
    });
    const status = z
      .object({
        status: z.enum(["paid", "failed", "promo", "ending", "canceled"]),
      })
      .parse(row.state).status;
    return {
      from,
      to,
      subject: "Subscription update",
      text:
        "Subscription status is " +
        status +
        ". Review Subscription & Billing in your workspace.",
    };
  }
  const area = dealer
    ? "dealershipBilling"
    : purpose === "DIGEST"
      ? "dailyOwnerEmail"
      : "provider";
  const [ok] = await tx.$queryRaw<
    unknown[]
  >`SELECT 1 FROM "Station" WHERE "businessId"=${b} AND active AND (id=${station} OR ${dealer})
 AND public.qp_workspace_open(${b}) AND public.qp_subscription_access(${b},id,${area})`;
  check(ok);
  if (area !== "provider") {
    const settings = await tx.businessSetting.findFirst({
      select: { features: true },
      where: { businessId: b },
    });
    check((await preferences(tx, b, settings?.features)).features[area]);
  }
  if (dealer) {
    check(!station && authorized === source && approval);
    const invoice = await tx.dealerInvoice.findFirstOrThrow({
      where: {
        id: source,
        businessId: b,
        archivedAt: null,
        state: { in: ["APPROVED", "SENT"] },
        approvedAt: { not: null },
        dealership: { businessId: b, active: true, email: to },
      },
      select: {
        id: true,
        number: true,
        version: true,
        totalCents: true,
        dueDate: true,
        dealershipId: true,
        state: true,
        payments: { select: { businessId: true, amountCents: true } },
        collectionPause: { select: { invoiceId: true } },
      },
    });
    check(invoice.payments.every((p) => p.businessId === b));
    const balance =
      invoice.totalCents -
      invoice.payments.reduce((n, p) => n + p.amountCents, 0);
    check(balance > 0);
    // A dealer dispatch is a specific reviewed invoice snapshot. It cannot
    // authorize later reminders, changed balances or a different recipient.
    check(
      approval ===
        hash(
          JSON.stringify([
            b,
            purpose,
            invoice.id,
            invoice.version,
            invoice.number,
            invoice.dueDate,
            balance,
            from,
            to,
          ]),
        ),
    );
    if (purpose === "COLLECTION") {
      check(
        await tx.dealerCollectionMail.findFirst({
          select: { id: true },
          where: {
            businessId: b,
            dealershipId: invoice.dealershipId,
            invoiceIds: { equals: [invoice.id] },
            approvedAt: { not: null },
            approvalFingerprint: { not: null },
            state: "APPROVED",
          },
        }),
      );
      check(
        invoice.state === "SENT" &&
          invoice.dueDate < today() &&
          !invoice.collectionPause,
      );
      const [eligible] = await tx.$queryRaw<
        unknown[]
      >`SELECT 1 FROM "DealerCollectionAccount" WHERE "businessId"=${b} AND "dealershipId"=${invoice.dealershipId} AND NOT paused AND NOT "manualHold" AND NOT "pauseUntilPromise"
 AND EXISTS(SELECT FROM "DealerCollectionPolicy" WHERE "businessId"=${b} AND enabled)`;
      check(eligible);
    }
    return {
      from,
      to,
      subject:
        purpose === "COLLECTION" ? "Payment reminder" : "Dealership invoice",
      text:
        "Invoice " +
        invoice.number +
        " · Due " +
        invoice.dueDate +
        " · Outstanding $" +
        (balance / 100).toFixed(2),
    };
  }
  check(station);
  const rows = await editions(tx, b, true);
  if (purpose === "DIGEST") {
    const policy = effective(rows, "digest", station, today());
    check(
      policy?.value.enabled &&
        policy.value.sender === from &&
        policy.value.recipient === to,
    );
    const run = await tx.configurationRun.findFirstOrThrow({
      where: {
        id: source,
        businessId: b,
        stationId: station,
        revisionId: policy.row.id,
        outcome: "SIMULATED",
        day: today(),
      },
      include: { policy: { include: { member: true } } },
    });
    check(
      run.policy.member.state === "ACTIVE" &&
        run.policy.member.role === "OWNER" &&
        run.policy.member.revision === run.policy.memberRevision,
    );
    const count = await tx.gcafVisit.count({
      where: { businessId: b, stationId: station, date: run.day },
    });
    return {
      from,
      to,
      subject: "Daily owner report",
      text:
        run.day +
        " · " +
        count +
        " imported visits. Review station activity for reconciliation.",
    };
  }
  const stock = effective(rows, "stock", station, today());
  const report = await tx.gcafReport.findFirstOrThrow({
    select: { summary: true, jobId: true, capturedAt: true },
    where: {
      businessId: b,
      stationId: station,
      work: { kind: "CERTIFICATES", state: "DONE" },
    },
    orderBy: { capturedAt: "desc" },
  });
  const balance = z
    .object({ balance: z.int().nonnegative() })
    .parse(report.summary).balance;
  check(
    stock &&
      report.jobId === source &&
      balance <= stock.value.reorderPoint &&
      Date.now() - report.capturedAt.getTime() < 86400000,
  );
  return {
    from,
    to,
    subject: "Certificate reorder alert",
    text:
      balance +
      " unused certificates reported. Reorder threshold " +
      stock.value.reorderPoint +
      ".",
  };
}
