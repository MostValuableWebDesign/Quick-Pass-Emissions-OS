import { describe, expect, it } from "vitest";
import { collectionMailRecipient } from "@/modules/collections/recipient";

describe("dealership collection recipient", () => {
  it("uses the first valid active contact regardless of responsibility label", () => {
    expect(
      collectionMailRecipient(
        [
          { email: " primary@example.test " },
          { email: "accounts@example.test" },
        ],
        "office@example.test",
      ),
    ).toBe("primary@example.test");
  });

  it("falls back to the dealership email when no contact has a valid email", () => {
    expect(
      collectionMailRecipient(
        [{ email: "not-an-email" }],
        "office@example.test",
      ),
    ).toBe("office@example.test");
  });
});
