import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement, type ComponentProps } from "react";
const mocks = vi.hoisted(() => ({ create: vi.fn(), read: vi.fn() }));
vi.mock("@/modules/maintenance/service", () => ({ createTicket: mocks.create }));
vi.mock("@/lib/read-as-actor", () => ({ readAsActor: mocks.read }));
vi.mock("@/components/record-link", () => ({
  RecordLink: (props: ComponentProps<"a">) => createElement("a", props),
}));
import {
  carwashProblemInput,
  reportCarwashProblem,
  reportedCustomerImpact,
  readCarwashProblems,
  CUSTOMER_IMPACTS,
} from "../src/modules/maintenance/carwash-problems";
import { CarwashOpenProblems } from "../src/components/carwash-open-problems";

const input = {
  bayId: "cmfixturebay001",
  equipmentId: "",
  problem: "Leak",
  impact: "UNAVAILABLE",
  details: "Water pooling beside the customer area.",
};
beforeEach(() => vi.clearAllMocks());
describe("Simple Car Wash problem reports", () => {
  it("requires exactly one target and explicit customer impact", () => {
    expect(carwashProblemInput.safeParse(input).success).toBe(true);
    expect(carwashProblemInput.safeParse({ ...input, bayId: "" }).success).toBe(false);
    expect(
      carwashProblemInput.safeParse({ ...input, equipmentId: "cmfixtureasset1" }).success,
    ).toBe(false);
    expect(carwashProblemInput.safeParse({ ...input, impact: "" }).success).toBe(false);
  });
  it("requires details for Other", () => {
    expect(carwashProblemInput.safeParse({ ...input, problem: "Other", details: "" }).success).toBe(
      false,
    );
  });
  it("uses existing ticket creation, history and resolution, not a new outage or bay mutation", async () => {
    mocks.create.mockResolvedValue({ id: "new-ticket" });
    expect(await reportCarwashProblem("manager", input)).toEqual({ id: "new-ticket" });
    expect(mocks.create).toHaveBeenCalledWith(
      "manager",
      expect.objectContaining({
        bayId: input.bayId,
        equipmentId: null,
        priority: "HIGH",
        description: `Customer impact: ${CUSTOMER_IMPACTS.UNAVAILABLE}\n\n${input.details}`,
        assignedId: null,
        vendorId: null,
      }),
    );
  });
  it("keeps unknown impact explicit and legacy text unclassified", () => {
    expect(reportedCustomerImpact("Legacy report, probably still works")).toBe(
      "Customer impact not recorded",
    );
    expect(reportedCustomerImpact(`Customer impact: ${CUSTOMER_IMPACTS.UNKNOWN}\n\nLeak`)).toBe(
      CUSTOMER_IMPACTS.UNKNOWN,
    );
    expect(
      reportedCustomerImpact(`Untrusted preface\nCustomer impact: ${CUSTOMER_IMPACTS.AVAILABLE}`),
    ).toBe("Customer impact not recorded");
  });
  it("rechecks management access through the read-only reader and excludes closed work", async () => {
    const tx = {
      maintenanceTicket: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
      },
      carwashBay: { count: vi.fn().mockResolvedValue(0) },
    };
    mocks.read.mockImplementation((_id, _roles, work) => work(tx));
    expect(await readCarwashProblems("manager")).toEqual({
      tickets: [],
      total: 0,
      configuredBays: 0,
      unknownBays: 0,
    });
    expect(mocks.read).toHaveBeenCalledWith("manager", ["OWNER", "ADMIN"], expect.any(Function));
    expect(tx.maintenanceTicket.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: { notIn: ["COMPLETED", "CANCELLED"] } }),
      }),
    );
  });
  it("shows the exact empty message without claiming healthy bays or requiring daily checks", () => {
    const html = renderToStaticMarkup(
      createElement(CarwashOpenProblems, {
        data: {
          tickets: [],
          total: 0,
          configuredBays: 0,
          unknownBays: 0,
        },
      }),
    );
    expect(html).toContain("No open issues reported.");
    expect(html).toContain("Bay setup is incomplete");
    expect(html).toContain("No daily");
    expect(html).not.toContain("All bays operational");
  });
});
