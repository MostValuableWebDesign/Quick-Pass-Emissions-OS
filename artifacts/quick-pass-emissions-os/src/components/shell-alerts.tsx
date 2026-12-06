import { CertificatePortalSync } from "./certificate-portal-banner";
import { PaydayBanner } from "./payday-banner";
import { readCertificatePortalStatusForRender } from "@/modules/certificates/portal";
import { readPaydayAlert } from "@/modules/payroll/payday";
import { weeklyPayrollReportForBanner } from "@/modules/payroll/weekly-report";
import { hasBusinessWideAccess } from "@/lib/tenancy/scope";

export async function ShellAlerts({ userId, role }: { userId: string; role: string }) {
  // Payroll reminders are business-wide; Managers without that grant do not see them.
  const [certificateStatus, paydaySnapshot] = await Promise.all([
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
      <CertificatePortalSync initial={certificateStatus} role={role} />
    </>
  );
}
