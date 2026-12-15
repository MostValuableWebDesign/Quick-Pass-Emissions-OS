import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findUser: vi.fn(),
  findSummary: vi.fn(),
  create: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    user: { findUnique: mocks.findUser },
    personalSummary: { findFirst: mocks.findSummary },
  },
}));
vi.mock("@/lib/integrations-openai-ai-server/client", () => ({
  openai: { chat: { completions: { create: mocks.create } } },
}));

import { draftPersonalSummaryNarrative } from "@/modules/personal/narrative";

const snapshot = {
  text: "Supporting task list.",
  completed: [
    {
      id: "c1",
      title: "Update supply order",
      completedDate: "2026-11-03",
      completionNote: "Confirmed the order.",
      reopened: false,
    },
  ],
  unfinished: [
    {
      id: "i1",
      title: "Review inspection checklist",
      priority: "MEDIUM",
      dueDate: null,
      status: "IN_PROGRESS",
    },
    {
      id: "t1",
      title: "Unstarted task",
      priority: "LOW",
      dueDate: null,
      status: "TODO",
    },
  ],
  reopened: [],
};

describe("on-demand personal narrative drafting", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.findUser.mockResolvedValue({ active: true, role: "OWNER" });
  });

  it("scopes the summary lookup to the authenticated user before any AI request", async () => {
    mocks.findSummary.mockResolvedValue(null);
    await expect(
      draftPersonalSummaryNarrative("owner-private-1", { summaryId: "another-users-summary" }),
    ).rejects.toThrow("Summary unavailable.");
    expect(mocks.findSummary).toHaveBeenCalledWith({
      where: { id: "another-users-summary", userId: "owner-private-1" },
      select: { id: true, startDate: true, endDate: true, snapshot: true },
    });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("does not call AI when the period contains only not-started work", async () => {
    mocks.findSummary.mockResolvedValue({
      id: "summary-empty",
      startDate: "2026-11-01",
      endDate: "2026-11-14",
      snapshot: { text: "", completed: [], unfinished: [snapshot.unfinished[1]], reopened: [] },
    });
    await expect(
      draftPersonalSummaryNarrative("owner-private-2", { summaryId: "summary-empty" }),
    ).rejects.toThrow("There are no completed or in-progress tasks");
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("drafts from saved evidence only and returns a revision for reviewed saving", async () => {
    const summary = {
      id: "summary-1",
      startDate: "2026-11-01",
      endDate: "2026-11-14",
      snapshot: { ...snapshot, narrativeRevision: 2 },
    };
    mocks.findSummary.mockResolvedValue(summary);
    mocks.create.mockResolvedValue({
      choices: [
        {
          finish_reason: "stop",
          message: {
            content: JSON.stringify({
              narrative:
                "I confirmed the supply order and am continuing my review of the inspection checklist.",
            }),
          },
        },
      ],
    });

    const result = await draftPersonalSummaryNarrative("owner-private-3", {
      summaryId: "summary-1",
    });
    const sentEvidence = JSON.parse(mocks.create.mock.calls[0][0].messages[1].content);
    expect(result.narrative).toContain("continuing");
    expect(result.sourceFingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(result.expectedRevision).toBe(2);
    expect(JSON.stringify(sentEvidence)).not.toContain("Unstarted task");
    expect(mocks.findSummary).toHaveBeenCalledTimes(2);
    expect(mocks.create).toHaveBeenCalledTimes(1);
  });
});
