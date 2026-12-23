import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GcafContactCard } from "../src/components/gcaf-contact-card";

describe("shared GCAF contact card", () => {
  it("shows the supplied public contact details without treating GCAF as a verified vendor", () => {
    const markup = renderToStaticMarkup(createElement(GcafContactCard));

    expect(markup).toContain("Shared program contact");
    expect(markup).toContain("Georgia’s Clean Air Force (GCAF)");
    expect(markup).toContain("Available in every business workspace");
    expect(markup).toContain("not verified in the app or assigned to equipment");
    expect(markup).toContain("Monday–Friday, 8:00 a.m.–6:00 p.m. EST");
    expect(markup).toContain('href="tel:18004492471"');
    expect(markup).toContain('href="https://cleanairforce.com/"');
    expect(markup).toContain("Use GCAF for program or station questions");
    expect(markup).toContain("contact the analyzer manufacturer");
  });
});
