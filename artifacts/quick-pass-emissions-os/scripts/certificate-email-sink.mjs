// Owned browser-test preload only. Never imported by the application.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { assertOwnedDatabase } from "./e2e-safety.mjs";
assertOwnedDatabase(process.env);
if (process.env.E2E_CERTIFICATE_EMAIL_ONLY !== "1" || !process.env.E2E_PRIVATE_DIR)
  throw new Error("The certificate test sink requires an owned browser fixture.");
const file = path.join(process.env.E2E_PRIVATE_DIR, "certificate-email-sink.json");
const original = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const gmailPath = url.pathname.slice(url.pathname.indexOf("/gmail/v1/"));
  if (url.pathname.includes("/gmail/v1/")) {
    const sink = JSON.parse(await readFile(file, "utf8"));
    if (gmailPath.endsWith("/profile"))
      return Response.json({ emailAddress: "qpemissions@gmail.com" });
    if (gmailPath.endsWith("/messages/send")) {
      const body = JSON.parse(String(init?.body ?? "{}"));
      const mime = Buffer.from(body.raw, "base64url").toString("utf8");
      const header = (name) => mime.match(new RegExp(`^${name}: (.+)$`, "mi"))?.[1]?.trim();
      const key = `certificate-alert/${header("X-Quick-Pass-Certificate-Delivery-ID")}`;
      const id = `synthetic-gmail-${sink.messages.length + 1}`;
      const subject = Buffer.from(
        header("Subject").split("?B?")[1].split("?=")[0],
        "base64",
      ).toString();
      const text = Buffer.from(
        mime.match(/Content-Transfer-Encoding: base64\r\n\r\n([\s\S]*?)\r\n--/)?.[1] ?? "",
        "base64",
      ).toString();
      sink.messages.push({ id, to: [header("To")], subject, text, key, mime });
      sink.keys[key] = id;
      await writeFile(file, JSON.stringify(sink), { mode: 0o600 });
      return Response.json({ id });
    }
    if (gmailPath === "/gmail/v1/users/me/messages") {
      const query = url.searchParams.get("q") ?? "";
      const messages = sink.messages
        .filter((message) =>
          query.startsWith("rfc822msgid:")
            ? message.mime?.includes(`Message-ID: <${query.slice("rfc822msgid:".length)}>`)
            : true,
        )
        .map(({ id }) => ({ id }));
      return Response.json({ messages });
    }
    const message = sink.messages.find((message) => gmailPath.endsWith(`/${message.id}`));
    if (message)
      return Response.json({
        id: message.id,
        labelIds: ["SENT"],
        payload: {
          headers: message.mime
            .split("\r\n\r\n")[0]
            .split("\r\n")
            .map((line) => {
              const colon = line.indexOf(":");
              return { name: line.slice(0, colon), value: line.slice(colon + 1).trim() };
            }),
        },
      });
    throw new Error("Unexpected Gmail test request.");
  }
  if (url.hostname === "api.resend.com" && url.pathname === "/emails") {
    const body = JSON.parse(String(init?.body ?? "{}"));
    const key = new Headers(init?.headers).get("Idempotency-Key");
    if (!key) throw new Error("Test delivery omitted its stable provider key.");
    const sink = JSON.parse(await readFile(file, "utf8"));
    let id = sink.keys[key];
    if (!id) {
      id = `synthetic-certificate-${sink.messages.length + 1}`;
      sink.keys[key] = id;
      sink.messages.push({ id, to: body.to, subject: body.subject, text: body.text, key });
      await writeFile(file, JSON.stringify(sink), { mode: 0o600 });
    }
    return Response.json({ id });
  }
  if (url.hostname !== "localhost" && url.hostname !== "127.0.0.1")
    throw new Error("External networking is disabled in the certificate email fixture.");
  return original(input, init);
};
