import { Buffer } from "node:buffer";
import type { ReplitConnectors } from "@replit/connectors-sdk";
import { environmentConnectors } from "@/lib/tenancy/integrations";
import { GMAIL_INBOX_ADDRESS } from "@/lib/email/gmail-address";

type GmailProxy = Pick<ReplitConnectors, "proxy">;
type GmailHeader = { name?: string; value?: string };
type GmailPart = {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPart[];
};
export type CollectionApprovalGmailMessage = {
  id?: string;
  labelIds?: string[];
  internalDate?: string;
  payload?: GmailPart & { headers?: GmailHeader[] };
};
type GmailMessageList = { messages?: { id?: string }[] };

export type CollectionApprovalReply = {
  messageId: string;
  decision: "YES" | "NO";
  receivedAt: Date;
};

const timeoutMs = 5_000;

function header(message: CollectionApprovalGmailMessage, name: string) {
  return (
    message.payload?.headers
      ?.find((item) => item.name?.toLowerCase() === name.toLowerCase())
      ?.value?.replace(/\r?\n[ \t]+/g, " ")
      .trim() ?? ""
  );
}

function addresses(value: string) {
  return (
    value
      .match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi)
      ?.map((address) => address.toLowerCase()) ?? []
  );
}

function messageParts(part?: GmailPart): GmailPart[] {
  return part ? [part, ...(part.parts ?? []).flatMap(messageParts)] : [];
}

function decodeBase64Url(value: string) {
  return Buffer.from(
    value.replace(/-/g, "+").replace(/_/g, "/"),
    "base64",
  ).toString("utf8");
}

function htmlToPlainText(value: string) {
  return value
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|blockquote)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:div|p|li|tr|h[1-6])\s*>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/\u00a0|&nbsp;|&#160;|&#x0*a0;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(x[\da-f]+|\d+);/gi, (entity, code: string) => {
      const number =
        code[0]?.toLowerCase() === "x"
          ? Number.parseInt(code.slice(1), 16)
          : Number.parseInt(code, 10);
      return Number.isInteger(number) && number >= 0 && number <= 0x10ffff
        ? String.fromCodePoint(number)
        : entity;
    });
}

export function parseCollectionApprovalDecision(
  value: string,
): "YES" | "NO" | null {
  const firstLine = value
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean);
  if (/^yes$/i.test(firstLine ?? "")) return "YES";
  if (/^no$/i.test(firstLine ?? "")) return "NO";
  return null;
}

export function parseCollectionApprovalReplyMessage(
  message: CollectionApprovalGmailMessage,
  mailId: string,
  createdAt: Date,
  now: Date,
) {
  const marker = `QP-COLLECTION-APPROVAL-${mailId}`;
  const internalDate = Number(message.internalDate);
  const receivedAt = Number.isFinite(internalDate)
    ? new Date(internalDate)
    : null;
  if (
    !message.id ||
    !/^[A-Za-z0-9_-]{1,256}$/.test(message.id) ||
    !message.labelIds?.includes("SENT") ||
    addresses(header(message, "From")).length !== 1 ||
    addresses(header(message, "From"))[0] !== GMAIL_INBOX_ADDRESS ||
    !addresses(header(message, "To")).includes(GMAIL_INBOX_ADDRESS) ||
    !header(message, "Subject").includes(marker) ||
    !receivedAt ||
    receivedAt < createdAt ||
    receivedAt.getTime() > now.getTime() + 5 * 60_000
  )
    return null;

  const plain = messageParts(message.payload).find(
    (part) => part.mimeType === "text/plain" && part.body?.data,
  );
  const html = messageParts(message.payload).find(
    (part) => part.mimeType === "text/html" && part.body?.data,
  );
  const body = plain?.body?.data
    ? decodeBase64Url(plain.body.data)
    : html?.body?.data
      ? htmlToPlainText(decodeBase64Url(html.body.data))
      : null;
  if (!body) return null;
  const decision = parseCollectionApprovalDecision(body);
  return decision ? { messageId: message.id, decision, receivedAt } : null;
}

async function gmailJson<T>(connectors: GmailProxy, path: string): Promise<T> {
  const response = await connectors.proxy("google-mail", path, {
    method: "GET",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok)
    throw new Error("The Quick Pass Gmail connection could not be checked.");
  return (await response.json()) as T;
}

export async function connectCollectionApprovalMailbox() {
  const connectors = await environmentConnectors();
  const profile = await gmailJson<{ emailAddress?: string }>(
    connectors,
    "/gmail/v1/users/me/profile",
  );
  if (profile.emailAddress?.toLowerCase() !== GMAIL_INBOX_ADDRESS)
    throw new Error(
      "Connect Gmail as qpemissions@gmail.com to process collection replies.",
    );
  return connectors;
}

export async function findCollectionApprovalReply(
  connectors: GmailProxy,
  mailId: string,
  createdAt: Date,
  now = new Date(),
): Promise<CollectionApprovalReply | null> {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(mailId))
    throw new Error("The collection approval reference is invalid.");
  const marker = `QP-COLLECTION-APPROVAL-${mailId}`;
  const query = new URLSearchParams({
    q: `from:${GMAIL_INBOX_ADDRESS} to:${GMAIL_INBOX_ADDRESS} subject:"${marker}"`,
    labelIds: "SENT",
    maxResults: "10",
  });
  const list = await gmailJson<GmailMessageList>(
    connectors,
    `/gmail/v1/users/me/messages?${query.toString()}`,
  );
  const replies: CollectionApprovalReply[] = [];
  for (const candidate of list.messages ?? []) {
    if (!candidate.id || !/^[A-Za-z0-9_-]{1,256}$/.test(candidate.id)) continue;
    const message = await gmailJson<CollectionApprovalGmailMessage>(
      connectors,
      `/gmail/v1/users/me/messages/${encodeURIComponent(candidate.id)}?format=full`,
    );
    const reply = parseCollectionApprovalReplyMessage(
      message,
      mailId,
      createdAt,
      now,
    );
    if (reply) replies.push(reply);
  }
  replies.sort(
    (left, right) => left.receivedAt.getTime() - right.receivedAt.getTime(),
  );
  return replies[0] ?? null;
}
