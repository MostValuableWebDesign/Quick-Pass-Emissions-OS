import { Suspense } from "react";
import { currentUser } from "@/lib/access";
import { Shell } from "@/components/shell";
import { ShellAlerts } from "@/components/shell-alerts";
import { stationChoices } from "@/lib/tenancy/stations";
import { hasBusinessWideAccess } from "@/lib/tenancy/scope";
export const dynamic = "force-dynamic";
export default async function Layout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  const [workspace, businessWide] = await Promise.all([stationChoices(), hasBusinessWideAccess()]);
  return (
    <Shell
      role={user.role}
      businessWide={businessWide}
      workspace={workspace}
      headerAlerts={
        <Suspense fallback={null}>
          <ShellAlerts userId={user.id} role={user.role} />
        </Suspense>
      }
    >
      {children}
    </Shell>
  );
}
