import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  actor: { active: true, role: "OWNER" },
  employee: { user: { active: true } },
  previous: null as { id: string } | null,
  audit: vi.fn(),
}));
vi.mock("@/lib/db", () => ({
  db: {
    $transaction: async (work: (tx: unknown) => unknown) =>
      work({
        $executeRaw: vi.fn(),
        user: { findUnique: vi.fn(() => mocks.actor) },
        employee: { findUnique: vi.fn(() => mocks.employee) },
        auditLog: {
          findFirst: vi.fn(() => mocks.previous),
          create: mocks.audit,
        },
      }),
  },
}));
import { savePresence } from "../src/modules/payroll/presence";
const input = {
  employeeId: "employee",
  date: "2026-01-01",
  status: "ABSENT",
  reason: "Verified absence",
  expectedId: "",
};
describe("attendance correction persistence and permission", () => {
  beforeEach(() => {
    mocks.actor = { active: true, role: "OWNER" };
    mocks.employee = { user: { active: true } };
    mocks.previous = null;
    mocks.audit.mockReset().mockResolvedValue({ id: "saved-correction" });
  });
  it("saves an audited correction using the real actor and expected previous version", async () => {
    await savePresence("signed-in-owner", input);
    expect(mocks.audit).toHaveBeenCalledWith({
      data: expect.objectContaining({
        actorId: "signed-in-owner",
        action: "PAY_PRESENCE_SET",
        entityId: "employee:2026-01-01",
        details: expect.objectContaining({
          status: "ABSENT",
          reason: input.reason,
          previousId: null,
        }),
      }),
    });
  });
  it("even an owner cannot substitute a manual presence claim for testing activity", async () => {
    await expect(
      savePresence("signed-in-owner", {
        ...input,
        status: "PRESENT",
        reason: "Worked without testing",
      }),
    ).rejects.toThrow("requires employee testing activity");
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it("rejects stale corrections instead of overwriting newer attendance", async () => {
    mocks.previous = { id: "newer" };
    await expect(savePresence("owner", input)).rejects.toThrow(
      "another session",
    );
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it.each(["EMPLOYEE", "BOOKKEEPER"])("rejects the %s role", async (role) => {
    mocks.actor.role = role;
    await expect(savePresence("staff", input)).rejects.toThrow("permission");
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it("rejects inactive actors, inactive employees, future dates and missing reasons", async () => {
    mocks.actor.active = false;
    await expect(savePresence("owner", input)).rejects.toThrow("permission");
    mocks.actor.active = true;
    mocks.employee.user.active = false;
    await expect(savePresence("owner", input)).rejects.toThrow("inactive");
    await expect(
      savePresence("owner", { ...input, date: "2099-01-01" }),
    ).rejects.toThrow();
    await expect(
      savePresence("owner", { ...input, reason: "" }),
    ).rejects.toThrow();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it("permits managers and retains correction ancestry", async () => {
    mocks.actor.role = "ADMIN";
    mocks.previous = { id: "old" };
    await savePresence("manager", {
      ...input,
      expectedId: "old",
      status: "AUTO",
    });
    expect(mocks.audit).toHaveBeenCalledWith({
      data: expect.objectContaining({
        details: expect.objectContaining({ status: "AUTO", previousId: "old" }),
      }),
    });
  });
});
