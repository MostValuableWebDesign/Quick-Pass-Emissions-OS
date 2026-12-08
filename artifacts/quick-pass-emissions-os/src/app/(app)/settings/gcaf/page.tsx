import { requireRole } from "@/lib/require-role";
import { PageHeader } from "@/components/shared";
import { GcafConnectionSetup } from "@/components/gcaf-connection-setup";
import { readStationGcafSetupState } from "@/modules/gcaf/connection-service";

export const dynamic = "force-dynamic";
export const metadata = { title: "Connect GCAF" };

export default async function SettingsGcafPage() {
  await requireRole(["OWNER"]);
  const state = await readStationGcafSetupState();
  return (
    <>
      <PageHeader
        title="Connect GCAF"
        description="Verify your Georgia station and import certificate balance and recent inspection data."
      />
      <GcafConnectionSetup initial={state} mode="workspace" backHref="/settings" />
    </>
  );
}
