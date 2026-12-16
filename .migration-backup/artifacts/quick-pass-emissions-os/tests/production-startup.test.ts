import { readFileSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { checkStorage } from "@/lib/storage";

describe("published startup", () => {
  it("checks storage without replaying migrations already applied by Publish", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts.start).toBe(
      "tsx scripts/database.ts check && next start --hostname 0.0.0.0",
    );
    expect(pkg.scripts.build).not.toMatch(/migrate|db:push|db:migrate|backup/);
  });

  const expectedId = "00000000-0000-4000-8000-000000000001";
  function fixture(instanceId: string | null) {
    const client = {
      $queryRaw: vi.fn().mockResolvedValue([{ present: true }]),
      dataStore: {
        findUnique: vi.fn().mockResolvedValue(instanceId ? { id: "business", instanceId } : null),
      },
    };
    return { client, db: client as unknown as PrismaClient };
  }

  it("uses read-only identity queries rather than the migration ledger", async () => {
    const { client, db } = fixture(expectedId);
    await expect(checkStorage(db, expectedId)).resolves.toMatchObject({ instanceId: expectedId });
    expect(client.$queryRaw).toHaveBeenCalledTimes(1);
    const query = (client.$queryRaw.mock.calls[0]![0] as TemplateStringsArray).join("");
    expect(query).toContain("to_regclass('\"DataStore\"')");
    expect(query).not.toContain("_prisma_migrations");
    expect(query.trim()).toMatch(/^SELECT /);
    expect(client.dataStore.findUnique).toHaveBeenCalledWith({ where: { id: "business" } });
  });

  it("still refuses startup against the wrong database", async () => {
    const { db } = fixture("00000000-0000-4000-8000-000000000002");
    await expect(checkStorage(db, expectedId)).rejects.toThrow("Storage identity does not match");
  });

  it("does not initialize missing storage during startup", async () => {
    const { db } = fixture(null);
    await expect(checkStorage(db, expectedId)).rejects.toThrow("Storage identity does not match");
  });
});
