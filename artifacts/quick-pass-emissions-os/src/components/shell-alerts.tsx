import { CertificatePortalSync } from "./certificate-portal-banner";
import { PaydayBanner } from "./payday-banner";
import { readCertificatePortalStatusForRender } from "@/modules/certificates/portal";
import { readPaydayAlert } from "@/modules/payroll/payday";
import { weeklyPayrollReportForBanner } from "@/modules/payroll/weekly-report";
import { hasBusinessWideAccess, hasCertificateAccess } from "@/lib/tenancy/scope";

export async function ShellAlerts({ userId, role }: { userId: string; role: string }) {
  // Payroll reminders are business-wide; Managers without that grant do not see them.
  // Certificate alerts follow the certificate station; other Managers do not see them.
  const [certificates, certificateStatus, paydaySnapshot] = await Promise.all([
    hasCertificateAccess(),
    readCertificatePortalStatusForRender().catch(() => null),
    hasBusinessWideAccess().then((granted) => (granted ? readPaydayAlert(userId) : null)),
  ]);
  const payrollReport =
    role === "OWNER" && paydaySnapshot?.alert
      ? await weeklyPayrollReportForBanner(userId).catch(() => null)
      : null;

  return (
    <>
      {paydaySnapshot && <PaydayBanner initial={paydaySnapshot} report={payrollReport} />}
      {certificates && <CertificatePortalSync initial={certificateStatus} role={role} />}
    </>
  );
}
