import { randomUUID } from "node:crypto";
import {
  explicitDate,
  fingerprint,
  clean,
  writtenDate,
  type OfficialDocument,
  SourceError,
} from "./public-content";
import { briefItemSchema, type BriefItem, type Coverage, type DocumentSnapshot } from "./rules";

const topics: [BriefItem["topic"], RegExp][] = [
  ["KIOSK", /\b(?:kiosks?|tag renewal machines?)\b/i],
  [
    "TRAINING",
    /\b(?:training|webinars?|workshops?|industry events?|advisory board|conferences?|classes|seminars?|training calendars?)\b/i,
  ],
  ["PRICING", /\b(?:pricing|price|fees?|surcharge|convenience charge)\b/i],
  [
    "CERTIFICATES",
    /\b(?:e[ -]?certs?|electronic certificates?|certificate ordering|certificates? (?:purchases?|orders?))\b/i,
  ],
  [
    "PORTAL",
    /\b(?:analy[sz]ers?|portal|dashboard|vehicle reference table|\bVRT\b|system (?:maintenance|outage))\b/i,
  ],
  [
    "INSPECTOR",
    /\binspectors?\b.{0,65}\b(?:certif\w*|licen\w*|renew\w*|qualifications?|recertif\w*)\b/i,
  ],
  [
    "STATION",
    /\b(?:stations?\b.{0,65}\b(?:certif\w*|licen\w*|renew\w*|authoriz\w*|recertif\w*)|recertif\w*\b.{0,25}\bstations?)\b/i,
  ],
  [
    "PROCEDURES",
    /\b(?:emissions?|inspection and maintenance|inspection procedures?|testing (?:requirements?|procedures?)|model year|391-3-20|retests?|test procedures?|program rules)\b/i,
  ],
];
export function topicFor(text: string) {
  return topics.find(([, pattern]) => pattern.test(text))?.[0];
}
const changeWords =
  /\b(?:new|update[ds]?|chang(?:e|es|ed|ing)|start(?:s|ing)?|begin(?:s|ning)?|now|effective|replac\w*|end(?:s|ing)?|launch\w*|clos(?:e|ed|es|ure)|open(?:s|ed|ing)?|mov(?:e|ed|es|ing)|resum\w*|must|deadline|register|scheduled|will|announce\w*|propos\w*|adopt\w*)\b/i;
const actionWords =
  /\b(?:must|should|please|submit|register|renew|order|contact|download|apply|complete|sign up|check)\b/i;
const segments = new Intl.Segmenter("en-US", { granularity: "sentence" });
const prose = (text: string) => [...segments.segment(text)].map(({ segment }) => clean(segment));
const canonical = (text: string) =>
  clean(text)
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const sectionId = (text: string) => fingerprint(canonical(text));

function sections(document: OfficialDocument, index: boolean) {
  // Paragraphs keep HTML structure. The flattened sentence pass also repairs PDF line wraps.
  const paragraphs = index
    ? document.paragraphs.filter(
        (paragraph) =>
          !document.links.some(
            ({ title }) =>
              paragraph === title ||
              (paragraph.startsWith(title + " ") &&
                /^\s*\((?:updated\s+)?[^)]*\)\s*$/i.test(paragraph.slice(title.length))),
          ),
      )
    : document.paragraphs;
  return [
    ...new Set(
      [...paragraphs.flatMap(prose), ...(!index ? prose(document.text) : [])].filter(
        (line) => line.length >= 28 && line.length <= 850 && line.split(" ").length >= 5,
      ),
    ),
  ];
}

function firstDate(text: string, prefix: string) {
  const dates = new RegExp(`(?:${prefix})[\\s:–-]+(${writtenDate})(?!\\d)`, "gi");
  for (const match of text.matchAll(dates)) {
    const before = text.slice(Math.max(0, match.index - 120), match.index);
    const clause = before.split(/[.!?;]+/).at(-1) ?? "";
    if (
      /\b(?:proposed|tentative|anticipated|estimated|originally|previously|formerly|no longer|not yet)\b[^,]*$/i.test(
        clause,
      ) ||
      /^(?:\s|,)*(?:if approved|subject to change|has been cance(?:lled|led)|was cance(?:lled|led))\b/i.test(
        text.slice(match.index + match[0].length),
      )
    )
      continue;
    const date = explicitDate(match[1]);
    if (date) return date;
  }
  return "";
}

function excerpt(text: string, maxWords: number, limit: number) {
  const words = text.split(" ");
  const trimmed = words.slice(0, maxWords).join(" ");
  return trimmed.length === text.length && text.length <= limit
    ? text
    : trimmed.slice(0, limit - 1).replace(/\s+\S*$/, "") + "…";
}

export function makeDigest(
  document: OfficialDocument,
  options: {
    prior?: DocumentSnapshot;
    catalogedPreviously: boolean;
    coverage: Coverage;
    listedDate?: string;
    listingTitle?: string;
    fixedTopic?: BriefItem["topic"];
    index?: boolean;
  },
): { snapshot: DocumentSnapshot; item?: BriefItem; dedupeKey?: string } {
  const lines = sections(document, !!options.index);
  const keys = [...new Set(lines.map(sectionId))].sort();
  const snapshot = { url: document.url, sections: keys, fingerprint: fingerprint(keys.join("")) };
  const sourceDate =
    [document.sourceDate, options.listedDate]
      .filter((date): date is string => !!date)
      .sort()
      .at(-1) ?? "";
  const inCoverage =
    sourceDate >= options.coverage.coverageStart && sourceDate <= options.coverage.coverageEnd;
  const title = clean(options.listingTitle || document.title);
  const topic =
    options.fixedTopic ??
    topicFor(title) ??
    topicFor(lines.find((line) => topicFor(line) && changeWords.test(line)) ?? "");
  const previous = new Set(options.prior?.sections ?? []);
  const changed = lines.filter((line) => !previous.has(sectionId(line)));
  const eventPrefix =
    "\\b(?:event date|training date|workshop date|webinar date|course date|session date|held on|takes place on|scheduled for|meets on)";
  const eventDate = firstDate(document.text, eventPrefix);
  const newlyListed =
    !options.prior && options.catalogedPreviously && !sourceDate && !options.index;
  const materiallyChanged = !!options.prior && snapshot.fingerprint !== options.prior.fingerprint;
  if (!inCoverage && !newlyListed && !materiallyChanged) return { snapshot };
  if (!topic) return { snapshot };
  // Index headings and links alone are never evidence. An index can publish a dated inline
  // announcement or a substantive changed paragraph on a monitored program/kiosk page.
  const candidates = (materiallyChanged ? changed : lines).filter(
    (line) =>
      !/^published\b|^last updated\b/i.test(line) &&
      (!options.index || (topicFor(line) && changeWords.test(line) && /[.!?]$/.test(line))),
  );
  if (!title || !candidates.length) {
    if (inCoverage && !options.index)
      throw new SourceError("A current official notice has no verifiable announcement text.");
    return { snapshot };
  }
  const proposed = /\b(?:proposed|proposal|draft rule)\b/i.test(`${title} ${document.title}`);
  const scored = candidates
    .filter(
      (line) =>
        !proposed ||
        /propos|public (?:comment|hearing)|comments (?:are|must)|will hold/i.test(line),
    )
    .map((line) => ({
      line,
      score:
        Number(topicFor(line) === topic) * 4 +
        Number(changeWords.test(line)) * 3 +
        Number(/[.!?]$/.test(line)) +
        Number(line.length <= 170),
    }))
    .sort((a, b) => b.score - a.score);
  const best = scored[0];
  if (
    !best ||
    (materiallyChanged && !inCoverage && !changeWords.test(best.line) && !topicFor(best.line))
  ) {
    if (inCoverage && !options.index)
      throw new SourceError("A current official notice could not be verified.");
    return { snapshot };
  }
  if (
    newlyListed &&
    !changeWords.test(best.line) &&
    !(eventDate && eventDate >= options.coverage.coverageStart)
  )
    return { snapshot };
  const text = document.text;
  const explicitAudience = document.paragraphs.find((paragraph) =>
    /^\s*(?:who it affects|audience|applies to)\s*:/i.test(paragraph),
  );
  const audience =
    explicitAudience?.replace(/^.*?:\s*/, "") ||
    best.line.match(
      /\b(?:certified (?:emissions )?inspectors?|station owners(?: and managers)?|station managers|(?:participating|eligible) counties|Georgia motorists)\b/i,
    )?.[0] ||
    title.match(/\b(?:inspectors?|station owners(?: and managers)?|station managers)\b/i)?.[0] ||
    "See the official notice for applicability.";
  const effectiveDate = proposed
    ? ""
    : firstDate(
        text,
        "\\b(?:effective(?: date| on| as of)?|takes effect(?: on)?|goes into effect(?: on)?)",
      );
  const deadline = firstDate(
    text,
    "\\b(?:deadline(?: is| for (?:comments|registration|applications))?|(?:comments|applications|registration) (?:are |is )?due(?: by| on)?|(?:submit|register|renew)[^.]{0,55}\\bby)",
  );
  const action = scored.find(
    ({ line }) => actionWords.test(line) && line.length <= 175 && line !== best.line,
  )?.line;
  const summary = excerpt(best.line, 22, 240);
  const evidenceKey = sectionId([best.line, effectiveDate, deadline, eventDate].join(" "));
  const item = briefItemSchema.safeParse({
    id: randomUUID(),
    headline: excerpt(title, 18, 120),
    summary,
    audience: excerpt(audience, 12, 130),
    sourceUrl: document.url,
    sourceDate,
    effectiveDate,
    deadline,
    eventDate,
    action: action ? excerpt(action, 14, 170) : "",
    topic,
    priority:
      deadline && deadline >= options.coverage.coverageStart
        ? "DEADLINE"
        : proposed || topic === "TRAINING"
          ? "INFORMATION"
          : "OPERATIONS",
    evidenceKey,
  });
  if (!item.success) throw new SourceError("The generated notice failed validation.");
  return { snapshot, item: item.data, dedupeKey: evidenceKey };
}
