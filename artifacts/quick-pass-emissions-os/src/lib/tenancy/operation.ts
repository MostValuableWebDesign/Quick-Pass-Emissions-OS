import { AsyncLocalStorage } from "node:async_hooks";
import type { Prisma, Role } from "@prisma/client";

// Only the server operation dispatcher enters this store after authorization,
// on an existing transaction with a local restricted PostgreSQL role.
export type Operation = {
  tx: Prisma.TransactionClient;
  actor: {
    id: string;
    name: string;
    role: Role;
    active: true;
    employee: null;
    businessWideAccess: boolean;
  };
  domain: string;
  feature?: string;
  configuration?: {
    nonce: string;
    businessId: string;
    stationId: string;
    rows: import("../../modules/configuration/contract").Edition[];
    features?: Record<string, boolean>;
  };
};
const shared = globalThis as unknown as {
  operationalContext?: AsyncLocalStorage<Operation>;
};
const store = (shared.operationalContext ??=
  new AsyncLocalStorage<Operation>());
export const currentOperation = () => store.getStore();
export function runOperation<T>(ctx: Operation, work: () => Promise<T>) {
  return store.run(ctx, async () => await work());
}
export function verifiedActor(id: string) {
  const op = currentOperation();
  if (!op) return;
  if (op.actor.id !== id) throw Error("Invalid operational actor");
  return op.actor;
}
