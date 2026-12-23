import { billingAt, invoiceTerms } from "../configuration/billing";
import { currentOperation } from "@/lib/tenancy/operation";
import { z } from "zod";
import { checkDealerCredit } from "../collections/ledger";
import type { Prisma, Role } from "@prisma/client";
import {
  billingFilters,
  billingPagination,
  invoiceStatusIds,
  type BillingFilters,
} from "./billing-query";
import { readAsActor } from "@/lib/read-as-actor";
import { serviceMarketing } from "../marketing/promotions";
import { randomUUID } from "node:crypto";
import { savedContactAddress } from "@/lib/address-provenance";
import {
  addressInputShape,
  addressKeys,
  contactPhoneInput,
  formatContactAddress,
} from "@/lib/contact-address";
import { uniqueReceiptReference } from "./references";
import { businessDealershipTerms } from "./dealership-terms";
import { invoiceLineDescription } from "./invoice-document";
import {
  closeInvoicePaymentLink,
  createInvoicePaymentLink,
  finishBalanceLinkRetirement,
  queueBalanceLinkRetirement,
} from "./stripe-payments";
import {
  businessInvoicePrefix,
  formatInvoiceNumber,
  isInvoiceNumberForYear,
  nextInvoiceSequence,
} from "./invoice-number";
import { invoiceEmailContentSchema } from "./invoice-email-note";
import { normalizeInvoiceRecipients } from "./invoice-recipients";
import { id, dateString } from "@/lib/validation";
import { businessDate, addDays } from "@/lib/time";
import { label, reason, notes, optionalId, version } from "../maintenance/validation";
import { phase4, financeRoles, reviewers, requireRule, audit, type Tx } from "../phase4";
import { requireOperationFeature as requireEnabledBusinessFeature } from "../operations/feature";
import {
  positiveCents,
  INVOICE_DUE_DAYS_AFTER_ISSUE,
  invoiceBalanceForDisplay,
  invoiceTotals,
  receivable,
  reportRange,
  sumCents,
  csv,
  requiredInteger,
} from "./rules";

export function invoiceServiceDescription(description: string, value: unknown) {
  const inspections = Array.isArray(value)
    ? value.flatMap((entry) => {
        if (typeof entry === "string" && /^[A-Z0-9-]{1,40}$/.test(entry)) return [`VIN: ${entry}`];
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
        const detail = entry as Record<string, unknown>;
        if (typeof detail.vin !== "string" || !/^[A-Z0-9-]{1,40}$/.test(detail.vin)) return [];
        return [`VIN: ${detail.vin}`];
      })
    : [];
  return inspections.length
    ? invoiceLineDescription(`${description}\n${inspections.join("\n")}`)
    : invoiceLineDescription(description);
}
export const categories = [
  "EMISSIONS",
  "TAG_KIOSK",
  "INVENTORY",
  "PAYROLL",
  "COMMISSIONS",
  "REPAIRS",
  "UTILITIES",
  "VENDOR",
  "OTHER",
] as const;
const currentPast = (date: string) =>
  requireRule(date <= businessDate(), "Use a current or past business date.");
async function assertBillingHistory(
  tx: Tx,
  serviceIds: string[],
  issueDate: string,
  invoiceId?: string,
) {
  const history = await tx.dealerInvoiceLine.findMany({
    where: {
      serviceId: { in: serviceIds },
      ...(invoiceId ? { invoiceId: { not: invoiceId } } : {}),
    },
    include: { invoice: { select: { state: true, voidDate: true } } },
  });
  requireRule(
    history.every(
      ({ invoice }) =>
        invoice.state === "VOIDED" && invoice.voidDate !== null && invoice.voidDate <= issueDate,
    ),
    "A service has prior invoice history. Reissue on or after the previous invoice's void date.",
  );
}

async function billingPhase4<T>(
  actorId: string,
  roles: Role[],
  work: (tx: Tx, actor: { id: string; role: Role }) => Promise<T>,
) {
  return phase4(actorId, roles, async (tx, actor) => {
    await requireEnabledBusinessFeature(tx, "dealershipBilling");
    return work(tx, actor);
  });
}

async function billingRead<T>(
  actorId: string,
  roles: Role[],
  work: (
    tx: Tx,
    actor: { id: string; name: string; role: Role; employee: { id: string } | null },
  ) => Promise<T>,
) {
  return readAsActor(actorId, roles, async (tx, actor) => {
    await requireEnabledBusinessFeature(tx, "dealershipBilling");
    return work(tx, actor);
  });
}
export async function saveDealer(actorId: string, input: unknown) {
  const {
    id: key,
    version: v,
    reason: why,
    addressProof,
    ...data
  } = z
    .object({
      id: optionalId,
      version,
      code: label.optional(),
      name: label,
      billingAddress: reason.optional(),
      phone: contactPhoneInput.optional(),
      email: z
        .union([z.email().max(254), z.literal("")])
        .transform((v) => v.toLowerCase())
        .optional(),
      ...addressInputShape,
      notes,
      active: z.boolean().optional(),
      reason: reason.optional().default("Dealership details saved."),
    })
    .parse(input);
  return billingPhase4(actorId, financeRoles, async (tx) => {
    const before = key ? await tx.dealership.findUnique({ where: { id: key } }) : null;
    requireRule(!key || before?.version === v, "Dealership changed. Refresh and review it.");
    const structured = addressKeys.some((key) => data[key] !== undefined);
    const legacyChanged =
      !structured &&
      data.billingAddress !== undefined &&
      data.billingAddress !== before?.billingAddress;
    const address = savedContactAddress(
      legacyChanged
        ? {
            streetAddress: data.billingAddress,
            addressLine2: "",
            city: "",
            state: "",
            postalCode: "",
          }
        : { ...data, addressProof },
      legacyChanged ? null : before,
    );
    const saved = {
      ...data,
      ...address,
      code: data.code ?? before?.code ?? `DLR-${randomUUID()}`,
      phone: data.phone ?? before?.phone ?? "",
      email: data.email ?? before?.email ?? "",
      billingAddress: structured
        ? formatContactAddress(address) || data.billingAddress || ""
        : (data.billingAddress ?? before?.billingAddress ?? ""),
      active: data.active ?? before?.active ?? true,
    };
    requireRule(saved.billingAddress.trim().length > 0, "Enter a billing address.");
    requireRule(
      !(await tx.dealership.count({
        where: { code: saved.code, ...(key ? { id: { not: key } } : {}) },
      })),
      "Dealership code already exists.",
    );
    const approved = billingAt(businessDate())?.business;
    const terms = key ? null : approved ? {
      defaultRateCents: approved.value.unitCents,
      termsDays: approved.value.termsDays,
      taxBps: approved.value.taxBps,
      termsReference: "Workspace default · " + approved.row.id,
    } : await businessDealershipTerms(tx);
    const row = key
      ? await tx.dealership.update({
          where: { id: key },
          data: { ...saved, version: { increment: 1 } },
        })
      : await tx.dealership.create({
          data: {
            ...saved,
            ...terms,
            termsAuthorizedBy: actorId,
            termsAuthorizedAt: new Date(),
          },
        });
    await audit(tx, actorId, "DEALER_SAVED", row.id, {
      before,
      ...saved,
      ...(terms ?? {}),
      reason: why,
    });
    return row;
  });
}
/** Apply the owner's standing rate without rewriting existing services or invoice snapshots. */
export async function applyStandardDealershipRate(actorId: string) {
  return billingPhase4(actorId, ["OWNER"], async (tx) => {
    const dealers = await tx.dealership.findMany();
    const standard = await businessDealershipTerms(tx);
    let updated = 0;
    for (const before of dealers) {
      if (
        before.defaultRateCents === standard.defaultRateCents &&
        before.termsDays !== null &&
        before.taxBps !== null &&
        before.termsAuthorizedAt
      )
        continue;
      const data = {
        defaultRateCents: standard.defaultRateCents,
        termsDays: before.termsDays ?? standard.termsDays,
        taxBps: before.taxBps ?? standard.taxBps,
        termsReference: before.termsReference || standard.termsReference,
        termsAuthorizedBy: actorId,
        termsAuthorizedAt: new Date(),
      };
      await tx.dealership.update({
        where: { id: before.id, version: before.version },
        data: { ...data, version: { increment: 1 } },
      });
      await audit(tx, actorId, "DEALER_TERMS_AUTHORIZED", before.id, {
        before,
        ...data,
        reason: `Owner confirmed all dealerships are $${(standard.defaultRateCents / 100).toFixed(2).replace(/\.00$/, "")} per car.`,
      });
      updated++;
    }
    return { updated, total: dealers.length };
  });
}
export async function saveContact(actorId: string, input: unknown) {
  const {
    id: key,
    version: v,
    reason: why,
    ...data
  } = z
    .object({
      id: optionalId,
      version,
      dealershipId: id,
      name: label,
      email: z.union([z.email().max(254), z.literal("")]),
      phone: contactPhoneInput,
      purpose: label,
      source: reason,
      active: z.boolean().optional(),
      reason: reason.optional().default("Dealership contact details saved."),
    })
    .refine((v) => !!v.email || !!v.phone, "Enter a contact phone or email.")
    .parse(input);
  return billingPhase4(actorId, financeRoles, async (tx) => {
    requireRule(
      await tx.dealership.count({ where: { id: data.dealershipId } }),
      "Choose a dealership.",
    );
    const before = key ? await tx.dealerContact.findUnique({ where: { id: key } }) : null;
    requireRule(
      !key || (before?.version === v && before.dealershipId === data.dealershipId),
      "Contact changed. Refresh and review it.",
    );
    const saved = { ...data, active: data.active ?? before?.active ?? true };
    const row = key
      ? await tx.dealerContact.update({
          where: { id: key },
          data: { ...saved, version: { increment: 1 } },
        })
      : await tx.dealerContact.create({ data: saved });
    await audit(tx, actorId, "DEALER_CONTACT", row.id, { before, ...saved, reason: why });
    return row;
  });
}
export async function authorizeTerms(actorId: string, input: unknown) {
  const data = z
    .object({
      id,
      version,
      termsDays: requiredInteger(0, 365),
      defaultRateCents: positiveCents,
      taxBps: requiredInteger(0, 10000),
      termsReference: reason,
      reason: reason.optional().default("Dealership billing terms authorized."),
    })
    .parse(input);
  return billingPhase4(actorId, ["OWNER"], async (tx) => {
    const before = await tx.dealership.findUnique({ where: { id: data.id } });
    requireRule(
      before?.version === data.version && before.active,
      "Dealership changed or is inactive. Refresh and review it.",
    );
    const row = await tx.dealership.update({
      where: { id: data.id },
      data: {
        termsDays: data.termsDays,
        defaultRateCents: data.defaultRateCents,
        taxBps: data.taxBps,
        termsReference: data.termsReference,
        termsAuthorizedBy: actorId,
        termsAuthorizedAt: new Date(),
        version: { increment: 1 },
      },
    });
    await audit(tx, actorId, "DEALER_TERMS_AUTHORIZED", row.id, { before, ...data });
    return row;
  });
}
export async function recordService(actorId: string, input: unknown) {
  const data = z
    .object({
      dealershipId: id,
      date: dateString,
      description: label,
      quantity: z.coerce.number().int().min(1).max(100000),
      unitCents: positiveCents,
      reference: label,
      evidence: reason,
    })
    .parse(input);
  invoiceTotals([data], 0);
  return billingPhase4(actorId, financeRoles, async (tx) => {
    currentPast(data.date);
    requireRule(
      await tx.dealership.count({ where: { id: data.dealershipId, active: true } }),
      "Choose an active dealership.",
    );
    requireRule(
      !(await tx.dealerService.count({ where: { reference: data.reference } })),
      "Service reference already exists.",
    );
    const row = await tx.dealerService.create({ data: { ...data, createdBy: actorId } });
    const finalCents = await serviceMarketing(tx, actorId, input, row);
    if (finalCents !== row.unitCents) {
      await tx.dealerService.update({ where: { id: row.id }, data: { unitCents: finalCents } });
    }
    await audit(tx, actorId, "DEALER_SERVICE", row.id, data);
    return { ...row, unitCents: finalCents };
  });
}
export async function voidService(actorId: string, input: unknown) {
  const data = z.object({ id, reason }).parse(input);
  return billingPhase4(actorId, reviewers, async (tx) => {
    const row = await tx.dealerService.findUnique({ where: { id: data.id } });
    requireRule(
      row && !row.invoiceId && !row.voidDate,
      "Only an unbilled, active service can be voided.",
    );
    await tx.dealerService.update({
      where: { id: row.id },
      data: { voidDate: businessDate(), voidReason: data.reason },
    });
    await audit(tx, actorId, "DEALER_SERVICE_VOIDED", row.id, data);
  });
}
export async function createInvoice(actorId: string, input: unknown) {
  return billingPhase4(actorId, financeRoles, async (tx) => {
    const invoices = await createMonthlyInvoicesInTransaction(tx, actorId, input);
    return { ...invoices[0], invoices };
  });
}

export async function eligibleServicesForDraftInvoice(
  actorId: string,
  invoiceId: string,
) {
  return billingRead(actorId, financeRoles, async (tx) => {
    const invoice = await tx.dealerInvoice.findUnique({
      where: { id: id.parse(invoiceId) },
      select: {
        dealershipId: true,
        issueDate: true,
        billingMonth: true,
        state: true,
        approvedAt: true,
        sentDate: true,
        deliveryReference: true,
        archivedAt: true,
        voidDate: true,
        payments: { select: { id: true } },
        stripePaymentLink: { select: { state: true } },
        lines: { select: { date: true } },
      },
    });
    if (
      !invoice ||
      invoice.state !== "DRAFT" ||
      invoice.approvedAt ||
      invoice.sentDate ||
      invoice.deliveryReference ||
      invoice.archivedAt ||
      invoice.voidDate ||
      invoice.payments.length ||
      (invoice.stripePaymentLink &&
        !["VOID", "FAILED"].includes(invoice.stripePaymentLink.state))
    )
      return { services: [], hasMore: false };

    const billingMonth =
      invoice.billingMonth ?? invoice.lines[0]?.date.slice(0, 7);
    if (!billingMonth || !/^\d{4}-(0[1-9]|1[0-2])$/.test(billingMonth))
      return { services: [], hasMore: false };

    const services = await tx.dealerService.findMany({
      where: {
        dealershipId: invoice.dealershipId,
        invoiceId: null,
        voidDate: null,
        date: {
          startsWith: `${billingMonth}-`,
          lte: invoice.issueDate,
        },
      },
      orderBy: [{ date: "asc" }, { id: "asc" }],
      take: 101,
      select: {
        id: true,
        date: true,
        description: true,
        quantity: true,
        unitCents: true,
        vehicleVins: true,
      },
    });
    return {
      services: services.slice(0, 100).map((service) => ({
        id: service.id,
        date: service.date,
        description: invoiceServiceDescription(
          service.description,
          service.vehicleVins,
        ),
        quantity: service.quantity,
        unitCents: service.unitCents,
      })),
      hasMore: services.length > 100,
    };
  });
}

export async function addServicesToDraftInvoice(
  actorId: string,
  input: unknown,
) {
  const data = z
    .object({
      id,
      version,
      serviceIds: z.array(id).min(1).max(100),
      creditOverrideReason: z.string().trim().max(500).optional(),
    })
    .parse(input);
  requireRule(
    new Set(data.serviceIds).size === data.serviceIds.length,
    "Select each service only once.",
  );
  return billingPhase4(actorId, financeRoles, async (tx) => {
    const invoice = await tx.dealerInvoice.findUnique({
      where: { id: data.id },
      include: {
        lines: { orderBy: [{ date: "asc" }, { id: "asc" }] },
        payments: { select: { id: true } },
        stripePaymentLink: { select: { state: true } },
      },
    });
    requireRule(
      invoice?.version === data.version &&
        invoice.state === "DRAFT" &&
        !invoice.approvedAt &&
        !invoice.sentDate &&
        !invoice.deliveryReference &&
        !invoice.archivedAt &&
        !invoice.voidDate,
      "Only an active, never-sent draft can receive more line items. Refresh and review the invoice.",
    );
    requireRule(
      !invoice.payments.length,
      "An invoice with payments cannot be changed.",
    );
    requireRule(
      !invoice.stripePaymentLink ||
        ["VOID", "FAILED"].includes(invoice.stripePaymentLink.state),
      "Cancel or resolve the invoice payment link before changing its amount.",
    );
    const billingMonth =
      invoice.billingMonth ?? invoice.lines[0]?.date.slice(0, 7);
    requireRule(
      !!billingMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(billingMonth),
      "This draft has no valid billing month and cannot receive additional services.",
    );
    requireRule(
      invoice.lines.length + data.serviceIds.length <= 5000,
      "An invoice can contain at most 5,000 service lines.",
    );

    const services = await tx.dealerService.findMany({
      where: {
        id: { in: data.serviceIds },
        dealershipId: invoice.dealershipId,
        invoiceId: null,
        voidDate: null,
        date: {
          startsWith: `${billingMonth}-`,
          lte: invoice.issueDate,
        },
      },
      orderBy: [{ date: "asc" }, { id: "asc" }],
    });
    requireRule(
      services.length === data.serviceIds.length,
      "A selected service is no longer eligible for this draft. Refresh and review the list.",
    );
    await assertBillingHistory(tx, data.serviceIds, invoice.issueDate);

    const recalculated = invoiceTotals(
      [
        ...invoice.lines.map((line) => ({
          quantity: line.quantity,
          unitCents: line.unitCents,
        })),
        ...services.map((service) => ({
          quantity: service.quantity,
          unitCents: service.unitCents,
        })),
      ],
      invoice.taxBps,
      5000,
    );
    await checkDealerCredit(tx, {
      dealershipId: invoice.dealershipId,
      totalCents: recalculated.totalCents,
      excludeInvoiceId: invoice.id,
      actorId,
      overrideReason: data.creditOverrideReason,
    });

    const claimed = await tx.dealerService.updateMany({
      where: {
        id: { in: data.serviceIds },
        dealershipId: invoice.dealershipId,
        invoiceId: null,
        voidDate: null,
      },
      data: { invoiceId: invoice.id },
    });
    requireRule(
      claimed.count === services.length,
      "A selected service was claimed by another invoice. Refresh and review the draft.",
    );
    await tx.dealerInvoiceLine.createMany({
      data: services.map((service, index) => ({
        invoiceId: invoice.id,
        serviceId: service.id,
        date: service.date,
        description: invoiceServiceDescription(
          service.description,
          service.vehicleVins,
        ),
        quantity: service.quantity,
        unitCents: service.unitCents,
        amountCents: recalculated.amounts[invoice.lines.length + index],
      })),
    });
    const updated = await tx.dealerInvoice.updateMany({
      where: { id: invoice.id, version: data.version, state: "DRAFT" },
      data: {
        billingMonth,
        subtotalCents: recalculated.subtotalCents,
        taxCents: recalculated.taxCents,
        totalCents: recalculated.totalCents,
        version: { increment: 1 },
      },
    });
    requireRule(
      updated.count === 1,
      "The draft changed. Refresh and review it before saving.",
    );
    await audit(
      tx,
      actorId,
      "DEALER_INVOICE_DRAFT_SERVICES_ADDED",
      invoice.id,
      {
        number: invoice.number,
        billingMonth,
        serviceIds: data.serviceIds,
        previousTotalCents: invoice.totalCents,
        totalCents: recalculated.totalCents,
      },
    );
    return { id: invoice.id, totalCents: recalculated.totalCents };
  });
}

/** New billing always separates calendar months, including reviewed VIR imports. */
export async function createMonthlyInvoicesInTransaction(tx: Tx, actorId: string, input: unknown) {
  await requireEnabledBusinessFeature(tx, "dealershipBilling");
  const data = z
    .object({
      dealershipId: id,
      issueDate: dateString,
      serviceIds: z.array(id).min(1).max(100),
      number: z.string().trim().max(40).optional().default(""),
      notes,
      creditOverrideReason: z.string().trim().max(500).optional(),
    })
    .parse(input);
  requireRule(
    new Set(data.serviceIds).size === data.serviceIds.length,
    "Select distinct services.",
  );
  const services = await tx.dealerService.findMany({
    where: {
      id: { in: data.serviceIds },
      dealershipId: data.dealershipId,
      invoiceId: null,
      voidDate: null,
    },
    select: { id: true, date: true },
    orderBy: [{ date: "asc" }, { id: "asc" }],
  });
  if (services.length !== data.serviceIds.length)
    await createInvoiceInTransaction(tx, actorId, data);
  const months = [...new Set(services.map((service) => service.date.slice(0, 7)))].sort();
  requireRule(
    months.length === 1 || !data.number,
    "Leave the invoice number blank when creating drafts for multiple months.",
  );
  const invoices = [];
  for (const billingMonth of months) {
    invoices.push(
      await createInvoiceInTransaction(
        tx,
        actorId,
        {
          ...data,
          serviceIds: services
            .filter((service) => service.date.startsWith(`${billingMonth}-`))
            .map((service) => service.id),
        },
        { billingMonth },
      ),
    );
  }
  return invoices;
}

/** Shared by the manual invoice form and the atomic, reviewed VIR import. */
export async function createInvoiceInTransaction(
  tx: Tx,
  actorId: string,
  input: unknown,
  monthly?: { billingMonth: string },
) {
  await requireEnabledBusinessFeature(tx, "dealershipBilling");
  const data = z
    .object({
      dealershipId: id,
      number: z.string().trim().max(40).optional().default(""),
      issueDate: dateString,
      serviceIds: z
        .array(id)
        .min(1)
        .max(monthly ? 5000 : 100),
      notes,
      creditOverrideReason: z.string().trim().max(500).optional(),
    })
    .parse(input);
  requireRule(
    new Set(data.serviceIds).size === data.serviceIds.length,
    "Select distinct services.",
  );
  if (monthly) {
    requireRule(/^\d{4}-(0[1-9]|1[0-2])$/.test(monthly.billingMonth), "Use a valid billing month.");
  }
  const year = data.issueDate.slice(0, 4);
  const prefix = billingAt(data.issueDate)?.business?.value.prefix ?? await businessInvoicePrefix();
  const existingNumbers = (
    await tx.dealerInvoice.findMany({
      where: { number: { startsWith: `${prefix}-${year}-` } },
      select: { number: true },
    })
  ).map((invoice) => invoice.number);
  const deletedInvoiceAudits = await tx.auditLog.findMany({
    where: { action: "DEALER_INVOICE_DELETED" },
    select: { details: true },
  });
  const deletedNumbers = deletedInvoiceAudits.flatMap(({ details }) => {
    if (!details || typeof details !== "object" || Array.isArray(details)) return [];
    const number = (details as Record<string, unknown>).number;
    return typeof number === "string" ? [number] : [];
  });
  const number =
    data.number ||
    formatInvoiceNumber(
      year,
      nextInvoiceSequence(year, [...existingNumbers, ...deletedNumbers], prefix),
      prefix,
    );
  requireRule(
    isInvoiceNumberForYear(number, year, prefix),
    `Invoice number must use ${prefix}-${year}-0001 format for its issue year.`,
  );
  requireRule(!deletedNumbers.includes(number), "Invoice number was used by a deleted draft.");
  const dealer = await tx.dealership.findUnique({
    where: { id: data.dealershipId },
    include: { contacts: { where: { active: true }, orderBy: { createdAt: "asc" } } },
  });
  requireRule(
    dealer?.active &&
      dealer.termsAuthorizedAt &&
      dealer.termsDays !== null &&
      dealer.taxBps !== null,
    "Owner-authorized terms and tax settings are required.",
  );
  requireRule(
    !(await tx.dealerInvoice.count({ where: { number } })),
    "Invoice number already exists.",
  );
  const services = await tx.dealerService.findMany({
    where: {
      id: { in: data.serviceIds },
      dealershipId: dealer.id,
      invoiceId: null,
      voidDate: null,
      date: { lte: data.issueDate },
    },
    orderBy: [{ date: "asc" }, { id: "asc" }],
  });
  if (services.length !== data.serviceIds.length) {
    const eligibleIds = new Set(services.map((service) => service.id));
    const changed = await tx.dealerService.findMany({
      where: {
        id: { in: data.serviceIds.filter((id) => !eligibleIds.has(id)) },
        dealershipId: dealer.id,
      },
      select: { date: true, description: true },
      take: 5,
    });
    const details = changed
      .map((service) => `${service.date}: ${service.description.slice(0, 100)}`)
      .join("; ");
    requireRule(
      false,
      `A service changed, is already billed, or is after the issue date. Refresh and review.${details ? ` Affected services: ${details}` : ""}`,
    );
  }
  await assertBillingHistory(tx, data.serviceIds, data.issueDate);
  const billingMonth = monthly?.billingMonth ?? services[0].date.slice(0, 7);
  requireRule(
    services.every((service) => service.date.slice(0, 7) === billingMonth),
    "Invoices may contain services from only one calendar month.",
  );
  const policy = invoiceTerms(data.issueDate, dealer);
  const taxBps = policy.taxBps ?? dealer.taxBps;
  const totals = invoiceTotals(services, taxBps, monthly ? 5000 : 100);
  const row = await tx.dealerInvoice.create({
    data: {
      dealershipId: dealer.id,
      number,
      issueDate: data.issueDate,
      billingMonth,
      dueDate: addDays(data.issueDate, policy.termsDays),
      autoApproveOnIssueDate: data.issueDate > businessDate(),
      subtotalCents: totals.subtotalCents,
      taxBps,
      taxCents: totals.taxCents,
      totalCents: totals.totalCents,
      notes: data.notes,
      createdBy: actorId,
      snapshot: {
        code: dealer.code,
        name: dealer.name,
        billingAddress: dealer.billingAddress,
        phone: dealer.phone,
        contacts: [
          ...dealer.contacts.map((c) => ({
            name: c.name,
            email: c.email,
            phone: c.phone,
            purpose: c.purpose,
          })),
          ...(dealer.email &&
          !dealer.contacts.some((c) => c.email.toLowerCase() === dealer.email.toLowerCase())
            ? [
                {
                  name: dealer.name,
                  email: dealer.email,
                  phone: dealer.phone,
                  purpose: "Billing",
                },
              ]
            : []),
        ],
        ...(policy.evidence ? { configuration: policy.evidence } : {}),
        termsDays: policy.evidence ? policy.termsDays : dealer.termsDays,
        defaultRateCents: policy.unitCents,
        taxBps,
        termsReference: dealer.termsReference,
        termsAuthorizedBy: dealer.termsAuthorizedBy,
        termsAuthorizedAt: dealer.termsAuthorizedAt.toISOString(),
      },
      lines: {
        create: services.map((s, i) => ({
          serviceId: s.id,
          date: s.date,
          description: invoiceServiceDescription(s.description, s.vehicleVins),
          quantity: s.quantity,
          unitCents: s.unitCents,
          amountCents: totals.amounts[i],
        })),
      },
    },
  });
  await checkDealerCredit(tx, {
    dealershipId: dealer.id,
    totalCents: totals.totalCents,
    excludeInvoiceId: row.id,
    actorId,
    overrideReason: data.creditOverrideReason,
  });
  await tx.dealerService.updateMany({
    where: { id: { in: data.serviceIds } },
    data: { invoiceId: row.id },
  });
  await audit(tx, actorId, "DEALER_INVOICE_DRAFT", row.id, {
    number: row.number,
    serviceIds: data.serviceIds,
    totalCents: row.totalCents,
  });
  return row;
}
export async function reviewInvoice(actorId: string, input: unknown) {
  const data = z
    .object({
      id,
      version,
      decision: z.enum(["APPROVE", "SENT", "VOID"]),
      date: dateString,
      reference: notes,
      reason,
      creditOverrideReason: z.string().trim().max(500).optional(),
    })
    .parse(input);
  return billingPhase4(actorId, reviewers, async (tx) => {
    currentPast(data.date);
    const row = await tx.dealerInvoice.findUnique({
      where: { id: data.id },
      include: { payments: true, lines: true, stripePaymentLink: true },
    });
    requireRule(
      row?.version === data.version && row.state !== "VOIDED" && !row.archivedAt,
      "Invoice changed, is archived, or is voided. Restore it if needed, then refresh and review.",
    );
    requireRule(data.date >= row.issueDate, "Action date cannot precede issue date.");
    if (data.decision === "APPROVE") {
      requireRule(
        row.state === "DRAFT" && row.createdBy !== actorId,
        "A different owner or manager must approve the draft.",
      );
      await checkDealerCredit(tx, {
        dealershipId: row.dealershipId,
        totalCents: row.totalCents,
        excludeInvoiceId: row.id,
        actorId,
        overrideReason: data.creditOverrideReason,
      });
      await assertBillingHistory(
        tx,
        row.lines.map((line) => line.serviceId),
        row.issueDate,
        row.id,
      );
      await tx.dealerInvoice.update({
        where: { id: row.id },
        data: {
          state: "APPROVED",
          approvedBy: actorId,
          approvedAt: new Date(),
          version: { increment: 1 },
        },
      });
    } else if (data.decision === "SENT") {
      requireRule(
        row.state === "APPROVED" && data.reference.length > 0,
        "Record a delivery reference for an approved invoice.",
      );
      requireRule(
        row.payments.every((p) => p.date >= data.date),
        "Delivery date cannot be after an already recorded payment. Review the source dates.",
      );
      await tx.dealerInvoice.update({
        where: { id: row.id },
        data: {
          state: "SENT",
          sentDate: data.date,
          deliveryReference: data.reference,
          version: { increment: 1 },
        },
      });
    } else {
      requireRule(
        sumCents(row.payments.map((p) => p.amountCents)) === 0,
        "Reverse all payments before voiding an invoice.",
      );
      requireRule(
        row.stripePaymentLink?.state !== "PAID",
        "Stripe reports a payment. Check Stripe status before voiding this invoice.",
      );
      const pendingEmail = await tx.dealerInvoiceEmailResend.findFirst({
        where: { invoiceId: row.id, state: { in: ["PREPARING", "UNCERTAIN"] } },
      });
      requireRule(!pendingEmail, "Resolve the pending invoice email before voiding this invoice.");
      // Void today; retain historical balances and all original snapshots/lines.
      requireRule(data.date === businessDate(), "Void using today's business date.");
      if (row.stripePaymentLink) await closeInvoicePaymentLink(tx, row.id);
      await tx.dealerInvoice.update({
        where: { id: row.id },
        data: {
          state: "VOIDED",
          stripePaymentToken: null,
          voidDate: data.date,
          voidReason: data.reason,
          version: { increment: 1 },
        },
      });
      await tx.dealerService.updateMany({
        where: { invoiceId: row.id },
        data: { invoiceId: null },
      });
    }
    await audit(tx, actorId, `DEALER_INVOICE_${data.decision}`, row.id, data);
  });
}
export async function updateDraftInvoiceIssueDate(actorId: string, input: unknown) {
  const data = z.object({ id, version, issueDate: dateString }).parse(input);
  return billingPhase4(actorId, financeRoles, async (tx) => {
    const row = await tx.dealerInvoice.findUnique({
      where: { id: data.id },
      include: { lines: true, payments: true, stripePaymentLink: true },
    });
    requireRule(
      row?.version === data.version && row.state === "DRAFT" && !row.archivedAt && !row.voidDate,
      "Only an active draft can have its issue date changed. Refresh and review the invoice.",
    );
    requireRule(
      !row.payments.length,
      "An invoice with recorded payments cannot change issue date.",
    );
    requireRule(
      !row.stripePaymentLink || ["VOID", "FAILED"].includes(row.stripePaymentLink.state),
      "Cancel the online payment link before changing the issue date.",
    );
    requireRule(
      isInvoiceNumberForYear(row.number, data.issueDate.slice(0, 4)),
      "The issue date must stay in the invoice number's year.",
    );
    const latestServiceDate = row.lines.reduce(
      (latest, line) => (line.date > latest ? line.date : latest),
      "",
    );
    requireRule(
      data.issueDate >= latestServiceDate,
      "The issue date cannot be before an included service date.",
    );
    if (data.issueDate === row.issueDate) return row;
    await assertBillingHistory(
      tx,
      row.lines.map((line) => line.serviceId),
      data.issueDate,
      row.id,
    );
    const storedOffset = (row.snapshot as {
      configuration?: { issueOffsetDays?: number };
    } | null)?.configuration?.issueOffsetDays;
    const dueDate = addDays(data.issueDate, storedOffset ?? INVOICE_DUE_DAYS_AFTER_ISSUE);
    const updated = await tx.dealerInvoice.update({
      where: { id: row.id },
      data: {
        issueDate: data.issueDate,
        dueDate,
        autoApproveOnIssueDate: row.autoApproveOnIssueDate || data.issueDate > businessDate(),
        stripePaymentToken: null,
        version: { increment: 1 },
      },
    });
    await audit(tx, actorId, "DEALER_INVOICE_ISSUE_DATE_UPDATED", row.id, {
      number: row.number,
      previousIssueDate: row.issueDate,
      issueDate: data.issueDate,
      previousDueDate: row.dueDate,
      dueDate,
    });
    return updated;
  });
}

/** Return a sent invoice to draft only after all old collection links are safely closed. */
export async function returnSentInvoiceToDraft(actorId: string, input: unknown) {
  const data = z.object({ id, version }).parse(input);
  return billingPhase4(actorId, financeRoles, async (tx) => {
    const row = await tx.dealerInvoice.findUnique({
      where: { id: data.id },
      include: { payments: true, stripePaymentLink: true },
    });
    requireRule(
      row?.version === data.version && row.state === "SENT" && !row.archivedAt,
      "Only an active sent invoice can be returned to draft. Refresh and review the invoice.",
    );
    requireRule(
      row.payments.length === 0,
      "An invoice with recorded payments cannot be returned to draft.",
    );
    requireRule(
      !row.stripePaymentLink || ["VOID", "FAILED"].includes(row.stripePaymentLink.state),
      row.stripePaymentLink?.state === "REVIEW"
        ? "Resolve the Stripe payment review before returning this invoice to draft."
        : "Cancel the online payment link first, then return this invoice to draft.",
    );
    const unresolvedResend = await tx.dealerInvoiceEmailResend.findFirst({
      where: { invoiceId: row.id, state: { in: ["PREPARING", "UNCERTAIN"] } },
    });
    requireRule(
      !unresolvedResend,
      "Resolve the pending invoice email before returning this invoice to draft.",
    );
    const updated = await tx.dealerInvoice.update({
      where: { id: row.id },
      data: {
        state: "DRAFT",
        stripePaymentToken: null,
        version: { increment: 1 },
      },
    });
    await audit(tx, actorId, "DEALER_INVOICE_RETURNED_TO_DRAFT", row.id, {
      number: row.number,
      previousSentDate: row.sentDate,
      previousDeliveryReference: row.deliveryReference,
    });
    return updated;
  });
}
/** Explicit test-send authorization permits real payment without claiming dealer delivery. */
export async function authorizeInvoicePaymentBeforeSend(
  actorId: string,
  invoiceId: string,
  approvedReceiptOnly = false,
) {
  const key = id.parse(invoiceId);
  return billingPhase4(actorId, financeRoles, async (tx) => {
    const row = await tx.dealerInvoice.findUnique({
      where: { id: key },
      include: { lines: true },
    });
    requireRule(
      row && !row.archivedAt && row.state !== "VOIDED",
      "Only an active invoice can be authorized for payment.",
    );
    currentPast(row.issueDate);
    if (approvedReceiptOnly) {
      requireRule(
        row.state === "APPROVED" && row.approvedAt,
        "Only an approved invoice with a manual receipt can receive this replacement link.",
      );
      const payments = await tx.dealerPayment.findMany({
        where: { invoiceId: row.id },
        select: { amountCents: true, method: true },
      });
      requireRule(
        payments.some((payment) => payment.method) &&
          sumCents(payments.map(({ amountCents }) => amountCents)) < row.totalCents,
        "Only an approved invoice with a manual receipt and an unpaid balance can receive this replacement link.",
      );
    }
    if (row.state === "SENT" || row.paymentAuthorizedBeforeSend) return row;
    if (row.state === "DRAFT")
      await checkDealerCredit(tx, {
        dealershipId: row.dealershipId,
        totalCents: row.totalCents,
        excludeInvoiceId: row.id,
      });
    await assertBillingHistory(
      tx,
      row.lines.map((line) => line.serviceId),
      row.issueDate,
      row.id,
    );
    const authorized = await tx.dealerInvoice.update({
      where: { id: row.id },
      data: {
        state: "APPROVED",
        approvedBy: row.approvedBy ?? actorId,
        approvedAt: row.approvedAt ?? new Date(),
        paymentAuthorizedBeforeSend: true,
        version: { increment: 1 },
      },
    });
    await audit(tx, actorId, "DEALER_INVOICE_PAYMENT_AUTHORIZED_BEFORE_SEND", row.id, {
      number: row.number,
    });
    return authorized;
  });
}

/** Keep the exact wording available if Gmail confirms delivery on a later retry. */
export async function stageInvoiceEmailContent(actorId: string, key: string, input: unknown) {
  const invoiceId = id.parse(key);
  const emailContent = invoiceEmailContentSchema.parse(input);
  return billingPhase4(actorId, reviewers, async (tx) => {
    const invoice = await tx.dealerInvoice.findUnique({
      where: { id: invoiceId },
      select: {
        state: true,
        archivedAt: true,
        sentDate: true,
        deliveryReference: true,
        dealershipId: true,
        totalCents: true,
      },
    });
    requireRule(
      invoice &&
        (invoice.state === "DRAFT" || invoice.state === "APPROVED") &&
        !invoice.archivedAt &&
        !(invoice.sentDate && invoice.deliveryReference),
      "Invoice changed or is no longer available to send. Refresh before sending.",
    );
    if (invoice.state === "DRAFT")
      await checkDealerCredit(tx, {
        dealershipId: invoice.dealershipId,
        totalCents: invoice.totalCents,
        excludeInvoiceId: invoiceId,
      });
    const requestId = randomUUID();
    await audit(tx, actorId, "DEALER_INVOICE_EMAIL_PREPARED", invoiceId, {
      requestId,
      emailContent,
    });
    return requestId;
  });
}

/** A confirmed Gmail send also approves an otherwise-unapproved draft. */
export async function recordGmailInvoiceSent(actorId: string, input: unknown) {
  const data = z
    .object({
      id,
      version,
      date: dateString,
      reference: label,
      emailRequestId: z.uuid().optional(),
    })
    .parse(input);
  return billingPhase4(actorId, reviewers, async (tx) => {
    currentPast(data.date);
    const row = await tx.dealerInvoice.findUnique({
      where: { id: data.id },
      include: { payments: true, lines: true, stripePaymentLink: true },
    });
    if (row?.state === "SENT" && row.deliveryReference === data.reference) return row;
    requireRule(
      row?.version === data.version &&
        (row.state === "DRAFT" || row.state === "APPROVED") &&
        !row.archivedAt,
      "Invoice changed, is archived, or is no longer available to send. Restore it if needed, then refresh.",
    );
    requireRule(data.date >= row.issueDate, "Send date cannot precede the invoice date.");
    requireRule(
      row.payments.every((payment) => payment.date >= row.issueDate),
      "A payment is dated before the invoice date. Review the invoice history before sending.",
    );
    if (row.state === "DRAFT")
      await assertBillingHistory(
        tx,
        row.lines.map((line) => line.serviceId),
        row.issueDate,
        row.id,
      );
    const prepared = data.emailRequestId
      ? await tx.auditLog.findFirst({
          where: {
            entityId: row.id,
            action: "DEALER_INVOICE_EMAIL_PREPARED",
            details: { path: ["requestId"], equals: data.emailRequestId },
          },
          select: { details: true },
        })
      : null;
    const emailContent = savedInvoiceEmailContent(prepared?.details);
    const sent = await tx.dealerInvoice.update({
      where: { id: row.id },
      data: {
        state: "SENT",
        approvedBy: row.approvedBy ?? actorId,
        approvedAt: row.approvedAt ?? new Date(),
        sentDate: data.date,
        deliveryReference: data.reference,
        version: { increment: 1 },
      },
    });
    await audit(tx, actorId, "DEALER_INVOICE_SENT", row.id, {
      date: data.date,
      reference: data.reference,
      issuedWithSend: row.state === "DRAFT",
      ...(emailContent ? { emailContent } : {}),
    });
    return sent;
  });
}

const invoiceResendInput = z.object({
  invoiceId: id,
  requestId: z.uuid(),
  recipient: z.string().trim().min(1).max(6000).transform(normalizeInvoiceRecipients),
  emailContent: invoiceEmailContentSchema.optional(),
});

/** Atomically reserve one deliberate resend or return a prior uncertain attempt for reconciliation. */
export async function beginInvoiceResend(actorId: string, input: unknown) {
  const data = invoiceResendInput.parse(input);
  return billingPhase4(actorId, financeRoles, async (tx) => {
    const invoice = await tx.dealerInvoice.findUnique({
      where: { id: data.invoiceId },
      include: { payments: true, stripePaymentLink: true },
    });
    const isSentInvoice = invoice?.state === "SENT" && invoice.approvedAt && !invoice.archivedAt;
    const isReturnedDraft =
      (invoice?.state === "DRAFT" || invoice?.state === "APPROVED") &&
      invoice.approvedAt &&
      invoice.sentDate &&
      invoice.deliveryReference &&
      !invoice.archivedAt &&
      invoice.payments.length === 0 &&
      (!invoice.stripePaymentLink || ["VOID", "FAILED"].includes(invoice.stripePaymentLink.state));
    requireRule(
      isSentInvoice || isReturnedDraft,
      "Only an active sent invoice or a payment-cleared draft returned from sent status can be sent again.",
    );
    const existing = await tx.dealerInvoiceEmailResend.findUnique({
      where: { requestId: data.requestId },
    });
    if (existing) {
      requireRule(
        existing.invoiceId === data.invoiceId && existing.recipient === data.recipient,
        "This resend confirmation does not match the saved request.",
      );
      if (existing.state === "SENT") return { status: "SENT" as const, attempt: existing };
      if (existing.state === "PREPARING" || existing.state === "UNCERTAIN")
        return { status: "RECONCILE" as const, attempt: existing };
      const otherPending = await tx.dealerInvoiceEmailResend.findFirst({
        where: {
          invoiceId: data.invoiceId,
          id: { not: existing.id },
          state: { in: ["PREPARING", "UNCERTAIN"] },
        },
      });
      if (otherPending) return { status: "RECONCILE" as const, attempt: otherPending };
      const attempt = await tx.dealerInvoiceEmailResend.update({
        where: { id: existing.id },
        data: { state: "PREPARING", createdBy: actorId },
      });
      await audit(tx, actorId, "DEALER_INVOICE_RESEND_RETRY", data.invoiceId, {
        attemptId: attempt.id,
        requestId: data.requestId,
        ...(data.emailContent ? { emailContent: data.emailContent } : {}),
      });
      return { status: "READY" as const, attempt };
    }
    const unresolved = await tx.dealerInvoiceEmailResend.findFirst({
      where: { invoiceId: data.invoiceId, state: { in: ["PREPARING", "UNCERTAIN"] } },
      orderBy: { createdAt: "desc" },
    });
    if (unresolved) return { status: "RECONCILE" as const, attempt: unresolved };
    const attempt = await tx.dealerInvoiceEmailResend.create({
      data: {
        invoiceId: data.invoiceId,
        requestId: data.requestId,
        recipient: data.recipient,
        createdBy: actorId,
      },
    });
    await audit(tx, actorId, "DEALER_INVOICE_RESEND_STARTED", data.invoiceId, {
      attemptId: attempt.id,
      recipient: data.recipient,
      ...(data.emailContent ? { emailContent: data.emailContent } : {}),
    });
    return { status: "READY" as const, attempt };
  });
}

export async function invoiceResendAttempt(actorId: string, attemptId: string) {
  const key = id.parse(attemptId);
  return billingRead(actorId, financeRoles, (tx) =>
    tx.dealerInvoiceEmailResend.findUnique({ where: { id: key } }),
  );
}

export async function finishInvoiceResend(actorId: string, input: unknown) {
  const data = z.object({ requestId: z.uuid(), gmailMessageId: label }).parse(input);
  return billingPhase4(actorId, financeRoles, async (tx) => {
    const attempt = await tx.dealerInvoiceEmailResend.findUnique({
      where: { requestId: data.requestId },
      include: { invoice: { include: { payments: true } } },
    });
    requireRule(attempt, "Invoice resend request not found.");
    if (attempt.state === "SENT") {
      requireRule(attempt.gmailMessageId === data.gmailMessageId, "Resend status already differs.");
      return attempt;
    }
    requireRule(
      attempt.state === "PREPARING" || attempt.state === "UNCERTAIN",
      "This resend request is no longer active.",
    );
    const updated = await tx.dealerInvoiceEmailResend.update({
      where: { id: attempt.id },
      data: { state: "SENT", gmailMessageId: data.gmailMessageId, sentAt: new Date() },
    });
    if (
      (attempt.invoice.state === "DRAFT" || attempt.invoice.state === "APPROVED") &&
      attempt.invoice.sentDate &&
      attempt.invoice.deliveryReference
    ) {
      requireRule(
        attempt.invoice.payments.length === 0,
        "A payment was received while this invoice was being sent. Review it before changing status.",
      );
      const date = businessDate();
      const reference = `GMAIL:${data.gmailMessageId}`;
      const sent = await tx.dealerInvoice.updateMany({
        where: {
          id: attempt.invoiceId,
          version: attempt.invoice.version,
          state: attempt.invoice.state,
        },
        data: {
          state: "SENT",
          approvedBy: attempt.invoice.approvedBy ?? actorId,
          approvedAt: attempt.invoice.approvedAt ?? new Date(),
          sentDate: date,
          deliveryReference: reference,
          version: { increment: 1 },
        },
      });
      requireRule(sent.count === 1, "The invoice changed while the email was being recorded.");
      await audit(tx, actorId, "DEALER_INVOICE_SENT", attempt.invoiceId, {
        date,
        reference,
        reissuedFromDraft: true,
      });
    }
    // Reconciliation uses the wording saved for the exact attempt, not whatever
    // happens to be in a later form submission.
    const reserved = await tx.auditLog.findFirst({
      where: {
        entityId: attempt.invoiceId,
        action: { in: ["DEALER_INVOICE_RESEND_STARTED", "DEALER_INVOICE_RESEND_RETRY"] },
        details: { path: ["attemptId"], equals: attempt.id },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { details: true },
    });
    const emailContent = savedInvoiceEmailContent(reserved?.details);
    await audit(tx, actorId, "DEALER_INVOICE_RESEND_SENT", attempt.invoiceId, {
      attemptId: attempt.id,
      gmailMessageId: data.gmailMessageId,
      recipient: attempt.recipient,
      ...(emailContent ? { emailContent } : {}),
    });
    return updated;
  });
}

export async function updateInvoiceResendFailure(
  actorId: string,
  requestId: string,
  state: "UNCERTAIN" | "FAILED",
) {
  const key = z.uuid().parse(requestId);
  return billingPhase4(actorId, financeRoles, async (tx) => {
    const attempt = await tx.dealerInvoiceEmailResend.findUnique({ where: { requestId: key } });
    requireRule(attempt, "Invoice resend request not found.");
    if (attempt.state === "SENT") return attempt;
    const updated = await tx.dealerInvoiceEmailResend.update({
      where: { id: attempt.id },
      data: { state },
    });
    await audit(
      tx,
      actorId,
      state === "UNCERTAIN" ? "DEALER_INVOICE_RESEND_UNCERTAIN" : "DEALER_INVOICE_RESEND_FAILED",
      attempt.invoiceId,
      { attemptId: attempt.id },
    );
    return updated;
  });
}

/** Only after the manager has checked Gmail Sent may an uncertain resend be released. */
export async function resolveInvoiceResendNotSent(actorId: string, input: unknown) {
  const data = z.object({ id, confirmNoEmail: z.literal("true") }).parse(input);
  return billingPhase4(actorId, ["OWNER", "ADMIN"], async (tx) => {
    const attempt = await tx.dealerInvoiceEmailResend.findUnique({ where: { id: data.id } });
    requireRule(
      attempt && (attempt.state === "UNCERTAIN" || attempt.state === "PREPARING"),
      "Only an unresolved resend can be released. Refresh and check its status.",
    );
    requireRule(
      attempt.updatedAt.getTime() < Date.now() - 90_000,
      "This resend may still be running. Wait 90 seconds, then check Gmail Sent again.",
    );
    await tx.dealerInvoiceEmailResend.update({
      where: { id: attempt.id },
      data: { state: "FAILED" },
    });
    await audit(tx, actorId, "DEALER_INVOICE_RESEND_RELEASED", attempt.invoiceId, {
      attemptId: attempt.id,
      reason: "Owner/manager confirmed after checking Gmail Sent that no resend was sent.",
    });
  });
}

export async function setInvoiceArchived(actorId: string, input: unknown) {
  const data = z.object({ id, version, archived: z.boolean() }).parse(input);
  return billingPhase4(actorId, financeRoles, async (tx) => {
    const row = await tx.dealerInvoice.findUnique({
      where: { id: data.id },
      include: { stripePaymentLink: true },
    });
    requireRule(row?.version === data.version, "Invoice changed. Refresh and review it.");
    if (Boolean(row.archivedAt) === data.archived) return row;
    if (data.archived && row.stripePaymentLink) await closeInvoicePaymentLink(tx, row.id);
    const updated = await tx.dealerInvoice.update({
      where: { id: row.id },
      data: {
        archivedAt: data.archived ? new Date() : null,
        version: { increment: 1 },
      },
    });
    await audit(
      tx,
      actorId,
      data.archived ? "DEALER_INVOICE_ARCHIVED" : "DEALER_INVOICE_RESTORED",
      row.id,
      { number: row.number },
    );
    return updated;
  });
}

export async function deleteDraftInvoice(actorId: string, input: unknown) {
  const data = z.object({ id, version }).parse(input);
  return billingPhase4(actorId, financeRoles, async (tx) => {
    const row = await tx.dealerInvoice.findUnique({
      where: { id: data.id },
      include: { payments: true, lines: true, stripePaymentLink: true },
    });
    requireRule(
      row &&
        row.version === data.version &&
        row.state === "DRAFT" &&
        !row.approvedAt &&
        !row.sentDate &&
        !row.deliveryReference &&
        row.payments.length === 0,
      "Only an unsent draft with no payments can be deleted. Refresh and review the invoice.",
    );
    if (row.stripePaymentLink) await closeInvoicePaymentLink(tx, row.id);
    await audit(tx, actorId, "DEALER_INVOICE_DELETED", row.id, {
      number: row.number,
      dealershipId: row.dealershipId,
      totalCents: row.totalCents,
      serviceIds: row.lines.map((line) => line.serviceId),
    });
    await tx.dealerService.updateMany({
      where: { invoiceId: row.id },
      data: { invoiceId: null },
    });
    await tx.dealerInvoiceLine.deleteMany({ where: { invoiceId: row.id } });
    if (row.stripePaymentLink)
      await tx.dealerInvoicePaymentLink.delete({ where: { invoiceId: row.id } });
    await tx.dealerInvoice.delete({ where: { id: row.id } });
  });
}

async function receiptInvoice(
  tx: Tx,
  data: { invoiceId: string; date: string; amountCents: number },
) {
  currentPast(data.date);
  const row = await tx.dealerInvoice.findUnique({
    where: { id: data.invoiceId },
    include: { payments: true, stripePaymentLink: true },
  });
  requireRule(
    row && row.approvedAt && !row.archivedAt && ["APPROVED", "SENT"].includes(row.state),
    "Choose an approved, active invoice.",
  );
  requireRule(
    data.date >= row.issueDate && (!row.sentDate || data.date >= row.sentDate),
    "Payment cannot precede issue/delivery date.",
  );
  requireRule(
    row.payments.every((payment) => data.date >= payment.date),
    "Use a date on or after the latest payment/reversal.",
  );
  requireRule(
    data.amountCents <= row.totalCents - sumCents(row.payments.map((p) => p.amountCents)),
    "Payment exceeds the outstanding invoice.",
  );
  return row;
}

async function createReplacementLinkForRemainingBalance(
  actorId: string,
  invoiceId: string,
  remainingCents: number,
) {
  if (remainingCents <= 0)
    return { replacementLinkReady: false, replacementLinkFailed: false };
  try {
    await createInvoicePaymentLink(actorId, invoiceId);
    return { replacementLinkReady: true, replacementLinkFailed: false };
  } catch {
    const currentBalance = await readAsActor(actorId, financeRoles, async (tx) => {
      const invoice = await tx.dealerInvoice.findUnique({
        where: { id: invoiceId },
        include: { payments: true },
      });
      return invoice
        ? invoice.totalCents - sumCents(invoice.payments.map(({ amountCents }) => amountCents))
        : 0;
    }).catch(() => remainingCents);
    if (currentBalance <= 0)
      return { replacementLinkReady: false, replacementLinkFailed: false };
    return { replacementLinkReady: false, replacementLinkFailed: true };
  }
}

export async function recordDealerPayment(actorId: string, input: unknown) {
  const data = z
    .object({
      invoiceId: id,
      amountCents: positiveCents,
      date: dateString,
      reference: label,
      evidence: reason,
    })
    .parse(input);
  const recorded = await billingPhase4(actorId, financeRoles, async (tx) => {
    const row = await receiptInvoice(tx, data);
    await uniqueReceiptReference(tx, data.reference);
    if (row.stripePaymentLink) await closeInvoicePaymentLink(tx, row.id);
    const payment = await tx.dealerPayment.create({ data: { ...data, createdBy: actorId } });
    const remainingCents =
      row.totalCents -
      sumCents([...row.payments.map(({ amountCents }) => amountCents), payment.amountCents]);
    await tx.dealerInvoice.update({
      where: { id: row.id },
      data: { stripePaymentToken: null, version: { increment: 1 } },
    });
    await audit(tx, actorId, "DEALER_PAYMENT", payment.id, data);
    return { payment, remainingCents };
  });
  await createReplacementLinkForRemainingBalance(actorId, data.invoiceId, recorded.remainingCents);
  return recorded.payment;
}

const dollars = z
  .string()
  .trim()
  .regex(/^\d{1,8}(?:\.\d{1,2})?$/, "Enter the amount in dollars and cents.")
  .transform((value) => {
    const [whole, fraction = ""] = value.split(".");
    return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  })
  .pipe(z.number().int().positive().max(2000000000));

export async function recordManualDealerPayment(actorId: string, input: unknown) {
  const { requestId, amount, note, payerReference, ...entry } = z
    .object({
      invoiceId: id,
      requestId: z.uuid(),
      method: z.enum(["CHECK", "CASH"]),
      amount: dollars,
      date: dateString,
      payerReference: z
        .string()
        .trim()
        .max(120)
        .default("")
        .transform((value) => value || null),
      note: z.string().trim().max(500).default(""),
    })
    .parse(input);
  const data = {
    ...entry,
    amountCents: amount,
    reference: `MANUAL:${requestId}`,
    payerReference,
    evidence: note,
  };
  const recorded = await billingPhase4(actorId, financeRoles, async (tx) => {
    const prior = await tx.dealerPayment.findFirst({ where: { reference: data.reference } });
    if (prior) {
      requireRule(
        prior.invoiceId === data.invoiceId &&
          prior.amountCents === data.amountCents &&
          prior.date === data.date &&
          prior.method === data.method &&
          prior.payerReference === payerReference &&
          prior.evidence === data.evidence &&
          prior.createdBy === actorId,
        "This payment form was already used. Refresh the invoice to enter a new payment.",
      );
      const invoice = await tx.dealerInvoice.findUniqueOrThrow({
        where: { id: entry.invoiceId },
        include: { payments: true, stripePaymentLink: true },
      });
      return {
        payment: prior,
        retry: true,
        retirement: null,
        needsReview: invoice.stripePaymentLink?.state === "REVIEW",
        remainingCents:
          invoice.totalCents - sumCents(invoice.payments.map(({ amountCents }) => amountCents)),
      };
    }
    const invoice = await receiptInvoice(tx, data);
    if (entry.method === "CHECK" && payerReference)
      requireRule(
        !(await tx.dealerPayment.findFirst({
          where: {
            invoiceId: invoice.id,
            method: "CHECK",
            payerReference: { equals: payerReference, mode: "insensitive" },
            reversal: null,
          },
          select: { id: true },
        })),
        "This check number is already recorded on the invoice.",
      );
    await uniqueReceiptReference(tx, data.reference);
    const payment = await tx.dealerPayment.create({ data: { ...data, createdBy: actorId } });
    const retirement = await queueBalanceLinkRetirement(tx, invoice.id);
    await tx.dealerInvoice.update({
      where: { id: invoice.id },
      data: { stripePaymentToken: null, version: { increment: 1 } },
    });
    await audit(tx, actorId, "DEALER_PAYMENT", payment.id, data);
    return {
      payment,
      retry: false,
      retirement,
      needsReview: !!retirement,
      remainingCents:
        invoice.totalCents -
        sumCents([...invoice.payments.map(({ amountCents }) => amountCents), payment.amountCents]),
    };
  });
  // A membership operation runs inside the enclosing transaction. Never run
  // provider side effects, including replacement links, from that transaction.
  if (currentOperation()) {
    requireRule(!recorded.retirement, "Review existing payment links before recording a payment.");
    return { ...recorded, replacementLinkReady: false, replacementLinkFailed: false };
  }
  const needsReview = recorded.retirement?.retryable
    ? await finishBalanceLinkRetirement(
        actorId,
        entry.invoiceId,
        recorded.retirement.requestId,
      ).catch(() => true)
    : recorded.needsReview;
  const replacement =
    !needsReview && recorded.remainingCents > 0
      ? await createReplacementLinkForRemainingBalance(
          actorId,
          entry.invoiceId,
          recorded.remainingCents,
        )
      : { replacementLinkReady: false, replacementLinkFailed: false };
  return {
    payment: recorded.payment,
    retry: recorded.retry,
    needsReview,
    remainingCents: recorded.remainingCents,
    ...replacement,
  };
}
export async function reverseDealerPayment(actorId: string, input: unknown) {
  const data = z.object({ id, date: dateString, reference: label, evidence: reason }).parse(input);
  return billingPhase4(actorId, reviewers, async (tx) => {
    currentPast(data.date);
    const payment = await tx.dealerPayment.findUnique({
      where: { id: data.id },
      include: {
        reversal: true,
        invoice: { include: { payments: true, stripePaymentLink: true } },
      },
    });
    requireRule(
      payment && payment.amountCents > 0 && !payment.reversal && payment.invoice.state !== "VOIDED",
      "Choose an unreversed payment on an active invoice.",
    );
    requireRule(
      !payment.stripeInvoiceId,
      "Refund this Stripe payment in Stripe before recording a reversal.",
    );
    requireRule(
      payment.invoice.payments.every((p) => p.date <= data.date),
      "Reverse on or after the latest payment date.",
    );
    await uniqueReceiptReference(tx, data.reference);
    if (payment.invoice.stripePaymentLink && !payment.invoice.stripePaymentLink.retireRequested)
      await closeInvoicePaymentLink(tx, payment.invoiceId);
    const row = await tx.dealerPayment.create({
      data: {
        invoiceId: payment.invoiceId,
        amountCents: -payment.amountCents,
        date: data.date,
        reference: data.reference,
        evidence: data.evidence,
        createdBy: actorId,
        reversesId: payment.id,
      },
    });
    await tx.dealerInvoice.update({
      where: { id: payment.invoiceId },
      data: { stripePaymentToken: null, version: { increment: 1 } },
    });
    await audit(tx, actorId, "DEALER_PAYMENT_REVERSED", row.id, data);
    return row;
  });
}
export async function recordEntry(actorId: string, input: unknown) {
  const data = z
    .object({
      direction: z.enum(["REVENUE", "EXPENSE"]),
      basis: z.enum(["MANUAL", "ESTIMATE"]),
      category: z.enum(categories),
      amountCents: positiveCents,
      date: dateString,
      reference: label,
      description: label,
      evidence: reason,
      separateRecord: z.literal(true),
    })
    .parse(input);
  return phase4(actorId, financeRoles, async (tx) => {
    currentPast(data.date);
    await uniqueReceiptReference(tx, data.reference);
    const entry = {
      direction: data.direction,
      basis: data.basis,
      category: data.category,
      amountCents: data.amountCents,
      date: data.date,
      reference: data.reference,
      description: data.description,
      evidence: data.evidence,
    };
    const row = await tx.financeEntry.create({ data: { ...entry, createdBy: actorId } });
    await audit(tx, actorId, "FINANCE_ENTRY", row.id, data);
    return row;
  });
}
export async function reviewEntry(actorId: string, input: unknown) {
  const data = z.object({ id, version, decision: z.enum(["VERIFY", "VOID"]), reason }).parse(input);
  return phase4(actorId, reviewers, async (tx) => {
    const row = await tx.financeEntry.findUnique({ where: { id: data.id } });
    requireRule(
      row?.version === data.version && !row.voidDate,
      "Entry changed or is voided. Refresh and review it.",
    );
    if (data.decision === "VERIFY") {
      requireRule(
        row.basis === "MANUAL" && !row.verifiedAt && row.createdBy !== actorId,
        "A different owner or manager may verify a manual entry against evidence. Estimates cannot be verified.",
      );
      await tx.financeEntry.update({
        where: { id: row.id },
        data: { verifiedAt: new Date(), verifiedBy: actorId, version: { increment: 1 } },
      });
    } else
      await tx.financeEntry.update({
        where: { id: row.id },
        data: { voidDate: businessDate(), voidReason: data.reason, version: { increment: 1 } },
      });
    await audit(tx, actorId, `FINANCE_ENTRY_${data.decision}`, row.id, data);
  });
}
export async function dealerOverview(
  actorId: string,
  query = "",
  scope: "active" | "all" | "archived" = "active",
  page = 1,
) {
  const search = z.string().max(160).parse(query);
  return billingRead(actorId, financeRoles, async (tx) => {
    const asOf = businessDate();
    const where: Prisma.DealershipWhereInput = {
      ...(scope === "all" ? {} : { active: scope === "active" }),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: "insensitive" } },
              { phone: { contains: search, mode: "insensitive" } },
              { email: { contains: search, mode: "insensitive" } },
              {
                contacts: {
                  some: {
                    active: true,
                    OR: [
                      { name: { contains: search, mode: "insensitive" } },
                      { email: { contains: search, mode: "insensitive" } },
                      { phone: { contains: search, mode: "insensitive" } },
                    ],
                  },
                },
              },
            ],
          }
        : {}),
    };
    const total = await tx.dealership.count({ where });
    const pagination = billingPagination(total, billingFilters.parse({ page }).page);
    const dealers = await tx.dealership.findMany({
      where,
      orderBy: { name: "asc" },
      take: pagination.pageSize,
      skip: (pagination.page - 1) * pagination.pageSize,
      include: {
        contacts: { where: { active: true }, orderBy: { createdAt: "asc" } },
        invoices: {
          orderBy: { createdAt: "desc" },
          take: 1,
          include: { payments: { where: { date: { lte: asOf } } } },
        },
      },
    });
    const balances = await dealerOutstandingBalances(
      tx,
      dealers.map((dealer) => dealer.id),
      asOf,
    );
    return {
      pagination,
      dealers: dealers.map((dealer) => {
        const latest = dealer.invoices[0];
        const summary = latest
          ? receivable(
              { ...latest, state: latest.approvedAt ? latest.state : "DRAFT" },
              latest.payments,
              asOf,
            )
          : null;
        return {
          id: dealer.id,
          name: dealer.name,
          active: dealer.active,
          phone: dealer.phone,
          email: dealer.email,
          contacts: dealer.contacts,
          outstandingCents: balances.get(dealer.id) ?? 0,
          latestInvoice: latest
            ? {
                id: latest.id,
                number: latest.number,
                status: summary!.status,
                totalCents: latest.totalCents,
              }
            : null,
        };
      }),
      demo: (await tx.employee.count({ where: { demo: true } })) > 0,
    };
  });
}

async function dealerOutstandingBalances(tx: Tx, dealershipIds: string[], asOf: string) {
  const balances = new Map(dealershipIds.map((dealerId) => [dealerId, 0]));
  if (!dealershipIds.length) return balances;
  const invoices = await tx.dealerInvoice.findMany({
    where: {
      dealershipId: { in: dealershipIds },
      OR: [{ voidDate: null }, { voidDate: { gt: asOf } }],
    },
    select: {
      dealershipId: true,
      state: true,
      totalCents: true,
      dueDate: true,
      issueDate: true,
      voidDate: true,
      payments: {
        where: { date: { lte: asOf } },
        select: { amountCents: true, date: true },
      },
    },
  });
  for (const invoice of invoices) {
    const balanceCents = invoiceBalanceForDisplay(invoice, invoice.payments, asOf);
    if (balanceCents > 0)
      balances.set(invoice.dealershipId, (balances.get(invoice.dealershipId) ?? 0) + balanceCents);
  }
  return balances;
}

export async function dealerDetail(actorId: string, key: string) {
  return billingRead(actorId, financeRoles, async (tx) => {
    const dealerId = id.parse(key);
    const [unbilledRows, dealer, allUnbilled] = await Promise.all([
      tx.dealerService.findMany({
        where: { dealershipId: dealerId, invoiceId: null, voidDate: null },
        orderBy: [{ date: "asc" }, { id: "asc" }],
        take: 100,
      }),
      tx.dealership.findUnique({
        where: { id: id.parse(key) },
        include: {
          contacts: { orderBy: { createdAt: "asc" } },
          services: {
            orderBy: [{ date: "desc" }, { id: "asc" }],
            take: 100,
            include: { invoice: { select: { id: true, number: true } } },
          },
          invoices: { orderBy: { createdAt: "desc" }, take: 100, include: { payments: true } },
          virRecords: {
            orderBy: [{ date: "desc" }, { createdAt: "desc" }],
            take: 100,
            select: {
              id: true,
              date: true,
              certificate: true,
              testNumber: true,
              outcome: true,
              billing: true,
              serviceId: true,
            },
          },
        },
      }),
      tx.dealerService.findMany({
        where: { dealershipId: dealerId, invoiceId: null, voidDate: null },
        select: { quantity: true, unitCents: true },
      }),
    ]);
    const virCounts = unbilledRows.length
      ? await tx.dealerVirRecord.groupBy({
          by: ["serviceId"],
          where: { serviceId: { in: unbilledRows.map((service) => service.id) } },
          _count: { _all: true },
        })
      : [];
    const virCountsByService = new Map(virCounts.map((item) => [item.serviceId, item._count._all]));
    const unbilled = unbilledRows.map((service) => ({
      ...service,
      virReportCount: virCountsByService.get(service.id) ?? 0,
    }));
    const asOf = businessDate();
    const balances = await dealerOutstandingBalances(tx, dealer ? [dealer.id] : [], asOf);
    return {
      unbilled,
      unbilledCount: allUnbilled.length,
      unbilledTotalCents: allUnbilled.reduce(
        (total, service) => total + service.quantity * service.unitCents,
        0,
      ),
      dealer: dealer ? { ...dealer, outstandingCents: balances.get(dealer.id) ?? 0 } : null,
      demo: (await tx.employee.count({ where: { demo: true } })) > 0,
    };
  });
}
export async function invoiceOverview(
  actorId: string,
  query = "",
  scope: "active" | "archived" | "voided" = "active",
  input: BillingFilters = {},
) {
  const search = z.string().max(160).parse(query);
  const filters = billingFilters.parse(input);
  return billingRead(actorId, financeRoles, async (tx) => {
    const conditions: Prisma.DealerInvoiceWhereInput[] = [];
    if (scope === "active") conditions.push({ state: { not: "VOIDED" }, voidDate: null });
    if (scope === "voided")
      conditions.push({ OR: [{ state: "VOIDED" }, { voidDate: { not: null } }] });
    if (search)
      conditions.push({
        OR: [
          { number: { contains: search, mode: "insensitive" } },
          { dealership: { name: { contains: search, mode: "insensitive" } } },
        ],
      });
    const where: Prisma.DealerInvoiceWhereInput = {
      archivedAt: scope === "archived" ? { not: null } : null,
      ...(conditions.length ? { AND: conditions } : {}),
      ...(filters.dealershipId ? { dealershipId: filters.dealershipId } : {}),
      ...(filters.start || filters.end
        ? {
            issueDate: {
              ...(filters.start ? { gte: filters.start } : {}),
              ...(filters.end ? { lte: filters.end } : {}),
            },
          }
        : {}),
      ...(filters.status ? { id: { in: await invoiceStatusIds(tx, filters.status) } } : {}),
    };
    const total = await tx.dealerInvoice.count({ where });
    const pagination = billingPagination(total, filters.page);
    return {
      pagination,
      invoices: await tx.dealerInvoice.findMany({
        where,
        orderBy: [
          { dealership: { name: "asc" } },
          { issueDate: "desc" },
          { createdAt: "desc" },
          { id: "desc" },
        ],
        skip: (pagination.page - 1) * pagination.pageSize,
        take: pagination.pageSize,
        include: { dealership: { select: { name: true } }, payments: true },
      }),
      demo: (await tx.employee.count({ where: { demo: true } })) > 0,
    };
  });
}
export async function paymentOverview(actorId: string, query = "", input: BillingFilters = {}) {
  const search = z.string().max(160).parse(query);
  const filters = billingFilters.parse(input);
  return billingRead(actorId, financeRoles, async (tx) => {
    const where: Prisma.DealerPaymentWhereInput = {
      ...(filters.dealershipId ? { invoice: { dealershipId: filters.dealershipId } } : {}),
      ...(filters.start || filters.end
        ? {
            date: {
              ...(filters.start ? { gte: filters.start } : {}),
              ...(filters.end ? { lte: filters.end } : {}),
            },
          }
        : {}),
      ...(search
        ? {
            OR: [
              { reference: { contains: search, mode: "insensitive" } },
              { payerReference: { contains: search, mode: "insensitive" } },
              { invoice: { number: { contains: search, mode: "insensitive" } } },
              {
                invoice: {
                  dealership: { name: { contains: search, mode: "insensitive" } },
                },
              },
            ],
          }
        : {}),
    };
    const total = await tx.dealerPayment.count({ where });
    const pagination = billingPagination(total, filters.page);
    return {
      pagination,
      payments: await tx.dealerPayment.findMany({
        where,
        orderBy: [{ date: "desc" }, { createdAt: "desc" }, { id: "desc" }],
        skip: (pagination.page - 1) * pagination.pageSize,
        take: pagination.pageSize,
        include: {
          invoice: {
            select: {
              number: true,
              totalCents: true,
              state: true,
              dealership: { select: { name: true } },
              payments: { where: { date: { lte: businessDate() } }, select: { amountCents: true } },
            },
          },
          reversal: true,
        },
      }),
      demo: (await tx.employee.count({ where: { demo: true } })) > 0,
    };
  });
}
function savedInvoiceEmailContent(details: unknown) {
  const result = z.object({ emailContent: invoiceEmailContentSchema }).safeParse(details);
  return result.success ? result.data.emailContent : null;
}
export async function invoiceDetail(actorId: string, key: string, includeEmailContent = false) {
  return billingRead(actorId, financeRoles, async (tx) => {
    const invoice = await tx.dealerInvoice.findUnique({
      where: { id: id.parse(key) },
      include: {
        dealership: {
          select: {
            name: true,
            email: true,
            contacts: {
              where: { active: true },
              orderBy: { createdAt: "asc" },
              select: { name: true, email: true, purpose: true },
            },
          },
        },
        lines: { orderBy: [{ date: "asc" }, { id: "asc" }] },
        payments: { orderBy: { createdAt: "asc" }, include: { reversal: true } },
        stripePaymentLink: true,
        emailResends: { orderBy: { createdAt: "desc" }, take: 1 },
      },
    });
    const history = await tx.auditLog.findMany({
      where: { entityId: key },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        action: true,
        createdAt: true,
        actor: { select: { name: true } },
        ...(includeEmailContent && invoice ? { details: true } : {}),
      },
    });
    let emailContent = null;
    if (includeEmailContent && invoice) {
      for (const entry of history.toReversed()) {
        if (entry.action !== "DEALER_INVOICE_SENT" && entry.action !== "DEALER_INVOICE_RESEND_SENT")
          continue;
        emailContent = savedInvoiceEmailContent(entry.details);
        if (emailContent) break;
      }
    }
    return {
      invoice,
      paymentEnteredBy: Object.fromEntries(
        (includeEmailContent && invoice?.payments.length
          ? await tx.user.findMany({
              where: {
                id: { in: [...new Set(invoice.payments.map((payment) => payment.createdBy))] },
              },
              select: { id: true, name: true },
            })
          : []
        ).map(({ id, name }) => [id, name]),
      ),
      lastEmailContent: emailContent,
      history: history.map(({ id, action, createdAt, actor }) => ({
        id,
        action,
        createdAt,
        actor,
      })),
      demo: (await tx.employee.count({ where: { demo: true } })) > 0,
    };
  });
}
export async function report(tx: Tx, start: string, end: string) {
  await requireEnabledBusinessFeature(tx, "dealershipBilling");
  const invoices = await tx.dealerInvoice.findMany({
    where: { issueDate: { lte: end } },
    include: { dealership: { select: { name: true, code: true } }, payments: true },
    orderBy: { number: "asc" },
  });
  // No pagination before totals: reports/exports include every matching record.
  const aging = invoices
    .map((i) => ({
      ...i,
      ...receivable({ ...i, state: i.approvedAt ? i.state : "DRAFT" }, i.payments, end),
    }))
    .filter((i) => i.recognized && i.remainingCents > 0);
  const dealerPayments = await tx.dealerPayment.findMany({
    where: { date: { gte: start, lte: end } },
    include: { invoice: { select: { number: true } } },
    orderBy: [{ date: "asc" }, { id: "asc" }],
  });
  const entries = await tx.financeEntry.findMany({
    where: { date: { gte: start, lte: end } },
    orderBy: [{ date: "desc" }, { id: "asc" }],
  });
  const active = entries.filter((e) => !e.voidDate || e.voidDate > end);
  const total = (
    direction: "REVENUE" | "EXPENSE",
    basis: "MANUAL" | "ESTIMATE",
    verified: boolean,
  ) =>
    sumCents(
      active
        .filter(
          (e) =>
            e.direction === direction &&
            e.basis === basis &&
            (basis === "ESTIMATE" || !!e.verifiedAt === verified),
        )
        .map((e) => e.amountCents),
    );
  return {
    invoices: invoices.filter((i) => i.issueDate >= start),
    aging,
    dealerPayments,
    entries,
    totals: {
      dealerReceipts: sumCents(dealerPayments.map((p) => p.amountCents)),
      outstanding: sumCents(aging.map((i) => i.remainingCents)),
      billed: sumCents(
        invoices
          .filter((i) => i.issueDate >= start && i.approvedAt && (!i.voidDate || i.voidDate > end))
          .map((i) => i.totalCents),
      ),
      manualRevenue: total("REVENUE", "MANUAL", false),
      verifiedRevenue: total("REVENUE", "MANUAL", true),
      manualExpense: total("EXPENSE", "MANUAL", false),
      verifiedExpense: total("EXPENSE", "MANUAL", true),
      estimatedRevenue: total("REVENUE", "ESTIMATE", false),
      estimatedExpense: total("EXPENSE", "ESTIMATE", false),
    },
  };
}
export async function financeReport(actorId: string, input: unknown) {
  const range = reportRange.parse(input);
  currentPast(range.end);
  return billingRead(actorId, financeRoles, async (tx) => ({
    ...(await report(tx, range.start, range.end)),
    ...range,
    demo: (await tx.employee.count({ where: { demo: true } })) > 0,
  }));
}
export const datasets = [
  "invoices",
  "invoice-lines",
  "dealer-payments",
  "entries",
  "aging",
] as const;
export async function exportFinance(actorId: string, input: unknown) {
  const data = reportRange.and(z.object({ dataset: z.enum(datasets) })).parse(input);
  currentPast(data.end);
  return billingPhase4(actorId, financeRoles, async (tx) => {
    const r = await report(tx, data.start, data.end);
    let rows: (string | number | null)[][];
    if (data.dataset === "invoices")
      rows = [
        [
          "id",
          "number",
          "dealer_code",
          "issue_date",
          "due_date",
          "status_as_of",
          "subtotal_cents",
          "tax_bps",
          "tax_cents",
          "total_cents",
          "paid_cents_as_of",
          "outstanding_cents_as_of",
          "currency",
          "approved_by",
          "delivery_reference",
          "void_date",
          "billing_name_snapshot",
          "billing_address_snapshot",
          "terms_reference_snapshot",
          "billing_month",
        ],
        ...r.invoices.map((i) => {
          const s = receivable(
            { ...i, state: i.approvedAt ? i.state : "DRAFT" },
            i.payments,
            data.end,
          );
          return [
            i.id,
            i.number,
            (i.snapshot as { code: string }).code,
            i.issueDate,
            i.dueDate,
            s.status,
            i.subtotalCents,
            i.taxBps,
            i.taxCents,
            i.totalCents,
            s.paidCents,
            s.remainingCents,
            "USD",
            i.approvedAt && i.autoApproveOnIssueDate && !i.approvedBy
              ? "Automatic on issue date"
              : i.approvedBy,
            i.deliveryReference,
            i.voidDate,
            (i.snapshot as { name: string }).name,
            (i.snapshot as { billingAddress: string }).billingAddress,
            (i.snapshot as { termsReference: string }).termsReference,
            i.billingMonth,
          ];
        }),
      ];
    else if (data.dataset === "invoice-lines") {
      const lines = await tx.dealerInvoiceLine.findMany({
        where: { invoice: { issueDate: { gte: data.start, lte: data.end } } },
        include: { invoice: { select: { number: true, state: true } } },
        orderBy: [{ invoiceId: "asc" }, { id: "asc" }],
      });
      rows = [
        [
          "line_id",
          "invoice_number",
          "invoice_state",
          "service_id",
          "service_date",
          "description",
          "quantity",
          "unit_cents",
          "amount_cents",
          "currency",
        ],
        ...lines.map((l) => [
          l.id,
          l.invoice.number,
          l.invoice.state,
          l.serviceId,
          l.date,
          l.description,
          l.quantity,
          l.unitCents,
          l.amountCents,
          "USD",
        ]),
      ];
    } else if (data.dataset === "dealer-payments")
      rows = [
        [
          "id",
          "invoice_number",
          "date",
          "signed_amount_cents",
          "currency",
          "reference",
          "evidence",
          "reverses_id",
          "entered_by",
          "provenance",
        ],
        ...r.dealerPayments.map((p) => [
          p.id,
          p.invoice.number,
          p.date,
          p.amountCents,
          "USD",
          p.reference,
          p.evidence,
          p.reversesId,
          p.createdBy,
          "MANUAL_RECEIPT_RECORD",
        ]),
      ];
    else if (data.dataset === "entries")
      rows = [
        [
          "id",
          "date",
          "direction",
          "category",
          "amount_cents",
          "currency",
          "basis",
          "verified_by",
          "verified_at",
          "reference",
          "description",
          "evidence",
          "void_date",
          "void_reason",
          "entered_by",
        ],
        ...r.entries.map((e) => [
          e.id,
          e.date,
          e.direction,
          e.category,
          e.amountCents,
          "USD",
          e.basis,
          e.verifiedBy,
          e.verifiedAt?.toISOString() ?? null,
          e.reference,
          e.description,
          e.evidence,
          e.voidDate,
          e.voidReason,
          e.createdBy,
        ]),
      ];
    else
      rows = [
        [
          "as_of",
          "invoice_id",
          "invoice_number",
          "dealer_code",
          "dealer_name",
          "due_date",
          "days_past_due",
          "bucket",
          "outstanding_cents",
          "currency",
        ],
        ...r.aging.map((i) => [
          data.end,
          i.id,
          i.number,
          i.dealership.code,
          i.dealership.name,
          i.dueDate,
          i.days,
          i.bucket,
          i.remainingCents,
          "USD",
        ]),
      ];
    await audit(tx, actorId, "FINANCE_EXPORT", data.dataset, { ...data, rows: rows.length - 1 });
    return csv(rows);
  });
}
