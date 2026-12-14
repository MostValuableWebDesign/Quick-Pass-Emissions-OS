import { afterAll, describe, expect, it } from "vitest";
import { systemDb } from "../src/lib/system-db";
import { recoverQuickPassWorkspace } from "../src/modules/tenancy/workspace-recovery";

const enabled = process.env.RUN_WORKSPACE_RECOVERY_DB_TEST === "1";
const email = `recovery-${crypto.randomUUID()}@example.test`;
let actorId: string | null = null;
let auditId: string | null = null;

describe.skipIf(!enabled)("Quick Pass production workspace recovery service", () => {
  afterAll(async () => {
    if (auditId) await systemDb.auditLog.deleteMany({ where: { id: auditId } });
    if (actorId) await systemDb.user.deleteMany({ where: { id: actorId } });
  });

  it("runs the safe backfill and activates only the verified owner", async () => {
    const actor = await systemDb.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL app.tenancy_backfill = 'on'`;
      return tx.user.create({
        data: { name: "Recovery Test Owner", email, role: "OWNER", active: false },
        select: { id: true },
      });
    });
    actorId = actor.id;

    const result = await recoverQuickPassWorkspace(systemDb, actor.id, true, process.env);
    expect(result).toHaveProperty("stationIssue");

    const updated = await systemDb.user.findUniqueOrThrow({
      where: { id: actor.id },
      select: { role: true, active: true, businessId: true },
    });
    expect(updated).toEqual({ role: "OWNER", active: true, businessId: "quick-pass" });

    const audit = await systemDb.auditLog.findFirstOrThrow({
      where: { actorId: actor.id, action: "WORKSPACE_RECOVERY_OWNER_ACTIVATED" },
      select: { id: true, businessId: true, details: true },
    });
    auditId = audit.id;
    expect(audit.businessId).toBe("quick-pass");
    expect(audit.details).toMatchObject({ ownershipVerified: true, source: "owner_recovery" });
  });
});
