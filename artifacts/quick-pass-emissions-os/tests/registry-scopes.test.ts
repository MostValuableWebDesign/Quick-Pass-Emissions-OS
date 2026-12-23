import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  bays: vi.fn(),
  equipment: vi.fn(),
  vendors: vi.fn(),
  employees: vi.fn(),
  plans: vi.fn(),
  demo: vi.fn(),
  stations: vi.fn(),
}));
vi.mock("@/lib/read-as-actor", () => ({
  readAsActor: async (_id: string, _roles: string[], work: (tx: unknown) => unknown) =>
    work({
      carwashBay: { findMany: mocks.bays },
      equipment: { findMany: mocks.equipment },
      vendor: { findMany: mocks.vendors },
      station: { findMany: mocks.stations },
      employee: { findMany: mocks.employees, count: mocks.demo },
      maintenancePlan: { findMany: mocks.plans },
    }),
}));
import { registry } from "@/modules/maintenance/service";

describe("page-scoped registry reads", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    for (const mock of [
      mocks.bays,
      mocks.equipment,
      mocks.vendors,
      mocks.employees,
      mocks.plans,
      mocks.stations,
    ])
      mock.mockResolvedValue([]);
    mocks.demo.mockResolvedValue(0);
  });
  it("limits new maintenance choices to emissions and shared assets", async () => {
    const data = await registry("owner");
    expect(data).not.toHaveProperty("bays");
    expect(mocks.equipment.mock.calls[0][0].where).toMatchObject({
      bayId: null,
      category: { notIn: expect.arrayContaining(["PUMP", "HOSE", "DRAIN_PIT"]) },
    });
    expect(mocks.bays).not.toHaveBeenCalled();
  });
  it("loads Equipment's support links in one registry request, without bay histories", async () => {
    await registry("owner");
    expect(mocks.equipment).toHaveBeenCalledTimes(1);
    expect(mocks.bays).not.toHaveBeenCalled();
    expect(mocks.equipment.mock.calls[0][0].include.supportAssociations).toBeDefined();
    expect(mocks.plans).not.toHaveBeenCalled();
  });
  it("preserves the complete registry for existing callers", async () => {
    await registry("owner");
    expect(mocks.bays).not.toHaveBeenCalled();
    expect(mocks.equipment).toHaveBeenCalledOnce();
    expect(mocks.vendors).toHaveBeenCalledOnce();
    expect(mocks.plans).not.toHaveBeenCalled();
  });
});
