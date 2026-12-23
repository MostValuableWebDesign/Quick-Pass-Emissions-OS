import { randomUUID } from "node:crypto";
import type { AccessMember, Prisma } from "@prisma/client";
import { operationsEnabled, requireAccess } from "../identity/boundary";

// A second membership needs a tenant-local attribution key for legacy User
// foreign keys. This disabled placeholder has no accounts, staff or pay records.
// The actual subject and permission revision remain on AccessMember/AccessEvent.
export async function linkActor(
  tx: Prisma.TransactionClient,
  m: AccessMember,
  home: string | null,
) {
  requireAccess(operationsEnabled());
  if (home === m.businessId) return;
  requireAccess(home);
  const actorId = randomUUID();
  await tx.user.create({
    data: {
      id: actorId,
      businessId: m.businessId,
      name: "Workspace member",
      role: "BOOKKEEPER",
      email: m.id + "@attribution.invalid",
      active: false,
      businessWideAccess: false,
    },
  });
  await tx.accessAuthority.create({
    data: { memberId: m.id, businessId: m.businessId, actorId },
  });
}
