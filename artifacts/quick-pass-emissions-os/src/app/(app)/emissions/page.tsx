import { Suspense } from "react";
import Link from "next/link";
import { currentUser } from "@/lib/access";
import { PageHeader } from "@/components/shared";
import { CertificateInsights } from "@/components/certificate-insights";
import { PerformanceView, type PerformanceSearch } from "@/components/performance-view";
import { readCertificateInsights } from "@/modules/certificates/order-history";
import { approvalRoles } from "@/modules/phase2";
import { hasCertificateAccess } from "@/lib/tenancy/scope";
import { hasGeorgiaBriefAccess, isBriefOperator } from "@/modules/georgia-brief/service";
import { briefPath, editorialPath } from "@/modules/georgia-brief/rules";

async function EmissionsCertificates({
  canRefresh,
  canConfigure,
}: {
  canRefresh: boolean;
  canConfigure: boolean;
}) {
  const insights = await readCertificateInsights();
  return (
    <CertificateInsights
      initial={insights}
      canRefresh={canRefresh && insights.portal.connected}
      canConfigure={canConfigure}
    />
  );
}

export const metadata = { title: "Emissions" };

export default async function Emissions({
  searchParams,
}: {
  searchParams: Promise<PerformanceSearch>;
}) {
  const actor = await currentUser();
  // Certificates follow the certificate station, not the business-wide grant.
  const [certificates, georgiaBrief] = await Promise.all([
    hasCertificateAccess(),
    hasGeorgiaBriefAccess(),
  ]);
  return (
    <>
      <PageHeader
        title="Emissions"
        description="Existing station reporting, certificate inventory and dealership billing in one workspace."
      />
      <nav aria-label="Emissions quick links" className="space-bottom">
        {georgiaBrief && (
          <Link className="button button-outline" href={briefPath}>
            Georgia Weekly Brief
          </Link>
        )}{" "}
        {isBriefOperator(actor.id) && (
          <Link className="button button-outline" href={editorialPath}>
            Brief editorial desk
          </Link>
        )}{" "}
        {certificates && (
          <>
            <Link className="button button-outline" href="/certificates">
              Certificates
            </Link>{" "}
          </>
        )}
        <Link className="button button-outline" href="/employees">
          Employees & payroll
        </Link>{" "}
        <Link className="button button-outline" href="/dealerships">
          Dealerships
        </Link>{" "}
        <Link className="button button-outline" href="/invoices">
          Invoices
        </Link>{" "}
        <Link className="button button-outline" href="/invoices?view=payments">
          Payments
        </Link>
      </nav>
      {certificates && (
        <Suspense fallback={<p role="status">Loading saved certificate inventory…</p>}>
          <EmissionsCertificates
            canRefresh={approvalRoles.includes(actor.role)}
            canConfigure={actor.role === "OWNER"}
          />
        </Suspense>
      )}
      {actor.role === "OWNER" ? (
        <Suspense fallback={<p role="status">Loading saved Performance reports…</p>}>
          <PerformanceView searchParams={searchParams} />
        </Suspense>
      ) : (
        <p className="notice">
          Detailed Performance reporting remains owner-only. Your existing certificate, billing and
          payroll access is unchanged.
        </p>
      )}
    </>
  );
}
