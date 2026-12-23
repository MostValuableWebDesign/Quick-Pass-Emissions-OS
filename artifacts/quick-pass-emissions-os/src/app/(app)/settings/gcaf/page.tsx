import { IndependentGcaf } from "@/components/independent-gcaf";
import { syntheticEnabled } from "@/modules/gcaf/independent/boundary";
import { connections } from "@/modules/gcaf/independent/service";
import { requireRole } from "@/lib/require-role";
import { PageHeader } from "@/components/shared";
import { GcafConnectionSetup } from "@/components/gcaf-connection-setup";
import {
  designatedStationGcafConnected,
  readStationGcafSetupState,
} from "@/modules/gcaf/connection-service";

export const dynamic = "force-dynamic";
export const metadata = { title: "Connect GCAF" };

export default async function SettingsGcafPage() {
  const user = await requireRole(["OWNER"]);
  if (syntheticEnabled() && user.businessId !== "quick-pass") {
    const accounts = await connections(user.id);
    return (
      <>
        <PageHeader
          title="GCAF connections"
          description="Test station access with a synthetic account. Live GCAF access and imports are disabled."
        />
        <IndependentGcaf accounts={accounts} />
      </>
    );
  }
  const state = await readStationGcafSetupState();
  const connectionReady = await designatedStationGcafConnected().catch(() => null);
  return (
    <>
      <PageHeader
        title="Connect GCAF"
        description="Verify your Georgia station and import certificate balance and recent inspection data."
      />
      <GcafConnectionSetup
        initial={state}
        initialConnectionReady={connectionReady}
        mode="workspace"
        backHref="/settings"
      />
    </>
  );
}
