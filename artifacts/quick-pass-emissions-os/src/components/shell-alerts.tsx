import { CertificatePortalSync } from "./certificate-portal-banner";
import { PaydayBanner } from "./payday-banner";
import { readCertificatePortalStatusForRender } from "@/modules/certificates/portal";
import { readPaydayAlert } from "@/modules/payroll/payday";
import { weeklyPayrollReportForBanner } from "@/modules/payroll/weekly-report";
import { WeeklyPayrollReportBanner } from "./weekly-payroll-report-banner";

export async function ShellAlerts({ userId, role }: { userId: string; role: string }) {
  const [certificateStatus, paydaySnapshot, payrollReport] = await Promise.all([
    readCertificatePortalStatusForRender().catch(() => null),
    readPaydayAlert(userId),
    role === "OWNER" ? weeklyPayrollReportForBanner(userId).catch(() => null) : null,
  ]);

  return (
    <>
      {paydaySnapshot && <PaydayBanner initial={paydaySnapshot} />}
      <WeeklyPayrollReportBanner report={payrollReport} />
      <CertificatePortalSync initial={certificateStatus} role={role} />
    </>
  );
}
