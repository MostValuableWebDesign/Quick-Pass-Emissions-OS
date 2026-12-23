import { businessDate } from "@/lib/time";
import { z } from "zod";
import type { Login, Tx } from "@/modules/identity/account";
import { resolve, allows, event } from "@/modules/identity/scope";
import { principal } from "@/modules/onboarding/access";
import { preferences } from "@/modules/configuration/read";
import {
  operations,
  available,
  permitted,
  type Command,
} from "@/modules/operations/permissions";
import { requireAccess as check } from "@/modules/identity/boundary";
import { db, owner, target, verifiedSites, type Account } from "./broker";
import { access } from "./policy";

// Evaluate within the same transaction as the protected action. Reads the
// active Phase 4 workspace, never a business, price or role supplied by a UI.
async function capabilities(tx: Tx, key: Login, nonce: string) {
  const { login } = await principal(tx, key);
  check(
    login.nonce === nonce &&
      login.memberId &&
      login.stationId &&
      login.revision,
  );
  const { m, station } = await resolve(
    tx,
    key.subject,
    login.memberId,
    login.stationId,
    login.revision,
  );
  const b = m.businessId;
  const [legacy] = await tx.$queryRaw<
    { entitlement: string }[]
  >`SELECT entitlement FROM public."SubscriptionLegacy" WHERE business=${b}`;
  const [a] = await tx.$queryRaw<
    Account[]
  >`SELECT * FROM public."SubscriptionAccount" WHERE business=${b}`;
  const internal = legacy?.entitlement === "INTERNAL";
  check(internal || a);
  const [life] = await tx.$queryRaw<
    {
      seat: boolean;
      advanced: boolean;
      ready: string[];
      performance: boolean;
    }[]
  >`
 SELECT public.qp_subscription_seat(${b},${station.id},true) AS seat,
 public.qp_subscription_seat(${b},${station.id},false) AS advanced,public.qp_subscription_access(${b},${station.id},'performance') AS performance,
 ARRAY(SELECT x FROM unnest(ARRAY['staff','billing','certificates','payroll']) x WHERE public.qp_setup_ready(${b},x)) AS ready`;
  check(life.seat);
  const stored = await tx.businessSetting.findUnique({
    where: { businessId: b },
    select: { features: true },
  });
  const { features } = await preferences(tx, b, stored?.features);
  const commands = (Object.keys(operations) as Command[]).filter((command) => {
    const [area] = operations[command];
    return (
      (command !== "performance" || internal || life.performance) &&
      (!["staff", "billing", "certificates", "payroll"].includes(area) ||
        life.ready.includes(area)) &&
      available(area, internal, features) &&
      permitted({ ...m, certificate: station.certificatePortal }, command)
    );
  });
  return {
    commands,
    entitlement: internal ? "INTERNAL" : a.projection.current.tier,
    consolidated:
      !internal &&
      a.catalog.plans[a.projection.current.tier].consolidated &&
      m.role === "OWNER",
    export: allows(m, "export"),
    integrationEligible:
      life.advanced &&
      allows(m, "integrations") &&
      (internal ||
        (Number(a.stamp) < a.projection.end &&
          a.projection.status !== "trial")),
    // This proof grants no provider permissions or network capability.
    live: false,
  };
}
export function menu(key: Login, nonce: string) {
  return db((tx) => capabilities(tx, key, nonce));
}

// Independent of operational station seats, but still bound to active
// ownership, fresh MFA and an immutable station claim. Keep business totals separate.
export function historyExport(key: Login, raw: unknown) {
  const v = target
    .extend({ site: z.string().min(1), code: z.string().min(6).max(64) })
    .parse(raw);
  return db(async (tx) => {
    const { a, member } = await owner(tx, key, v, v.code);
    check(access(a.catalog, a.projection, Number(a.stamp)) !== "closed");
    const businessId = a.business;
    check(
      (await verifiedSites(tx, businessId, a.draft)).some(
        (s) => s.id === v.site,
      ),
    );
    await event(tx, member, "BILLING_ARCHIVE_EXPORT", v.site);
    const inspections = await tx.gcafVisit.findMany({
      where: { businessId, stationId: v.site, date: { lte: businessDate() } },
      select: { date: true, identity: true, outcome: true },
      orderBy: { identity: "asc" },
    });
    const invoices = await tx.dealerInvoice.findMany({
      where: {
        businessId,
        issueDate: { lte: businessDate() },
        state: { not: "DRAFT" },
      },
      select: {
        id: true,
        number: true,
        state: true,
        issueDate: true,
        totalCents: true,
      },
      orderBy: { number: "asc" },
    });
    const { stationHash, certificatePortal } =
      await tx.station.findFirstOrThrow({
        where: { id: v.site, businessId },
        select: { stationHash: true, certificatePortal: true },
      });
    const posted = { lte: businessDate() };
    const revisions = await tx.stationRevision.findMany({
      where: { businessId, stationHash, businessDate: posted },
      select: { id: true, recordId: true, businessDate: true, outcome: true },
      orderBy: { id: "asc" },
    });
    const evidence = await tx.stationInspectionEvidence.findMany({
      where: { businessId, stationHash, businessDate: posted },
      select: {
        recordId: true,
        sourceKind: true,
        identityStatus: true,
        businessDate: true,
        completion: true,
      },
      orderBy: { recordId: "asc" },
    });
    const payments = await tx.dealerPayment.findMany({
      where: {
        businessId,
        date: posted,
        invoice: { businessId, issueDate: posted, state: { not: "DRAFT" } },
      },
      select: {
        id: true,
        invoiceId: true,
        date: true,
        amountCents: true,
        reversesId: true,
      },
      orderBy: { id: "asc" },
    });
    const payroll = await tx.payrollDraft.findMany({
      where: {
        businessId,
        status: "APPROVED",
        period: { businessId, endDate: posted, status: "APPROVED" },
      },
      select: {
        id: true,
        periodId: true,
        totalCents: true,
        period: { select: { startDate: true, endDate: true } },
      },
      orderBy: { id: "asc" },
    });
    const certificates = certificatePortal
      ? await tx.certificateMovement.findMany({
          where: { businessId, date: posted },
          select: {
            id: true,
            date: true,
            kind: true,
            delta: true,
            balanceAfter: true,
          },
          orderBy: { id: "asc" },
        })
      : null;
    return {
      station: v.site,
      inspections,
      revisions,
      evidence,
      businessInvoices: invoices,
      businessPayments: payments,
      approvedBusinessPayroll: payroll,
      businessCertificateLedger: certificates,
    };
  });
}
