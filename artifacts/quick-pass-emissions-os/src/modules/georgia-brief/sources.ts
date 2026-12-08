import { createHash } from "node:crypto";
import { parse, type DefaultTreeAdapterMap } from "parse5";
import { z } from "zod";
import { dateString } from "@/lib/validation";
import { officialUrl, sourceSchema, type BriefSource, type SourceCheck } from "./rules";

const defaultSources: BriefSource[] = [
  {
    id: "gcaf-station-notices",
    name: "Georgia’s Clean Air Force · Station Notices",
    url: "https://cleanairforce.com/stations/owners-managers/station-notices",
    mode: "AUTO",
    expectedHeading: "Station Notices",
  },
  {
    id: "gcaf-station-resources",
    name: "Georgia’s Clean Air Force · Forms and Program Info",
    url: "https://cleanairforce.com/common/forms-and-programs",
    mode: "AUTO",
    expectedHeading: "Forms and Program Info",
  },
  {
    id: "epd-im",
    name: "Georgia EPD · Inspection and Maintenance",
    url: "https://epd.georgia.gov/air-protection-branch/air-branch-programs/mobile-and-area-sources-program/inspection-and",
    mode: "AUTO",
    expectedHeading: "Inspection and Maintenance",
  },
  {
    id: "epd-proposals",
    name: "Georgia EPD · Proposed Rules",
    url: "https://epd.georgia.gov/public-announcements-0/proposed-rules",
    mode: "AUTO",
    expectedHeading: "Proposed Rules",
  },
  {
    id: "sos-im",
    name: "Georgia Secretary of State · Chapter 391-3-20",
    url: "https://rules.sos.ga.gov/gac/391-3-20",
    mode: "MANUAL",
  },
  {
    id: "dor-kiosk",
    name: "Georgia DOR · Self-Service Tag Kiosks",
    url: "https://dor.georgia.gov/mvd-self-service-tag-kiosk-faq",
    mode: "AUTO",
    expectedHeading: "What is a participating county",
  },
];

const sourceList = z
  .array(sourceSchema)
  .min(1)
  .max(10)
  .refine(
    (sources) =>
      new Set(sources.map(({ id }) => id)).size === sources.length &&
      new Set(sources.map(({ url }) => url)).size === sources.length,
  );

export function configuredBriefSources(value = process.env.GEORGIA_BRIEF_SOURCES) {
  if (!value?.trim()) return defaultSources;
  try {
    return sourceList.parse(JSON.parse(value));
  } catch {
    throw new Error("Check the Georgia Weekly Brief source list configuration.");
  }
}

type Node = DefaultTreeAdapterMap["node"];
const skipTags = new Set([
  "script",
  "style",
  "noscript",
  "svg",
  "template",
  "nav",
  "footer",
  "header",
]);
const normalize = (value: string) => value.normalize("NFKC").replace(/\s+/g, " ").trim();

function nodeText(node: Node): string {
  if ("value" in node && node.nodeName === "#text") return node.value;
  return "childNodes" in node ? node.childNodes.map(nodeText).join("") : "";
}

const monthNames = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
function listingDate(text: string) {
  const match = /^\((?:updated\s+)?([a-z]{3,9})\.?\s+(\d{1,2}),\s+(\d{4})\)/i.exec(text);
  if (!match) return;
  const [, name, day, year] = match;
  const spelling = name.toLowerCase() === "sept" ? "sep" : name.toLowerCase();
  const month =
    monthNames.findIndex((full) => full === spelling || full.slice(0, 3) === spelling) + 1;
  return dateString.safeParse(`${year}-${String(month).padStart(2, "0")}-${day.padStart(2, "0")}`)
    .data;
}

function readContent(html: string, source: BriefSource, finalUrl: string) {
  let main: Node | undefined;
  let body: Node | undefined;
  function locate(node: Node) {
    if ("tagName" in node) {
      if (node.tagName === "body") body = node;
      if (
        !main &&
        (node.tagName === "main" ||
          node.attrs.some(({ name, value }) => name === "role" && value === "main"))
      )
        main = node;
    }
    if ("childNodes" in node) node.childNodes.forEach(locate);
  }
  locate(parse(html));
  const parts: string[] = [];
  const links: string[] = [];
  const noticeLinks: SourceCheck["noticeLinks"] = [];
  function collect(node: Node) {
    if ("tagName" in node) {
      if (skipTags.has(node.tagName) || node.attrs.some(({ name }) => name === "hidden")) return;
      if (node.tagName === "a") {
        const href = node.attrs.find(({ name }) => name === "href")?.value;
        if (href) {
          try {
            const url = new URL(href, finalUrl);
            if (officialUrl(url.href)) {
              links.push(url.href);
              if (source.id === "gcaf-station-notices" && node.parentNode) {
                // This index publishes the date immediately after the linked headline.
                const children = node.parentNode.childNodes;
                const after = children[children.indexOf(node) + 1];
                const listedDate = after && listingDate(normalize(nodeText(after)));
                const title = normalize(nodeText(node)).slice(0, 180);
                if (
                  listedDate &&
                  title &&
                  !noticeLinks.some(
                    (entry) => entry.url === url.href && entry.listedDate === listedDate,
                  )
                )
                  noticeLinks.push({ listedDate, title, url: url.href });
              }
            }
          } catch {
            // Invalid links are irrelevant to detecting a source change.
          }
        }
      }
    }
    if ("value" in node && node.nodeName === "#text") parts.push(node.value);
    if ("childNodes" in node) node.childNodes.forEach(collect);
  }
  const content = main ?? body;
  if (content) collect(content);
  const readable = normalize(parts.join(" "));
  if (
    readable.length < 120 ||
    !readable.toLowerCase().includes(normalize(source.expectedHeading ?? "").toLowerCase())
  )
    throw new Error("The expected official page content was unavailable.");
  return {
    fingerprint: createHash("sha256")
      .update(JSON.stringify([readable, links]))
      .digest("hex"),
    noticeLinks,
  };
}

const maxBytes = 2_000_000;

async function readPage(source: BriefSource, fetchPage: typeof fetch) {
  const signal = AbortSignal.timeout(8_000);
  let url = source.url;
  for (let redirects = 0; redirects < 4; redirects++) {
    if (!officialUrl(url, true))
      throw new Error("The source redirected outside the official domains.");
    const response = await fetchPage(url, {
      cache: "no-store",
      redirect: "manual",
      signal,
      headers: { Accept: "text/html" },
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      const location = response.headers.get("location");
      if (!location) throw new Error("The source returned an invalid redirect.");
      url = new URL(location, url).href;
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`The official site returned HTTP ${response.status}.`);
    }
    if (!response.headers.get("content-type")?.includes("text/html") || !response.body) {
      await response.body?.cancel();
      throw new Error("This format needs a manual review.");
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0;
    let html = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > maxBytes) throw new Error("The source exceeds the automatic check limit.");
        html += decoder.decode(value, { stream: true });
      }
    } finally {
      await reader.cancel();
    }
    return readContent(html + decoder.decode(), source, url);
  }
  throw new Error("The source returned too many redirects.");
}

export async function checkBriefSources(
  sources: BriefSource[],
  previous: SourceCheck[],
  fetchPage: typeof fetch = fetch,
  coverage?: { coverageStart: string; coverageEnd: string },
): Promise<SourceCheck[]> {
  return Promise.all(
    sources.map(async (source): Promise<SourceCheck> => {
      const { id, name, url } = source;
      const base = { id, name, url, fingerprint: null, noticeLinks: [] };
      if (source.mode === "MANUAL") return { ...base, state: "MANUAL" };
      try {
        const { fingerprint, noticeLinks } = await readPage(source, fetchPage);
        const baseline = previous.find(
          (check) => check.id === id && check.url === url,
        )?.fingerprint;
        return {
          ...base,
          fingerprint,
          noticeLinks: coverage
            ? noticeLinks
                .filter(
                  ({ listedDate }) =>
                    listedDate >= coverage.coverageStart && listedDate <= coverage.coverageEnd,
                )
                .sort((a, b) => b.listedDate.localeCompare(a.listedDate))
                .slice(0, 20)
            : [],
          state: !baseline ? "BASELINE" : fingerprint === baseline ? "UNCHANGED" : "CHANGED",
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        const diagnostic =
          /^(The source|The official site|The expected official page|This format)/.test(message)
            ? message
            : "Could not read the official source. Retry or verify it manually.";
        return { ...base, state: "FAILED", diagnostic };
      }
    }),
  );
}
