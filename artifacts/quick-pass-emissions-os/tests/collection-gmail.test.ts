import { Buffer } from "node:buffer";
import { describe, expect, it, vi } from "vitest";
import { GMAIL_INBOX_ADDRESS } from "@/lib/email/gmail-address";
import {
  CollectionGmailError,
  collectionGmailRawMessage,
  sendCollectionGmailEmail,
  type CollectionGmailDelivery,
} from "@/modules/collections/collection-gmail";

const delivery: CollectionGmailDelivery = {
  id: "cmail123",
  purpose: "delivery",
  toEmail: "billing@example.test",
  replyTo: "office@example.test",
  subject: "Quick Pass statement",
  text: "Please review your statement.",
  html: "<p>Please review your statement.</p>",
  attachments: [{ filename: "statement.pdf", content: Buffer.from("pdf").toString("base64") }],
  firstAttemptAt: new Date("2026-12-15T12:00:00Z"),
};

function response(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function gmailProxy(
  overrides: {
    mailbox?: string;
    sent?: boolean;
    sendStatus?: number;
  } = {},
) {
  const proxy = vi.fn(async (_integration: string, path: string) => {
    if (path === "/gmail/v1/users/me/profile")
      return response({ emailAddress: overrides.mailbox ?? GMAIL_INBOX_ADDRESS });
    if (path.startsWith("/gmail/v1/users/me/messages?")) {
      if (
        overrides.sent &&
        new URLSearchParams(path.split("?")[1]).get("q")?.startsWith("rfc822msgid:")
      )
        return response({ messages: [{ id: "already-sent" }] });
      return response({ messages: [] });
    }
    if (path === "/gmail/v1/users/me/messages/already-sent?format=full")
      return response({
        id: "already-sent",
        labelIds: ["SENT"],
        payload: {
          headers: [
            { name: "From", value: `Quick Pass <${GMAIL_INBOX_ADDRESS}>` },
            { name: "To", value: delivery.toEmail },
            {
              name: "Message-ID",
              value: `<collection-delivery-${delivery.id}@quickpassemissions.com>`,
            },
          ],
        },
      });
    if (path === "/gmail/v1/users/me/messages/send")
      return response({ id: "new-message" }, overrides.sendStatus ?? 200);
    throw new Error(`Unexpected Gmail path ${path}`);
  });
  return { proxy };
}

describe("Quick Pass collection Gmail delivery", () => {
  it("builds a MIME email from the approved mailbox with exact content and attachment", () => {
    const raw = collectionGmailRawMessage(delivery);
    const message = Buffer.from(raw, "base64url").toString("utf8");
    expect(message).toContain(`From: Quick Pass Emissions <${GMAIL_INBOX_ADDRESS}>`);
    expect(message).toContain(`To: ${delivery.toEmail}`);
    expect(message).toContain(`Reply-To: ${delivery.replyTo}`);
    expect(message).toContain("X-Quick-Pass-Collection-Delivery-ID: cmail123");
    expect(message).toContain('filename="statement.pdf"');
    expect(message).toContain(Buffer.from("pdf").toString("base64"));
  });

  it("supports the invoice PDF attachment on internal approval notices", () => {
    const raw = collectionGmailRawMessage({
      ...delivery,
      purpose: "approval",
      toEmail: GMAIL_INBOX_ADDRESS,
      attachments: [
        { filename: "Invoice-QP-2026-0012.pdf", content: Buffer.from("pdf").toString("base64") },
      ],
    });
    const message = Buffer.from(raw, "base64url").toString("utf8");
    expect(message).toContain("X-Quick-Pass-Collection-Approval-ID: cmail123");
    expect(message).toContain('filename="Invoice-QP-2026-0012.pdf"');
    expect(message).toContain(Buffer.from("pdf").toString("base64"));
  });

  it("sends only after confirming the connected sender and checking Gmail Sent", async () => {
    const connectors = gmailProxy();
    await expect(sendCollectionGmailEmail(connectors, delivery)).resolves.toBe("new-message");
    expect(connectors.proxy).toHaveBeenCalledWith(
      "google-mail",
      "/gmail/v1/users/me/messages/send",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("reconciles an existing sent message instead of sending it again", async () => {
    const connectors = gmailProxy({ sent: true });
    await expect(sendCollectionGmailEmail(connectors, delivery)).resolves.toBe("already-sent");
    expect(connectors.proxy).not.toHaveBeenCalledWith(
      "google-mail",
      "/gmail/v1/users/me/messages/send",
      expect.anything(),
    );
  });

  it("refuses to send from a different connected mailbox", async () => {
    const connectors = gmailProxy({ mailbox: "someone-else@example.test" });
    await expect(sendCollectionGmailEmail(connectors, delivery)).rejects.toMatchObject({
      disposition: "FAILED",
    });
    expect(connectors.proxy).not.toHaveBeenCalledWith(
      "google-mail",
      "/gmail/v1/users/me/messages/send",
      expect.anything(),
    );
  });

  it("marks an ambiguous Gmail response for review rather than a blind retry", async () => {
    const connectors = gmailProxy({ sendStatus: 503 });
    try {
      await sendCollectionGmailEmail(connectors, delivery);
      throw new Error("Expected Gmail send to be classified as uncertain.");
    } catch (error) {
      expect(error).toBeInstanceOf(CollectionGmailError);
      expect(error).toMatchObject({ disposition: "REVIEW" });
    }
  });
});
