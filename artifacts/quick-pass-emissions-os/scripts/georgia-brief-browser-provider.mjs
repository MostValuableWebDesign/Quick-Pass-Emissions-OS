import { readFileSync } from "node:fs";
import path from "node:path";
import { assertOwnedDatabase } from "./e2e-safety.mjs";

assertOwnedDatabase(process.env);
if (process.env.E2E_GEORGIA_BRIEF_ONLY !== "1" || !process.env.E2E_PRIVATE_DIR)
  throw new Error("The synthetic briefing source requires an owned preview.");

const stateFile = path.join(process.env.E2E_PRIVATE_DIR, "georgia-brief-source-state.txt");
const original = globalThis.fetch;
const official = ["cleanairforce.com", "epd.georgia.gov"];

globalThis.fetch = async (input, init) => {
  const url = new URL(
    typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
  );
  if (!official.includes(url.hostname)) return original(input, init);
  if (!url.pathname.startsWith("/brief-preview/"))
    throw new Error("Live briefing requests are disabled in the owned preview.");
  const state = readFileSync(stateFile, "utf8").trim();
  if (state === "failure" && url.hostname === "epd.georgia.gov")
    return new Response(null, { status: 503 });
  const html = (body) =>
    new Response(`<main>${body}</main>`, { headers: { "content-type": "text/html" } });
  switch (url.pathname) {
    case "/brief-preview/index":
      return html(`<h1>Official preview notices</h1><p>Public notices for Georgia stations and inspectors.</p>
        <p><a href="/brief-preview/analyzer">Preview analyzer update</a> (Nov. 4, 2026)</p>
        ${url.hostname === "cleanairforce.com" ? '<p><a href="/brief-preview/workshop">Preview inspector training workshop</a> (Nov. 5, 2026)</p>' : ""}`);
    case "/brief-preview/analyzer":
      return html(
        "<h1>Preview analyzer update</h1><p>Georgia inspectors will receive an analyzer software update for OBD testing.</p><p>Effective date: November 17, 2026.</p>",
      );
    case "/brief-preview/workshop":
      return html(
        "<h1>Preview inspector training workshop</h1><p>Georgia certified inspectors can attend a new training workshop for testing procedures.</p><p>Event date: November 20, 2026.</p>",
      );
    default:
      return new Response(null, { status: 404 });
  }
};
