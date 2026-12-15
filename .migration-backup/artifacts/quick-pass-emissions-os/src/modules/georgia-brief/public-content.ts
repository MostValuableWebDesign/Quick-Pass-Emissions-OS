import { createHash } from "node:crypto";
import { parse, type DefaultTreeAdapterMap } from "parse5";
import { dateString } from "@/lib/validation";
import { officialUrl } from "./rules";

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];
const skip = new Set(["script", "style", "noscript", "svg", "template", "nav", "footer", "aside"]);
const blocks = new Set(["p", "li", "dd", "td", "h2", "h3", "h4", "figcaption", "blockquote"]);
const months = [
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
export const writtenDate =
  "(?:January|Jan\\.?|February|Feb\\.?|March|Mar\\.?|April|Apr\\.?|May|June|Jun\\.?|July|Jul\\.?|August|Aug\\.?|September|Sept?\\.?|October|Oct\\.?|November|Nov\\.?|December|Dec\\.?)\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}/\\d{1,2}/\\d{4}";

export function explicitDate(value: string) {
  const raw = value.trim();
  const numeric = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw);
  let iso = raw.slice(0, 10);
  if (numeric) iso = `${numeric[3]}-${numeric[1].padStart(2, "0")}-${numeric[2].padStart(2, "0")}`;
  else {
    const named = /^([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i.exec(raw);
    if (named) {
      const name = named[1].toLowerCase().replace(/^sept$/, "sep");
      const month = months.findIndex((full) => full === name || full.slice(0, 3) === name) + 1;
      iso = `${named[3]}-${String(month).padStart(2, "0")}-${named[2].padStart(2, "0")}`;
    }
  }
  return dateString.safeParse(iso).data;
}

export const clean = (text: string) =>
  text
    .normalize("NFKC")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim();
export const fingerprint = (text: string) => createHash("sha256").update(text).digest("hex");

export class SourceError extends Error {}
export type OfficialLink = { url: string; title: string; listedDate?: string };
export type OfficialDocument = {
  url: string;
  title: string;
  text: string;
  paragraphs: string[];
  links: OfficialLink[];
  sourceDate?: string;
  nextPage?: string;
};

const attr = (node: Element, name: string) =>
  node.attrs.find((entry) => entry.name === name)?.value;
const hidden = (node: Element) =>
  skip.has(node.tagName) ||
  attr(node, "hidden") !== undefined ||
  attr(node, "aria-hidden") === "true";

function nodeText(node: Node): string {
  if ("tagName" in node && hidden(node)) return "";
  if ("value" in node && node.nodeName === "#text") return node.value;
  return "childNodes" in node ? node.childNodes.map(nodeText).join(" ") : "";
}

function labeledDate(text: string) {
  const match = new RegExp(
    `^\\s*(?:published|posted|last updated|updated|release date|notice date)(?:\\s+on)?[\\s:–-]+(${writtenDate})(?!\\d)`,
    "i",
  ).exec(text);
  return (match && explicitDate(match[1])) || undefined;
}

function resolveLink(href: string, origin: string) {
  try {
    const url = new URL(href, origin);
    // Fragments do not change the bytes of an official notice.
    url.hash = "";
    return url.href;
  } catch {
    return "";
  }
}

function readHtml(html: string, url: string): OfficialDocument {
  let main: Element | undefined;
  let body: Element | undefined;
  let pageTitle = "";
  let sourceDate: string | undefined;
  let nextPage: string | undefined;
  const metadataDates: string[] = [];
  function locate(node: Node) {
    if ("tagName" in node) {
      if (node.tagName === "body") body = node;
      if (!main && (node.tagName === "main" || attr(node, "role") === "main")) main = node;
      if (node.tagName === "title" && node.parentNode?.nodeName === "head")
        pageTitle = clean(nodeText(node));
      if (
        node.tagName === "a" &&
        (attr(node, "rel")?.split(/\s+/).includes("next") ||
          /^go to next page$/i.test(attr(node, "aria-label") ?? ""))
      ) {
        const href = attr(node, "href");
        if (href) nextPage ??= resolveLink(href, url);
      }
      const property = attr(node, "property") ?? attr(node, "name");
      if (
        node.tagName === "meta" &&
        [
          "article:published_time",
          "article:modified_time",
          "datePublished",
          "dateModified",
        ].includes(property ?? "")
      ) {
        const value = explicitDate(attr(node, "content") ?? "");
        if (value) metadataDates.push(value);
      }
    }
    if ("childNodes" in node) node.childNodes.forEach(locate);
  }
  locate(parse(html));
  const root = main ?? body;
  const text = root ? clean(nodeText(root)) : "";
  const paragraphs: string[] = [];
  const links: OfficialLink[] = [];
  const headings: string[] = [];
  function collect(node: Node) {
    if ("tagName" in node) {
      if (hidden(node)) return;
      const tag = node.tagName;
      if (tag === "h1") headings.push(clean(nodeText(node)));
      if (blocks.has(tag)) {
        const value = clean(nodeText(node));
        if (value) paragraphs.push(value);
      }
      if (tag === "time") {
        const parent = node.parentNode;
        const props = [
          attr(node, "itemprop"),
          attr(node, "class"),
          parent && clean(nodeText(parent)).slice(0, 80),
        ].join(" ");
        if (/publish|posted|updated|modified|release date/i.test(props))
          sourceDate ??= explicitDate(attr(node, "datetime") ?? "") ?? labeledDate(props);
      }
      if (tag === "a") {
        const title = clean(nodeText(node));
        const href = resolveLink(attr(node, "href") ?? "", url);
        if (href && href !== url && title && !href.startsWith("mailto:")) {
          const siblings = node.parentNode?.childNodes ?? [];
          const next = siblings
            .slice(siblings.indexOf(node) + 1)
            .filter((entry) => clean(nodeText(entry)))
            .slice(0, 1);
          const suffix = clean(next.map(nodeText).join(" "));
          const date = new RegExp(`^\\((?:updated\\s+)?(${writtenDate})\\)`, "i").exec(suffix);
          let listedDate = date ? explicitDate(date[1]) : undefined;
          // Drupal release cards and tables keep dates in a nearby row.
          for (
            let parent = node.parentNode, levels = 0;
            !listedDate && parent && levels < 4;
            levels++
          ) {
            if (!("tagName" in parent)) break;
            if (
              ["li", "tr", "article"].includes(parent.tagName) ||
              /(?:card|views-row|listing-item)/i.test(attr(parent, "class") ?? "")
            ) {
              const row = clean(nodeText(parent));
              const time = parent.childNodes.find(
                (child) => "tagName" in child && child.tagName === "time",
              ) as Element | undefined;
              const leading = row
                .replace(title, "")
                .trim()
                .match(new RegExp(`^(${writtenDate})(?:$|\\s|[|–])`, "i"));
              listedDate =
                (time && explicitDate(attr(time, "datetime") ?? "")) ||
                labeledDate(row) ||
                (leading ? explicitDate(leading[1]) : undefined);
              break;
            }
            parent = parent.parentNode;
          }
          const release = new URL(href);
          const releaseDate =
            release.hostname === "dor.georgia.gov" &&
            /^\/press-releases\/(\d{4}-\d{2}-\d{2})\//.exec(release.pathname);
          if (releaseDate) listedDate ??= explicitDate(releaseDate[1]);
          links.push({ url: href, title, listedDate });
        }
      }
    }
    if ("childNodes" in node) node.childNodes.forEach(collect);
  }
  if (root) collect(root);
  const title =
    headings.find((heading) => heading && !/\blogo$/i.test(heading)) ||
    pageTitle.split(/\s[–|—]\s/)[0] ||
    "";
  return {
    url,
    title,
    text,
    paragraphs: [...new Set(paragraphs)],
    links,
    nextPage,
    sourceDate:
      metadataDates.sort().at(-1) ??
      sourceDate ??
      paragraphs.slice(0, 5).map(labeledDate).find(Boolean),
  };
}

async function readPdf(bytes: Uint8Array, url: string): Promise<OfficialDocument> {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: bytes, verbosity: 0, useSystemFonts: true, stopAtErrors: true });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 50)
      throw new SourceError("The official PDF exceeds the 50-page verification limit.");
    const paragraphs: string[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      let line = "";
      for (const item of content.items) {
        if (!("str" in item)) continue;
        line += " " + item.str;
        if (item.hasEOL) {
          if (clean(line)) paragraphs.push(clean(line));
          line = "";
        }
      }
      if (clean(line)) paragraphs.push(clean(line));
      page.cleanup();
    }
    const text = clean(paragraphs.join(" "));
    return {
      url,
      title: "",
      text,
      paragraphs,
      links: [],
      sourceDate: paragraphs.slice(0, 8).map(labeledDate).find(Boolean),
    };
  } finally {
    await task.destroy();
  }
}

export async function readOfficialDocument(
  destination: string,
  fetchPage: typeof fetch,
  deadline: AbortSignal,
) {
  const signal = AbortSignal.any([deadline, AbortSignal.timeout(9_000)]);
  let url = destination;
  for (let redirects = 0; redirects < 5; redirects++) {
    if (!officialUrl(url, true))
      throw new SourceError("The document redirected outside the approved official sites.");
    const response = await fetchPage(url, {
      redirect: "manual",
      cache: "no-store",
      signal,
      headers: { Accept: "text/html, application/pdf" },
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      url = resolveLink(response.headers.get("location") ?? "", url);
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new SourceError(`The official site returned HTTP ${response.status}.`);
    }
    if (!response.body) throw new SourceError("The official site returned an empty response.");
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 5_000_000)
          throw new SourceError("The official document exceeds the 5 MB verification limit.");
        chunks.push(value);
      }
    } finally {
      await reader.cancel();
    }
    const bytes = Buffer.concat(chunks, size);
    const contentType = response.headers.get("content-type") ?? "";
    const pdf = bytes.subarray(0, 5).toString() === "%PDF-";
    if (!pdf && !contentType.includes("text/html"))
      throw new SourceError("The official document is not a supported HTML page or text PDF.");
    const document = pdf
      ? await readPdf(Uint8Array.from(bytes), url)
      : readHtml(bytes.toString("utf8"), url);
    if (
      document.text.length < 30 ||
      /^(access denied|you have been blocked|just a moment)/i.test(document.title)
    )
      throw new SourceError("Could not verify readable official document text.");
    return document;
  }
  throw new SourceError("The official site returned too many redirects.");
}
