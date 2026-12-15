import { environmentConnectors } from "@/lib/tenancy/integrations";
import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import type { ReplitConnectors } from "@replit/connectors-sdk";
import { z } from "zod";
import { GMAIL_INBOX_ADDRESS } from "./gmail-address";

export type CertificateGmailDelivery = {
  id: string;
  toEmail: string;
  subject: string;
  html: string;
  text: string;
  firstAttemptAt: Date | null;
};

export type CertificateGmailFailure = "RETRY" | "FAILED" | "REVIEW";

export class CertificateGmailError extends Error {
  constructor(
    readonly disposition: CertificateGmailFailure,
    message: string,
  ) {
    super(message);
    this.name = "CertificateGmailError";
  }
}

type GmailProxy = Pick<ReplitConnectors, "proxy">;
type GmailHeader = { name?: string; value?: string };
type GmailMessage = {
  id?: string;
  labelIds?: string[];
  payload?: { headers?: GmailHeader[] };
};
type GmailMessageList = { messages?: { id?: string }[]; nextPageToken?: string };

function messageId(id: string) {
  if (!/^[a-zA-Z0-9_-]{1,200}$/.test(id))
    throw new CertificateGmailError("FAILED", "The certificate email record is invalid.");
  return `<certificate-alert-${id}@quickpassemissions.com>`;
}

function header(message: GmailMessage, name: string) {
  return message.payload?.headers?.find((item) => item.name?.toLowerCase() === name)?.value;
}

function addresses(value: string | undefined) {
  return (
    value?.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)?.map((item) => item.toLowerCase()) ?? []
  );
}

function matchesDelivery(message: GmailMessage, delivery: CertificateGmailDelivery) {
  const exactMessageId = header(message, "message-id")?.replace(/[<>]/g, "");
  const stableMessageId = messageId(delivery.id).replace(/[<>]/g, "");
  const deliveryMarker = header(message, "x-quick-pass-certificate-delivery-id");
  const from = addresses(header(message, "from"));
  const to = addresses(header(message, "to"));
  return (
    message.labelIds?.includes("SENT") &&
    to.includes(delivery.toEmail.toLowerCase()) &&
    from.includes(GMAIL_INBOX_ADDRESS) &&
    (deliveryMarker === delivery.id || exactMessageId === stableMessageId)
  );
}

async function readSentCandidate(connectors: GmailProxy, id: string) {
  const response = await connectors.proxy(
    "google-mail",
    `/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=full`,
    { method: "GET", signal: AbortSignal.timeout(5000) },
  );
  if (!response.ok) throw new CertificateGmailError("RETRY", "Could not check Gmail Sent.");
  return (await response.json()) as GmailMessage;
}

async function findSentMessage(connectors: GmailProxy, delivery: CertificateGmailDelivery) {
  const stableId = messageId(delivery.id).replace(/[<>]/g, "");
  const exactQuery = new URLSearchParams({
    q: `rfc822msgid:${stableId}`,
    labelIds: "SENT",
    maxResults: "1",
  });
  const exactResponse = await connectors.proxy(
    "google-mail",
    `/gmail/v1/users/me/messages?${exactQuery}`,
    { method: "GET", signal: AbortSignal.timeout(5000) },
  );
  if (!exactResponse.ok) throw new CertificateGmailError("RETRY", "Could not check Gmail Sent.");
  const exact = (await exactResponse.json()) as GmailMessageList;
  for (const candidate of exact.messages ?? []) {
    if (!candidate.id) continue;
    const message = await readSentCandidate(connectors, candidate.id);
    if (matchesDelivery(message, delivery)) return candidate.id;
  }

  // Gmail may replace Message-ID. Search the recipient/date window and verify
  // the private delivery marker before treating any message as a match.
  const after = new Date((delivery.firstAttemptAt?.getTime() ?? Date.now()) - 86_400_000)
    .toISOString()
    .slice(0, 10)
    .replaceAll("-", "/");
  const query = new URLSearchParams({
    q: `from:${GMAIL_INBOX_ADDRESS} to:${delivery.toEmail} after:${after}`,
    labelIds: "SENT",
    maxResults: "50",
  });
  for (let page = 0; page < 5; page++) {
    const response = await connectors.proxy("google-mail", `/gmail/v1/users/me/messages?${query}`, {
      method: "GET",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new CertificateGmailError("RETRY", "Could not check Gmail Sent.");
    const results = (await response.json()) as GmailMessageList;
    for (const candidate of results.messages ?? []) {
      if (!candidate.id) continue;
      const message = await readSentCandidate(connectors, candidate.id);
      if (matchesDelivery(message, delivery)) return candidate.id;
    }
    if (!results.nextPageToken) return null;
    query.set("pageToken", results.nextPageToken);
  }
  throw new CertificateGmailError(
    "RETRY",
    "Too many Gmail Sent results to verify this alert safely.",
  );
}

async function verifyMailbox(connectors: GmailProxy) {
  let response: Response;
  try {
    response = await connectors.proxy("google-mail", "/gmail/v1/users/me/profile", {
      method: "GET",
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    throw new CertificateGmailError("RETRY", "The connected Gmail account could not be checked.");
  }
  if (!response.ok)
    throw new CertificateGmailError("RETRY", "The connected Gmail account could not be checked.");
  const profile = (await response.json()) as { emailAddress?: string };
  if (profile.emailAddress?.toLowerCase() !== GMAIL_INBOX_ADDRESS)
    throw new CertificateGmailError(
      "FAILED",
      `Connect Gmail as ${GMAIL_INBOX_ADDRESS} before sending certificate alerts.`,
    );
}

export async function verifyCertificateGmailSender() {
  await verifyMailbox(await environmentConnectors());
}

async function boundedProxy(timeoutMs: number): Promise<GmailProxy> {
  const connectors = await environmentConnectors();
  const signal = AbortSignal.timeout(Math.max(1, Math.min(8000, timeoutMs)));
  return {
    proxy: (name, path, options) => connectors.proxy(name, path, { ...options, signal }),
  };
}

function wrapBase64(value: string) {
  return value.match(/.{1,76}/g)?.join("\r\n") ?? "";
}

export function certificateGmailMessageId(id: string) {
  return messageId(id);
}

export function certificateGmailRawMessage(delivery: CertificateGmailDelivery) {
  if (!z.email().safeParse(delivery.toEmail).success || /[\r\n]/.test(delivery.subject))
    throw new CertificateGmailError(
      "FAILED",
      "The certificate email recipient or subject is invalid.",
    );
  const boundary = `qp-certificate-${randomUUID().replaceAll("-", "")}`;
  const subject = Buffer.from(delivery.subject, "utf8").toString("base64");
  const text = wrapBase64(Buffer.from(delivery.text, "utf8").toString("base64"));
  const html = wrapBase64(Buffer.from(delivery.html, "utf8").toString("base64"));
  return Buffer.from(
    [
      `From: Quick Pass Emissions <${GMAIL_INBOX_ADDRESS}>`,
      `To: ${delivery.toEmail}`,
      `Subject: =?UTF-8?B?${subject}?=`,
      `Message-ID: ${messageId(delivery.id)}`,
      `X-Quick-Pass-Certificate-Delivery-ID: ${delivery.id}`,
      "MIME-Version: 1.0",
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      "",
      `--${boundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      "Content-Transfer-Encoding: base64",
      "",
      text,
      `--${boundary}`,
      'Content-Type: text/html; charset="UTF-8"',
      "Content-Transfer-Encoding: base64",
      "",
      html,
      `--${boundary}--`,
      "",
    ].join("\r\n"),
    "utf8",
  ).toString("base64url");
}

/** Read-only Sent lookup used before every automatic or owner-requested retry. */
export async function findCertificateAlertInSent(delivery: CertificateGmailDelivery) {
  const connectors = await boundedProxy(8000);
  await verifyMailbox(connectors);
  return findSentMessage(connectors, delivery);
}

/** Sends only after checking the connected mailbox and reconciling Gmail Sent. */
export async function sendCertificateAlertEmail(
  delivery: CertificateGmailDelivery,
  timeoutMs = 8000,
) {
  const raw = certificateGmailRawMessage(delivery);
  const connectors = await boundedProxy(timeoutMs);
  await verifyMailbox(connectors);
  const alreadySent = await findSentMessage(connectors, delivery);
  if (alreadySent) return alreadySent;

  let response: Response;
  try {
    response = await connectors.proxy("google-mail", "/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ raw }),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new CertificateGmailError(
      "REVIEW",
      "Gmail did not confirm this send. Check Gmail Sent before retrying.",
    );
  }
  if (response.status >= 500)
    throw new CertificateGmailError(
      "REVIEW",
      "Gmail did not confirm this send. Check Gmail Sent before retrying.",
    );
  if (response.status === 429)
    throw new CertificateGmailError("RETRY", "Gmail is rate-limiting sends; retry later.");
  if (!response.ok)
    throw new CertificateGmailError(
      "FAILED",
      "Gmail rejected this certificate email. Check the connected account and recipient.",
    );
  let sent: { id?: string };
  try {
    sent = (await response.json()) as { id?: string };
  } catch {
    throw new CertificateGmailError(
      "REVIEW",
      "Gmail did not confirm this send. Check Gmail Sent before retrying.",
    );
  }
  if (!sent.id)
    throw new CertificateGmailError(
      "REVIEW",
      "Gmail did not confirm this send. Check Gmail Sent before retrying.",
    );
  return sent.id;
}
