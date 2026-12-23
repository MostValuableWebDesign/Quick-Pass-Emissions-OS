import { setupEnabled } from "@/modules/onboarding/boundary";
import { notFound } from "next/navigation";
import { operationsEnabled, enabled } from "@/modules/identity/boundary";
import { Workspace } from "./workspace";

export const dynamic = "force-dynamic";
export default function Page() {
  if (!enabled()) notFound();
  return (
    <Workspace onboarding={setupEnabled()} operational={operationsEnabled()} />
  );
}
