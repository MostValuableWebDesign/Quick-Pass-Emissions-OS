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
