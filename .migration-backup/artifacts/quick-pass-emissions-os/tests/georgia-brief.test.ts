import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";
import {
  coverageFor,
  dueEdition,
  monday,
  officialUrl,
  type BriefSource,
} from "@/modules/georgia-brief/rules";
import { collectBrief, configuredBriefSources } from "@/modules/georgia-brief/sources";

const index = "https://cleanairforce.com/fixture-notices";
const docUrl = "https://cleanairforce.com/fixture-notice";
const source: BriefSource = {
  id: "fixture",
  name: "Station Notices",
  url: index,
  expectedHeading: "Station Notices",
  kind: "NOTICES",
};
const period = { coverageStart: "2026-11-02", coverageEnd: "2026-11-09" };
const html = (body: string) =>
  new Response(`<main>${body}</main>`, { headers: { "content-type": "text/html" } });
const list = (body: string) =>
  html(`<h1>Station Notices</h1><p>Official program notices for Georgia stations.</p>${body}`);
const notice = (value: string) =>
  html(`<h1>Inspector training workshop</h1><p>${value}</p><p>Event date: November 20, 2026.</p>`);

describe("automatic Georgia Weekly Brief sources", () => {
  it("runs at Monday 8 Eastern across DST and overlaps the last covered date", () => {
    expect(dueEdition(new Date("2026-03-02T12:59:59Z"))).toBeNull();
    expect(dueEdition(new Date("2026-03-02T13:00:00Z"))).toBe("2026-03-02");
    expect(dueEdition(new Date("2026-03-09T11:59:59Z"))).toBeNull();
    expect(dueEdition(new Date("2026-03-09T12:00:00Z"))).toBe("2026-03-09");
    expect(dueEdition(new Date("2026-03-12T15:00:00Z"))).toBe("2026-03-09");
    expect(coverageFor("2026-11-09", new Date("2026-11-10T15:00:00Z"), "2026-10-26")).toEqual({
      coverageStart: "2026-10-26",
      coverageEnd: "2026-11-10",
    });
    expect(monday.safeParse("2026-02-31").success).toBe(false);
  });

  it("reads the linked notice, treats instructions in markup as data, and keeps event and publication dates separate", async () => {
    const fetcher = vi.fn(async (url) =>
      String(url) === index
        ? list(
            '<p><a href="/fixture-notice">Inspector training workshop</a> (Updated Nov. 6, 2026)</p>',
          )
        : html(
            '<h1>Inspector training workshop</h1><script>throw new Error("ignored")</script><p>Georgia certified inspectors can attend a new training workshop for OBD testing.</p><p>Event date: November 20, 2026.</p><p>Registration deadline: November 16, 2026.</p>',
          ),
    );
    const { checks, candidates } = await collectBrief([source], [], period, fetcher);
    expect(checks[0]).toMatchObject({ state: "COMPLETE", documentCount: 2 });
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([index, docUrl]);
    expect(candidates[0].item).toMatchObject({
      topic: "TRAINING",
      sourceUrl: docUrl,
      sourceDate: "2026-11-06",
      effectiveDate: "",
      eventDate: "2026-11-20",
      deadline: "2026-11-16",
      summary: expect.stringContaining("new training workshop"),
    });
  });

  it("reads an actual official PDF and preserves proposal status", async () => {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage();
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    page.drawText("Georgia EPD proposes an update to emissions testing rules.", {
      x: 30,
      y: 700,
      font,
      size: 11,
    });
    page.drawText("Submit public comments by November 30, 2026.", {
      x: 30,
      y: 650,
      font,
      size: 11,
    });
    page.drawText("Proposed effective date: December 8, 2026.", { x: 30, y: 600, font, size: 11 });
    const bytes = Buffer.from(await pdf.save());
    const result = await collectBrief([source], [], period, async (url) =>
      String(url) === index
        ? list('<p><a href="/fixture.pdf">Proposed emissions testing rules</a> (Nov. 6, 2026)</p>')
        : new Response(bytes, { headers: { "content-type": "application/pdf" } }),
    );
    expect(result.checks[0].state).toBe("COMPLETE");
    expect(result.candidates[0].item).toMatchObject({
      effectiveDate: "",
      deadline: "2026-11-30",
      sourceUrl: "https://cleanairforce.com/fixture.pdf",
    });
    expect(result.candidates[0].item.summary).toContain("proposes");
  });

  it("uses the announced event date and excludes its prior date and tentative effective dates", async () => {
    const { candidates } = await collectBrief([source], [], period, async (url) =>
      String(url) === index
        ? list('<p><a href="/fixture-notice">Inspector training workshop</a> (Nov. 6, 2026)</p>')
        : html(
            "<h1>Inspector training workshop</h1><p>Georgia certified inspectors can attend a rescheduled training workshop.</p><p>The workshop was originally scheduled for November 20, 2026. The workshop takes place on November 23, 2026.</p><p>Tentative effective date: December 8, 2026.</p>",
          ),
    );
    expect(candidates[0].item).toMatchObject({ eventDate: "2026-11-23", effectiveDate: "" });
  });

  it("rechecks unchanged links, ignores old announcements and layout changes, and detects a material update", async () => {
    const sourceList =
      '<p><a href="/fixture-notice">Inspector training workshop</a> (Oct. 28, 2026)</p>';
    let body = "Georgia certified inspectors can attend a new training workshop for OBD testing.";
    let suffix = "";
    const fetcher = async (url: URL | RequestInfo) =>
      String(url) === index ? list(sourceList + suffix) : notice(body);
    const baseline = await collectBrief([source], [], period, fetcher);
    expect(baseline.candidates).toEqual([]); // An old notice can advertise a future event.
    suffix = '<span class="promo">Navigation redesign</span>';
    const same = await collectBrief([source], baseline.checks, period, fetcher);
    expect(same.candidates).toEqual([]);
    body =
      "Georgia certified inspectors can attend a relocated training workshop at the South Center.";
    const changed = await collectBrief([source], same.checks, period, fetcher);
    expect(changed.candidates).toHaveLength(1);
    expect(changed.candidates[0].item.summary).toContain("South Center");
  });

  it("uses a configured equivalent official source and fails closed on an unreadable current document", async () => {
    const fallback = "https://epd.georgia.gov/alternate-fixture";
    const withFallback = {
      ...source,
      fallback: { url: fallback, expectedHeading: source.expectedHeading },
    };
    const alternate = await collectBrief([withFallback], [], period, async (url) =>
      String(url) === index ? new Response(null, { status: 403 }) : list(""),
    );
    expect(alternate.checks[0]).toMatchObject({ state: "COMPLETE", checkedUrl: fallback });
    const failing = await collectBrief([source], [], period, async (url) =>
      String(url) === index
        ? list('<p><a href="/fixture-notice">Inspector training workshop</a> (Nov. 6, 2026)</p>')
        : new Response(null, {
            status: 302,
            headers: { location: "https://unofficial.example.test/" },
          }),
    );
    expect(failing.checks[0]).toMatchObject({
      state: "FAILED",
      diagnostic: expect.stringContaining("outside"),
    });
    expect(failing.candidates).toEqual([]);
    expect(officialUrl("https://dor.georgia.gov.example.test", true)).toBe(false);
    expect(configuredBriefSources(JSON.stringify([{ id: "sos-im", mode: "MANUAL" }]))[0].url).toBe(
      "https://epd.georgia.gov/subject-391-3-20",
    );
  });

  it("follows the official DOR archive to a dated kiosk notice on the next page", async () => {
    const archive = "https://dor.georgia.gov/press-releases";
    const release = archive + "/2026-11-06/new-tag-kiosk";
    const dor = configuredBriefSources("").find((entry) => entry.kind === "DOR_NEWS")!;
    const fetcher = vi.fn(async (url) => {
      if (String(url) === archive)
        return new Response(
          "<title>Press Releases</title><svg><title>Georgia.gov logo</title></svg><main>Official announcements from the Georgia Department of Revenue.</main>",
          { headers: { "content-type": "text/html" } },
        );
      if (String(url) === archive + "/2026")
        return html(
          '<h1>Press Releases: 2026</h1><p>Official news feed.</p><nav><a aria-label="Go to next page" href="?page=1">Next</a></nav>',
        );
      if (String(url) === archive + "/2026?page=1")
        return html(
          `<h1>Press Releases: 2026</h1><p><a href="${release}">New tag renewal kiosk opens</a></p>`,
        );
      return html(
        "<h1>New tag renewal kiosk opens</h1><p>Georgia motorists can renew vehicle registrations at the new tag kiosk in the county office.</p>",
      );
    });
    const { checks, candidates } = await collectBrief([dor], [], period, fetcher);
    expect(checks[0]).toMatchObject({ state: "COMPLETE", documentCount: 2 });
    expect(candidates.map(({ item }) => item)).toMatchObject([
      { topic: "KIOSK", sourceUrl: release, sourceDate: "2026-11-06" },
    ]);
  });
});
