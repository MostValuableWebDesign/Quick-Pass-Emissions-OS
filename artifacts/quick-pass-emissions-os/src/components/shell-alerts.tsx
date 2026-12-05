import { CertificatePortalBanner } from "./certificate-portal-banner";
import { PaydayBanner } from "./payday-banner";
import { readCertificatePortalStatusForRender } from "@/modules/certificates/portal";
import { readPaydayAlert } from "@/modules/payroll/payday";

export async function ShellAlerts({ userId, role }: { userId: string; role: string }) {
  const [certificateStatus, paydaySnapshot] = await Promise.all([
    readCertificatePortalStatusForRender().catch(() => null),
    readPaydayAlert(userId),
  ]);

  return (
    <>
      {paydaySnapshot && <PaydayBanner initial={paydaySnapshot} />}
      <CertificatePortalBanner initial={certificateStatus} role={role} />
    </>
  );
}
