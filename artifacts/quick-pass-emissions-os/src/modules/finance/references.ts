import { currentOperation } from "@/lib/tenancy/operation";
import { requireRule, type Tx } from "../phase4";
export async function uniqueReceiptReference(tx: Tx, reference: string) {
  if (currentOperation()) {
    const [r] = await tx.$queryRaw<
      { duplicate: boolean }[]
    >`SELECT public.qp_duplicate_reference(${reference}) AS duplicate`;
    requireRule(!r.duplicate, "This payment/finance reference already exists.");
    return;
  }
  requireRule(
    !(await tx.dealerPayment.count({ where: { reference } })) &&
      !(await tx.financeEntry.count({ where: { reference } })),
    "This payment/finance reference already exists.",
  );
}
