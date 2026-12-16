"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { currentUser } from "@/lib/access";
import { requireBusinessWideAccess } from "@/lib/tenancy/scope";
import { BusinessError } from "@/modules/phase4";
import {
  addCollectionEvent,
  authorizeDraftCredit,
  readCollections,
  saveCollectionAccount,
  saveCollectionPolicy,
  setInvoiceCollectionPause,
} from "@/modules/collections/accounts";
import { collectionPolicy } from "@/modules/collections/ledger";
import {
  approveAutomaticCollectionMail,
  cancelAutomaticCollectionMail,
  communicationStatus,
  processCollectionMail,
  reserveCollectionMail,
  retryQuickPassCollectionApprovalNotice,
} from "@/modules/collections/mail";
import { notificationKinds, stageNames } from "@/modules/collections/rules";
import type { ActionState } from "./actions";

const field = (form: FormData, name: string) => String(form.get(name) ?? "");
const checked = (form: FormData, name: string) => field(form, name) === "true";
const integer = (form: FormData, name: string) =>
  /^-?\d+$/.test(field(form, name)) ? Number(field(form, name)) : NaN;
const optionalCents = (form: FormData, name: string) => {
  const input = field(form, name).trim();
  if (!input) return null;
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(input)) return NaN;
  const [dollars, cents = ""] = input.split(".");
  return Number(dollars) * 100 + Number(cents.padEnd(2, "0"));
};

async function perform(work: (actorId: string) => Promise<string | void>): Promise<ActionState> {
  const user = await currentUser();
  try {
    await requireBusinessWideAccess();
    const message = await work(user.id);
    return { ok: true, message: message || "Saved." };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof BusinessError
          ? error.message
          : error instanceof z.ZodError
            ? (error.issues[0]?.message ?? "Check the settings and try again.")
            : "Unable to complete the collections action. Refresh and try again.",
    };
  } finally {
    revalidatePath("/invoices/collections");
    revalidatePath("/invoices/collections/approvals");
    revalidatePath("/invoices/collections/[id]", "page");
    revalidatePath("/automation");
  }
}

export async function saveCollectionPolicyAction(_: ActionState, form: FormData) {
  return perform(async (actorId) => {
    await saveCollectionPolicy(actorId, {
      version: integer(form, "version"),
      enabled: checked(form, "enabled"),
      settings: {
        timeZone: field(form, "timeZone"),
        hour: integer(form, "hour"),
        stages: stageNames.map((name) => ({
          name,
          days: integer(form, `${name}-days`),
          enabled: checked(form, `${name}-enabled`),
          wording: field(form, `${name}-wording`),
        })),
        consolidate: checked(form, "consolidate"),
        delinquentDays: integer(form, "delinquentDays"),
        holdDays: integer(form, "holdDays"),
        holdBalanceCents: optionalCents(form, "holdBalance"),
        automaticHold: checked(form, "automaticHold"),
        requireApproval: checked(form, "requireApproval"),
        restoreAutomaticHold: checked(form, "restoreAutomaticHold"),
        enforceLimit: checked(form, "enforceLimit"),
        warnPercent: integer(form, "warnPercent"),
        largeBalanceCents: optionalCents(form, "largeBalance"),
        notices: form
          .getAll("notices")
          .map(String)
          .filter((value) => notificationKinds.some((kind) => kind === value)),
        recipients: form.getAll("recipients").map(String),
        weekly: checked(form, "weekly"),
        weeklyDay: integer(form, "weeklyDay"),
        paymentInstructions: field(form, "paymentInstructions"),
      },
    });
  });
}

export async function toggleCollectionsAction(_: ActionState, form: FormData) {
  return perform(async (actorId) => {
    const { policy } = await readCollections(actorId, collectionPolicy);
    await saveCollectionPolicy(actorId, {
      version: integer(form, "version"),
      enabled: checked(form, "enabled"),
      settings: policy,
    });
    return checked(form, "enabled")
      ? "Automated collections turned on."
      : "Automated collections turned off.";
  });
}

export async function saveCollectionAccountAction(_: ActionState, form: FormData) {
  return perform(async (actorId) => {
    await saveCollectionAccount(actorId, {
      dealershipId: field(form, "dealershipId"),
      version: integer(form, "version"),
      paused: checked(form, "paused"),
      manualHold: checked(form, "manualHold"),
      reason: field(form, "reason"),
      clearRetainedHold: checked(form, "clearRetainedHold"),
      creditLimitCents: optionalCents(form, "creditLimit"),
    });
  });
}

export async function collectionEventAction(_: ActionState, form: FormData) {
  return perform(async (actorId) => {
    await addCollectionEvent(actorId, {
      dealershipId: field(form, "dealershipId"),
      kind: field(form, "kind"),
      detail: field(form, "detail"),
      promisedDate: field(form, "promisedDate") || undefined,
      pause: checked(form, "pause"),
    });
  });
}

export async function pauseInvoiceCollectionsAction(_: ActionState, form: FormData) {
  return perform(async (actorId) => {
    await setInvoiceCollectionPause(actorId, field(form, "invoiceId"), checked(form, "pause"));
  });
}

export async function sendCollectionsAction(_: ActionState, form: FormData) {
  return perform(async (actorId) => {
    const mail = await reserveCollectionMail(actorId, {
      dealershipId: field(form, "dealershipId"),
      invoiceId: field(form, "invoiceId") || undefined,
      stage: field(form, "stage") || undefined,
      request: field(form, "request"),
      fingerprint: field(form, "fingerprint"),
    });
    const state = await processCollectionMail(mail.id, new Date(), actorId);
    if (state !== "ACCEPTED")
      throw new BusinessError(
        communicationStatus({ state }) +
          (state === "RETRY"
            ? ". The next hourly run can retry the same request."
            : ". Review collections activity."),
      );
    return "The email provider accepted the message.";
  });
}

export async function retryCollectionsAction(_: ActionState, form: FormData) {
  return perform(async (actorId) => {
    const mailId = z.string().min(1).max(100).parse(field(form, "mailId"));
    const state = await processCollectionMail(
      mailId,
      new Date(),
      actorId,
      checked(form, "confirmGmailSentEmpty"),
    );
    if (state === "REVIEW" && !checked(form, "confirmGmailSentEmpty"))
      throw new BusinessError(
        "Gmail may have sent this message. Check Gmail Sent, then confirm before retrying.",
      );
    if (state !== "ACCEPTED")
      throw new BusinessError(communicationStatus({ state }) + ". Review collections activity.");
    return "The email provider accepted the message.";
  });
}

export async function retryCollectionApprovalNoticeAction(_: ActionState, form: FormData) {
  return perform(async (actorId) =>
    retryQuickPassCollectionApprovalNotice(actorId, field(form, "mailId")),
  );
}

export async function approveAutomaticCollectionMailAction(_: ActionState, form: FormData) {
  return perform(async (actorId) => {
    const result = await approveAutomaticCollectionMail(
      actorId,
      {
        mailId: field(form, "mailId"),
        fingerprint: field(form, "fingerprint"),
      },
      new Date(),
    );
    if (result.status === "ACCEPTED")
      return "Approved. The email provider accepted the dealership email.";
    if (result.status === "RETRY") return "Approved. The same email is queued for a safe retry.";
    if (result.status === "APPROVED" || result.status === "SKIPPED")
      return "Approved. The email remains queued until hourly automation can send it.";
    throw new BusinessError(
      `${communicationStatus({ state: result.status })}. Review the collections activity before trying again.`,
    );
  });
}

export async function cancelAutomaticCollectionMailAction(_: ActionState, form: FormData) {
  return perform((actorId) => cancelAutomaticCollectionMail(actorId, field(form, "mailId")));
}

export async function authorizeDraftCreditAction(_: ActionState, form: FormData) {
  return perform(async (actorId) => {
    const invoiceId = await authorizeDraftCredit(actorId, {
      invoiceId: field(form, "invoiceId"),
      reason: field(form, "reason"),
    });
    revalidatePath(`/invoices/${invoiceId}`);
    return "Credit reviewed. You can continue to invoice review.";
  });
}
