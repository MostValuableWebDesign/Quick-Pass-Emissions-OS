import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import Loading from "../src/app/(app)/loading";

describe("workspace loading state", () => {
  it("centers an accessible loading label and twelve colored spinner segments", () => {
    const html = renderToStaticMarkup(createElement(Loading));
    expect(html).toContain('class="workspace-loading"');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("Loading your workspace…");
    expect(html.match(/<rect /g)).toHaveLength(12);
  });
});
