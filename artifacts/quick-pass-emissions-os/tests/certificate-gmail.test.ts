import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  certificateGmailRawMessage,
  sendCertificateAlertEmail,
} from "../src/lib/email/certificate-gmail";

const calls = vi.hoisted(() => ({ proxy: vi.fn() }));
vi.mock("@replit/connectors-sdk", () => ({
  ReplitConnectors: class {
    proxy = calls.proxy;
  },
}));
const delivery = {
  id: "certificate-fixture",
  toEmail: "owner@example.test",
  subject: "Quick Pass — Reorder now",
  text: "Verified balance: 86",
  html: "<p>Verified balance: 86</p>",
  firstAttemptAt: new Date("2026-12-05T12:00:00Z"),
};

describe("Certificate Gmail delivery", () => {
  beforeEach(() => {
    calls.proxy.mockReset().mockImplementation(async (_name, path) => {
      if (path.endsWith("/profile"))
        return Response.json({ emailAddress: "qpemissions@gmail.com" });
      if (path.endsWith("/send")) return Response.json({ id: "gmail-confirmed" });
      return Response.json({ messages: [] });
    });
  });
  it("builds UTF-8 MIME with the Quick Pass sender and stable alert identity", () => {
    const raw = Buffer.from(certificateGmailRawMessage(delivery), "base64url").toString();
    expect(raw).toContain("From: Quick Pass Emissions <qpemissions@gmail.com>");
    expect(raw).toContain("To: owner@example.test");
    expect(raw).toContain(
      "Message-ID: <certificate-alert-certificate-fixture@quickpassemissions.com>",
    );
    expect(raw).toContain("X-Quick-Pass-Certificate-Delivery-ID: certificate-fixture");
    expect(raw).toContain(Buffer.from(delivery.text).toString("base64"));
    expect(raw).toContain("multipart/alternative");
  });
  it("checks the mailbox and Sent before sending", async () => {
    expect(await sendCertificateAlertEmail(delivery)).toBe("gmail-confirmed");
    const paths = calls.proxy.mock.calls.map((call) => call[1]);
    expect(paths[0]).toContain("/profile");
    expect(paths[1]).toContain("rfc822msgid");
    expect(paths.at(-1)).toBe("/gmail/v1/users/me/messages/send");
  });
  it("rejects a different connected sender without sending", async () => {
    calls.proxy.mockResolvedValueOnce(Response.json({ emailAddress: "other@example.test" }));
    await expect(sendCertificateAlertEmail(delivery)).rejects.toMatchObject({
      disposition: "FAILED",
    });
    expect(calls.proxy).toHaveBeenCalledTimes(1);
  });
  it("returns a matching Sent record without sending another copy", async () => {
    calls.proxy.mockImplementation(async (_name, path) => {
      if (path.endsWith("/profile"))
        return Response.json({ emailAddress: "qpemissions@gmail.com" });
      if (path.includes("?format=full"))
        return Response.json({
          labelIds: ["SENT"],
          payload: {
            headers: [
              { name: "From", value: "qpemissions@gmail.com" },
              { name: "To", value: delivery.toEmail },
              { name: "X-Quick-Pass-Certificate-Delivery-ID", value: delivery.id },
            ],
          },
        });
      return Response.json({ messages: [{ id: "already-sent" }] });
    });
    expect(await sendCertificateAlertEmail(delivery)).toBe("already-sent");
    expect(calls.proxy.mock.calls.some((call) => call[1].endsWith("/send"))).toBe(false);
  });
  it.each(["timeout", "server", "missing-id"])(
    "requires review after an ambiguous %s send",
    async (failure) => {
      const normal = calls.proxy.getMockImplementation()!;
      calls.proxy.mockImplementation(async (name, path, options) => {
        if (path.endsWith("/send")) {
          if (failure === "timeout") throw new Error("timeout");
          if (failure === "server") return new Response("", { status: 503 });
          return Response.json({});
        }
        return normal(name, path, options);
      });
      await expect(sendCertificateAlertEmail(delivery)).rejects.toMatchObject({
        disposition: "REVIEW",
      });
    },
  );
  it("does not send when Sent cannot be checked", async () => {
    calls.proxy
      .mockResolvedValueOnce(Response.json({ emailAddress: "qpemissions@gmail.com" }))
      .mockResolvedValueOnce(new Response("", { status: 503 }));
    await expect(sendCertificateAlertEmail(delivery)).rejects.toMatchObject({
      disposition: "RETRY",
    });
    expect(calls.proxy.mock.calls.some((call) => call[1].endsWith("/send"))).toBe(false);
  });
});
