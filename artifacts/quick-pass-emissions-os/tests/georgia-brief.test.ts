import { describe, expect, it, vi } from "vitest";
import { coverageFor, dueEdition, monday, officialUrl } from "@/modules/georgia-brief/rules";
import { checkBriefSources, configuredBriefSources } from "@/modules/georgia-brief/sources";

const html = (body: string) =>
  new Response(
    `<html><body><nav>Navigation</nav><main><h1>Station Notices</h1><p>${body.repeat(16)}</p></main></body></html>`,
    { headers: { "content-type": "text/html" } },
  );
const source = configuredBriefSources("").find(({ id }) => id === "gcaf-station-notices")!;

describe("Georgia weekly briefing calendar and sources", () => {
  it("runs at 8 Monday Eastern across daylight saving time and catches a missed tick", () => {
    expect(dueEdition(new Date("2026-03-02T12:59:59Z"))).toBeNull();
    expect(dueEdition(new Date("2026-03-02T13:00:00Z"))).toBe("2026-03-02");
    expect(dueEdition(new Date("2026-03-09T11:59:59Z"))).toBeNull();
    expect(dueEdition(new Date("2026-03-09T12:00:00Z"))).toBe("2026-03-09");
    expect(dueEdition(new Date("2026-03-12T15:00:00Z"))).toBe("2026-03-09");
    expect(coverageFor("2026-03-09")).toEqual({
      coverageStart: "2026-03-02",
      coverageEnd: "2026-03-08",
    });
    expect(coverageFor("2026-03-09", "2026-02-22").coverageStart).toBe("2026-02-23");
    expect(monday.safeParse("2026-02-31").success).toBe(false);
  });

  it("distinguishes a new baseline, unchanged content, and material text or link changes", async () => {
    const first = await checkBriefSources([source], [], async () => html("Fixture announcement "));
    expect(first[0].state).toBe("BASELINE");
    const same = await checkBriefSources([source], first, async () =>
      html("Fixture announcement "),
    );
    expect(same[0].state).toBe("UNCHANGED");
    const changed = await checkBriefSources([source], first, async () =>
      html("Fixture changed announcement "),
    );
    expect(changed[0].state).toBe("CHANGED");
    const linksChanged = await checkBriefSources([source], first, async () =>
      html('Fixture announcement <a href="/official-new-notice">notice</a> '),
    );
    expect(linksChanged[0].state).toBe("CHANGED");
  });

  it("keeps failures and manual reviews distinct and refuses off-domain redirects", async () => {
    const request = vi.fn(
      async () =>
        new Response(null, { status: 302, headers: { location: "https://example.test/" } }),
    );
    const [failed, manual] = await checkBriefSources(
      [source, { ...source, mode: "MANUAL" }],
      [],
      request,
    );
    expect(request).toHaveBeenCalledOnce();
    expect(failed).toMatchObject({
      state: "FAILED",
      fingerprint: null,
      diagnostic: expect.stringContaining("outside"),
    });
    expect(manual).toMatchObject({ state: "MANUAL", fingerprint: null });
    const [wrongPage] = await checkBriefSources(
      [source],
      [],
      async () =>
        new Response("<h1>Unavailable</h1>", { headers: { "content-type": "text/html" } }),
    );
    expect(wrongPage.state).toBe("FAILED");
    expect(officialUrl("https://dor.georgia.gov/motor-vehicles")).toBe(true);
    expect(officialUrl("https://county.gov/news/kiosk")).toBe(true);
    expect(officialUrl("https://dor.georgia.gov.example.test/")).toBe(false);
    expect(officialUrl("http://dor.georgia.gov/")).toBe(false);
    expect(officialUrl("https://name@dor.georgia.gov/")).toBe(false);
  });

  it("brings only explicitly dated GCAF notice links in the edition coverage into review", async () => {
    const [check] = await checkBriefSources(
      [source],
      [],
      async () =>
        html(
          '<a href="/current">Current notice</a> (Nov. 6, 2026) ' +
            '<a href="/older">Older updated notice</a> (Updated Nov. 2, 2026) ' +
            '<a href="/late">Later notice</a> (Nov. 9, 2026) ' +
            '<a href="/undated">Undated notice</a> ',
        ),
      { coverageStart: "2026-11-02", coverageEnd: "2026-11-08" },
    );
    expect(check.noticeLinks).toEqual([
      {
        url: "https://cleanairforce.com/current",
        title: "Current notice",
        listedDate: "2026-11-06",
      },
      {
        url: "https://cleanairforce.com/older",
        title: "Older updated notice",
        listedDate: "2026-11-02",
      },
    ]);
  });
});
