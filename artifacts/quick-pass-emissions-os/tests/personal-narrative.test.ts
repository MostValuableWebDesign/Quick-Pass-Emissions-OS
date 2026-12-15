import { describe, expect, it, vi } from "vitest";
import type { SummarySnapshot } from "@/modules/personal/types";
import { buildPersonalSummary } from "@/modules/personal/rules";
import {
  buildPersonalNarrativeEvidence,
  personalNarrativeFingerprint,
  preserveNarrativeOnSummaryRefresh,
  savePersonalNarrative,
} from "@/modules/personal/narrative-rules";
import {
  PERFORMANCE_NARRATIVE_INSTRUCTIONS,
  validatePerformanceNarrative,
} from "@/modules/personal/narrative";

const snapshot: SummarySnapshot = {
  text: "Supporting task history",
  completed: [
    {
      id: "done-1",
      title: "Restock inspection supplies",
      completedDate: "2026-11-03",
      completionNote: "Ordered replacement supplies.",
      reopened: false,
    },
  ],
  unfinished: [
    {
      id: "active-1",
      title: "Review the bay checklist",
      priority: "MEDIUM",
      dueDate: "2026-11-10",
      status: "IN_PROGRESS",
    },
    {
      id: "todo-1",
      title: "Plan a future promotion",
      priority: "LOW",
      dueDate: null,
      status: "TODO",
    },
  ],
  reopened: [{ id: "active-1", title: "Review the bay checklist", reopenedDate: "2026-11-05" }],
};

describe("personal performance narrative evidence", () => {
  it("uses completed and active status as of the selected period end", () => {
    const event = (
      kind: string,
      date: string,
      status: string,
      title: string,
      completionNote = "",
    ) => ({
      kind,
      title,
      completionNote,
      occurredAt: new Date(`${date}T16:00:00Z`),
      status,
      priority: "MEDIUM",
      dueDate: null,
      completedAt: status === "COMPLETED" ? new Date(`${date}T16:00:00Z`) : null,
    });
    const task = (id: string, title: string, events: ReturnType<typeof event>[]) => ({
      id,
      title,
      priority: "MEDIUM",
      dueDate: null,
      status: events.at(-1)?.status ?? "TODO",
      createdAt: new Date("2026-10-20T12:00:00Z"),
      events,
    });
    const summary = buildPersonalSummary(
      [
        task("done", "Order supplies", [
          event("COMPLETED", "2026-11-03", "COMPLETED", "Order supplies", "Order confirmed."),
        ]),
        task("active", "Review checklist", [
          event("TODO", "2026-10-25", "TODO", "Review checklist"),
          event("IN_PROGRESS", "2026-11-05", "IN_PROGRESS", "Review checklist"),
        ]),
        task("later", "Update procedures", [
          event("IN_PROGRESS", "2026-11-10", "IN_PROGRESS", "Update procedures"),
          event("COMPLETED", "2026-11-15", "COMPLETED", "Update procedures"),
        ]),
        {
          ...task("future", "Future task", []),
          createdAt: new Date("2026-11-15T16:00:00Z"),
        },
      ],
      "2026-11-01",
      "2026-11-14",
    );
    const evidence = buildPersonalNarrativeEvidence(summary, "2026-11-01", "2026-11-14");
    expect(evidence.completed.map((item) => item.title)).toEqual(["Order supplies"]);
    expect(evidence.inProgress.map((item) => item.title)).toEqual([
      "Review checklist",
      "Update procedures",
    ]);
  });

  it("includes completed and in-progress work but excludes not-started tasks", () => {
    const evidence = buildPersonalNarrativeEvidence(snapshot, "2026-11-01", "2026-11-14");
    expect(evidence.completed).toEqual([
      {
        title: "Restock inspection supplies",
        completedDate: "2026-11-03",
        completionNote: "Ordered replacement supplies.",
        reopened: false,
      },
    ]);
    expect(evidence.inProgress.map((task) => task.title)).toEqual(["Review the bay checklist"]);
    expect(JSON.stringify(evidence)).not.toContain("Plan a future promotion");
    expect(evidence.reopened).toEqual([
      { title: "Review the bay checklist", reopenedDate: "2026-11-05" },
    ]);
  });

  it("keeps saved prose when a refresh leaves task evidence unchanged", () => {
    const evidence = buildPersonalNarrativeEvidence(snapshot, "2026-11-01", "2026-11-14");
    const fingerprint = personalNarrativeFingerprint(evidence);
    const previous = {
      ...snapshot,
      narrative: "I completed the supply order and continued the checklist review.",
      narrativeSourceFingerprint: fingerprint,
      narrativeRevision: 2,
      narrativeSavedAt: "2026-11-15T15:00:00.000Z",
    };
    const refreshed = preserveNarrativeOnSummaryRefresh(
      { ...snapshot, text: "Refreshed task history" },
      previous,
      "2026-11-01",
      "2026-11-14",
    );
    expect(refreshed.narrativeStale).toBe(false);
    expect(refreshed.narrativeRevision).toBe(2);
    expect(refreshed.narrative).toBe(previous.narrative);
  });

  it("marks saved prose stale when its task evidence changes", () => {
    const evidence = buildPersonalNarrativeEvidence(snapshot, "2026-11-01", "2026-11-14");
    const previous = {
      ...snapshot,
      narrative: "I completed the supply order and continued the checklist review.",
      narrativeSourceFingerprint: personalNarrativeFingerprint(evidence),
      narrativeRevision: 1,
    };
    const changed: SummarySnapshot = {
      ...snapshot,
      completed: snapshot.completed.map((task) => ({
        ...task,
        completionNote: "Ordered supplies after confirming the inventory.",
      })),
    };
    expect(
      preserveNarrativeOnSummaryRefresh(changed, previous, "2026-11-01", "2026-11-14")
        .narrativeStale,
    ).toBe(true);
  });

  it("saves reviewed prose without changing task records and rejects stale drafts", () => {
    const evidence = buildPersonalNarrativeEvidence(snapshot, "2026-11-01", "2026-11-14");
    const sourceFingerprint = personalNarrativeFingerprint(evidence);
    const saved = savePersonalNarrative(snapshot, {
      startDate: "2026-11-01",
      endDate: "2026-11-14",
      text: "  I completed the supply order and continued reviewing the bay checklist.  ",
      sourceFingerprint,
      expectedRevision: 0,
      savedAt: "2026-11-15T15:00:00.000Z",
    });
    expect(saved.narrative).toBe(
      "I completed the supply order and continued reviewing the bay checklist.",
    );
    expect(saved.narrativeRevision).toBe(1);
    expect(saved.text).toBe(snapshot.text);
    expect(saved.completed).toEqual(snapshot.completed);
    expect(saved.unfinished).toEqual(snapshot.unfinished);
    expect(() =>
      savePersonalNarrative(snapshot, {
        startDate: "2026-11-01",
        endDate: "2026-11-14",
        text: "A stale draft that should not be saved.",
        sourceFingerprint,
        expectedRevision: 1,
        savedAt: "2026-11-15T15:00:00.000Z",
      }),
    ).toThrow(/changed in another session/);
  });

  it("sends only grounded evidence and requires paragraph prose", async () => {
    const evidence = buildPersonalNarrativeEvidence(snapshot, "2026-11-01", "2026-11-14");
    const complete = vi.fn().mockResolvedValue(
      JSON.stringify({
        narrative:
          "I completed the supply order and documented the replacement supplies. I am continuing the bay checklist review.",
      }),
    );
    const result = await validatePerformanceNarrative(evidence, complete);
    expect(result).toContain("I completed");
    expect(complete.mock.calls[0][0]).toBe(PERFORMANCE_NARRATIVE_INSTRUCTIONS);
    expect(complete.mock.calls[0][1]).not.toContain("Plan a future promotion");
    await expect(
      validatePerformanceNarrative(evidence, async () => JSON.stringify({ narrative: "• A task" })),
    ).rejects.toThrow();
  });
});
