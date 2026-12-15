import { PageHeader } from "@/components/shared";
import { hasBusinessWideAccess } from "@/lib/tenancy/scope";

/**
 * Presentation gate for business-wide areas (invoices, payroll, finance, marketing).
 * The data layer independently refuses these records without the grant; this only replaces
 * the page with a clear explanation instead of an error.
 */
export async function BusinessWideGate({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  if (await hasBusinessWideAccess()) return children;
  return (
    <>
      <PageHeader title={title} />
      <div className="notice warning" role="status">
        <strong>Business-wide records are not available for your account.</strong> Invoices,
        dealerships, payroll, finance and marketing need business-wide access. Ask an owner to turn
        it on in Settings → Account.
      </div>
    </>
  );
}
