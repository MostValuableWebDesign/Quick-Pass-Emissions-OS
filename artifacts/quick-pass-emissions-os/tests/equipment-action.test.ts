import { expect, it, vi } from "vitest";
import { saveEquipment } from "../src/app/phase3-actions";

const save = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/access", () => ({
  currentUser: async () => ({ id: "manager" }),
}));
vi.mock("../src/modules/maintenance/service", () => ({ saveEquipment: save }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

it.each([
  [null, undefined],
  ["false", false],
  ["true", true],
] as const)(
  "passes equipment status %s without archiving omitted status",
  async (status, active) => {
    const form = new FormData();
    form.set("name", "Synthetic analyzer");
    if (status !== null) form.set("active", status);
    expect(await saveEquipment({}, form)).toMatchObject({ ok: true });
    expect(save).toHaveBeenLastCalledWith("manager", {
      name: "Synthetic analyzer",
      active,
    });
  },
);

it("rejects a malformed status before the service can archive an asset", async () => {
  save.mockClear();
  const form = new FormData();
  form.set("active", "yes");
  expect(await saveEquipment({}, form)).toMatchObject({ ok: false });
  expect(save).not.toHaveBeenCalled();
});
