import { ApexVinTransfer } from "@/components/apex-vin-transfer";
import { PageHeader } from "@/components/shared";
import { requireRole } from "@/lib/require-role";

export default async function VinTransferPage() {
  await requireRole(["OWNER"]);
  return (
    <>
      <PageHeader
        title="Apex VIN transfer"
        description="A one-time, owner-reviewed transfer for the three missing VINs on draft invoice QP-2026-0006."
      />
      <ApexVinTransfer />
    </>
  );
}
