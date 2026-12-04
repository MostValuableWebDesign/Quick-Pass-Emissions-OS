import { CertificatePortalBanner } from "./certificate-portal-banner";
import { DelfinoRentBanner } from "./delfino-rent-banner";
import { PaydayBanner } from "./payday-banner";
import { readCertificatePortalStatusForRender } from "@/modules/certificates/portal";
import { readDelfinoRentReminder } from "@/modules/dashboard/delfino-rent-reminder";
import { readPaydayAlert } from "@/modules/payroll/payday";

export async function ShellAlerts({ userId, role }: { userId: string; role: string }) {
  const [certificateStatus, paydaySnapshot, rentReminderSnapshot] = await Promise.all([
    readCertificatePortalStatusForRender().catch(() => null),
    readPaydayAlert(userId),
    readDelfinoRentReminder(userId),
  ]);

  return (
    <>
      {paydaySnapshot && <PaydayBanner initial={paydaySnapshot} />}
      {rentReminderSnapshot && (
        <DelfinoRentBanner
          key={`${rentReminderSnapshot.month ?? "none"}:${rentReminderSnapshot.pendingCount}`}
          initial={rentReminderSnapshot}
        />
      )}
      <CertificatePortalBanner initial={certificateStatus} role={role} />
    </>
  );
}
