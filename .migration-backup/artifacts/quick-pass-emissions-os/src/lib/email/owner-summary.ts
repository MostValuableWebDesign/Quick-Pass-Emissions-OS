import { requireEnvironmentIntegrations } from "@/lib/tenancy/scope";
import { z } from "zod";

export function ownerEmailPublicAppUrl() {
  let appUrl: string | null = null;
  try {
    const url = new URL(process.env.OWNER_SUMMARY_APP_URL ?? "");
    if (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === "/"
    )
      appUrl = url.origin;
  } catch {
    /* Unconfigured. */
  }
  return appUrl;
}

/** Owner-only readiness metadata. Values of credentials and email addresses never leave the server. */
export function ownerEmailSetupStatus() {
  return {
    providerKeySet: Boolean(process.env.RESEND_API_KEY?.trim()),
    senderAddressFormatValid: z.email().safeParse(process.env.OWNER_SUMMARY_FROM_EMAIL?.trim())
      .success,
    publicHttpsUrlSet: Boolean(ownerEmailPublicAppUrl()),
  };
}

/** Server configuration only. Never return this object to a page or client component. */
export function ownerEmailConfig() {
  const key = process.env.RESEND_API_KEY?.trim();
  const from = z.email().safeParse(process.env.OWNER_SUMMARY_FROM_EMAIL?.trim());
  const appUrl = ownerEmailPublicAppUrl();
  return key && from.success && appUrl ? { key, from: from.data, appUrl } : null;
}

export class EmailSendError extends Error {
  constructor(public readonly retryable: boolean) {
    super(
      retryable
        ? "Provider unavailable; retry uses the same delivery key."
        : "Provider rejected this email; check sender, recipient and provider settings.",
    );
  }
}

/** Provider acceptance is not confirmation of inbox delivery. No recipient/body/secret logging. */
type TransactionalEmail = {
  id: string;
  idempotencyKey?: string;
  fromEmail: string;
  toEmail: string;
  replyTo?: string;
  subject: string;
  html: string;
  text: string;
  attachments?: { filename: string; content: string }[];
};

export async function sendOwnerEmail(key: string, delivery: TransactionalEmail, timeoutMs = 8000) {
  // The legacy sender belongs to the original workspace.
  await requireEnvironmentIntegrations();
  return sendTransactionalEmail(key, delivery, timeoutMs);
}

/** Shared provider transport. The caller must select an authorized sender. */
export async function sendTransactionalEmail(
  key: string,
  delivery: TransactionalEmail,
  timeoutMs = 8000,
) {
  let response: Response;
  try {
    response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        "Idempotency-Key": delivery.idempotencyKey ?? `owner-summary/${delivery.id}`,
      },
      body: JSON.stringify({
        from: delivery.fromEmail,
        to: [delivery.toEmail],
        ...(delivery.replyTo ? { reply_to: delivery.replyTo } : {}),
        subject: delivery.subject,
        html: delivery.html,
        text: delivery.text,
        ...(delivery.attachments ? { attachments: delivery.attachments } : {}),
      }),
      signal: AbortSignal.timeout(Math.max(1, Math.min(8000, timeoutMs))),
      redirect: "error",
    });
  } catch {
    throw new EmailSendError(true);
  }
  if (!response.ok) throw new EmailSendError(response.status === 429 || response.status >= 500);
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new EmailSendError(true);
  }
  const parsed = z.object({ id: z.string().min(1).max(200) }).safeParse(body);
  if (!parsed.success) throw new EmailSendError(true);
  return parsed.data.id;
}
