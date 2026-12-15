import Link from "next/link";
import { PageHeader } from "@/components/shared";
import { BusinessFeatureGate } from "@/components/business-feature-gate";
import { currentScope } from "@/lib/tenancy/scope";
import { QUICK_PASS_BUSINESS_ID } from "@/modules/setup/branding";

export default async function Layout({ children }: { children: React.ReactNode }) {
  const scope = await currentScope();
  return (
    <BusinessFeatureGate feature="inbox" title="Inbox">
      {scope.businessId === QUICK_PASS_BUSINESS_ID && scope.environmentIntegrations ? (
        children
      ) : (
        <>
          <PageHeader title="Inbox" />
          <section className="card card-body" role="status">
            <h2>Gmail is not connected for this business</h2>
            <p>
              The existing Gmail connection belongs to Quick Pass and is not shared with other
              businesses. An owner can review <Link href="/settings">business settings</Link> for
              connection options.
            </p>
          </section>
        </>
      )}
    </BusinessFeatureGate>
  );
}
