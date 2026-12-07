import { BusinessWideGate } from "@/components/business-wide-gate";
import { BusinessFeatureGate } from "@/components/business-feature-gate";

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <BusinessWideGate title="Analytics">
      <BusinessFeatureGate feature="marketing" title="Analytics">
        {children}
      </BusinessFeatureGate>
    </BusinessWideGate>
  );
}
