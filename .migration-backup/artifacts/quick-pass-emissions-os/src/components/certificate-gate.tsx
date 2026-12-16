import { PageHeader } from "@/components/shared";
import { hasCertificateAccess } from "@/lib/tenancy/scope";

/**
 * Presentation gate for certificate pages. Certificates belong to the station with the
 * certificate portal connection; the data layer independently returns no certificate records
 * and refuses certificate writes for members without that station.
 */
export async function CertificateGate({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  if (await hasCertificateAccess()) return children;
  return (
    <>
      <PageHeader title={title} />
      <div className="notice warning" role="status">
        <strong>Certificate records are not available for your account.</strong> Certificate
        balances, forecasts, order history and alerts belong to a station that is not assigned to
        you. Ask an owner to add that station in Settings → Account.
      </div>
    </>
  );
}
