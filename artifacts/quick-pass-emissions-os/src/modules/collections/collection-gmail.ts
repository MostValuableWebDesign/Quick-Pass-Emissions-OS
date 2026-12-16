import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import type { ReplitConnectors } from "@replit/connectors-sdk";
import { z } from "zod";
import { GMAIL_INBOX_ADDRESS } from "@/lib/email/gmail-address";

export type CollectionGmailDelivery = {
  id: string;
  purpose: "approval" | "delivery";
  toEmail: string;
  replyTo?: string;
  subject: string;
  text: string;
  html: string;
  attachments?: { filename: string; content: string }[];
  firstAttemptAt: Date | null;
};

export type CollectionGmailDisposition = "RETRY" | "FAILED" | "REVIEW";

export class CollectionGmailError extends Error {
  constructor(
    readonly disposition: CollectionGmailDisposition,
    message: string,
  ) {
    super(message);
    this.name = "CollectionGmailError";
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

const maxRawMessageBytes = 19 * 1024 * 1024;

function safeId(delivery: CollectionGmailDelivery) {
  if (!/^[a-zA-Z0-9_-]{1,200}$/.test(delivery.id))
    throw new CollectionGmailError("FAILED", "The collection email reference is invalid.");
  return `<collection-${delivery.purpose}-${delivery.id}@quickpassemissions.com>`;
}

function deliveryHeader(delivery: CollectionGmailDelivery) {
  return delivery.purpose === "approval"
    ? "X-Quick-Pass-Collection-Approval-ID"
    : "X-Quick-Pass-Collection-Delivery-ID";
}

function header(message: GmailMessage, name: string) {
  return message.payload?.headers?.find((item) => item.name?.toLowerCase() === name.toLowerCase())
    ?.value;
}

function addresses(value: string | undefined) {
  return (
    value?.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)?.map((item) => item.toLowerCase()) ?? []
  );
}

function matchesDelivery(message: GmailMessage, delivery: CollectionGmailDelivery) {
  const stableMessageId = safeId(delivery).replace(/[<>]/g, "");
  const sentMessageId = header(message, "Message-ID")?.replace(/[<>]/g, "");
  return (
    message.labelIds?.includes("SENT") &&
    addresses(header(message, "From")).includes(GMAIL_INBOX_ADDRESS) &&
    addresses(header(message, "To")).includes(delivery.toEmail.toLowerCase()) &&
    (header(message, deliveryHeader(delivery)) === delivery.id || sentMessageId === stableMessageId)
  );
}

function safeFilename(value: string) {
  const filename = value.replace(/[\r\n"\\]/g, "_").trim();
  if (!filename || filename.length > 180)
    throw new CollectionGmailError("FAILED", "A collection email attachment name is invalid.");
  return filename;
}

function wrapBase64(value: string) {
  return value.match(/.{1,76}/g)?.join("\r\n") ?? "";
}

function mimeBase64(value: string) {
  return wrapBase64(Buffer.from(value, "utf8").toString("base64"));
}

export function collectionGmailRawMessage(delivery: CollectionGmailDelivery) {
  if (
    !z.email().safeParse(delivery.toEmail).success ||
    /[\r\n]/.test(delivery.subject) ||
    (delivery.replyTo && !z.email().safeParse(delivery.replyTo).success)
  )
    throw new CollectionGmailError(
      "FAILED",
      "The collection email recipient or subject is invalid.",
    );

  const id = safeId(delivery);
  const mixedBoundary = `qp-collection-${randomUUID().replaceAll("-", "")}`;
  const alternativeBoundary = `qp-collection-alt-${randomUUID().replaceAll("-", "")}`;
  const subject = Buffer.from(delivery.subject, "utf8").toString("base64");
  const headers = [
    `From: Quick Pass Emissions <${GMAIL_INBOX_ADDRESS}>`,
    `To: ${delivery.toEmail}`,
    ...(delivery.replyTo ? [`Reply-To: ${delivery.replyTo}`] : []),
    `Subject: =?UTF-8?B?${subject}?=`,
    `Message-ID: ${id}`,
    `${deliveryHeader(delivery)}: ${delivery.id}`,
    "MIME-Version: 1.0",
  ];
  const parts = [
    ...headers,
    ...(delivery.attachments?.length
      ? [`Content-Type: multipart/mixed; boundary="${mixedBoundary}"`, ""]
      : [`Content-Type: multipart/alternative; boundary="${alternativeBoundary}"`, ""]),
  ];

  if (delivery.attachments?.length) {
    parts.push(
      `--${mixedBoundary}`,
      `Content-Type: multipart/alternative; boundary="${alternativeBoundary}"`,
      "",
    );
  }
  parts.push(
    `--${alternativeBoundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    mimeBase64(delivery.text),
    `--${alternativeBoundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    mimeBase64(delivery.html),
    `--${alternativeBoundary}--`,
  );
  for (const attachment of delivery.attachments ?? []) {
    const filename = safeFilename(attachment.filename);
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(attachment.content))
      throw new CollectionGmailError("FAILED", "A collection email attachment is invalid.");
    parts.push(
      `--${mixedBoundary}`,
      `Content-Type: application/pdf; name="${filename}"`,
      "Content-Transfer-Encoding: base64",
      `Content-Disposition: attachment; filename="${filename}"`,
      "",
      wrapBase64(attachment.content.replace(/\s/g, "")),
    );
  }
  if (delivery.attachments?.length) parts.push(`--${mixedBoundary}--`);
  parts.push("");

  const raw = Buffer.from(parts.join("\r\n"), "utf8");
  if (raw.byteLength > maxRawMessageBytes)
    throw new CollectionGmailError(
      "FAILED",
      "The email and attachments exceed Gmail’s size limit.",
    );
  return raw.toString("base64url");
}

function boundedProxy(connectors: GmailProxy, timeoutMs: number): GmailProxy {
  const signal = AbortSignal.timeout(Math.max(1, Math.min(8000, timeoutMs)));
  return {
    proxy: (name, path, options) => connectors.proxy(name, path, { ...options, signal }),
  };
}

async function readSentCandidate(connectors: GmailProxy, id: string) {
  const response = await connectors.proxy(
    "google-mail",
    `/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=full`,
    { method: "GET" },
  );
  if (!response.ok) throw new CollectionGmailError("RETRY", "Could not check Gmail Sent.");
  return (await response.json()) as GmailMessage;
}

export async function findCollectionGmailDelivery(
  connectors: GmailProxy,
  delivery: CollectionGmailDelivery,
) {
  const stableId = safeId(delivery).replace(/[<>]/g, "");
  const exactQuery = new URLSearchParams({
    q: `rfc822msgid:${stableId}`,
    labelIds: "SENT",
    maxResults: "1",
  });
  const exactResponse = await connectors.proxy(
    "google-mail",
    `/gmail/v1/users/me/messages?${exactQuery}`,
    { method: "GET" },
  );
  if (!exactResponse.ok) throw new CollectionGmailError("RETRY", "Could not check Gmail Sent.");
  const exact = (await exactResponse.json()) as GmailMessageList;
  for (const candidate of exact.messages ?? []) {
    if (!candidate.id) continue;
    const message = await readSentCandidate(connectors, candidate.id);
    if (matchesDelivery(message, delivery)) return candidate.id;
  }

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
    });
    if (!response.ok) throw new CollectionGmailError("RETRY", "Could not check Gmail Sent.");
    const results = (await response.json()) as GmailMessageList;
    for (const candidate of results.messages ?? []) {
      if (!candidate.id) continue;
      const message = await readSentCandidate(connectors, candidate.id);
      if (matchesDelivery(message, delivery)) return candidate.id;
    }
    if (!results.nextPageToken) return null;
    query.set("pageToken", results.nextPageToken);
  }
  throw new CollectionGmailError(
    "RETRY",
    "Too many Gmail Sent results to verify this collection email safely.",
  );
}

async function verifyMailbox(connectors: GmailProxy) {
  let response: Response;
  try {
    response = await connectors.proxy("google-mail", "/gmail/v1/users/me/profile", {
      method: "GET",
    });
  } catch {
    throw new CollectionGmailError("RETRY", "The connected Gmail account could not be checked.");
  }
  if (!response.ok)
    throw new CollectionGmailError("RETRY", "The connected Gmail account could not be checked.");
  const profile = (await response.json()) as { emailAddress?: string };
  if (profile.emailAddress?.toLowerCase() !== GMAIL_INBOX_ADDRESS)
    throw new CollectionGmailError(
      "FAILED",
      `Connect Gmail as ${GMAIL_INBOX_ADDRESS} before sending collection emails.`,
    );
}

export async function sendCollectionGmailEmail(
  connectors: GmailProxy,
  delivery: CollectionGmailDelivery,
) {
  const gmail = boundedProxy(connectors, 8000);
  const raw = collectionGmailRawMessage(delivery);
  await verifyMailbox(gmail);
  const alreadySent = await findCollectionGmailDelivery(gmail, delivery);
  if (alreadySent) return alreadySent;

  let response: Response;
  try {
    response = await gmail.proxy("google-mail", "/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ raw }),
    });
  } catch {
    throw new CollectionGmailError(
      "REVIEW",
      "Gmail did not confirm the send. Check Gmail Sent before retrying.",
    );
  }
  if (response.status >= 500)
    throw new CollectionGmailError(
      "REVIEW",
      "Gmail did not confirm the send. Check Gmail Sent before retrying.",
    );
  if (response.status === 429)
    throw new CollectionGmailError(
      "RETRY",
      "Gmail is rate-limiting collection emails; retry later.",
    );
  if (!response.ok)
    throw new CollectionGmailError(
      "FAILED",
      "Gmail rejected this collection email. Check the connected account and recipient.",
    );
  let sent: { id?: string };
  try {
    sent = (await response.json()) as { id?: string };
  } catch {
    throw new CollectionGmailError(
      "REVIEW",
      "Gmail did not confirm the send. Check Gmail Sent before retrying.",
    );
  }
  if (!sent.id)
    throw new CollectionGmailError(
      "REVIEW",
      "Gmail did not confirm the send. Check Gmail Sent before retrying.",
    );
  return sent.id;
}
