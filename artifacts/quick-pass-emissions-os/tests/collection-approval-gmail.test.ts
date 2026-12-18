import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import { GMAIL_INBOX_ADDRESS } from "@/lib/email/gmail-address";
import {
  parseCollectionApprovalDecision,
  parseCollectionApprovalReplyMessage,
  type CollectionApprovalGmailMessage,
} from "@/modules/collections/approval-gmail";

const mailId = "cmail123";
const createdAt = new Date("2026-12-15T12:00:00Z");
const now = new Date("2026-12-15T14:00:00Z");

function message(
  body: string,
  overrides: Partial<CollectionApprovalGmailMessage> = {},
): CollectionApprovalGmailMessage {
  return {
    id: "gmail-message-1",
    labelIds: ["SENT"],
    internalDate: String(new Date("2026-12-15T13:00:00Z").getTime()),
    payload: {
      mimeType: "multipart/alternative",
      headers: [
        { name: "From", value: `Quick Pass <${GMAIL_INBOX_ADDRESS}>` },
        { name: "To", value: GMAIL_INBOX_ADDRESS },
        { name: "Subject", value: `Re: QP-COLLECTION-APPROVAL-${mailId}` },
      ],
      parts: [
        {
          mimeType: "text/plain",
          body: { data: Buffer.from(body).toString("base64url") },
        },
      ],
    },
    ...overrides,
  };
}

function htmlMessage(body: string): CollectionApprovalGmailMessage {
  return message("", {
    payload: {
      mimeType: "multipart/alternative",
      headers: [
        { name: "From", value: `Quick Pass <${GMAIL_INBOX_ADDRESS}>` },
        { name: "To", value: GMAIL_INBOX_ADDRESS },
        { name: "Subject", value: `Re: QP-COLLECTION-APPROVAL-${mailId}` },
      ],
      parts: [
        {
          mimeType: "text/html",
          body: { data: Buffer.from(body).toString("base64url") },
        },
      ],
    },
  });
}

describe("collection email approval replies", () => {
  it("accepts only YES or NO as the first non-empty line", () => {
    expect(
      parseCollectionApprovalDecision("\n yes \nSent from my iPhone"),
    ).toBe("YES");
    expect(parseCollectionApprovalDecision("NO\n")).toBe("NO");
    expect(parseCollectionApprovalDecision("Yes, please")).toBeNull();
    expect(parseCollectionApprovalDecision("> YES")).toBeNull();
    expect(
      parseCollectionApprovalDecision("On Tue, someone wrote:\nYES"),
    ).toBeNull();
  });

  it("accepts an exact decision only from the connected account's sent reply", () => {
    expect(
      parseCollectionApprovalReplyMessage(
        message("YES"),
        mailId,
        createdAt,
        now,
      ),
    ).toMatchObject({
      messageId: "gmail-message-1",
      decision: "YES",
      receivedAt: new Date("2026-12-15T13:00:00Z"),
    });
    expect(
      parseCollectionApprovalReplyMessage(message("NO"), mailId, createdAt, now)
        ?.decision,
    ).toBe("NO");
  });

  it("reads HTML-only replies and ignores quoted decisions", () => {
    const appleMailReply =
      '<html><body><div dir="ltr"></div><div dir="ltr">YES</div><div dir="ltr"><br><blockquote type="cite">On Dec 18, someone wrote:<br>NO</blockquote></div></body></html>';
    expect(
      parseCollectionApprovalReplyMessage(
        htmlMessage(appleMailReply),
        mailId,
        createdAt,
        now,
      )?.decision,
    ).toBe("YES");
    expect(
      parseCollectionApprovalReplyMessage(
        htmlMessage("<div><blockquote>YES</blockquote></div>"),
        mailId,
        createdAt,
        now,
      ),
    ).toBeNull();
    expect(
      parseCollectionApprovalReplyMessage(
        htmlMessage(
          "<div>On Dec 18, someone wrote:</div><blockquote>YES</blockquote>",
        ),
        mailId,
        createdAt,
        now,
      ),
    ).toBeNull();

    const plainTextWins = message("NO");
    plainTextWins.payload?.parts?.push({
      mimeType: "text/html",
      body: { data: Buffer.from("<div>YES</div>").toString("base64url") },
    });
    expect(
      parseCollectionApprovalReplyMessage(plainTextWins, mailId, createdAt, now)
        ?.decision,
    ).toBe("NO");
  });

  it("rejects lookalike replies, another sender, and unrelated email threads", () => {
    expect(
      parseCollectionApprovalReplyMessage(
        message("YES", {
          payload: {
            mimeType: "multipart/alternative",
            headers: [
              { name: "From", value: "attacker@example.test" },
              { name: "To", value: GMAIL_INBOX_ADDRESS },
              {
                name: "Subject",
                value: `Re: QP-COLLECTION-APPROVAL-${mailId}`,
              },
            ],
            parts: [
              {
                mimeType: "text/plain",
                body: { data: Buffer.from("YES").toString("base64url") },
              },
            ],
          },
        }),
        mailId,
        createdAt,
        now,
      ),
    ).toBeNull();
    expect(
      parseCollectionApprovalReplyMessage(
        message("YES", {
          payload: {
            mimeType: "multipart/alternative",
            headers: [
              { name: "From", value: GMAIL_INBOX_ADDRESS },
              { name: "To", value: GMAIL_INBOX_ADDRESS },
              { name: "Subject", value: "Re: another email" },
            ],
            parts: [
              {
                mimeType: "text/plain",
                body: { data: Buffer.from("YES").toString("base64url") },
              },
            ],
          },
        }),
        mailId,
        createdAt,
        now,
      ),
    ).toBeNull();
    expect(
      parseCollectionApprovalReplyMessage(
        message("YES", { labelIds: ["INBOX"] }),
        mailId,
        createdAt,
        now,
      ),
    ).toBeNull();
  });
});
