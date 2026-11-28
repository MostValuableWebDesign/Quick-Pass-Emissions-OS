import { describe, expect, it } from "vitest";
import { toggleAllSavedServiceIds } from "@/modules/finance/vir-service-selection";

describe("toggleAllSavedServiceIds", () => {
  it("adds every available service without removing existing selections", () => {
    expect(toggleAllSavedServiceIds(["other"], ["one", "two", "one"])).toEqual([
      "other",
      "one",
      "two",
    ]);
  });

  it("deselects all available services when they are already selected", () => {
    expect(toggleAllSavedServiceIds(["other", "one", "two"], ["one", "two"])).toEqual([
      "other",
    ]);
  });

  it("leaves selections unchanged when no services are available", () => {
    const selected = ["one"];
    expect(toggleAllSavedServiceIds(selected, [])).toBe(selected);
  });
});
