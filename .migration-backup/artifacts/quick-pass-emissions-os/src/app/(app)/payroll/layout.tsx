import { BusinessWideGate } from "@/components/business-wide-gate";

export default function Layout({ children }: { children: React.ReactNode }) {
  return <BusinessWideGate title="Payroll & commissions">{children}</BusinessWideGate>;
}
