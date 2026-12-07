import { BusinessFeatureGate } from "@/components/business-feature-gate";

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <BusinessFeatureGate feature="dailyOwnerEmail" title="Daily owner email">
      {children}
    </BusinessFeatureGate>
  );
}
