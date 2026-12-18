import { redirect } from "next/navigation";
import { requireRole } from "@/lib/require-role";

export const metadata = { title: "Automated Schedules" };

export default async function LegacyAutomationReminders({
  searchParams,
}: {
  searchParams: Promise<{ deliveryPage?: string }>;
}) {
  await requireRole(["OWNER"]);
  const query = await searchParams;
  const page = query.deliveryPage;
  redirect(
    page
      ? `/automation?deliveryPage=${encodeURIComponent(page)}`
      : "/automation",
  );
}
