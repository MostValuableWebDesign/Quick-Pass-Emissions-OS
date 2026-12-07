import { BusinessWideGate } from "@/components/business-wide-gate";
import { BusinessFeatureGate } from "@/components/business-feature-gate";

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <BusinessWideGate title="Invoices">
      <BusinessFeatureGate feature="dealershipBilling" title="Invoices">
        {children}
      </BusinessFeatureGate>
    </BusinessWideGate>
  );
}
