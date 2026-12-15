import pLimit from "p-limit";
import { z } from "zod";
import { addDays } from "@/lib/time";
import { makeDigest, topicFor } from "./digest";
import {
  clean,
  readOfficialDocument,
  SourceError,
  type OfficialDocument,
  type OfficialLink,
} from "./public-content";
import {
  officialUrl,
  sourceSchema,
  type BriefItem,
  type BriefSource,
  type Coverage,
  type DocumentSnapshot,
  type SourceCheck,
} from "./rules";

const gcaf = "https://cleanairforce.com";
const epd = "https://epd.georgia.gov";
const dor = "https://dor.georgia.gov";
const officialRules = {
  id: "sos-im",
  name: "Georgia I/M rule notices",
  url: epd + "/subject-391-3-20",
  expectedHeading: "Subject 391-3-20",
  kind: "RULES",
} satisfies BriefSource;

const defaults: BriefSource[] = [
  {
    id: "gcaf-station-notices",
    name: "Georgia’s Clean Air Force · Station Notices",
    url: gcaf + "/stations/owners-managers/station-notices",
    expectedHeading: "Station Notices",
    kind: "NOTICES",
  },
  {
    id: "gcaf-station-resources",
    name: "Georgia’s Clean Air Force · Forms and Program Info",
    url: gcaf + "/common/forms-and-programs",
    expectedHeading: "Forms and Program Info",
    kind: "RESOURCES",
  },
  {
    id: "epd-im",
    name: "Georgia EPD · Inspection and Maintenance",
    url:
      epd +
      "/air-protection-branch/air-branch-programs/mobile-and-area-sources-program/inspection-and",
    expectedHeading: "Inspection and Maintenance",
    kind: "RESOURCES",
  },
  {
    id: "epd-proposals",
    name: "Georgia EPD · Proposed Rules",
    url: epd + "/public-announcements-0/proposed-rules",
    expectedHeading: "Proposed Rules",
    kind: "RULES",
  },
  officialRules,
  {
    id: "dor-kiosk",
    name: "Georgia DOR · Self-Service Tag Kiosks",
    url: dor + "/mvd-self-service-tag-kiosk-faq",
    expectedHeading: "What is a participating county",
    kind: "KIOSK_PAGE",
  },
  {
    id: "dor-kiosk-news",
    name: "Georgia DOR · Kiosk news",
    url: dor + "/press-releases",
    expectedHeading: "Press Releases",
    kind: "DOR_NEWS",
  },
];

const sourceList = z.array(z.unknown()).min(1).max(12);
export function configuredBriefSources(raw = process.env.GEORGIA_BRIEF_SOURCES) {
  if (!raw?.trim()) return defaults;
  // Existing installations with the original manual SOS rule entry get the official
  // agency's machine-readable equivalent automatically.
  try {
    const sources = sourceList.parse(JSON.parse(raw)).map((entry) => {
      const old = z.object({ id: z.string(), mode: z.string().optional() }).parse(entry);
      if (old.id === "sos-im" && old.mode === "MANUAL") return officialRules;
      if (old.mode === "MANUAL") throw new Error("An automatic source URL is required.");
      const known = defaults.find(({ id }) => id === old.id);
      return sourceSchema.parse({ kind: known?.kind, ...(entry as object) });
    });
    if (
      new Set(sources.map(({ id }) => id)).size !== sources.length ||
      new Set(sources.map(({ url }) => url)).size !== sources.length
    )
      throw new Error("Sources must be unique.");
    return sources;
  } catch {
    throw new SourceError(
      "Check GEORGIA_BRIEF_SOURCES. Each required source needs a unique official URL and a page heading.",
    );
  }
}

const resourceTitles =
  /\b(?:training calendar|current rules|certification training|e-?cert(?:ificate)?s? purchases|who gets tested when|question & answer|important update|(?:inspector|station|analy[sz]er|portal|dashboard|pricing|inspections?)\b.{0,45}\b(?:notice|bulletin|workshop|update|price change|renewal (?:deadline|notice)|training event|training dates)|(?:industry|advisory board)\b.{0,30}\b(?:event|meeting))\b/i;
const ruleTitles =
  /\b(?:391-3-20|rules for (?:enhanced )?inspection and maintenance|current rules for inspection and maintenance)\b/i;
const excluded = /\b(?:survey|download materials|spanish|mandarin|korean|vietnamese)\b/i;
const transactionalForms =
  /\b(?:information update (?:form)?|contact information update|application form|closeout form)\b/i;
const isRecent = (link: OfficialLink, coverage: Coverage) =>
  !!link.listedDate &&
  link.listedDate >= addDays(coverage.coverageStart, -120) &&
  link.listedDate <= coverage.coverageEnd;
const inWindow = (link: OfficialLink, coverage: Coverage) =>
  !!link.listedDate &&
  link.listedDate >= coverage.coverageStart &&
  link.listedDate <= coverage.coverageEnd;

function preferLinks(links: OfficialLink[]) {
  const unique = new Map<string, OfficialLink>();
  for (const link of links) {
    if (link.url.length > 900) continue;
    const previous = unique.get(link.url);
    if (!previous || (link.listedDate ?? "") > (previous.listedDate ?? ""))
      unique.set(link.url, link);
  }
  return [...unique.values()];
}

function noticeLinks(
  kind: BriefSource["kind"],
  links: OfficialLink[],
  coverage: Coverage,
  previous: Map<string, DocumentSnapshot>,
) {
  const filtered = preferLinks(links).filter((link) => {
    const { title, url, listedDate } = link;
    if (listedDate && listedDate > coverage.coverageEnd) return false;
    if (excluded.test(title) || excluded.test(url)) return false;
    if (/\.docx?$/i.test(new URL(url).pathname) && !inWindow(link, coverage)) return false;
    const recent = isRecent(link, coverage);
    switch (kind) {
      case "DOR_NEWS":
        return topicFor(title) === "KIOSK" && (recent || !listedDate);
      case "RULES":
        return ruleTitles.test(title);
      case "RESOURCES":
        return (
          !transactionalForms.test(title) &&
          ((recent && !!topicFor(title)) || resourceTitles.test(title))
        );
      case "NOTICES":
        return recent || (!listedDate && !!topicFor(title));
      case "KIOSK_PAGE":
        return (recent || previous.has(url)) && topicFor(title) === "KIOSK";
      case "PAGE":
        return false;
    }
  });
  if (kind !== "RULES") return filtered;
  // Georgia EPD's subject archive presents the newest rule package first. Keep the
  // newest six entries plus any explicitly current or previously monitored package links.
  return filtered.filter(
    (link, index) => index < 6 || inWindow(link, coverage) || previous.has(link.url),
  );
}

type Candidate = { item: BriefItem; dedupeKey: string; fingerprint: string };
const fetchLimit = 8;
const maxDocuments = 100;

export async function collectBrief(
  sources: BriefSource[],
  previous: SourceCheck[],
  coverage: Coverage,
  fetchPage: typeof fetch = fetch,
) {
  const limit = pLimit(fetchLimit);
  const deadline = AbortSignal.timeout(95_000);
  const cache = new Map<string, Promise<OfficialDocument>>();
  const knownDocuments = new Map(
    previous.flatMap((check) => check.documents ?? []).map((doc) => [doc.url, doc]),
  );
  function read(url: string) {
    const cached = cache.get(url);
    if (cached) return cached;
    if (cache.size >= maxDocuments)
      throw new SourceError("The official sources exceed the weekly document verification limit.");
    const task = limit(() => readOfficialDocument(url, fetchPage, deadline));
    cache.set(url, task);
    return task;
  }
  async function index(spec: Pick<BriefSource, "url" | "expectedHeading">) {
    const page = await read(spec.url);
    const searchable = clean(page.title + " " + page.text).toLowerCase();
    if (!searchable.includes(clean(spec.expectedHeading).toLowerCase()))
      throw new SourceError("The expected official page heading was unavailable.");
    return page;
  }
  async function archiveLinks(url: string, expectedHeading: string) {
    const links: OfficialLink[] = [];
    const visited = new Set<string>();
    const archive = new URL(url);
    for (let page = await index({ url, expectedHeading }); ;) {
      visited.add(page.url);
      links.push(...page.links);
      if (
        !page.nextPage ||
        page.links.some((link) => link.listedDate && link.listedDate < coverage.coverageStart)
      )
        return links;
      const next = new URL(page.nextPage);
      if (
        !officialUrl(next.href, true) ||
        next.origin !== archive.origin ||
        next.pathname !== archive.pathname ||
        visited.has(next.href) ||
        visited.size >= 20
      )
        throw new SourceError(
          "The official press-release archive could not be checked through the coverage start.",
        );
      page = await index({ url: next.href, expectedHeading });
    }
  }
  const checks = await Promise.all(
    sources.map(async (source) => {
      const { id, name, url } = source;
      const base = { id, name, url };
      const items: Candidate[] = [];
      try {
        let main: OfficialDocument;
        try {
          main = await index(source);
        } catch (error) {
          if (!source.fallback) throw error;
          main = await index(source.fallback);
        }
        const priorSource = previous.find((check) => check.id === id);
        const documents = new Map<string, DocumentSnapshot>();
        const catalogedPreviously = !!priorSource?.documents && priorSource.checkedUrl === main.url;
        function digest(doc: OfficialDocument, link?: OfficialLink, fromIndex = false) {
          const result = makeDigest(doc, {
            coverage,
            catalogedPreviously,
            index: fromIndex,
            prior: knownDocuments.get(doc.url),
            listedDate: link?.listedDate,
            listingTitle: link?.title,
            fixedTopic:
              source.kind === "KIOSK_PAGE" || source.kind === "DOR_NEWS" ? "KIOSK" : undefined,
          });
          documents.set(doc.url, result.snapshot);
          if (result.item && result.dedupeKey)
            items.push({
              item: result.item,
              dedupeKey: result.dedupeKey,
              fingerprint: result.snapshot.fingerprint,
            });
        }
        let links = main.links;
        if (source.kind === "DOR_NEWS") {
          const years =
            Number(coverage.coverageEnd.slice(0, 4)) - Number(coverage.coverageStart.slice(0, 4));
          if (years > 2)
            throw new SourceError(
              "The press-release coverage exceeds the supported archive range.",
            );
          const wanted = Array.from({ length: years + 1 }, (_, index) =>
            String(Number(coverage.coverageStart.slice(0, 4)) + index),
          );
          const annual = await Promise.all(
            wanted.map((year) => {
              if (main.url === dor + "/press-releases")
                return archiveLinks(`${main.url}/${year}`, `Press Releases: ${year}`);
              const link = links.find(
                (candidate) =>
                  officialUrl(candidate.url, true) &&
                  candidate.title === year &&
                  /press-releases/.test(candidate.url),
              );
              if (!link)
                throw new SourceError(
                  `The official ${year} press-release archive was unavailable.`,
                );
              return archiveLinks(link.url, year);
            }),
          );
          links = annual.flat();
        }
        // Some publishers embed a notice in the document itself. Keep its meaningful text
        // separate from the linked notices. A rule PDF fallback is itself the primary document.
        digest(main, undefined, source.kind !== "PAGE" && !!main.links.length);
        const targets = noticeLinks(source.kind, links, coverage, knownDocuments);
        const failures = await Promise.all(
          targets.map(async (link) => {
            if (!officialUrl(link.url, true))
              return inWindow(link, coverage)
                ? "A current linked notice is outside the approved official sites."
                : undefined;
            try {
              const document = await read(link.url);
              digest(document, link);
            } catch (error) {
              return error instanceof SourceError
                ? `${link.title.slice(0, 90)} — ${error.message}`
                : `${link.title.slice(0, 90)} — Could not verify the linked official notice.`;
            }
          }),
        );
        const failed = failures.filter(Boolean);
        if (failed.length)
          return {
            check: {
              ...base,
              state: "FAILED",
              checkedUrl: main.url,
              documentCount: documents.size,
              diagnostic: failed.slice(0, 3).join(" "),
            } satisfies SourceCheck,
            items: [],
          };
        return {
          check: {
            ...base,
            state: "COMPLETE",
            checkedUrl: main.url,
            documentCount: documents.size,
            documents: [...documents.values()].sort((a, b) => a.url.localeCompare(b.url)),
          } satisfies SourceCheck,
          items,
        };
      } catch (error) {
        const diagnostic =
          error instanceof SourceError
            ? error.message
            : "Could not retrieve or verify this official source.";
        return { check: { ...base, state: "FAILED", diagnostic } satisfies SourceCheck, items: [] };
      }
    }),
  );
  return {
    checks: checks.map(({ check }) => check),
    candidates: checks.flatMap(({ items }) => items),
  };
}
