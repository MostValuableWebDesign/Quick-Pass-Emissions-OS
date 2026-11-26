import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ refresh: vi.fn(), revalidate: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/access", () => ({ currentUser: async () => ({ id: "owner" }) }));
vi.mock("@/modules/finance/service", () => ({}));
vi.mock("@/modules/finance/stripe-payments", () => ({
  refreshInvoicePayment: mocks.refresh,
}));
import { refreshInvoicePayment } from "@/app/phase4-actions";
import { BusinessError } from "@/modules/phase4";

describe("invoice payment status feedback", () => {
  beforeEach(() => vi.resetAllMocks());

  async function check(value: object) {
    mocks.refresh.mockResolvedValue(value);
    const form = new FormData();
    form.set("invoiceId", "invoice-fixture");
    const result = await refreshInvoicePayment({}, form);
    expect(mocks.refresh).toHaveBeenCalledWith("owner", "invoice-fixture");
    expect(mocks.revalidate).toHaveBeenCalledWith("/invoices/invoice-fixture");
    return result;
  }

  it("shows unpaid and the balance instead of a generic success", async () => {
    expect(await check({ state: "unpaid", amountRemainingCents: 6000 })).toEqual({
      ok: true,
      message: "Stripe confirms unpaid. $60.00 remains due.",
    });
  });
  it.each(["recorded", "duplicate"])("explains confirmed paid status for %s", async (outcome) => {
    const result = await check({ state: "paid", outcome });
    expect(result.message).toContain("Stripe confirms paid.");
    expect(result.message).toContain(outcome === "recorded" ? "was recorded" : "already recorded");
  });
  it("does not claim a partial payment was booked", async () => {
    const result = await check({
      state: "partial",
      amountPaidCents: 2000,
      amountRemainingCents: 4000,
    });
    expect(result.message).toContain("$20.00 received and $40.00 remaining");
    expect(result.message).toContain("has not recorded a receipt");
  });
  it("explains review without encouraging another payment", async () => {
    const result = await check({ state: "review" });
    expect(result.message).toContain("needs review");
    expect(result.message).toContain("Do not request another payment");
  });
  it("does not confuse canceled Stripe pages with cleared Quick Pass balances", async () => {
    expect((await check({ state: "void" })).message).toContain(
      "does not clear the Quick Pass invoice balance",
    );
  });
  it.each(["unavailable", "unknown"])("does not claim a verified status for %s", async (state) => {
    expect((await check({ state })).message).toContain("did not return a verifiable");
  });
  it("reports drafts as not confirmed paid", async () => {
    expect((await check({ state: "draft" })).message).toContain("not confirmed paid");
  });
  it("explains uncollectible invoices remain unpaid", async () => {
    expect(
      (await check({ state: "uncollectible", amountRemainingCents: 6000 })).message,
    ).toContain("$60.00 remains unpaid");
  });
  it("keeps provider errors from becoming successful status checks", async () => {
    mocks.refresh.mockRejectedValue(new BusinessError("Stripe is unavailable."));
    const form = new FormData();
    form.set("invoiceId", "invoice-fixture");
    expect(await refreshInvoicePayment({}, form)).toEqual({
      ok: false,
      message: "Stripe is unavailable.",
    });
  });
});
