import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { PersonalSummaryView } from "@/modules/personal/types";
import { SummaryDoc } from "@/components/personal/summary";

function renderSummary(narrative?: string) {
  const summary: PersonalSummaryView = {
    id: "summary-1",
    startDate: "2026-11-01",
    endDate: "2026-11-14",
    createdAt: "2026-11-15T12:00:00.000Z",
    snapshot: {
      text: "Internal task and expense evidence that should not be displayed.",
      completed: [
        {
          id: "completed-1",
          title: "Private task title",
          completedDate: "2026-11-03",
          completionNote: "Private completion note",
          reopened: false,
        },
      ],
      unfinished: [
        {
          id: "unfinished-1",
          title: "Private open task",
          priority: "HIGH",
          dueDate: null,
          status: "IN_PROGRESS",
        },
      ],
      reopened: [{ id: "reopened-1", title: "Private reopened task", reopenedDate: "2026-11-05" }],
      ...(narrative
        ? {
            narrative,
            narrativeSourceFingerprint: "a".repeat(64),
            narrativeRevision: 1,
            narrativeStale: false,
          }
        : {}),
    },
  };

  return renderToStaticMarkup(
    createElement(SummaryDoc, {
      summary,
      notify: vi.fn(),
      busy: false,
      mutate: vi.fn().mockResolvedValue(null),
    }),
  );
}

describe("Personal Summary display", () => {
  it("shows the saved narrative without task or spending details", () => {
    const html = renderSummary("I completed the scheduled work and am continuing my review.");
    expect(html).toContain("I completed the scheduled work and am continuing my review.");
    expect(html).toContain("Performance review");
    expect(html).not.toContain("Private task title");
    expect(html).not.toContain("Private completion note");
    expect(html).not.toContain("Private open task");
    expect(html).not.toContain("Private reopened task");
    expect(html).not.toContain("Internal task and expense evidence");
    expect(html).not.toContain("Spending");
  });

  it("keeps copy and print unavailable until a current narrative is saved", () => {
    const html = renderSummary();
    expect(html).toContain("Draft a concise first-person performance summary");
    expect(html.match(/disabled=""/g)).toHaveLength(2);
    expect(html).not.toContain("Private task title");
    expect(html).not.toContain("Private open task");
  });
});
