import { Suspense } from "react";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/access";
import { Shell } from "@/components/shell";
import { ShellAlerts } from "@/components/shell-alerts";
import { DefaultColorMode } from "@/components/setup/default-color-mode";
import { stationChoices } from "@/lib/tenancy/stations";
import { hasBusinessWideAccess, hasCertificateAccess } from "@/lib/tenancy/scope";
import { setupPending } from "@/modules/setup/service";
import { brandCss, businessBrand } from "@/modules/setup/branding";
import { businessFeaturePolicy } from "@/modules/business-features/policy";
import { designatedStationGcafReady } from "@/modules/gcaf/connection-service";
import { db } from "@/lib/db";
export const dynamic = "force-dynamic";

async function ownerGcafNavigationStatus(): Promise<boolean | null> {
  try {
    return await designatedStationGcafReady();
  } catch (error) {
    console.error("GCAF navigation status read failed", error instanceof Error ? error.name : "");
    return null;
  }
}

export default async function Layout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  // A newly invited Owner finishes guided setup first; Managers and existing businesses
  // (setup not required) go straight to their workspace.
  if (await setupPending(user.role)) redirect("/setup");
  const [workspace, businessWide, certificates, brand, featurePolicy, gcafConnected] =
    await Promise.all([
      stationChoices(),
      hasBusinessWideAccess(),
      hasCertificateAccess(),
      businessBrand(),
      businessFeaturePolicy(db),
      user.role === "OWNER" ? ownerGcafNavigationStatus() : Promise.resolve(null),
    ]);
  const css = brandCss(brand.theme);
  return (
    <>
      {css && <style data-business-theme={brand.theme ?? ""}>{css}</style>}
      <DefaultColorMode mode={brand.colorMode} />
      <Shell
        role={user.role}
        gcafConnected={gcafConnected}
        businessWide={businessWide}
        certificates={certificates}
        features={{
          employeeManagement: featurePolicy.features.employeeManagement,
          payrollTracking: featurePolicy.features.payrollTracking,
          dealershipBilling: featurePolicy.features.dealershipBilling,
          cameraViewing: featurePolicy.features.cameraViewing,
          doorAccess: featurePolicy.features.doorAccess,
          marketing: featurePolicy.features.marketing,
          inbox: featurePolicy.features.inbox,
          dailyOwnerEmail: featurePolicy.features.dailyOwnerEmail,
        }}
        workspace={workspace}
        brand={{ name: brand.name, wordmark: brand.wordmark }}
        headerAlerts={
          <Suspense fallback={null}>
            <ShellAlerts userId={user.id} role={user.role} />
          </Suspense>
        }
      >
        {children}
      </Shell>
    </>
  );
}
