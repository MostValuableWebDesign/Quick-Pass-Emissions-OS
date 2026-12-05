import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ user: vi.fn(), save: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/lib/access", () => ({ currentUser: mocks.user }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@/modules/payroll/presence", () => ({ savePresence: mocks.save }));
vi.mock("@/modules/payroll/service", () => ({}));
vi.mock("@/modules/certificates/service", () => ({}));
import { savePayrollPresence } from "../src/app/phase2-actions";
import { BusinessError } from "../src/modules/phase2";
describe("attendance save response", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.user.mockResolvedValue({ id: "real-manager" });
  });
  it("returns the persisted correction without holding the save open for a layout refresh", async () => {
    const correction = {
      id: "new",
      employeeId: "staff",
      date: "2026-11-23",
      status: "PRESENT",
      reason: "Worked",
    };
    mocks.save.mockResolvedValue(correction);
    const form = new FormData();
    form.set("employeeId", "staff");
    expect(await savePayrollPresence({}, form)).toEqual({
      ok: true,
      message: "Attendance saved.",
      correction,
    });
    expect(mocks.save).toHaveBeenCalledWith("real-manager", { employeeId: "staff" });
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
  it("reports stale-edit failures without claiming success", async () => {
    mocks.save.mockRejectedValue(new BusinessError("Attendance changed in another session."));
    expect(await savePayrollPresence({}, new FormData())).toEqual({
      ok: false,
      message: "Attendance changed in another session.",
    });
  });
  it("requires sign-in before attempting a write", async () => {
    mocks.user.mockRejectedValue(new Error("Sign in"));
    await expect(savePayrollPresence({}, new FormData())).rejects.toThrow("Sign in");
    expect(mocks.save).not.toHaveBeenCalled();
  });
});
