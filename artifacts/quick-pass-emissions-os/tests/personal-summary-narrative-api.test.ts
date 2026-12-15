import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ user: vi.fn(), draft: vi.fn() }));
vi.mock("@/lib/access", () => ({ currentUser: mocks.user }));
vi.mock("@/modules/personal/narrative", () => ({
  draftPersonalSummaryNarrative: mocks.draft,
}));

import { POST } from "@/app/api/personal/summary-narrative/route";

const request = (origin = "https://quickpass.example") =>
  new Request("https://quickpass.example/api/personal/summary-narrative", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ summaryId: "private-summary" }),
  });

describe("private performance narrative API", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.user.mockResolvedValue({ id: "real-owner" });
  });

  it("rejects an untrusted origin without invoking the AI draft", async () => {
    expect((await POST(request("https://foreign.example"))).status).toBe(403);
    expect(mocks.draft).not.toHaveBeenCalled();
  });

  it("uses the authenticated identity and returns private, noncached drafts", async () => {
    mocks.draft.mockResolvedValue({
      narrative: "I completed the recorded work and continued the active task.",
      sourceFingerprint: "a".repeat(64),
      expectedRevision: 0,
    });
    const response = await POST(request());
    const body = await response.json();
    expect(mocks.draft).toHaveBeenCalledWith("real-owner", {
      summaryId: "private-summary",
    });
    expect(body.draft.narrative).toContain("continued");
    expect(response.headers.get("Cache-Control")).toContain("private, no-store");
  });

  it("reports stale summaries as conflicts without saving the draft", async () => {
    mocks.draft.mockRejectedValue(new Error("This summary changed in another session."));
    expect((await POST(request())).status).toBe(409);
  });
});
