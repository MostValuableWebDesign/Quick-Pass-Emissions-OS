import Automation from "../page";

export const metadata = { title: "Automated Schedules" };

export default function LegacyAutomationReminders({
  searchParams,
}: {
  searchParams: Promise<{ deliveryPage?: string }>;
}) {
  return <Automation searchParams={searchParams} />;
}
