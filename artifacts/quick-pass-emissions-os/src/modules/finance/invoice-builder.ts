import { readAsActor } from "@/lib/read-as-actor";
import { id } from "@/lib/validation";
import { financeRoles } from "../phase4";

export async function billingDealershipOptions(actorId: string) {
  return readAsActor(actorId, financeRoles, (tx) =>
    tx.dealership.findMany({
      select: { id: true, name: true, active: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    }),
  );
}

/** Read-only preparation. No allocations, payment pages, delivery, or approval side effects. */
export async function invoiceBuilderData(actorId: string, dealershipId?: string, query = "") {
  return readAsActor(actorId, financeRoles, async (tx) => {
    const search = query.trim().slice(0, 160);
    const dealers = await tx.dealership.findMany({
      where: {
        active: true,
        ...(search ? { name: { contains: search, mode: "insensitive" as const } } : {}),
      },
      select: { id: true, name: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: 50,
    });
    if (!dealershipId) return { dealers, dealer: null, services: [] };
    const dealer = await tx.dealership.findUnique({
      where: { id: id.parse(dealershipId) },
      select: {
        id: true,
        name: true,
        active: true,
        billingAddress: true,
        email: true,
        taxBps: true,
        termsDays: true,
        termsReference: true,
        phone: true,
        termsAuthorizedAt: true,
        contacts: {
          where: { active: true },
          orderBy: { createdAt: "asc" },
          select: { name: true, email: true, purpose: true },
        },
      },
    });
    if (!dealer?.active) return { dealers, dealer, services: [] };
    // The selection limit is 100 per draft, not a hidden limit on reachable services.
    const services = await tx.dealerService.findMany({
      where: { dealershipId: dealer.id, invoiceId: null, voidDate: null },
      orderBy: [{ date: "asc" }, { id: "asc" }],
      select: {
        id: true,
        date: true,
        description: true,
        quantity: true,
        unitCents: true,
        reference: true,
      },
    });
    return { dealers, dealer, services };
  });
}
