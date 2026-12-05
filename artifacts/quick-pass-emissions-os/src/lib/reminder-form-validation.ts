import { z } from "zod";

export type ReminderFormKind = "stock" | "email" | "staffing" | "policy";
export type ReminderFieldErrors = Record<string, string>;

/** Presentation validation only; the authenticated server actions remain authoritative. */
export function validateReminderForm(kind: ReminderFormKind, data: FormData): ReminderFieldErrors {
  const errors: ReminderFieldErrors = {};
  if (kind === "stock" && !["1", "4", "24"].includes(String(data.get("intervalHours")))) {
    errors.intervalHours = "Choose every hour, every 4 hours, or daily.";
  }
  if (kind === "email" && data.get("active") === "true" && !data.getAll("recipients").length) {
    errors.recipients = "Select at least one recipient before enabling email alerts.";
  }
  if (
    kind === "staffing" &&
    !z
      .email()
      .max(254)
      .safeParse(String(data.get("email") ?? "").trim()).success
  ) {
    errors.email = "Enter a valid email address.";
  }
  if (kind === "policy") {
    for (const name of ["advanceDays", "escalationDays"]) {
      const value = String(data.get(name) ?? "").trim();
      if (!value || !Number.isInteger(Number(value)) || Number(value) < 0 || Number(value) > 365) {
        errors[name] = "Enter a whole number from 0 to 365.";
      }
    }
    if (data.get("active") === "true") {
      if (!data.getAll("recipients").length)
        errors.recipients = "Select at least one advance and overdue recipient.";
      if (!data.getAll("escalationRecipients").length)
        errors.escalationRecipients = "Select at least one escalation recipient.";
    }
  }
  return errors;
}
