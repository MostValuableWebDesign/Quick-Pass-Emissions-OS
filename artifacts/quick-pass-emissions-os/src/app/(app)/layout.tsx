import { Suspense } from "react";
import { currentUser } from "@/lib/access";
import { Shell } from "@/components/shell";
import { ShellAlerts } from "@/components/shell-alerts";
export const dynamic = "force-dynamic";
export default async function Layout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  return (
    <Shell
      role={user.role}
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
