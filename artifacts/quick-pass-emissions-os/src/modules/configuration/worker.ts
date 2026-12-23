import { scoped } from "@/lib/service-db";
const systemDb = scoped("queue");
import { operationsEnabled } from "../identity/boundary";

export async function dispatchDigests() {
  if (!operationsEnabled()) return 0;
  return systemDb.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET LOCAL ROLE qp_dispatch");
    const [row] = await tx.$queryRaw<
      { affected: number }[]
    >`SELECT public.qp_digest_tick() AS affected`;
    return row.affected;
  });
}
