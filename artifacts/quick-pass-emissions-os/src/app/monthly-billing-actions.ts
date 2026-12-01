"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { currentUser } from "@/lib/access";
import { BusinessError } from "@/modules/phase4";
import {
  configureMonthlyBilling,
  prepareMonthlyInvoiceDrafts,
} from "@/modules/finance/monthly-billing";
import type { ActionState } from "./actions";

async function perform(work: () => Promise<string>): Promise<ActionState> {
  try {
    const message = await work();
    revalidatePath("/", "layout");
    return { ok: true, message };
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof BusinessError
          ? error.message
          : error instanceof z.ZodError
            ? "Check the billing month and refresh before saving."
            : "Monthly drafts could not be prepared. Refresh and try again; no email was sent.",
    };
  }
}

export async function saveMonthlyBilling(_: ActionState, form: FormData) {
  const actor = await currentUser();
  return perform(async () => {
    const enabled = form.get("enabled") === "true";
    await configureMonthlyBilling(actor.id, {
      enabled,
      version: form.get("version"),
      firstMonth: form.get("firstMonth") || undefined,
    });
    return enabled
      ? "Monthly draft preparation enabled. Invoices still require your review and Send invoice."
      : "Monthly draft preparation paused.";
  });
}

export async function checkMonthlyBilling() {
  const actor = await currentUser();
  return perform(async () => {
    const result = await prepareMonthlyInvoiceDrafts(new Date(), actor.id);
    if (result.failed)
      return `${result.prepared} drafts prepared; ${result.failed} dealerships need attention. Review the schedule status and retry. No email was sent.`;
    return result.status === "paused"
      ? "Enable monthly drafts first."
      : result.status === "not-due"
        ? "The next billing date has not arrived."
        : `${result.prepared} monthly drafts prepared. No email was sent.`;
  });
}
